-- Apply after 050, before starting the M2 binary on a manually migrated installation.
ALTER TABLE doc_reports ADD release_major BIGINT NOT NULL DEFAULT 0,
 ADD release_minor BIGINT NOT NULL DEFAULT 0, ADD latest_release_id VARCHAR(64) NOT NULL DEFAULT '',
 ADD seeded_from_release_id VARCHAR(64) NOT NULL DEFAULT '', ADD archived_from_state VARCHAR(24) NOT NULL DEFAULT '';
ALTER TABLE doc_report_reviews ADD edit_revision_id VARCHAR(64) NOT NULL DEFAULT '',
 ADD summary TEXT, ADD claimed_at DATETIME(3), ADD decided_at DATETIME(3);
CREATE TABLE doc_report_releases (
 id VARCHAR(64) PRIMARY KEY, report_id VARCHAR(64), project_id VARCHAR(64), title VARCHAR(300),
 writers TEXT, reviewers TEXT, major BIGINT, minor BIGINT, label VARCHAR(32), bump VARCHAR(16),
 source_revision_id VARCHAR(64), content_hash CHAR(64), released_by BIGINT, note TEXT,
 released_over_return BOOLEAN, open_comments_at_release BIGINT, created_at DATETIME(3),
 UNIQUE KEY uk_doc_report_releases_ver(report_id,major,minor), UNIQUE KEY uk_doc_report_releases_label(report_id,label),
 KEY idx_doc_report_releases_project(project_id,created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE doc_report_comments (
 id VARCHAR(64) PRIMARY KEY, report_id VARCHAR(64), project_id VARCHAR(64), review_id VARCHAR(64) NOT NULL DEFAULT '',
 revision_id VARCHAR(64) NOT NULL DEFAULT '', parent_id VARCHAR(64) NOT NULL DEFAULT '', section_id VARCHAR(64) NOT NULL DEFAULT '',
 quote VARCHAR(1000), body TEXT, author_id BIGINT, status VARCHAR(16), row_version BIGINT,
 resolved_by BIGINT, resolved_at DATETIME(3), created_at DATETIME(3), KEY idx_doc_report_comments_report_status(report_id,status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE doc_report_materials (
 id VARCHAR(64) PRIMARY KEY, project_id VARCHAR(64), report_id VARCHAR(64) NOT NULL DEFAULT '', name VARCHAR(255),
 mime VARCHAR(128), size BIGINT, sha256 CHAR(64), content MEDIUMBLOB, text_content MEDIUMTEXT, text_status VARCHAR(24),
 uploaded_by BIGINT, created_at DATETIME(3), deleted_at DATETIME(3), deleted_by BIGINT, purged_at DATETIME(3),
 KEY idx_doc_report_materials_scope(project_id,report_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
