package repo

import (
	"net"
	"os"
	"reflect"
	"strings"
	"testing"

	driver "github.com/go-sql-driver/mysql"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
)

// Supply a disposable, empty database. Never use the deployment DSN.
func TestDocReportMySQL(t *testing.T) {
	dsn := os.Getenv("DOC_REPORT_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("DOC_REPORT_TEST_MYSQL_DSN not set")
	}
	db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer sqlDB.Close()
	tables, err := db.Migrator().GetTables()
	if err != nil || len(tables) > 0 {
		t.Fatal("requires an empty test database", err)
	}
	applyDocReportMySQLSchema(t, db)
	ddl := func() map[string]string {
		out := map[string]string{}
		for _, model := range docReportModels() {
			name := model.(interface{ TableName() string }).TableName()
			var table, def string
			if err := db.Raw("SHOW CREATE TABLE "+name).Row().Scan(&table, &def); err != nil {
				t.Fatal(err)
			}
			out[table] = def
		}
		return out
	}
	before := ddl()
	if err = autoMigrateIncremental(db); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(before, ddl()) {
		t.Fatal("incremental migration altered report DDL")
	}
	store := newStore(db)
	docReportConcurrency(t, store)
	docReportQuotaAndClaims(t, store)
}

func applyDocReportMySQLSchema(t *testing.T, db *gorm.DB) {
	t.Helper()
	for _, file := range []string{"050_doc_reports.sql", "051_doc_report_review.sql", "052_doc_report_revision_title.sql", "053_doc_report_ai.sql", "054_doc_report_rsi.sql", "055_doc_report_ai_pipeline.sql"} {
		sql, err := os.ReadFile("../../migrations/" + file)
		if err != nil {
			t.Fatal(err)
		}
		for _, stmt := range strings.Split(string(sql), ";") {
			if strings.TrimSpace(stmt) != "" {
				if err = db.Exec(stmt).Error; err != nil {
					t.Fatal(err)
				}
			}
		}
	}
}

// Supply an isolated copy of the verified upstream schema before 050.
func TestDocReportPreflightMySQL(t *testing.T) {
	dsn := os.Getenv("DOC_REPORT_PREFLIGHT_MYSQL_DSN")
	if dsn == "" {
		t.Skip("requires an upstream fixture on local MySQL 8.0")
	}
	cfg, err := driver.ParseDSN(dsn)
	if err != nil {
		t.Fatal("invalid preflight fixture DSN")
	}
	host, _, err := net.SplitHostPort(cfg.Addr)
	if err != nil || cfg.Net != "tcp" || host != "127.0.0.1" || cfg.DBName != "docreport_fixture_preflight" {
		t.Fatal("requires the loopback docreport_fixture_preflight database")
	}
	db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	query, err := os.ReadFile("../../docs/ai-doc-platform/database-preflight.sql")
	if err != nil {
		t.Fatal(err)
	}
	verify := func(verdict, charset, collation, changedOrder string) {
		t.Helper()
		var result struct {
			Verdict, DBCharset, DBCollation, ColumnOrderDifferences string
		}
		if err := db.Raw(string(query)).Scan(&result).Error; err != nil {
			t.Fatal(err)
		}
		if result.Verdict != verdict || result.DBCharset != charset ||
			result.DBCollation != collation || result.ColumnOrderDifferences != changedOrder {
			t.Fatalf("preflight: got %+v; want %s, %s, %s, %q", result, verdict, charset, collation, changedOrder)
		}
	}
	exec := func(statement string) {
		t.Helper()
		if err := db.Exec(statement).Error; err != nil {
			t.Fatal(err)
		}
	}
	verify("UPSTREAM_READY", "utf8mb4", "utf8mb4_unicode_ci", "")
	exec("ALTER DATABASE docreport_fixture_preflight CHARACTER SET latin1 COLLATE latin1_swedish_ci")
	verify("STOP_CHECK_DB_DEFAULTS", "latin1", "latin1_swedish_ci", "")
	exec("ALTER DATABASE docreport_fixture_preflight CHARACTER SET utf8mb4 COLLATE utf8mb4_bin")
	verify("STOP_CHECK_DB_DEFAULTS", "utf8mb4", "utf8mb4_bin", "")
	exec("ALTER DATABASE docreport_fixture_preflight CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci")
	applyDocReportMySQLSchema(t, db)
	verify("REPORT_SCHEMA_COMPLETE", "utf8mb4", "utf8mb4_unicode_ci", "")
	exec("ALTER TABLE doc_reports MODIFY COLUMN release_major BIGINT NOT NULL DEFAULT 0 FIRST")
	verify("REVIEW_REPORT_COLUMN_ORDER", "utf8mb4", "utf8mb4_unicode_ci", "doc_reports")
}
