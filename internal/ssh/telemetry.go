package ssh

import (
	"bytes"
	"context"
	"fmt"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	gossh "golang.org/x/crypto/ssh"
)

type HostTelemetry struct {
	Supported        bool      `json:"supported"`
	Load1            float64   `json:"load_1"`
	Load5            float64   `json:"load_5"`
	Load15           float64   `json:"load_15"`
	CPUCores         int       `json:"cpu_cores"`
	CPUPercent       float64   `json:"cpu_percent"`
	MemUsedBytes     uint64    `json:"mem_used_bytes"`
	MemTotalBytes    uint64    `json:"mem_total_bytes"`
	MemPercent       float64   `json:"mem_percent"`
	DiskUsedBytes    uint64    `json:"disk_used_bytes"`
	DiskTotalBytes   uint64    `json:"disk_total_bytes"`
	DiskPercent      float64   `json:"disk_percent"`
	NetRxBytesPerSec float64   `json:"net_rx_bytes_per_sec"`
	NetTxBytesPerSec float64   `json:"net_tx_bytes_per_sec"`
	NetSupported     bool      `json:"net_supported"`
	UptimeSeconds    uint64    `json:"uptime_seconds"`
	CollectedAt      time.Time `json:"collected_at"`
	Error            string    `json:"error,omitempty"`
	rawNetRx         uint64
	rawNetTx         uint64
	hasRawNet        bool
}

type pooledTelemetryClient struct {
	sshClient  *gossh.Client
	cleanup    func()
	lastUsed   time.Time
	lastSample *HostTelemetry
	sampledAt  time.Time
	prevNetRx  uint64
	prevNetTx  uint64
	prevNetAt  time.Time
}

type TelemetryManager struct {
	mu              sync.Mutex
	conns           map[string]*pooledTelemetryClient
	hostKeyCallback gossh.HostKeyCallback
	localSample     *HostTelemetry
	localSampledAt  time.Time
	localPrevNetRx  uint64
	localPrevNetTx  uint64
	localPrevNetAt  time.Time
}

func NewTelemetryManager(hostKeyCallback gossh.HostKeyCallback) *TelemetryManager {
	m := &TelemetryManager{
		conns:           make(map[string]*pooledTelemetryClient),
		hostKeyCallback: hostKeyCallback,
	}
	go m.reaper()
	return m
}

func (m *TelemetryManager) reaper() {
	ticker := time.NewTicker(1 * time.Minute)
	for range ticker.C {
		m.mu.Lock()
		for id, p := range m.conns {
			if time.Since(p.lastUsed) > 4*time.Minute {
				p.cleanup()
				delete(m.conns, id)
			}
		}
		m.mu.Unlock()
	}
}

func (m *TelemetryManager) CloseAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, p := range m.conns {
		p.cleanup()
		delete(m.conns, id)
	}
}

const telemetryProbeCmd = `LC_ALL=C sh -c '
echo "===LOAD==="
if [ -r /proc/loadavg ]; then
  cat /proc/loadavg 2>/dev/null || true
elif command -v sysctl >/dev/null 2>&1; then
  sysctl -n vm.loadavg 2>/dev/null | tr -d "{}" || true
fi
echo "===NPROC==="
nproc 2>/dev/null || grep -c "^processor" /proc/cpuinfo 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 1
echo "===MEM==="
if [ -r /proc/meminfo ]; then
  cat /proc/meminfo 2>/dev/null || true
elif command -v sysctl >/dev/null 2>&1 && command -v vm_stat >/dev/null 2>&1; then
  total_bytes=$(sysctl -n hw.memsize 2>/dev/null || echo 0)
  page_size=$(vm_stat 2>/dev/null | awk "/page size of/ {print \$8}")
  [ -z "$page_size" ] && page_size=4096
  avail_pages=$(vm_stat 2>/dev/null | awk -F: "/Pages (free|inactive|speculative)/ {gsub(/[^0-9]/, \"\", \$2); sum += \$2} END {print sum+0}")
  echo "MemTotal: $((total_bytes / 1024)) kB"
  echo "MemAvailable: $((avail_pages * page_size / 1024)) kB"
fi
echo "===UPTIME==="
if [ -r /proc/uptime ]; then
  cat /proc/uptime 2>/dev/null || true
elif command -v sysctl >/dev/null 2>&1; then
  boot=$(sysctl -n kern.boottime 2>/dev/null | awk -F"sec = |," "{print \$2}")
  now=$(date +%s)
  [ -n "$boot" ] && echo $((now - boot))
fi
echo "===DISK==="
df -Pk / 2>/dev/null | tail -n 1 || true
echo "===NET==="
if [ -r /proc/net/dev ]; then
  awk "NR>2 {gsub(/^[ \t]+/, \"\"); sub(/:/, \" \"); if (\$1 != \"\" && \$1 != \"lo\") {rx+=\$2; tx+=\$10; found=1}} END {if (found) printf \"%.0f %.0f\\n\", rx, tx}" /proc/net/dev 2>/dev/null || true
elif command -v netstat >/dev/null 2>&1; then
  netstat -ibn 2>/dev/null | awk "NR>1 && \$1 !~ /^lo/ && \$7 ~ /^[0-9]+$/ && \$10 ~ /^[0-9]+$/ {rx+=\$7; tx+=\$10; found=1} END {if (found) printf \"%.0f %.0f\\n\", rx, tx}" || true
fi
'`



// CollectHostWithFallback collects telemetry from the real macOS/Windows host via SSH when running inside
// a Docker Desktop / OrbStack / WSL2 VM, falling back to host-mount disk stats if SSH is not configured yet.
func (m *TelemetryManager) CollectHostWithFallback(candidateHops []Hop) HostTelemetry {
	if !IsContainerVMHost() {
		return m.CollectLocal()
	}

	m.mu.Lock()
	if m.localSample != nil && time.Since(m.localSampledAt) < 3*time.Second {
		cached := *m.localSample
		m.mu.Unlock()
		return cached
	}
	m.mu.Unlock()

	for _, hop := range candidateHops {
		sample := m.Collect("__host_vm_bridge__", []Hop{hop})
		if sample.Supported {
			m.mu.Lock()
			m.localSample = &sample
			m.localSampledAt = time.Now()
			m.mu.Unlock()
			return sample
		}
	}

	// Fallback: inspect host-mounted disk (/host_mnt/Users or /host_mnt/c) instead of the tiny Linux VM tmpfs /
	base := m.CollectLocal()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	diskProbe := "df -Pk /proc/1/root/host_mnt/Users /proc/1/root/host_mnt/c /proc/1/root/Users /host_mnt/Users /host_mnt/c 2>/dev/null | awk 'NR>1 {print $0; exit}'"
	if out, err := exec.CommandContext(ctx, "/bin/sh", "-c", diskProbe).Output(); err == nil {
		fields := strings.Fields(strings.TrimSpace(string(out)))
		if len(fields) >= 5 {
			if totalKB, errT := strconv.ParseUint(fields[1], 10, 64); errT == nil && totalKB > 0 {
				if usedKB, errU := strconv.ParseUint(fields[2], 10, 64); errU == nil {
					base.DiskTotalBytes = totalKB * 1024
					base.DiskUsedBytes = usedKB * 1024
					base.DiskPercent = (float64(usedKB) / float64(totalKB)) * 100
				}
			}
		}
	}

	m.mu.Lock()
	m.localSample = &base
	m.localSampledAt = time.Now()
	m.mu.Unlock()
	return base
}

func (m *TelemetryManager) CollectLocal() HostTelemetry {
	m.mu.Lock()
	if m.localSample != nil && time.Since(m.localSampledAt) < 3*time.Second {
		cached := *m.localSample
		m.mu.Unlock()
		return cached
	}
	m.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()

	var cmd *exec.Cmd
	if canEnterHostNamespace() {
		cmd = exec.CommandContext(ctx, "nsenter", "-t", "1", "-m", "-u", "-i", "-n", "-p", "/bin/sh", "-c", telemetryProbeCmd)
	} else {
		cmd = exec.CommandContext(ctx, "/bin/sh", "-c", telemetryProbeCmd)
	}

	out, err := cmd.Output()
	if err != nil {
		return HostTelemetry{
			Supported:   false,
			CollectedAt: time.Now().UTC(),
			Error:       err.Error(),
		}
	}

	sample := parseTelemetryOutput(string(out))
	m.mu.Lock()
	m.localPrevNetRx, m.localPrevNetTx, m.localPrevNetAt = applyNetDelta(&sample, m.localPrevNetRx, m.localPrevNetTx, m.localPrevNetAt)
	m.localSample = &sample
	m.localSampledAt = time.Now()
	m.mu.Unlock()

	return sample
}

func (m *TelemetryManager) Collect(sessionID string, hops []Hop) HostTelemetry {
	m.mu.Lock()
	p, ok := m.conns[sessionID]
	if ok && p.lastSample != nil && time.Since(p.sampledAt) < 3*time.Second {
		cached := *p.lastSample
		m.mu.Unlock()
		return cached
	}
	m.mu.Unlock()

	client, entry, err := m.getOrDial(sessionID, hops)
	if err != nil {
		return HostTelemetry{
			Supported:   false,
			CollectedAt: time.Now().UTC(),
			Error:       err.Error(),
		}
	}

	raw, err := runCommandWithTimeout(client, telemetryProbeCmd, 4*time.Second)
	if err != nil {
		// Drop stale pooled client and retry once on a fresh connection
		m.drop(sessionID)
		client, entry, err = m.getOrDial(sessionID, hops)
		if err != nil {
			return HostTelemetry{
				Supported:   false,
				CollectedAt: time.Now().UTC(),
				Error:       err.Error(),
			}
		}
		raw, err = runCommandWithTimeout(client, telemetryProbeCmd, 4*time.Second)
		if err != nil {
			m.drop(sessionID)
			return HostTelemetry{
				Supported:   false,
				CollectedAt: time.Now().UTC(),
				Error:       err.Error(),
			}
		}
	}

	sample := parseTelemetryOutput(raw)
	m.mu.Lock()
	if cur, exists := m.conns[sessionID]; exists && cur == entry {
		cur.prevNetRx, cur.prevNetTx, cur.prevNetAt = applyNetDelta(&sample, cur.prevNetRx, cur.prevNetTx, cur.prevNetAt)
		cur.lastUsed = time.Now()
		cur.lastSample = &sample
		cur.sampledAt = time.Now()
	}
	m.mu.Unlock()

	return sample
}

func (m *TelemetryManager) getOrDial(sessionID string, hops []Hop) (*gossh.Client, *pooledTelemetryClient, error) {
	m.mu.Lock()
	if p, ok := m.conns[sessionID]; ok {
		p.lastUsed = time.Now()
		m.mu.Unlock()
		return p.sshClient, p, nil
	}
	m.mu.Unlock()

	sshClient, cleanup, err := DialChain(hops, m.hostKeyCallback)
	if err != nil {
		return nil, nil, err
	}

	entry := &pooledTelemetryClient{
		sshClient: sshClient,
		cleanup:   cleanup,
		lastUsed:  time.Now(),
	}

	m.mu.Lock()
	if existing, ok := m.conns[sessionID]; ok {
		m.mu.Unlock()
		cleanup()
		return existing.sshClient, existing, nil
	}
	m.conns[sessionID] = entry
	m.mu.Unlock()

	return sshClient, entry, nil
}

func (m *TelemetryManager) drop(sessionID string) {
	m.mu.Lock()
	if p, ok := m.conns[sessionID]; ok {
		p.cleanup()
		delete(m.conns, sessionID)
	}
	m.mu.Unlock()
}

func runCommandWithTimeout(client *gossh.Client, cmd string, timeout time.Duration) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	sess, err := client.NewSession()
	if err != nil {
		return "", err
	}
	defer sess.Close()

	var stdout bytes.Buffer
	sess.Stdout = &stdout

	done := make(chan error, 1)
	go func() {
		done <- sess.Run(cmd)
	}()

	select {
	case <-ctx.Done():
		_ = sess.Signal(gossh.SIGKILL)
		_ = sess.Close()
		return "", fmt.Errorf("telemetry probe timed out")
	case err := <-done:
		if err != nil {
			return "", err
		}
		return stdout.String(), nil
	}
}

func parseTelemetryOutput(raw string) HostTelemetry {
	out := HostTelemetry{
		CPUCores:    1,
		CollectedAt: time.Now().UTC(),
	}

	sections := make(map[string]string)
	var currentKey string
	var buf strings.Builder

	for _, line := range strings.Split(raw, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "===") && strings.HasSuffix(trimmed, "===") && len(trimmed) > 6 {
			if currentKey != "" {
				sections[currentKey] = strings.TrimSpace(buf.String())
			}
			currentKey = strings.Trim(trimmed, "=")
			buf.Reset()
			continue
		}
		if currentKey != "" {
			buf.WriteString(line)
			buf.WriteByte('\n')
		}
	}
	if currentKey != "" {
		sections[currentKey] = strings.TrimSpace(buf.String())
	}

	// 1. CPU Cores
	if coresStr := strings.TrimSpace(sections["NPROC"]); coresStr != "" {
		if c, err := strconv.Atoi(coresStr); err == nil && c > 0 {
			out.CPUCores = c
		}
	}

	// 2. Load Average
	if loadFields := strings.Fields(sections["LOAD"]); len(loadFields) >= 3 {
		l1, err1 := strconv.ParseFloat(loadFields[0], 64)
		l5, err5 := strconv.ParseFloat(loadFields[1], 64)
		l15, err15 := strconv.ParseFloat(loadFields[2], 64)
		if err1 == nil && err5 == nil && err15 == nil {
			out.Load1 = l1
			out.Load5 = l5
			out.Load15 = l15
			pct := (l1 / float64(out.CPUCores)) * 100
			if pct > 100 {
				pct = 100
			}
			out.CPUPercent = pct
			out.Supported = true
		}
	}

	// 3. Memory (/proc/meminfo)
	if memRaw := sections["MEM"]; memRaw != "" {
		memKV := make(map[string]uint64)
		for _, line := range strings.Split(memRaw, "\n") {
			parts := strings.Fields(line)
			if len(parts) >= 2 {
				key := strings.TrimSuffix(parts[0], ":")
				if val, err := strconv.ParseUint(parts[1], 10, 64); err == nil {
					memKV[key] = val * 1024 // /proc/meminfo values are in KiB
				}
			}
		}
		if total, ok := memKV["MemTotal"]; ok && total > 0 {
			avail, hasAvail := memKV["MemAvailable"]
			if !hasAvail {
				avail = memKV["MemFree"] + memKV["Buffers"] + memKV["Cached"]
			}
			if avail > total {
				avail = total
			}
			used := total - avail
			out.MemTotalBytes = total
			out.MemUsedBytes = used
			out.MemPercent = (float64(used) / float64(total)) * 100
			out.Supported = true
		}
	}

	// 4. Uptime (/proc/uptime)
	if upFields := strings.Fields(sections["UPTIME"]); len(upFields) >= 1 {
		if secs, err := strconv.ParseFloat(upFields[0], 64); err == nil && secs >= 0 {
			out.UptimeSeconds = uint64(secs)
		}
	}

	// 5. Root Disk (df -Pk /)
	if diskFields := strings.Fields(sections["DISK"]); len(diskFields) >= 5 {
		totalKB, errT := strconv.ParseUint(diskFields[1], 10, 64)
		usedKB, errU := strconv.ParseUint(diskFields[2], 10, 64)
		if errT == nil && errU == nil && totalKB > 0 {
			out.DiskTotalBytes = totalKB * 1024
			out.DiskUsedBytes = usedKB * 1024
			out.DiskPercent = (float64(usedKB) / float64(totalKB)) * 100
			out.Supported = true
		}
	}

	// 6. Network cumulative RX/TX bytes
	if netFields := strings.Fields(sections["NET"]); len(netFields) >= 2 {
		rx, errRx := strconv.ParseUint(netFields[0], 10, 64)
		tx, errTx := strconv.ParseUint(netFields[1], 10, 64)
		if errRx == nil && errTx == nil {
			out.rawNetRx = rx
			out.rawNetTx = tx
			out.hasRawNet = true
			out.NetSupported = true
		}
	}

	return out
}

func applyNetDelta(sample *HostTelemetry, prevRx, prevTx uint64, prevAt time.Time) (uint64, uint64, time.Time) {
	if !sample.hasRawNet {
		return prevRx, prevTx, prevAt
	}
	now := sample.CollectedAt
	if now.IsZero() {
		now = time.Now().UTC()
	}
	if !prevAt.IsZero() {
		dt := now.Sub(prevAt).Seconds()
		if dt >= 0.5 && dt <= 60 && sample.rawNetRx >= prevRx && sample.rawNetTx >= prevTx {
			sample.NetRxBytesPerSec = float64(sample.rawNetRx-prevRx) / dt
			sample.NetTxBytesPerSec = float64(sample.rawNetTx-prevTx) / dt
		}
	}
	sample.NetSupported = true
	return sample.rawNetRx, sample.rawNetTx, now
}
