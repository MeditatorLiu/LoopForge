ALTER TABLE doc_report_suggestions ADD learning_ids TEXT;

CREATE TABLE doc_report_rsi_runs (
 id VARCHAR(64) PRIMARY KEY, project_id VARCHAR(64), report_id VARCHAR(64), release_id VARCHAR(64), release_label VARCHAR(32),
 attempt BIGINT, status VARCHAR(24), triggered_by BIGINT, model VARCHAR(128), evidence MEDIUMTEXT, tokens_in BIGINT, tokens_out BIGINT,
 error VARCHAR(64), expires_at DATETIME(3), created_at DATETIME(3), finished_at DATETIME(3),
 UNIQUE KEY uk_dr_rsi_attempt(report_id,release_id,attempt), KEY idx_dr_rsi_project(project_id,created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE doc_report_learnings (
 id VARCHAR(64) PRIMARY KEY, project_id VARCHAR(64), report_id VARCHAR(64), origin_run_id VARCHAR(64), kind VARCHAR(24),
 title VARCHAR(300), description TEXT, body MEDIUMTEXT, rationale TEXT, evidence_refs TEXT, retire_hint TEXT, status VARCHAR(24),
 scope VARCHAR(24), scope_report_id VARCHAR(64), audience VARCHAR(24), version BIGINT, supersedes_id VARCHAR(64), catalog_skill_id VARCHAR(64),
 reviewed_by BIGINT, reviewed_at DATETIME(3), review_note TEXT, row_version BIGINT, created_at DATETIME(3),
 KEY idx_dr_learning_project(project_id,status,scope), KEY idx_dr_learning_platform(status,scope)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
