-- MySQL 8.0.46. SELECT only. Run with the target database explicitly selected.
-- Reference: upstream 83e6af8 with its installation extensions, then SQL 050–054.
-- Row hashes include names. Ignore physical column order; keep index column order.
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
expected (name, digest) AS (
    SELECT 'doc_report_blobs', '1ae761ae5bcf7999b711f41cc95b5ee3e286e815651bdcea27958af1dc14fc9a'
    UNION ALL SELECT 'doc_report_citations', 'a850c77188a9b7ca64e566c94e5ff48f8311faf7a75bf75e295d8de65071726c'
    UNION ALL SELECT 'doc_report_comments', 'd74c50c80b4aea262cba34f75ae132bd33a9f67277b9e4df37b6712823d16054'
    UNION ALL SELECT 'doc_report_events', 'e31ba02cc9356c1fdf3c028b58e32a7fe507efa1fcdb61fd6cd2c75fa6785ff5'
    UNION ALL SELECT 'doc_report_idempotency', '93da82af17c3aca984fef8eef773c8bfc071a9a8359192d9ae0d4c2a38b11191'
    UNION ALL SELECT 'doc_report_knowledge_bindings', '0bd8de4583b1f3efa0d89b5b301422040397ff4fffa06d5bb964035f6a032371'
    UNION ALL SELECT 'doc_report_learnings', '906be2cf27a5f1d2da464f381fc6f76b2878ab3ceec3e1e00c630ba9c6a40b86'
    UNION ALL SELECT 'doc_report_materials', 'e12c1fe3b43508947be7e677cb61223c6f46b330eeebfb9dc81ee7f47892ddd6'
    UNION ALL SELECT 'doc_report_participants', '6913e8b391aa7cb7246464313c053aad34b0b67e2ea6e0a891ceb1063f7e7b2c'
    UNION ALL SELECT 'doc_report_releases', '74fe21f96c19071df097fbd49e26e4589aeca045d85e36d1114fbcfdc9aab73c'
    UNION ALL SELECT 'doc_report_reviews', 'b50bcba3b23c690e6e45a428edbefed3bef783e8e9f28c60982d88360666c7fb'
    UNION ALL SELECT 'doc_report_revisions', 'bfa6dd1fb1c4e67fe89e7b438047d4841d332c097769b7068019c27737e26a66'
    UNION ALL SELECT 'doc_report_roles', '9425fc49dd094dcf8e3f9bcba9c671e010efde45a5e66f733c4f40f67d8c34b9'
    UNION ALL SELECT 'doc_report_rsi_runs', '10aab4859474b8c2d7138793d613ef5d8ca989df689ef74fa8613edf4af1a176'
    UNION ALL SELECT 'doc_report_sections', 'c9a8f0465e775220c7229890d20e0af54cd79ff03c83df928ffc42e2b8050da5'
    UNION ALL SELECT 'doc_report_spaces', '443ac75c79fb9891a433db825dd8a95b02e23c67fc9f1dceac46dcb1680935b8'
    UNION ALL SELECT 'doc_report_suggestions', '9d37fb001e77e551e0ed3edcb6a5e259f62363aa4394f5fc4a9918dfee150279'
    UNION ALL SELECT 'doc_reports', 'beab71c40c2ea08a8899d85927ab74b9ae41b16d727e88c73a45572e3c8ff03a'
),
differences AS (
    SELECT e.name, IF(r.name IS NULL, 'missing', 'changed') AS reason
    FROM expected e LEFT JOIN reports r ON r.name = BINARY e.name
    WHERE NOT (r.digest <=> e.digest)
    UNION ALL
    SELECT r.name, 'unexpected' FROM reports r LEFT JOIN expected e ON r.name = BINARY e.name
    WHERE e.name IS NULL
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
SELECT /*+ SET_VAR(group_concat_max_len=1048576) */
    DATABASE() AS db_name,
    CASE
        WHEN VERSION() NOT LIKE '8.0.%' THEN 'STOP_CHECK_SERVER'
        WHEN DATABASE() IS NULL OR NOT can_see_schema THEN 'STOP_CHECK_VISIBILITY'
        WHEN NOT (upstream.digest <=> '9a1c57207979d14b051575ff2b6b19222a6df763960f689484af5c4ee64fc378') THEN 'STOP_CHECK_UPSTREAM'
        WHEN NOT EXISTS (SELECT 1 FROM reports) THEN 'UPSTREAM_READY'
        WHEN EXISTS (SELECT 1 FROM differences) THEN 'STOP_CHECK_REPORTS'
        ELSE 'REPORT_SCHEMA_COMPLETE'
    END AS verdict,
    CASE WHEN can_see_schema THEN upstream.digest END AS upstream_sha256,
    CASE WHEN can_see_schema AND EXISTS (SELECT 1 FROM reports) THEN
        (SELECT GROUP_CONCAT(CONCAT(reason, ' ', CONVERT(name USING utf8mb4))
                             ORDER BY name SEPARATOR ', ') FROM differences)
    END AS report_differences
FROM upstream CROSS JOIN visibility;
