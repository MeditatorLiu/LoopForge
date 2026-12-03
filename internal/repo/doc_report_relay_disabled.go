//go:build !relay_test_adapter

package repo

func reportRelayEnabled(projectID string) bool { return false }

type relayStore struct{}

func newRelayStore(d *deps) relayStore           { return relayStore{} }
func reportRelaySandbox(projectID string) string { return "" }
