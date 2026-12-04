-- 在启动匹配版本的应用前执行一次。保留既有正式版本。
CREATE TABLE doc_report_pipelines (
 report_id VARCHAR(64) PRIMARY KEY, project_id VARCHAR(64) NOT NULL,
 issue_id VARCHAR(64) NOT NULL, issue_number BIGINT, run_id VARCHAR(64) NOT NULL DEFAULT '',
 initiator_id BIGINT, responsible_id BIGINT, status VARCHAR(32) NOT NULL, row_version BIGINT,
 sign_event_id BIGINT, last_artifact_id VARCHAR(64), last_artifact_sha CHAR(64),
 context_snapshot_id VARCHAR(64) NOT NULL, brief_json TEXT, definition_json MEDIUMTEXT,
 definition_sha256 CHAR(64), origin TEXT, created_at DATETIME(3), updated_at DATETIME(3),
 UNIQUE KEY uk_report_pipeline_issue(issue_id),
 KEY idx_report_pipeline_project(project_id), KEY idx_report_pipeline_run(run_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE doc_report_context_snapshots (
 id VARCHAR(64) PRIMARY KEY, report_id VARCHAR(64) NOT NULL, project_id VARCHAR(64) NOT NULL,
 seq BIGINT NOT NULL, manifest_json MEDIUMTEXT, sha256 CHAR(64) NOT NULL, bytes BIGINT,
 created_by BIGINT, reason TEXT, created_at DATETIME(3),
 UNIQUE KEY uk_report_context_seq(report_id,seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE doc_report_revisions ADD COLUMN provenance_json TEXT;
ALTER TABLE doc_report_releases ADD COLUMN pipeline_run_id VARCHAR(64), ADD COLUMN signoff_note TEXT;
ALTER TABLE doc_report_materials ADD COLUMN purpose VARCHAR(24);
