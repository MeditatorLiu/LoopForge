-- Run before and after 055/056 on the verified 054 baseline. SELECT only.
-- Schema and template signatures do not establish migration history.
WITH
objects AS (
    SELECT table_name, JSON_ARRAY('table', table_name, table_type, engine, table_collation,
                                  row_format, create_options, table_comment) AS attributes
    FROM information_schema.tables WHERE BINARY table_schema = BINARY DATABASE()
    UNION ALL
    SELECT table_name, JSON_ARRAY('column', table_name, column_name, column_type, is_nullable,
                                  column_default, character_set_name, collation_name, extra,
                                  generation_expression, column_comment, srs_id)
    FROM information_schema.columns WHERE BINARY table_schema = BINARY DATABASE()
    UNION ALL
    SELECT table_name, JSON_ARRAY('index', table_name, index_name, non_unique, seq_in_index,
                                  column_name, collation, sub_part, index_type, is_visible,
                                  expression, index_comment)
    FROM information_schema.statistics WHERE BINARY table_schema = BINARY DATABASE()
    UNION ALL
    SELECT table_name, JSON_ARRAY('constraint', table_name, constraint_name, constraint_type, enforced)
    FROM information_schema.table_constraints WHERE BINARY table_schema = BINARY DATABASE()
),
object_hashes AS (
    SELECT BINARY table_name AS name, SHA2(CONVERT(attributes USING utf8mb4), 256) AS digest
    FROM objects
),
table_bundles AS (
    SELECT name, COUNT(*) AS n, GROUP_CONCAT(digest ORDER BY BINARY digest SEPARATOR '') AS hashes
    FROM object_hashes GROUP BY name
),
actual AS (
    SELECT name, CASE WHEN OCTET_LENGTH(hashes) = n * 64 THEN SHA2(hashes, 256) END AS digest
    FROM table_bundles
),
upstream_bundle AS (
    SELECT COUNT(*) AS n, GROUP_CONCAT(digest ORDER BY name SEPARATOR '') AS hashes
    FROM actual WHERE LOWER(LEFT(CONVERT(name USING utf8mb4), 10)) <> 'doc_report'
),
upstream AS (
    SELECT CASE WHEN OCTET_LENGTH(hashes) = n * 64 THEN SHA2(hashes, 256) END AS digest
    FROM upstream_bundle
),
reports AS (
    SELECT name, digest FROM actual WHERE LOWER(LEFT(CONVERT(name USING utf8mb4), 10)) = 'doc_report'
),
report_column_order AS (
    SELECT BINARY table_name AS name, GROUP_CONCAT(column_name ORDER BY ordinal_position) AS column_names
    FROM information_schema.columns
    WHERE BINARY table_schema = BINARY DATABASE() AND LEFT(LOWER(table_name), 10) = 'doc_report'
    GROUP BY BINARY table_name
),
expected (name, digest, column_names) AS (
    SELECT 'doc_report_blobs', '1ae761ae5bcf7999b711f41cc95b5ee3e286e815651bdcea27958af1dc14fc9a',
        'hash,content,size,created_at'
    UNION ALL SELECT 'doc_report_citations', 'a850c77188a9b7ca64e566c94e5ff48f8311faf7a75bf75e295d8de65071726c',
        'report_id,section_id,marker,source,added_by,created_at'
    UNION ALL SELECT 'doc_report_comments', 'd74c50c80b4aea262cba34f75ae132bd33a9f67277b9e4df37b6712823d16054',
        'id,report_id,project_id,review_id,revision_id,parent_id,section_id,quote,body,author_id,status,row_version,resolved_by,resolved_at,created_at,source'
    UNION ALL SELECT 'doc_report_events', 'e31ba02cc9356c1fdf3c028b58e32a7fe507efa1fcdb61fd6cd2c75fa6785ff5',
        'id,project_id,report_id,actor_id,action,from_state,to_state,subject_id,payload_json,created_at'
    UNION ALL SELECT 'doc_report_idempotency', '93da82af17c3aca984fef8eef773c8bfc071a9a8359192d9ae0d4c2a38b11191',
        'actor_id,idem_key,scope_key,request_hash,status_code,response_json,created_at'
    UNION ALL SELECT 'doc_report_knowledge_bindings', '0bd8de4583b1f3efa0d89b5b301422040397ff4fffa06d5bb964035f6a032371',
        'id,project_id,report_id,connector_id,owner_user_id,row_version,mode,sources,sharing,status,approved_by,approved_at,created_at'
    UNION ALL SELECT 'doc_report_learnings', '906be2cf27a5f1d2da464f381fc6f76b2878ab3ceec3e1e00c630ba9c6a40b86',
        'id,project_id,report_id,origin_run_id,kind,title,description,body,rationale,evidence_refs,retire_hint,status,scope,scope_report_id,audience,version,supersedes_id,catalog_skill_id,reviewed_by,reviewed_at,review_note,row_version,created_at'
    UNION ALL SELECT 'doc_report_materials', 'e12c1fe3b43508947be7e677cb61223c6f46b330eeebfb9dc81ee7f47892ddd6',
        'id,project_id,report_id,name,mime,size,sha256,content,text_content,text_status,uploaded_by,created_at,deleted_at,deleted_by,purged_at'
    UNION ALL SELECT 'doc_report_participants', '6913e8b391aa7cb7246464313c053aad34b0b67e2ea6e0a891ceb1063f7e7b2c',
        'report_id,user_id,role,added_by,added_at'
    UNION ALL SELECT 'doc_report_releases', '74fe21f96c19071df097fbd49e26e4589aeca045d85e36d1114fbcfdc9aab73c',
        'id,report_id,project_id,title,writers,reviewers,major,minor,label,bump,source_revision_id,content_hash,released_by,note,released_over_return,open_comments_at_release,created_at'
    UNION ALL SELECT 'doc_report_reviews', 'b50bcba3b23c690e6e45a428edbefed3bef783e8e9f28c60982d88360666c7fb',
        'id,report_id,round,revision_id,state,submitted_by,reviewer_id,opened_at,edit_revision_id,summary,claimed_at,decided_at'
    UNION ALL SELECT 'doc_report_revisions', 'bfa6dd1fb1c4e67fe89e7b438047d4841d332c097769b7068019c27737e26a66',
        'id,report_id,project_id,seq,label,kind,content_hash,parent_revision_id,review_id,author_id,note,created_at,title'
    UNION ALL SELECT 'doc_report_roles', '9425fc49dd094dcf8e3f9bcba9c671e010efde45a5e66f733c4f40f67d8c34b9',
        'project_id,user_id,role,granted_by,granted_at'
    UNION ALL SELECT 'doc_report_rsi_runs', '10aab4859474b8c2d7138793d613ef5d8ca989df689ef74fa8613edf4af1a176',
        'id,project_id,report_id,release_id,release_label,attempt,status,triggered_by,model,evidence,tokens_in,tokens_out,error,expires_at,created_at,finished_at'
    UNION ALL SELECT 'doc_report_sections', 'c9a8f0465e775220c7229890d20e0af54cd79ff03c83df928ffc42e2b8050da5',
        'report_id,section_id,position,heading,body,version,last_edit_source,updated_by,updated_at'
    UNION ALL SELECT 'doc_report_spaces', '443ac75c79fb9891a433db825dd8a95b02e23c67fc9f1dceac46dcb1680935b8',
        'project_id,enabled,settings_json,row_version,created_by,created_at,updated_by,updated_at'
    UNION ALL SELECT 'doc_report_suggestions', '9d37fb001e77e551e0ed3edcb6a5e259f62363aa4394f5fc4a9918dfee150279',
        'id,report_id,project_id,kind,mode,section_id,base_section_version,revision_ref,requested_by,instruction,model,status,prompt_hash,output,evidence,citation_writeback_pending,reads,material_ids,final_text,edit_ratio,dismiss_reason,tokens_in,tokens_out,error,expires_at,created_at,decided_at,learning_ids'
    UNION ALL SELECT 'doc_reports', 'beab71c40c2ea08a8899d85927ab74b9ae41b16d727e88c73a45572e3c8ff03a',
        'id,project_id,title,state,state_version,structure_version,last_revision_seq,latest_revision_id,created_by,created_at,updated_at,release_major,release_minor,latest_release_id,seeded_from_release_id,archived_from_state'
),
amendments(name,digest,column_names) AS (
SELECT 'doc_report_context_snapshots','098048d31d04138656363788e80fb574fabff00d9d416b4fa011291be05102f3','id,report_id,project_id,seq,manifest_json,sha256,bytes,created_by,reason,created_at'
    UNION ALL SELECT 'doc_report_materials','63394f2055f968c03ac733184c3e4f159e422a26b4135a0d8bd9a0f1d69e9a1b','id,project_id,report_id,name,mime,size,sha256,content,text_content,text_status,uploaded_by,created_at,deleted_at,deleted_by,purged_at,purpose'
    UNION ALL SELECT 'doc_report_pipelines','10319fec016467829f2be958175434b00cce5d44de36e4aaff707ad1c50eaef5','report_id,project_id,issue_id,issue_number,run_id,initiator_id,responsible_id,status,row_version,sign_event_id,last_artifact_id,last_artifact_sha,context_snapshot_id,brief_json,definition_json,definition_sha256,origin,created_at,updated_at'
    UNION ALL SELECT 'doc_report_releases','c3c499b9cf0528a931654d30bd30d50f3bd60eb09993189a4fcdde7e9715b911','id,report_id,project_id,title,writers,reviewers,major,minor,label,bump,source_revision_id,content_hash,released_by,note,released_over_return,open_comments_at_release,created_at,pipeline_run_id,signoff_note'
    UNION ALL SELECT 'doc_report_revisions','45bbf9809cf736594fead527bb73a4b7cfb223d0b70bb7abbbc117198d0dbf48','id,report_id,project_id,seq,label,kind,content_hash,parent_revision_id,review_id,author_id,note,created_at,title,provenance_json'
),
after_expected AS (SELECT * FROM expected WHERE name NOT IN (SELECT name FROM amendments) UNION ALL SELECT * FROM amendments),
before_shape AS (
    SELECT (SELECT COUNT(*) FROM reports) = (SELECT COUNT(*) FROM expected) AND NOT EXISTS (
       SELECT 1 FROM expected e LEFT JOIN reports r ON BINARY e.name=r.name
       LEFT JOIN report_column_order o ON BINARY e.name=o.name
       WHERE NOT (r.digest <=> e.digest) OR NOT (BINARY o.column_names <=> BINARY e.column_names)
    ) AS matched
),
after_shape AS (
    SELECT (SELECT COUNT(*) FROM reports) = (SELECT COUNT(*) FROM after_expected) AND NOT EXISTS (
       SELECT 1 FROM after_expected e LEFT JOIN reports r ON BINARY e.name=r.name
       LEFT JOIN report_column_order o ON BINARY e.name=o.name
       WHERE NOT (r.digest <=> e.digest) OR NOT (BINARY o.column_names <=> BINARY e.column_names)
    ) AS matched
),
-- 同时核对外层模板标题与完整 JSON（含所有中文节点、提示词）。标题按 UTF-8 字节核对。
template_row AS (SELECT COUNT(*) AS n, MAX(HEX(CONVERT(name USING utf8mb4))) AS title_hex,MAX(SHA2(CAST(payload AS CHAR CHARACTER SET utf8mb4),256)) AS template_sha FROM generic_templates WHERE id='report-ai-first'),
db_defaults AS (
    SELECT default_character_set_name AS db_charset, default_collation_name AS db_collation
    FROM information_schema.schemata WHERE BINARY schema_name = BINARY DATABASE()
),
account AS (
    SELECT SUBSTRING_INDEX(CURRENT_USER(), '@', -1) AS host
),
grantee_name AS (
    SELECT CONCAT(QUOTE(LEFT(CURRENT_USER(), CHAR_LENGTH(CURRENT_USER()) - CHAR_LENGTH(host) - 1)),
                  '@', QUOTE(host)) AS grantee FROM account
),
visibility AS (
    -- information_schema hides objects from table-only accounts. Fail closed
    -- unless a direct grant covers this database (including partial-revoke rules).
    SELECT EXISTS (SELECT 1 FROM information_schema.schema_privileges p, grantee_name g
                   WHERE BINARY p.grantee = BINARY g.grantee AND privilege_type = 'SELECT'
                     AND BINARY p.table_schema = BINARY DATABASE()
                     AND (@@GLOBAL.partial_revokes = 1 OR BINARY DATABASE() LIKE BINARY p.table_schema))
        OR (@@GLOBAL.partial_revokes = 0 AND EXISTS (
            SELECT 1 FROM information_schema.user_privileges p, grantee_name g
            WHERE BINARY p.grantee = BINARY g.grantee AND privilege_type = 'SELECT'
        )) AS can_see_schema
)
SELECT /*+ SET_VAR(group_concat_max_len=1048576) */ DATABASE() AS db_name,
 CASE WHEN VERSION() NOT LIKE '8.0.%' OR NOT can_see_schema THEN 'STOP_CHECK_SERVER_OR_VISIBILITY'
      WHEN NOT (db_charset <=> 'utf8mb4') OR NOT (db_collation <=> 'utf8mb4_unicode_ci') THEN 'STOP_CHECK_DB_DEFAULTS'
      WHEN NOT (upstream.digest <=> '9a1c57207979d14b051575ff2b6b19222a6df763960f689484af5c4ee64fc378') THEN 'STOP_CHECK_UPSTREAM'
      WHEN before_shape.matched AND n=0 THEN 'READY_FOR_055_056'
      WHEN after_shape.matched AND n=1 AND title_hex='414920E68AA5E5918AE6B581E7A88B' AND template_sha='b6f1740c76f062c698379500e47efd06c86be1178d549aebc6da2c0ec159c709' THEN 'PIPELINE_SCHEMA_AND_TEMPLATE_MATCH'
      ELSE 'STOP_CHECK_PARTIAL_OR_CUSTOM' END AS verdict,
 upstream.digest AS upstream_sha256,
 (SELECT SHA2(GROUP_CONCAT(digest ORDER BY name SEPARATOR ''),256) FROM reports) AS report_structure_sha256,
 template_sha
 FROM upstream,before_shape,after_shape,template_row,db_defaults,visibility;
