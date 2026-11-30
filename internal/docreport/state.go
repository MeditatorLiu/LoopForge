package docreport

// NextState describes the lifecycle graph. Per-action permissions and data
// preconditions must also hold before a transition can be committed.
func NextState(state, action, archivedFrom string) (string, bool) {
	switch action {
	case "submit":
		return "in_review", state == "drafting"
	case "withdraw":
		return "drafting", state == "in_review"
	case "claim", "unclaim":
		return "in_review", state == "in_review"
	case "complete_review":
		return "reviewed", state == "in_review"
	case "return":
		return "returned", state == "in_review"
	case "revise":
		return "drafting", state == "reviewed" || state == "returned"
	case "release":
		return "released", state == "reviewed" || state == "returned"
	case "start_draft":
		return "drafting", state == "released"
	case "archive":
		return "archived", state == "drafting" || state == "in_review" || state == "reviewed" || state == "returned" || state == "released"
	case "unarchive":
		return archivedFrom, state == "archived" && archivedFrom != "" && archivedFrom != "archived"
	}
	return "", false
}
