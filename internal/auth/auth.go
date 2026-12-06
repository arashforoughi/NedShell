package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const cookieName = "nedshell_session"

type attemptRecord struct {
	failures    int
	lockedUntil time.Time
}

type Manager struct {
	enabled  bool
	username string
	password string
	secret   []byte
	ttl      time.Duration

	mu       sync.Mutex
	attempts map[string]*attemptRecord
}

func NewManager(username, password string) (*Manager, error) {
	m := &Manager{
		enabled:  username != "" && password != "",
		username: username,
		password: password,
		ttl:      24 * time.Hour,
		attempts: make(map[string]*attemptRecord),
	}
	if m.enabled {
		secret := make([]byte, 32)
		if _, err := rand.Read(secret); err != nil {
			return nil, err
		}
		m.secret = secret
	}
	return m, nil
}

func (m *Manager) Enabled() bool {
	return m.enabled
}

func clientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		parts := strings.Split(xff, ",")
		return strings.TrimSpace(parts[0])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (m *Manager) sign(payload string) string {
	mac := hmac.New(sha256.New, m.secret)
	mac.Write([]byte(payload))
	return hex.EncodeToString(mac.Sum(nil))
}

func (m *Manager) issueToken() string {
	exp := time.Now().Add(m.ttl).Unix()
	payload := m.username + "|" + strconv.FormatInt(exp, 10)
	return payload + "|" + m.sign(payload)
}

func (m *Manager) verifyToken(token string) bool {
	parts := strings.Split(token, "|")
	if len(parts) != 3 {
		return false
	}
	payload := parts[0] + "|" + parts[1]
	expectedSig := m.sign(payload)
	if subtle.ConstantTimeCompare([]byte(parts[2]), []byte(expectedSig)) != 1 {
		return false
	}
	exp, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || time.Now().Unix() > exp {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(parts[0]), []byte(m.username)) == 1
}

func (m *Manager) IsAuthenticated(r *http.Request) bool {
	if !m.enabled {
		return true
	}
	c, err := r.Cookie(cookieName)
	if err != nil || c.Value == "" {
		return false
	}
	return m.verifyToken(c.Value)
}

func (m *Manager) Login(w http.ResponseWriter, r *http.Request, user, pass string) (bool, string) {
	if !m.enabled {
		return true, ""
	}

	ip := clientIP(r)
	m.mu.Lock()
	rec, exists := m.attempts[ip]
	if !exists {
		rec = &attemptRecord{}
		m.attempts[ip] = rec
	}
	if time.Now().Before(rec.lockedUntil) {
		wait := time.Until(rec.lockedUntil).Round(time.Second)
		m.mu.Unlock()
		return false, "too many failed attempts; retry in " + wait.String()
	}
	m.mu.Unlock()

	userMatch := subtle.ConstantTimeCompare([]byte(user), []byte(m.username)) == 1
	passMatch := subtle.ConstantTimeCompare([]byte(pass), []byte(m.password)) == 1

	m.mu.Lock()
	if !userMatch || !passMatch {
		rec.failures++
		if rec.failures >= 5 {
			rec.lockedUntil = time.Now().Add(1 * time.Minute)
			rec.failures = 0
		}
		m.mu.Unlock()
		return false, "invalid username or password"
	}
	rec.failures = 0
	rec.lockedUntil = time.Time{}
	m.mu.Unlock()

	isSecure := r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    m.issueToken(),
		Path:     "/",
		HttpOnly: true,
		Secure:   isSecure,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   int(m.ttl.Seconds()),
	})
	return true, ""
}

func (m *Manager) Logout(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   -1,
	})
}

// Middleware protects all /api/* routes except /api/status and /api/auth/login.
func (m *Manager) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !m.enabled {
			next.ServeHTTP(w, r)
			return
		}
		p := r.URL.Path
		if !strings.HasPrefix(p, "/api/") || p == "/api/status" || p == "/api/auth/login" {
			next.ServeHTTP(w, r)
			return
		}
		if !m.IsAuthenticated(r) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusUnauthorized)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "authentication required"})
			return
		}
		next.ServeHTTP(w, r)
	})
}