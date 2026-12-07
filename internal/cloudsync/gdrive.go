package cloudsync

import (
	"bytes"
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type gdriveClient struct {
	folderID     string
	authType     string
	serviceJSON  string
	clientID     string
	clientSecret string
	refreshToken string
	http         *http.Client
}

func newGDriveClient(cfg SyncConfig) (*gdriveClient, error) {
	folderID := strings.TrimSpace(cfg.GDriveFolderID)
	if folderID == "" {
		return nil, fmt.Errorf("google drive folder ID is required")
	}
	authType := strings.TrimSpace(cfg.GDriveAuthType)
	if authType == "" {
		authType = "service_account"
	}
	if authType == "service_account" && strings.TrimSpace(cfg.GDriveServiceJSON) == "" {
		return nil, fmt.Errorf("google service account JSON is required")
	}
	if authType == "oauth2" && (strings.TrimSpace(cfg.GDriveClientID) == "" || strings.TrimSpace(cfg.GDriveClientSecret) == "" || strings.TrimSpace(cfg.GDriveRefreshToken) == "") {
		return nil, fmt.Errorf("google OAuth2 client ID, client secret, and refresh token are required")
	}
	return &gdriveClient{
		folderID:     folderID,
		authType:     authType,
		serviceJSON:  strings.TrimSpace(cfg.GDriveServiceJSON),
		clientID:     strings.TrimSpace(cfg.GDriveClientID),
		clientSecret: strings.TrimSpace(cfg.GDriveClientSecret),
		refreshToken: strings.TrimSpace(cfg.GDriveRefreshToken),
		http:         &http.Client{Timeout: 25 * time.Second},
	}, nil
}

func (g *gdriveClient) accessToken(ctx context.Context) (string, error) {
	if g.authType == "oauth2" {
		form := url.Values{}
		form.Set("client_id", g.clientID)
		form.Set("client_secret", g.clientSecret)
		form.Set("refresh_token", g.refreshToken)
		form.Set("grant_type", "refresh_token")

		req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://oauth2.googleapis.com/token", strings.NewReader(form.Encode()))
		if err != nil {
			return "", err
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		resp, err := g.http.Do(req)
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()
		var tok struct {
			AccessToken string `json:"access_token"`
			Error       string `json:"error_description"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&tok)
		if resp.StatusCode >= 300 || tok.AccessToken == "" {
			return "", fmt.Errorf("google oauth2 token exchange failed: %s", tok.Error)
		}
		return tok.AccessToken, nil
	}

	// Service Account JWT RS256 exchange
	var sa struct {
		ClientEmail string `json:"client_email"`
		PrivateKey  string `json:"private_key"`
		TokenURI    string `json:"token_uri"`
	}
	if err := json.Unmarshal([]byte(g.serviceJSON), &sa); err != nil {
		return "", fmt.Errorf("invalid service account JSON: %w", err)
	}
	if sa.ClientEmail == "" || sa.PrivateKey == "" {
		return "", fmt.Errorf("service account JSON missing client_email or private_key")
	}
	if sa.TokenURI == "" {
		sa.TokenURI = "https://oauth2.googleapis.com/token"
	}

	block, _ := pem.Decode([]byte(sa.PrivateKey))
	if block == nil {
		return "", fmt.Errorf("failed to decode service account PEM private key")
	}
	keyIfc, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return "", fmt.Errorf("parse service account private key: %w", err)
	}
	rsaKey, ok := keyIfc.(*rsa.PrivateKey)
	if !ok {
		return "", fmt.Errorf("service account key is not RSA")
	}

	now := time.Now().Unix()
	headerJSON := `{"alg":"RS256","typ":"JWT"}`
	claimsMap := map[string]any{
		"iss":   sa.ClientEmail,
		"scope": "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive",
		"aud":   sa.TokenURI,
		"iat":   now,
		"exp":   now + 3600,
	}
	claimsBytes, _ := json.Marshal(claimsMap)

	unsigned := base64.RawURLEncoding.EncodeToString([]byte(headerJSON)) + "." +
		base64.RawURLEncoding.EncodeToString(claimsBytes)
	digest := sha256.Sum256([]byte(unsigned))
	sig, err := rsa.SignPKCS1v15(rand.Reader, rsaKey, crypto.SHA256, digest[:])
	if err != nil {
		return "", err
	}
	jwt := unsigned + "." + base64.RawURLEncoding.EncodeToString(sig)

	form := url.Values{}
	form.Set("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer")
	form.Set("assertion", jwt)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, sa.TokenURI, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := g.http.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	var tok struct {
		AccessToken string `json:"access_token"`
		Error       string `json:"error_description"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&tok)
	if resp.StatusCode >= 300 || tok.AccessToken == "" {
		return "", fmt.Errorf("google service account auth failed: %s", tok.Error)
	}
	return tok.AccessToken, nil
}

func (g *gdriveClient) Test(ctx context.Context) error {
	token, err := g.accessToken(ctx)
	if err != nil {
		return err
	}
	u := fmt.Sprintf("https://www.googleapis.com/drive/v3/files/%s?fields=id,name,mimeType&supportsAllDrives=true", url.PathEscape(g.folderID))
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := g.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("google drive folder check failed (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(b)))
	}
	return nil
}

func (g *gdriveClient) findFileID(ctx context.Context, token, name string) (string, error) {
	q := fmt.Sprintf("'%s' in parents and name = '%s' and trashed = false", g.folderID, strings.ReplaceAll(name, "'", "\\'"))
	u := "https://www.googleapis.com/drive/v3/files?fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true&q=" + url.QueryEscape(q)
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := g.http.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return "", fmt.Errorf("google drive list failed (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(b)))
	}
	var list struct {
		Files []struct {
			ID string `json:"id"`
		} `json:"files"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&list)
	if len(list.Files) > 0 {
		return list.Files[0].ID, nil
	}
	return "", nil
}

func (g *gdriveClient) PushDir(ctx context.Context, dataDir string) error {
	token, err := g.accessToken(ctx)
	if err != nil {
		return err
	}
	for _, name := range syncManagedFiles {
		data, err := os.ReadFile(filepath.Join(dataDir, name))
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		existingID, err := g.findFileID(ctx, token, name)
		if err != nil {
			return err
		}

		var body bytes.Buffer
		mw := multipart.NewWriter(&body)

		metaHeader := make(textproto.MIMEHeader)
		metaHeader.Set("Content-Type", "application/json; charset=UTF-8")
		metaPart, _ := mw.CreatePart(metaHeader)
		meta := map[string]any{"name": name}
		if existingID == "" {
			meta["parents"] = []string{g.folderID}
		}
		_ = json.NewEncoder(metaPart).Encode(meta)

		dataHeader := make(textproto.MIMEHeader)
		dataHeader.Set("Content-Type", "application/octet-stream")
		dataPart, _ := mw.CreatePart(dataHeader)
		_, _ = dataPart.Write(data)
		_ = mw.Close()

		method := http.MethodPost
		u := "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true"
		if existingID != "" {
			method = http.MethodPatch
			u = fmt.Sprintf("https://www.googleapis.com/upload/drive/v3/files/%s?uploadType=multipart&supportsAllDrives=true", url.PathEscape(existingID))
		}

		req, _ := http.NewRequestWithContext(ctx, method, u, &body)
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "multipart/related; boundary="+mw.Boundary())
		resp, err := g.http.Do(req)
		if err != nil {
			return err
		}
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		_ = resp.Body.Close()
		if resp.StatusCode >= 300 {
			return fmt.Errorf("google drive upload %s failed (HTTP %d): %s", name, resp.StatusCode, strings.TrimSpace(string(b)))
		}
	}
	return nil
}

func (g *gdriveClient) PullDir(ctx context.Context, dataDir string) error {
	token, err := g.accessToken(ctx)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return err
	}
	for _, name := range syncManagedFiles {
		fileID, err := g.findFileID(ctx, token, name)
		if err != nil {
			return err
		}
		if fileID == "" {
			continue
		}
		u := fmt.Sprintf("https://www.googleapis.com/drive/v3/files/%s?alt=media&supportsAllDrives=true", url.PathEscape(fileID))
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err := g.http.Do(req)
		if err != nil {
			return err
		}
		data, readErr := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if resp.StatusCode >= 300 {
			return fmt.Errorf("google drive download %s failed (HTTP %d): %s", name, resp.StatusCode, strings.TrimSpace(string(data)))
		}
		if readErr != nil {
			return readErr
		}
		if err := os.WriteFile(filepath.Join(dataDir, name), data, 0600); err != nil {
			return err
		}
	}
	return nil
}
