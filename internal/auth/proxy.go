package auth

import (
	"net"
	"net/http"
	"os"
	"strings"
)

type ProxyAuth struct {
	trustedNets []*net.IPNet
	headers     []string
	logoutURL   string
}

func LoadProxyAuthFromEnv() *ProxyAuth {
	rawCIDRs := strings.TrimSpace(os.Getenv("NEDSHELL_TRUSTED_PROXIES"))
	var nets []*net.IPNet
	if rawCIDRs != "" {
		for _, part := range strings.Split(rawCIDRs, ",") {
			entry := strings.TrimSpace(part)
			if entry == "" {
				continue
			}
			if !strings.Contains(entry, "/") {
				ip := net.ParseIP(entry)
				if ip == nil {
					continue
				}
				if ip.To4() != nil {
					entry += "/32"
				} else {
					entry += "/128"
				}
			}
			if _, cidr, err := net.ParseCIDR(entry); err == nil {
				nets = append(nets, cidr)
			}
		}
	}

	customHeader := strings.TrimSpace(os.Getenv("NEDSHELL_PROXY_HEADER"))
	var headers []string
	if customHeader != "" {
		headers = []string{customHeader}
	} else {
		headers = []string{
			"Remote-User",
			"X-Forwarded-User",
			"Cf-Access-Authenticated-User-Email",
		}
	}

	return &ProxyAuth{
		trustedNets: nets,
		headers:     headers,
		logoutURL:   strings.TrimSpace(os.Getenv("NEDSHELL_PROXY_LOGOUT_URL")),
	}
}

func (p *ProxyAuth) Enabled() bool {
	return p != nil && len(p.trustedNets) > 0
}

func (p *ProxyAuth) LogoutURL() string {
	if p == nil {
		return ""
	}
	return p.logoutURL
}

func (p *ProxyAuth) isTrustedPeer(remoteAddr string) bool {
	if !p.Enabled() {
		return false
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(remoteAddr))
	if err != nil {
		host = strings.TrimSpace(remoteAddr)
	}
	// Strip IPv6 zone index if present
	if idx := strings.Index(host, "%"); idx != -1 {
		host = host[:idx]
	}
	ip := net.ParseIP(host)
	if ip == nil {
		return false
	}
	for _, cidr := range p.trustedNets {
		if cidr.Contains(ip) {
			return true
		}
	}
	return false
}

func (p *ProxyAuth) AuthenticateRequest(r *http.Request) (string, bool) {
	if r == nil || !p.isTrustedPeer(r.RemoteAddr) {
		return "", false
	}
	for _, h := range p.headers {
		val := strings.TrimSpace(r.Header.Get(h))
		if val == "" || len(val) > 256 || strings.ContainsAny(val, "\r\n\x00") {
			continue
		}
		return val, true
	}
	return "", false
}
