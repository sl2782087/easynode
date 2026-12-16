package main

import (
	"context"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"
)

//go:embed provision-node.sh
var nodeInstaller string

//go:embed install.sh
var panelInstaller string

type Remote struct {
	ID, Host, Fingerprint, SNI string
	Port                       int
	Ports                      [3]int
	Node                       Node
	Checked                    time.Time
}

type portCheck struct {
	host string
	at   time.Time
	ok   bool
}

// Probe the configured TCP listeners outside the state lock. For UDP-only nodes
// retain the timestamp of the last service check over SSH.
func (a *App) monitorRemotes() {
	for {
		a.Lock()
		remotes := slices.Clone(a.state.Remotes)
		a.Unlock()
		for _, r := range remotes {
			result := portCheck{host: r.Host, ok: true}
			for _, p := range r.Node.Lines {
				if p == 2 {
					continue
				}
				result.at = time.Now()
				conn, err := net.DialTimeout("tcp", net.JoinHostPort(r.Host, strconv.Itoa(r.Ports[p])), 3*time.Second)
				if err != nil {
					result.ok = false
					break
				}
				conn.Close()
			}
			if !result.at.IsZero() {
				a.Lock()
				if a.reachability == nil {
					a.reachability = make(map[string]portCheck)
				}
				a.reachability[r.ID] = result
				a.Unlock()
			}
		}
		time.Sleep(time.Minute)
	}
}

// A first connection stops at host-key verification, before SSH authentication.
func connectRemote(in input, probe bool) (*ssh.Client, string, error) {
	target := net.JoinHostPort(in.Host, strconv.Itoa(in.Port))
	conn, err := net.DialTimeout("tcp", target, 8*time.Second)
	if err != nil {
		return nil, "", fmt.Errorf("SSH connection to %s failed", target)
	}
	_ = conn.SetDeadline(time.Now().Add(15 * time.Second))
	var fingerprint string
	stop := errors.New("host key obtained")
	cfg := ssh.ClientConfig{User: "root", HostKeyAlgorithms: []string{ssh.KeyAlgoED25519, ssh.KeyAlgoECDSA256, ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256}, HostKeyCallback: func(_ string, _ net.Addr, k ssh.PublicKey) error {
		fingerprint = ssh.FingerprintSHA256(k)
		if probe {
			return stop
		}
		if fingerprint != in.Fingerprint {
			return errors.New("SSH host key mismatch")
		}
		return nil
	}}
	if !probe {
		cfg.Auth = []ssh.AuthMethod{ssh.Password(in.Password)}
	}
	c, ch, requests, err := ssh.NewClientConn(conn, target, &cfg)
	if err != nil {
		conn.Close()
		if probe && errors.Is(err, stop) {
			return nil, fingerprint, nil
		}
		if !probe && fingerprint != "" && fingerprint != in.Fingerprint {
			return nil, "", errors.New("SSH host key changed; verify the host")
		}
		return nil, "", errors.New("SSH handshake or password authentication failed")
	}
	_ = conn.SetDeadline(time.Now().Add(8 * time.Minute))
	return ssh.NewClient(c, ch, requests), fingerprint, nil
}

// Run a fixed operation. Sensitive parameters travel in the SSH stdin stream,
// never in the server's process arguments.
func remoteScript(c *ssh.Client, script string) ([]byte, error) {
	s, err := c.NewSession()
	if err != nil {
		return nil, err
	}
	defer s.Close()
	s.Stdin = strings.NewReader(script)
	output, err := s.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err = s.Start("bash -se"); err != nil {
		return nil, err
	}
	const limit = 8192
	raw, err := io.ReadAll(io.LimitReader(output, limit+1))
	if err != nil || len(raw) > limit {
		return nil, errors.New("Invalid remote response")
	}
	if err = s.Wait(); err != nil {
		var exit *ssh.ExitError
		if errors.As(err, &exit) && exit.ExitStatus() == 78 {
			return nil, errors.New("远程系统不符合安装要求，支持版本见 README / See README for supported versions, CPU architectures and systemd requirements")
		}
		return nil, fmt.Errorf("remote setup failed (%v); inspect /var/log/easynodedeck-node-install.log on the node", err)
	}
	return raw, nil
}

const identityScript = `set -eu
umask 077
test "$(id -u)" = 0
install -d -m 0700 /etc/easynodedeck-node
cd /etc/easynodedeck-node
exec 9>.lock
flock -w 30 9
if ! test -s identity.json; then
  echo 'SEED_BASE64' | base64 -d > identity.new
  mv identity.new identity.json
fi
cat identity.json
`

// Check an existing installation before running any package or service changes.
// An empty response means a blank host, not a damaged installation.
const inspectIdentity = `set -eu
dir=/etc/easynodedeck-node
if test -s "$dir/identity.json"; then
  cat "$dir/identity.json"
elif test -e "$dir/identity.json" || test -e "$dir/node.json" || test -e /etc/systemd/system/easynodedeck-node.service; then
  echo invalid
fi`

// A retry after an interrupted deployment can reuse the fresh identity created
// for this specific panel entry, without adopting another installation.
type remoteIdentity struct {
	Node
	ReboundFor string `json:",omitempty"`
}

func checkIdentity(raw []byte, original Remote, rebind bool) (Node, error) {
	if len(raw) == 0 {
		if rebind {
			return Node{}, nil // A verified replacement may initialize a blank server.
		}
		return Node{}, errors.New("The new IP does not have the original node identity")
	}
	var saved remoteIdentity
	if json.Unmarshal(raw, &saved) != nil || saved.UUID == "" {
		return Node{}, errors.New("Invalid saved node identity")
	}
	if original.ID != "" && saved.UUID != original.Node.UUID && !(rebind && saved.ReboundFor == original.ID) {
		return Node{}, errors.New("The new IP does not have the original node identity")
	}
	return saved.Node, nil
}

// Sent only when an administrator has verified a different host key. Compare
// the original binding before connecting so a stale editor cannot replace it.
type remoteBinding struct {
	Host, Fingerprint string
	Port              int
}

func (s State) remoteFor(path string, in input) (int, Remote, error) {
	if in.Rebind != nil && (path != "remote/save" || in.ID == "") {
		return -1, Remote{}, errors.New("Rebinding requires an existing node")
	}
	index := slices.IndexFunc(s.Remotes, func(r Remote) bool {
		if in.ID != "" {
			return r.ID == in.ID
		}
		return r.Host == in.Host
	})
	var remote Remote
	if index >= 0 {
		remote = s.Remotes[index]
		if path == "remote/delete" && (remote.Host != in.Host || remote.Port != in.Port) {
			return -1, Remote{}, errors.New("Remote node address changed; refresh the node list")
		}
		if in.Rebind != nil {
			previous := remoteBinding{Host: remote.Host, Port: remote.Port, Fingerprint: remote.Fingerprint}
			if *in.Rebind != previous || in.Fingerprint == "" || in.Fingerprint == remote.Fingerprint {
				return -1, Remote{}, errors.New("Remote node address changed; refresh the node list")
			}
		} else if remote.Fingerprint != in.Fingerprint {
			return -1, Remote{}, errors.New("Saved SSH host key does not match")
		}
	} else if in.ID != "" || path == "remote/delete" {
		return -1, Remote{}, errors.New("Unknown remote node")
	}
	for i, other := range s.Remotes {
		if i == index {
			continue
		}
		if other.Host == in.Host {
			return -1, Remote{}, errors.New("This IP address belongs to another node")
		}
		if path == "remote/save" && other.Node.Name == strings.TrimSpace(in.Name) {
			return -1, Remote{}, errors.New("Choose a unique remote node name")
		}
	}
	return index, remote, nil
}

func (a *App) manageRemote(path string, in input) (object, error) {
	ip, err := netip.ParseAddr(in.Host)
	if err != nil || !ip.Is4() || !ip.IsGlobalUnicast() || ip.IsPrivate() || in.Port < 1 || in.Port > 65535 || in.Host == a.host || in.Host == a.displayIP {
		return nil, errors.New("Enter a remote public IPv4 address and SSH port")
	}
	if path == "remote/key" {
		_, fp, err := connectRemote(in, true)
		return object{"fingerprint": fp}, err
	}
	if path != "remote/save" && path != "remote/delete" && path != "remote/target" {
		return nil, errors.New("Unknown remote operation")
	}
	if in.Password == "" || in.Fingerprint == "" {
		return nil, errors.New("SSH password and verified fingerprint are required")
	}
	if !a.remoteDeploy.TryLock() {
		return nil, errors.New("Another deployment is in progress")
	}
	defer a.remoteDeploy.Unlock()
	a.Lock()
	index, remote, err := a.state.remoteFor(path, in)
	a.Unlock()
	if err != nil {
		return nil, err
	}
	var lines []int
	if path == "remote/save" {
		if !validName(in.Name) || len(in.Lines) == 0 {
			return nil, errors.New("Choose a name and protocols")
		}
		for _, key := range in.Lines {
			p, err := strconv.Atoi(key)
			if err != nil || p < 0 || p >= len(protocols) || slices.Contains(lines, p) {
				return nil, errors.New("Invalid protocol")
			}
			lines = append(lines, p)
		}
		slices.Sort(lines)
		if remote.ID == "" {
			remote.Ports = [3]int{30443, 30444, 30445}
			remote.SNI = a.sni
		}
		if in.Reality != nil && slices.Contains(lines, 1) {
			settings, err := in.Reality.validate(lines, remote.Ports[0], in.Port)
			if err != nil {
				return nil, err
			}
			remote.SNI, remote.Ports[1] = settings.Target, settings.Port
		}
	}
	client, fp, err := connectRemote(in, false)
	if err != nil {
		return nil, err
	}
	defer client.Close()
	if path == "remote/target" {
		if in.Reality == nil {
			return nil, errors.New("Missing target")
		}
		if err := checkTarget(context.Background(), in.Reality.Target, client.DialContext); err != nil {
			return nil, err
		}
		return object{"ok": true}, nil
	}
	if path == "remote/delete" {
		_, err = remoteScript(client, `set -eu
test -s /etc/easynodedeck-node/identity.json
systemctl disable --now easynodedeck-node.service
if test -f /etc/systemd/system/easynodedeck-node-renew.timer; then systemctl disable --now easynodedeck-node-renew.timer; fi`)
		if err != nil {
			return nil, err
		}
	} else {
		rebind := in.Rebind != nil
		var n Node
		if index >= 0 {
			raw, err := remoteScript(client, inspectIdentity)
			if err != nil {
				return nil, err
			}
			if n, err = checkIdentity(raw, remote, rebind); err != nil {
				return nil, err
			}
		}
		mode := "--prepare-node"
		if slices.Contains(lines, 2) {
			mode = "--prepare-node-tls"
		}
		// Redirect package-manager output before it reaches the bounded SSH response.
		if _, err = remoteScript(client, "umask 077\nexec >>/var/log/easynodedeck-node-install.log 2>&1\nset -- "+mode+"\n"+panelInstaller); err != nil {
			return nil, err
		}
		if n.UUID == "" {
			seed, err := newNode()
			if err != nil {
				return nil, err
			}
			identity := remoteIdentity{Node: *seed}
			if rebind {
				identity.ReboundFor = remote.ID
			}
			b, _ := json.Marshal(identity)
			raw, err := remoteScript(client, strings.Replace(identityScript, "SEED_BASE64", base64.StdEncoding.EncodeToString(b), 1))
			if err != nil {
				return nil, err
			}
			if n, err = checkIdentity(raw, remote, rebind); err != nil {
				return nil, err
			}
		}
		if n.UUID == "" || n.SS == "" || n.Private == "" || n.Public == "" || n.HY == "" {
			return nil, errors.New("Invalid saved node identity")
		}
		n.Name = strings.TrimSpace(in.Name)
		n.Lines = lines
		if remote.ID == "" {
			remote.ID = random(12)
		}
		remote.Host, remote.Port, remote.Fingerprint, remote.Node = in.Host, in.Port, fp, n
		endpoint := App{ports: remote.Ports, sni: remote.SNI, cert: "/run/credentials/easynodedeck-node.service/cert.pem", key: "/run/credentials/easynodedeck-node.service/key.pem"}
		inbounds := []object{}
		for _, p := range lines {
			inbounds = append(inbounds, endpoint.inbound(&n, p))
		}
		config, _ := json.Marshal(object{"log": object{"level": "error"}, "inbounds": inbounds, "outbounds": []object{{"type": "direct", "tag": "direct"}}})
		// Host is validated as IPv4. The other two parameters contain only base64 and a boolean.
		arguments := fmt.Sprintf("LOW_PORT=%t\nNODE_HOST=%s\nWITH_TLS=%t\nNODE_CONFIG='%s'\n", slices.Contains(lines, 1) && remote.Ports[1] == 443, in.Host, slices.Contains(lines, 2), base64.StdEncoding.EncodeToString(config))
		if _, err = remoteScript(client, arguments+nodeInstaller); err != nil {
			return nil, err
		}
		remote.Checked = time.Now()
		remote.Node.Private = "" // Only the remote service needs its REALITY private key.
	}
	a.Lock()
	defer a.Unlock()
	return nil, a.save(a.state.withRemote(index, remote, path == "remote/delete"))
}

func (state State) withRemote(index int, remote Remote, remove bool) State {
	state.Remotes = slices.Clone(state.Remotes)
	remote.Node.Network = nil
	if remove {
		state.Remotes = slices.Delete(state.Remotes, index, index+1)
	} else if index >= 0 {
		prev := state.Remotes[index]
		if prev.Host == remote.Host && prev.SNI == remote.SNI && prev.Ports == remote.Ports && prev.Node.UUID == remote.Node.UUID && slices.Equal(prev.Node.Lines, remote.Node.Lines) {
			remote.Node.Network = prev.Node.Network
		}
		state.Remotes[index] = remote
	} else {
		state.Remotes = append(state.Remotes, remote)
	}
	state.Subs = slices.Clone(state.Subs)
	for i, sub := range state.Subs {
		state.Subs[i].Lines = slices.DeleteFunc(slices.Clone(sub.Lines), func(l string) bool { return !state.hasLine(l) })
	}
	return state
}
