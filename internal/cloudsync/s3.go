package cloudsync

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type s3Client struct {
	endpoint  string
	region    string
	bucket    string
	prefix    string
	accessKey string
	secretKey string
	pathStyle bool
	http      *http.Client
}

func newS3Client(cfg SyncConfig) (*s3Client, error) {
	endpoint := strings.TrimRight(strings.TrimSpace(cfg.S3Endpoint), "/")
	if endpoint == "" {
		endpoint = "https://s3.amazonaws.com"
	}
	if !strings.HasPrefix(endpoint, "http://") && !strings.HasPrefix(endpoint, "https://") {
		endpoint = "https://" + endpoint
	}
	region := strings.TrimSpace(cfg.S3Region)
	if region == "" {
		region = "us-east-1"
	}
	bucket := strings.TrimSpace(cfg.S3Bucket)
	if bucket == "" {
		return nil, fmt.Errorf("s3 bucket name is required")
	}
	if strings.TrimSpace(cfg.S3AccessKey) == "" || strings.TrimSpace(cfg.S3SecretKey) == "" {
		return nil, fmt.Errorf("s3 access key and secret key are required")
	}
	prefix := strings.Trim(strings.TrimSpace(cfg.S3Prefix), "/")
	return &s3Client{
		endpoint:  endpoint,
		region:    region,
		bucket:    bucket,
		prefix:    prefix,
		accessKey: strings.TrimSpace(cfg.S3AccessKey),
		secretKey: strings.TrimSpace(cfg.S3SecretKey),
		pathStyle: cfg.S3PathStyle,
		http:      &http.Client{Timeout: 25 * time.Second},
	}, nil
}

func (c *s3Client) objectURL(key string) (*url.URL, error) {
	base, err := url.Parse(c.endpoint)
	if err != nil {
		return nil, err
	}
	cleanKey := strings.TrimLeft(key, "/")
	if c.prefix != "" && cleanKey != "" {
		cleanKey = c.prefix + "/" + cleanKey
	} else if c.prefix != "" {
		cleanKey = c.prefix
	}

	if c.pathStyle {
		base.Path = strings.TrimRight(base.Path, "/") + "/" + c.bucket
		if cleanKey != "" {
			base.Path += "/" + cleanKey
		}
	} else {
		base.Host = c.bucket + "." + base.Host
		base.Path = strings.TrimRight(base.Path, "/") + "/" + cleanKey
	}
	return base, nil
}

func (c *s3Client) signedRequest(ctx context.Context, method, key string, query url.Values, body []byte) (*http.Response, error) {
	u, err := c.objectURL(key)
	if err != nil {
		return nil, err
	}
	if len(query) > 0 {
		u.RawQuery = query.Encode()
	}

	now := time.Now().UTC()
	amzDate := now.Format("20060102T150405Z")
	dateStamp := now.Format("20060102")

	payloadHashBytes := sha256.Sum256(body)
	payloadHash := hex.EncodeToString(payloadHashBytes[:])

	req, err := http.NewRequestWithContext(ctx, method, u.String(), bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Host", u.Host)
	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("x-amz-content-sha256", payloadHash)

	canonicalURI := u.EscapedPath()
	if canonicalURI == "" {
		canonicalURI = "/"
	}

	// Canonical query sorted by key
	var qKeys []string
	for k := range query {
		qKeys = append(qKeys, k)
	}
	sort.Strings(qKeys)
	var qParts []string
	for _, k := range qKeys {
		vals := append([]string(nil), query[k]...)
		sort.Strings(vals)
		for _, v := range vals {
			qParts = append(qParts, url.QueryEscape(k)+"="+url.QueryEscape(v))
		}
	}
	canonicalQuery := strings.Join(qParts, "&")

	canonicalHeaders := fmt.Sprintf("host:%s\nx-amz-content-sha256:%s\nx-amz-date:%s\n", u.Host, payloadHash, amzDate)
	signedHeaders := "host;x-amz-content-sha256;x-amz-date"

	canonicalRequest := strings.Join([]string{
		method,
		canonicalURI,
		canonicalQuery,
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	}, "\n")

	credScope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, c.region)
	reqHashBytes := sha256.Sum256([]byte(canonicalRequest))
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		credScope,
		hex.EncodeToString(reqHashBytes[:]),
	}, "\n")

	kDate := hmacSHA256([]byte("AWS4"+c.secretKey), dateStamp)
	kRegion := hmacSHA256(kDate, c.region)
	kService := hmacSHA256(kRegion, "s3")
	kSigning := hmacSHA256(kService, "aws4_request")
	signature := hex.EncodeToString(hmacSHA256(kSigning, stringToSign))

	authHeader := fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		c.accessKey, credScope, signedHeaders, signature,
	)
	req.Header.Set("Authorization", authHeader)

	return c.http.Do(req)
}

func hmacSHA256(key []byte, data string) []byte {
	h := hmac.New(sha256.New, key)
	_, _ = h.Write([]byte(data))
	return h.Sum(nil)
}

func (c *s3Client) Test(ctx context.Context) error {
	q := url.Values{}
	q.Set("list-type", "2")
	q.Set("max-keys", "1")
	resp, err := c.signedRequest(ctx, http.MethodGet, "", q, nil)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("s3 returned HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(b)))
	}
	return nil
}

func (c *s3Client) PushDir(ctx context.Context, dataDir string) error {
	for _, name := range syncManagedFiles {
		localPath := filepath.Join(dataDir, name)
		data, err := os.ReadFile(localPath)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		resp, err := c.signedRequest(ctx, http.MethodPut, name, nil, data)
		if err != nil {
			return fmt.Errorf("s3 upload %s: %w", name, err)
		}
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		_ = resp.Body.Close()
		if resp.StatusCode >= 300 {
			return fmt.Errorf("s3 upload %s failed (HTTP %d): %s", name, resp.StatusCode, strings.TrimSpace(string(b)))
		}
	}
	return nil
}

func (c *s3Client) PullDir(ctx context.Context, dataDir string) error {
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return err
	}
	for _, name := range syncManagedFiles {
		resp, err := c.signedRequest(ctx, http.MethodGet, name, nil, nil)
		if err != nil {
			return fmt.Errorf("s3 download %s: %w", name, err)
		}
		if resp.StatusCode == http.StatusNotFound {
			_ = resp.Body.Close()
			continue
		}
		data, readErr := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if resp.StatusCode >= 300 {
			return fmt.Errorf("s3 download %s failed (HTTP %d): %s", name, resp.StatusCode, strings.TrimSpace(string(data)))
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
