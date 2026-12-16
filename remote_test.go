package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net"
	"slices"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

func TestHostKeyCheckedBeforePassword(t *testing.T) {
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	key, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	fp := ssh.FingerprintSHA256(key.PublicKey())
	for _, tc := range []struct {
		name     string
		probe    bool
		pin      string
		wantAuth bool
	}{
		{"read key", true, "", false},
		{"changed again", false, "stale", false},
		{"verified", false, fp, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
			if err != nil {
				t.Fatal(err)
			}
			defer listener.Close()
			deadline := time.Now().Add(5 * time.Second)
			listener.SetDeadline(deadline)
			auth := make(chan bool, 1)
			go func() {
				called := false
				defer func() { auth <- called }()
				cfg := &ssh.ServerConfig{PasswordCallback: func(ssh.ConnMetadata, []byte) (*ssh.Permissions, error) {
					called = true
					return nil, nil
				}}
				cfg.AddHostKey(key)
				conn, err := listener.Accept()
				if err != nil {
					return
				}
				defer conn.Close()
				conn.SetDeadline(deadline)
				ssh.NewServerConn(conn, cfg)
			}()
			in := input{Host: "127.0.0.1", Port: listener.Addr().(*net.TCPAddr).Port, Fingerprint: tc.pin, Password: "test-only"}
			client, got, err := connectRemote(in, tc.probe)
			if client != nil {
				client.Close()
			}
			if received := <-auth; received != tc.wantAuth {
				t.Fatalf("server received authentication = %v", received)
			}
			if tc.probe || tc.wantAuth {
				if err != nil || got != fp {
					t.Fatalf("fingerprint=%q, error=%v", got, err)
				}
			} else if err == nil || err.Error() != "SSH host key changed; verify the host" {
				t.Fatalf("expected a changed host key error, got %v", err)
			}
		})
	}
}

func TestRebindIsExplicitAndChecksPreviousBinding(t *testing.T) {
	original := Remote{ID: "east", Host: "203.0.113.10", Port: 22, Fingerprint: "old", Node: Node{UUID: "old-uuid", Lines: []int{1}}}
	state := State{Remotes: []Remote{original, {ID: "west", Host: "203.0.113.30"}},
		Subs: []Subscription{{ID: "phone", Lines: []string{"east/1"}}}}
	binding := remoteBinding{Host: original.Host, Port: original.Port, Fingerprint: original.Fingerprint}
	in := input{ID: "east", Host: "203.0.113.20", Port: 22, Name: "East", Fingerprint: "new", Rebind: &binding}
	for _, tc := range []struct {
		path string
		edit func(*input)
	}{
		{"remote/target", nil}, {"remote/delete", nil},
		{"remote/save", func(i *input) { i.ID = "" }},
		{"remote/save", func(i *input) { i.ID = "unknown" }},
		{"remote/save", func(i *input) { i.Host = state.Remotes[1].Host }},
		{"remote/save", func(i *input) { i.Rebind = nil }},
		{"remote/save", func(i *input) { i.Rebind.Host = "203.0.113.9" }},
		{"remote/save", func(i *input) { i.Rebind.Port++ }},
		{"remote/save", func(i *input) { i.Rebind.Fingerprint = "stale" }},
		{"remote/save", func(i *input) { i.Fingerprint = "" }},
		{"remote/save", func(i *input) { i.Fingerprint = "old" }},
	} {
		req, previous := in, binding
		req.Rebind = &previous
		if tc.edit != nil {
			tc.edit(&req)
		}
		if _, _, err := state.remoteFor(tc.path, req); err == nil {
			t.Fatalf("accepted invalid %s request: %+v, previous %+v", tc.path, req, previous)
		}
	}
	i, updated, err := state.remoteFor("remote/save", in)
	if err != nil || i != 0 {
		t.Fatalf("valid rebind failed: %v", err)
	}
	updated.Host, updated.Fingerprint, updated.Node.UUID = in.Host, in.Fingerprint, "new-uuid"
	next := state.withRemote(i, updated, false)
	if next.Remotes[0].ID != original.ID || next.Subs[0].ID != "phone" || !slices.Equal(next.Subs[0].Lines, []string{"east/1"}) {
		t.Fatal("rebind broke the existing subscription")
	}
	if _, _, err := next.remoteFor("remote/save", in); err == nil {
		t.Fatal("accepted replay of previous binding")
	}
}

func TestRebindIdentity(t *testing.T) {
	original := Remote{ID: "east", Node: Node{UUID: "original"}}
	for _, tc := range []struct {
		raw    string
		rebind bool
		want   string
	}{
		{"", false, "error"}, {"", true, ""},
		{`{"UUID":"original"}`, false, "original"}, {`{"UUID":"original"}`, true, "original"},
		{`{"UUID":"other"}`, true, "error"}, {`{"UUID":"other","ReboundFor":"west"}`, true, "error"},
		{`{"UUID":"retry","ReboundFor":"east"}`, false, "error"},
		{"invalid", true, "error"}, {"{}", true, "error"},
	} {
		n, err := checkIdentity([]byte(tc.raw), original, tc.rebind)
		if (err != nil) != (tc.want == "error") || err == nil && n.UUID != tc.want {
			t.Fatalf("%+v: uuid=%q err=%v", tc, n.UUID, err)
		}
	}
	fresh := remoteIdentity{Node: Node{UUID: "retry"}, ReboundFor: original.ID}
	raw, _ := json.Marshal(fresh)
	if n, err := checkIdentity(raw, original, true); err != nil || n.UUID != fresh.UUID {
		t.Fatalf("failed to resume this node's deployment: %v", err)
	}
}

func TestRemoteIPChangePreservesSubscriptions(t *testing.T) {
	prev := Remote{
		ID: "east", Host: "203.0.113.10", Port: 22, Fingerprint: "original",
		Ports: [3]int{30443, 30444, 30445}, SNI: "example.org",
		Node: Node{Name: "East", UUID: "uuid", Lines: []int{0, 1, 2}, Network: &NetworkInfo{}},
	}
	sub := Subscription{ID: "phone", Lines: []string{"east/0", "east/1", "east/2"}}
	state := State{Remotes: []Remote{prev}, Subs: []Subscription{sub}}
	in := input{ID: prev.ID, Host: "203.0.113.15", Port: 2200, Fingerprint: prev.Fingerprint, Name: prev.Node.Name}
	index, remote, err := state.remoteFor("remote/save", in)
	if err != nil || index != 0 || remote.ID != prev.ID {
		t.Fatalf("failed to locate original node: %v", err)
	}
	if state.withRemote(index, remote, false).Remotes[0].Node.Network == nil {
		t.Fatal("unchanged endpoint lost its cached network information")
	}
	remote.Host, remote.Port = in.Host, in.Port
	next := state.withRemote(index, remote, false)
	if len(next.Remotes) != 1 || next.Remotes[0].Node.Network != nil || next.Remotes[0].ID != prev.ID {
		t.Fatal("IP change created a node or retained stale network information")
	}
	if state.Remotes[0].Host != prev.Host || state.Remotes[0].Node.Network == nil {
		t.Fatal("state mutated before save")
	}
	if len(next.Subs) != 1 || next.Subs[0].ID != sub.ID || !slices.Equal(next.Subs[0].Lines, sub.Lines) {
		t.Fatal("subscription URL or line selection changed")
	}
	app := App{state: next}
	uris, err := base64.StdEncoding.DecodeString(app.subscription(next.Subs[0], false))
	if err != nil {
		t.Fatal(err)
	}
	for _, profile := range []string{string(uris), app.subscription(next.Subs[0], true)} {
		if strings.Contains(profile, prev.Host) || strings.Count(profile, in.Host) != 3 {
			t.Fatal("subscription does not use the new IP for all protocols")
		}
	}
}

func TestRemoteAddressGuards(t *testing.T) {
	state := State{Remotes: []Remote{
		{ID: "a", Host: "203.0.113.1", Port: 22, Fingerprint: "key", Node: Node{Name: "First"}},
		{ID: "b", Host: "203.0.113.2", Port: 22, Fingerprint: "other", Node: Node{Name: "Second"}},
	}}
	for _, tc := range []struct{ path, id, host, key, name string }{
		{"remote/save", "a", "203.0.113.2", "key", "First"},
		{"remote/save", "a", "203.0.113.3", "key", "Second"},
		{"remote/save", "a", "203.0.113.3", "replacement", "First"},
		{"remote/target", "a", "203.0.113.3", "replacement", "First"},
		{"remote/save", "missing", "203.0.113.3", "key", "First"},
		{"remote/delete", "a", "203.0.113.3", "key", ""},
	} {
		in := input{ID: tc.id, Host: tc.host, Port: 22, Fingerprint: tc.key, Name: tc.name}
		if _, _, err := state.remoteFor(tc.path, in); err == nil {
			t.Errorf("accepted invalid edit: %+v", tc)
		}
	}
}
