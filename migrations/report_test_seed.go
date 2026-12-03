// Package migrations exposes the catalog seed to the isolated OpenTest store.
package migrations

import _ "embed"

//go:embed 056_report_ai_first_template.sql
var ReportTemplateSQL string
