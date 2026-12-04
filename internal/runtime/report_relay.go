//go:build relay_test_adapter

package runtime

import (
	"agentflow/internal/domain"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

type relayProvider struct{ baseProvider }

func init() { providers["relay-test"] = relayProvider{baseProvider{kind: "relay-test"}} }
func (relayProvider) RunWorkspace(ctx context.Context, workspace, prompt string, options InvocationOptions, sink EventSink) (string, error) {
	if options.ReportInvocation == nil || options.GateResultPath == "" {
		return "", errors.New("executor_unavailable")
	}
	return options.ReportInvocation(ctx, workspace, prompt, sink)
}

// WriteRelayOutput stages UTF-8 content and atomically replaces a regular
// file. The caller supplies a path from the frozen contract or engine gate.
func WriteRelayOutput(workspace, rel, body string) error {
	if !domain.SafeWorkspaceRelPath(rel) || !(strings.HasPrefix(rel, "report/") || strings.HasPrefix(rel, ".agentflow/gate-results/")) {
		return errors.New("invalid relay output")
	}
	base, err := os.OpenRoot(workspace)
	if err != nil {
		return err
	}
	defer base.Close()
	path := "."
	for _, part := range strings.Split(filepath.Dir(rel), "/") {
		path = filepath.Join(path, part)
		if err := base.Mkdir(path, 0700); err != nil && !os.IsExist(err) {
			return err
		}
		st, err := base.Lstat(path)
		if err != nil {
			return err
		}
		if !st.IsDir() {
			return fmt.Errorf("invalid relay directory %s", part)
		}
	}
	if st, err := base.Lstat(rel); err == nil && !st.Mode().IsRegular() {
		return errors.New("invalid relay destination")
	} else if err != nil && !os.IsNotExist(err) {
		return err
	}
	tmp, err := stageArchivedArtifact(base, path, func(w io.Writer) error { _, err := io.WriteString(w, body); return err })
	if err != nil {
		return err
	}
	defer base.Remove(tmp)
	return base.Rename(tmp, rel)
}
