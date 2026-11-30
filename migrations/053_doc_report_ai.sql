ALTER TABLE doc_report_comments ADD source VARCHAR(24) NOT NULL DEFAULT 'human';
CREATE TABLE doc_report_knowledge_bindings (
 id VARCHAR(64) PRIMARY KEY, project_id VARCHAR(64), report_id VARCHAR(64) NOT NULL DEFAULT '', connector_id VARCHAR(64), owner_user_id BIGINT,
 row_version BIGINT NOT NULL, mode VARCHAR(16), sources TEXT, sharing VARCHAR(16), status VARCHAR(24), approved_by BIGINT, approved_at DATETIME(3), created_at DATETIME(3),
 UNIQUE KEY uk_dr_binding(project_id,report_id,connector_id,owner_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE doc_report_suggestions (
 id VARCHAR(64) PRIMARY KEY, report_id VARCHAR(64), project_id VARCHAR(64), kind VARCHAR(16), mode VARCHAR(16), section_id VARCHAR(64), base_section_version BIGINT,
 revision_ref VARCHAR(64), requested_by BIGINT, instruction TEXT, model VARCHAR(128), status VARCHAR(24), prompt_hash VARCHAR(64), output MEDIUMTEXT, evidence MEDIUMTEXT,
 citation_writeback_pending BOOLEAN, `reads` MEDIUMTEXT, material_ids TEXT, final_text MEDIUMTEXT, edit_ratio DOUBLE, dismiss_reason TEXT, tokens_in BIGINT, tokens_out BIGINT, error VARCHAR(128),
 expires_at DATETIME(3), created_at DATETIME(3), decided_at DATETIME(3), KEY idx_dr_suggestion_report(report_id,created_at), KEY idx_dr_suggestion_project(project_id,created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE doc_report_citations (
 report_id VARCHAR(64), section_id VARCHAR(64), marker VARCHAR(100), source TEXT, added_by BIGINT, created_at DATETIME(3), PRIMARY KEY(report_id,section_id,marker)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
