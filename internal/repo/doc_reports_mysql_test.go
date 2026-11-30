package repo

import (
	"os"
	"reflect"
	"strings"
	"testing"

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
	for _, file := range []string{"050_doc_reports.sql", "051_doc_report_review.sql", "052_doc_report_revision_title.sql", "053_doc_report_ai.sql", "054_doc_report_rsi.sql"} {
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
