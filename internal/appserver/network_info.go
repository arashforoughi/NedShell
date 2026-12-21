package appserver

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

type localInterfaceInfo struct {
	Name      string `json:"name"`
	IP        string `json:"ip"`
	IsPrimary bool   `json:"is_primary,omitempty"`
}

type publicIPInfo struct {
	IP          string `json:"ip"`
	Country     string `json:"country"`
	CountryCode string `json:"country_code"`
	Region      string `json:"region,omitempty"`
	City        string `json:"city,omitempty"`
	ISP         string `json:"isp,omitempty"`
	ASN         int    `json:"asn,omitempty"`
	Provider    string `json:"provider"`
	Error       string `json:"error,omitempty"`
}

type networkInfoResponse struct {
	Public           publicIPInfo         `json:"public"`
	PrivateIP        string               `json:"private_ip"`
	PrivateInterface string               `json:"private_interface,omitempty"`
	Interfaces       []localInterfaceInfo `json:"interfaces"`
	UpdatedAt        string               `json:"updated_at"`
}

type cachedPublicIP struct {
	data      publicIPInfo
	expiresAt time.Time
}

var (
	netInfoCacheMu sync.RWMutex
	netInfoCache   *cachedPublicIP
)

const publicIPCacheTTL = 2 * time.Minute

func detectPrimaryOutboundIP() string {
	// UDP Dial only consults the OS routing table without sending packets.
	conn, err := net.DialTimeout("udp4", "1.1.1.1:80", 300*time.Millisecond)
	if err != nil {
		return ""
	}
	defer conn.Close()
	if addr, ok := conn.LocalAddr().(*net.UDPAddr); ok && addr.IP != nil {
		return addr.IP.String()
	}
	return ""
}

func detectLocalInterfaces() (primaryIP, primaryIface string, all []localInterfaceInfo) {
	outboundIP := detectPrimaryOutboundIP()

	ifaces, err := net.Interfaces()
	if err != nil {
		return outboundIP, "", []localInterfaceInfo{}
	}

	seen := make(map[string]struct{})
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			var ip net.IP
			switch v := a.(type) {
			case *net.IPNet:
				ip = v.IP
			case *net.IPAddr:
				ip = v.IP
			}
			if ip == nil {
				continue
			}
			v4 := ip.To4()
			if v4 == nil || v4.IsLoopback() || v4.IsLinkLocalUnicast() {
				continue
			}
			ipStr := v4.String()
			key := iface.Name + "|" + ipStr
			if _, dup := seen[key]; dup {
				continue
			}
			seen[key] = struct{}{}

			isPrim := outboundIP != "" && ipStr == outboundIP
			if isPrim {
				primaryIP = ipStr
				primaryIface = iface.Name
			}
			all = append(all, localInterfaceInfo{
				Name:      iface.Name,
				IP:        ipStr,
				IsPrimary: isPrim,
			})
		}
	}

	sort.SliceStable(all, func(i, j int) bool {
		if all[i].IsPrimary != all[j].IsPrimary {
			return all[i].IsPrimary
		}
		return all[i].Name < all[j].Name
	})

	if primaryIP == "" {
		if outboundIP != "" {
			primaryIP = outboundIP
		} else if len(all) > 0 {
			primaryIP = all[0].IP
			primaryIface = all[0].Name
			all[0].IsPrimary = true
		}
	}

	if all == nil {
		all = []localInterfaceInfo{}
	}
	return primaryIP, primaryIface, all
}

func fetchIPWhoIs(ctx context.Context) (publicIPInfo, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://ipwho.is/", nil)
	if err != nil {
		return publicIPInfo{}, err
	}
	req.Header.Set("User-Agent", "NedShell/0.9 (https://github.com/arashforoughi/NedShell)")
	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return publicIPInfo{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return publicIPInfo{}, fmt.Errorf("ipwho.is HTTP %d", resp.StatusCode)
	}

	var raw struct {
		IP          string `json:"ip"`
		Success     bool   `json:"success"`
		Message     string `json:"message"`
		Country     string `json:"country"`
		CountryCode string `json:"country_code"`
		Region      string `json:"region"`
		City        string `json:"city"`
		Connection  struct {
			ASN int    `json:"asn"`
			Org string `json:"org"`
			ISP string `json:"isp"`
		} `json:"connection"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return publicIPInfo{}, err
	}
	if !raw.Success || strings.TrimSpace(raw.IP) == "" {
		return publicIPInfo{}, fmt.Errorf("ipwho.is error: %s", raw.Message)
	}

	isp := strings.TrimSpace(raw.Connection.ISP)
	if isp == "" {
		isp = strings.TrimSpace(raw.Connection.Org)
	}
	return publicIPInfo{
		IP:          strings.TrimSpace(raw.IP),
		Country:     strings.TrimSpace(raw.Country),
		CountryCode: strings.ToUpper(strings.TrimSpace(raw.CountryCode)),
		Region:      strings.TrimSpace(raw.Region),
		City:        strings.TrimSpace(raw.City),
		ISP:         isp,
		ASN:         raw.Connection.ASN,
		Provider:    "ipwho.is",
	}, nil
}

func fetchGeoJS(ctx context.Context) (publicIPInfo, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://get.geojs.io/v1/ip/geo.json", nil)
	if err != nil {
		return publicIPInfo{}, err
	}
	req.Header.Set("User-Agent", "NedShell/0.9 (https://github.com/arashforoughi/NedShell)")
	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return publicIPInfo{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return publicIPInfo{}, fmt.Errorf("geojs.io HTTP %d", resp.StatusCode)
	}

	var raw struct {
		IP               string `json:"ip"`
		Country          string `json:"country"`
		CountryCode      string `json:"country_code"`
		Region           string `json:"region"`
		City             string `json:"city"`
		Organization     string `json:"organization"`
		OrganizationName string `json:"organization_name"`
		ASN              int    `json:"asn"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return publicIPInfo{}, err
	}
	if strings.TrimSpace(raw.IP) == "" {
		return publicIPInfo{}, fmt.Errorf("geojs.io returned empty IP")
	}

	isp := strings.TrimSpace(raw.OrganizationName)
	if isp == "" {
		isp = strings.TrimSpace(raw.Organization)
	}
	return publicIPInfo{
		IP:          strings.TrimSpace(raw.IP),
		Country:     strings.TrimSpace(raw.Country),
		CountryCode: strings.ToUpper(strings.TrimSpace(raw.CountryCode)),
		Region:      strings.TrimSpace(raw.Region),
		City:        strings.TrimSpace(raw.City),
		ISP:         isp,
		ASN:         raw.ASN,
		Provider:    "geojs.io",
	}, nil
}

func initNetworkInfoRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/network/info", func(w http.ResponseWriter, r *http.Request) {
		forceRefresh := r.URL.Query().Get("refresh") == "1"
		privIP, privIface, ifaces := detectLocalInterfaces()

		var pub publicIPInfo
		usedCache := false

		if !forceRefresh {
			netInfoCacheMu.RLock()
			if netInfoCache != nil && time.Now().Before(netInfoCache.expiresAt) {
				pub = netInfoCache.data
				usedCache = true
			}
			netInfoCacheMu.RUnlock()
		}

		if !usedCache {
			var err error
			pub, err = fetchIPWhoIs(r.Context())
			if err != nil {
				var fbErr error
				pub, fbErr = fetchGeoJS(r.Context())
				if fbErr != nil {
					pub = publicIPInfo{
						Error: fmt.Sprintf("public IP lookup failed (ipwho.is: %v; geojs.io: %v)", err, fbErr),
					}
				}
			}
			if pub.IP != "" {
				netInfoCacheMu.Lock()
				netInfoCache = &cachedPublicIP{
					data:      pub,
					expiresAt: time.Now().Add(publicIPCacheTTL),
				}
				netInfoCacheMu.Unlock()
			}
		}

		writeJSON(w, http.StatusOK, networkInfoResponse{
			Public:           pub,
			PrivateIP:        privIP,
			PrivateInterface: privIface,
			Interfaces:       ifaces,
			UpdatedAt:        time.Now().UTC().Format(time.RFC3339),
		})
	})
}
