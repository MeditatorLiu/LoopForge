package docreport

import "agentflow/internal/domain"

// Actions lists only operations implemented by the current workspace.
func Actions(c domain.DocReportCaps, enabled, archived bool, state string) []string {
	actions := []string{}
	if !c.Member || archived || c.BreakGlass {
		return actions
	}
	if state == "" {
		if c.Admin && c.Interactive {
			actions = append(actions, "configure")
			if enabled {
				actions = append(actions, "roles")
			}
		}
		if enabled && (c.Admin || c.Writer) {
			actions = append(actions, "create")
		}
		return actions
	}
	if !enabled || state == "archived" {
		return actions
	}
	if c.Admin || c.AssignedWriter {
		actions = append(actions, "rename")
	}
	if c.Admin && c.Interactive {
		actions = append(actions, "assign")
	}
	if state == "drafting" && c.AssignedWriter {
		actions = append(actions, "edit")
		if c.Interactive {
			actions = append(actions, "submit")
		}
	}
	return actions
}
