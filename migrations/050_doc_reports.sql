-- Project report spaces, drafting and immutable submissions (M1).
CREATE TABLE IF NOT EXISTS doc_report_spaces (
 project_id VARCHAR(64) PRIMARY KEY, enabled BOOLEAN, settings_json TEXT, row_version BIGINT,
 created_by BIGINT, created_at DATETIME(3), updated_by BIGINT, updated_at DATETIME(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS doc_report_roles (
 project_id VARCHAR(64), user_id BIGINT, role VARCHAR(16), granted_by BIGINT, granted_at DATETIME(3),
 PRIMARY KEY(project_id,user_id,role), KEY idx_doc_report_roles_project(project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS doc_reports (
 id VARCHAR(64) PRIMARY KEY, project_id VARCHAR(64), title VARCHAR(300), state VARCHAR(24),
 state_version BIGINT, structure_version BIGINT, last_revision_seq BIGINT,
 latest_revision_id VARCHAR(64) NOT NULL DEFAULT '', created_by BIGINT, created_at DATETIME(3), updated_at DATETIME(3),
 KEY idx_doc_reports_project_state(project_id,state), KEY idx_doc_reports_project_updated(project_id,updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS doc_report_participants (
 report_id VARCHAR(64), user_id BIGINT, role VARCHAR(16), added_by BIGINT, added_at DATETIME(3),
 PRIMARY KEY(report_id,user_id,role), KEY idx_doc_report_participants_user(user_id,role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS doc_report_sections (
 report_id VARCHAR(64), section_id VARCHAR(64), position BIGINT, heading VARCHAR(300), body MEDIUMTEXT,
 version BIGINT, last_edit_source VARCHAR(24), updated_by BIGINT, updated_at DATETIME(3),
 PRIMARY KEY(report_id,section_id), KEY idx_doc_report_sections_pos(report_id,position)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS doc_report_events (
 id BIGINT AUTO_INCREMENT PRIMARY KEY, project_id VARCHAR(64), report_id VARCHAR(64) NOT NULL DEFAULT '',
 actor_id BIGINT, action VARCHAR(48), from_state VARCHAR(24), to_state VARCHAR(24), subject_id VARCHAR(64) NOT NULL DEFAULT '',
 payload_json MEDIUMTEXT, created_at DATETIME(3), KEY idx_doc_report_events_project(project_id,id), KEY idx_doc_report_events_report(report_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS doc_report_blobs (
 hash CHAR(64) PRIMARY KEY, content LONGTEXT, size BIGINT, created_at DATETIME(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS doc_report_revisions (
 id VARCHAR(64) PRIMARY KEY, report_id VARCHAR(64), project_id VARCHAR(64), seq BIGINT, label VARCHAR(32), kind VARCHAR(24),
 content_hash CHAR(64), parent_revision_id VARCHAR(64) NOT NULL DEFAULT '', review_id VARCHAR(64) NOT NULL DEFAULT '',
 author_id BIGINT, note TEXT, created_at DATETIME(3),
 UNIQUE KEY uk_doc_report_revisions_seq(report_id,seq), KEY idx_doc_report_revisions_report_created(report_id,created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS doc_report_reviews (
 id VARCHAR(64) PRIMARY KEY, report_id VARCHAR(64), round BIGINT, revision_id VARCHAR(64), state VARCHAR(24),
 submitted_by BIGINT, reviewer_id BIGINT, opened_at DATETIME(3),
 UNIQUE KEY uk_doc_report_reviews_round(report_id,round), KEY idx_doc_report_reviews_state(report_id,state)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS doc_report_idempotency (
 actor_id BIGINT, idem_key VARCHAR(80), scope_key VARCHAR(128), request_hash CHAR(64),
 status_code BIGINT, response_json MEDIUMTEXT, created_at DATETIME(3), PRIMARY KEY(actor_id,idem_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
