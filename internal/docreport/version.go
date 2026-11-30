package docreport

import (
	"fmt"
	"regexp"
)

var versionRef = regexp.MustCompile(`^(draft|rev-[1-9][0-9]*|v[1-9][0-9]*(\.(0|[1-9][0-9]*))?|(rev_|rel_)[a-zA-Z0-9_-]+)$`)

func ValidVersionRef(ref string) bool { return versionRef.MatchString(ref) }
func NextReleaseVersion(major, minor int, bump string) (int, int, bool) {
	if bump != "" && bump != "major" && bump != "minor" {
		return 0, 0, false
	}
	if major == 0 || bump != "minor" {
		return major + 1, 0, true
	}
	return major, minor + 1, true
}
func FormatReleaseLabel(major, minor int) string {
	if minor == 0 {
		return fmt.Sprintf("v%d", major)
	}
	return fmt.Sprintf("v%d.%d", major, minor)
}
