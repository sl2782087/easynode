package main

import (
	"encoding/base64"
	"slices"
	"strings"
	"testing"
)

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
