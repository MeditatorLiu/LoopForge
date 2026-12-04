-- 运维一次性导入。模板 ID 已存在时立即停止核对。
-- 文件为 UTF-8。显式声明输入编码，以便初始会话为 latin1 的客户端也能正确读取中文。
/*!40101 SET NAMES utf8mb4 */;
INSERT INTO generic_templates (id, name, payload, updated_at) VALUES (
  'report-ai-first', 'AI 报告流程',
  JSON_OBJECT('Workflow', JSON_OBJECT('id', 'report-ai-first', 'name', 'AI 报告流程', 'version', 1, 'status', 'published', 'nodes', JSON_ARRAY(JSON_OBJECT('id', 'organize', 'name', '资料整理', 'type', 'agent', 'maxAttempts', 2, 'agentId', 'report-organize', 'artifactOutputs', JSON_ARRAY(JSON_OBJECT('name', 'source-index', 'path', 'report/source-index.json', 'mediaType', 'application/json', 'required', JSON_EXTRACT('true', '$')),
    JSON_OBJECT('name', 'gaps', 'path', 'report/gaps.json', 'mediaType', 'application/json', 'required', JSON_EXTRACT('true', '$')))),
    JSON_OBJECT('id', 'gaps_check', 'name', '缺项检查', 'type', 'script', 'maxAttempts', 2, 'scriptLanguage', 'python', 'script', 'from pathlib import Path
import json
data = json.loads(Path(".agentflow/inputs/organize/gaps.json").read_text(encoding="utf-8"))
gaps = data["gaps"]
if not isinstance(gaps, list) or any(type(row.get("blocking")) is not bool for row in gaps):
    raise ValueError("缺项清单格式错误")
raise SystemExit(3 if any(row["blocking"] for row in gaps) else 0)', 'onFailure', 'fail'),
    JSON_OBJECT('id', 'outline', 'name', '提纲起草', 'type', 'agent', 'maxAttempts', 2, 'agentId', 'report-outline', 'artifactOutputs', JSON_ARRAY(JSON_OBJECT('name', 'outline', 'path', 'report/outline.json', 'mediaType', 'application/json', 'required', JSON_EXTRACT('true', '$')))),
    JSON_OBJECT('id', 'outline_gate', 'name', '确认提纲', 'type', 'approval', 'maxAttempts', 2, 'reportGate', 'outline'),
    JSON_OBJECT('id', 'draft', 'name', '整稿撰写', 'type', 'agent', 'maxAttempts', 2, 'agentId', 'report-draft', 'maxReworks', 2, 'artifactOutputs', JSON_ARRAY(JSON_OBJECT('name', 'draft', 'path', 'report/draft.json', 'mediaType', 'application/json', 'required', JSON_EXTRACT('true', '$')),
    JSON_OBJECT('name', 'draft-markdown', 'path', 'report/draft.md', 'mediaType', 'text/markdown', 'required', JSON_EXTRACT('true', '$')))),
    JSON_OBJECT('id', 'cite_check', 'name', '引用核对', 'type', 'script', 'maxAttempts', 2, 'scriptLanguage', 'python', 'script', 'from pathlib import Path
import json, re
root = Path(".agentflow/inputs")
def read(path):
    return json.loads(path.read_text(encoding="utf-8"))
draft = read(root / "draft/draft.json")
manifest, = (root / "report-context").glob("*/manifest.json")
sources = {r["id"] for r in read(root / "organize/source-index.json")["sources"]}
if draft["schema"] != "loopforge.report.draft/v1" or draft["contextSnapshotId"] != manifest.parent.name:
    raise ValueError("成稿标识或上下文不一致")
seen = set()
if not draft["sections"]:
    raise ValueError("正文没有章节")
for section in draft["sections"]:
    key, heading, body = section["key"], section["heading"], section["body"]
    if not key.strip() or key in seen or not heading.strip() or not body.strip():
        raise ValueError("章节键重复或标题正文为空")
    seen.add(key)
    fence = None
    for line in body.splitlines():
        trimmed = line.lstrip()
        fence_match = re.match(r"(`{3,}|~{3,})", trimmed)
        if fence_match:
            mark = fence_match.group(1)
            if fence is None:
                fence = mark
            elif mark[0] == fence[0] and len(mark) >= len(fence) and not trimmed[len(mark):].strip():
                fence = None
            continue
        if fence is not None:
            continue
        for token in line.split("[[cite:")[1:]:
            ident, end, rest = token.partition("]]")
            if not end or ident not in sources:
                raise ValueError("正文引用不在来源目录中")
        for token in line.split("〔待补")[1:]:
            note, end, rest = token.partition("〕")
            if not end or not note.startswith("：") or not note[1:].strip():
                raise ValueError("待补标记格式错误")
out = Path("report/cite-check.json")
out.parent.mkdir(exist_ok=True)
out.write_text(json.dumps({"ok": True}), encoding="utf-8")', 'rejectTo', 'draft', 'onFailure', 'reject', 'maxReworks', 2, 'artifactOutputs', JSON_ARRAY(JSON_OBJECT('name', 'cite-check', 'path', 'report/cite-check.json', 'mediaType', 'application/json', 'required', JSON_EXTRACT('true', '$')))),
    JSON_OBJECT('id', 'review', 'name', '独立校审', 'type', 'agent', 'maxAttempts', 2, 'agentId', 'report-review', 'rejectTo', 'draft', 'onFailure', 'reject', 'maxReworks', 2, 'artifactOutputs', JSON_ARRAY(JSON_OBJECT('name', 'review', 'path', 'report/review.json', 'mediaType', 'application/json', 'required', JSON_EXTRACT('true', '$')))),
    JSON_OBJECT('id', 'human_review', 'name', '人工校审', 'type', 'approval', 'maxAttempts', 2, 'reportGate', 'human_review'),
    JSON_OBJECT('id', 'signoff', 'name', '确认签发', 'type', 'approval', 'maxAttempts', 2, 'reportGate', 'signoff')), 'edges', JSON_ARRAY(JSON_OBJECT('id', 'organize-gaps_check', 'source', 'organize', 'target', 'gaps_check', 'when', 'success'),
    JSON_OBJECT('id', 'gaps_check-outline', 'source', 'gaps_check', 'target', 'outline', 'when', 'success'),
    JSON_OBJECT('id', 'outline-outline_gate', 'source', 'outline', 'target', 'outline_gate', 'when', 'success'),
    JSON_OBJECT('id', 'outline_gate-draft', 'source', 'outline_gate', 'target', 'draft', 'when', 'success'),
    JSON_OBJECT('id', 'draft-cite_check', 'source', 'draft', 'target', 'cite_check', 'when', 'success'),
    JSON_OBJECT('id', 'cite_check-review', 'source', 'cite_check', 'target', 'review', 'when', 'success'),
    JSON_OBJECT('id', 'review-human_review', 'source', 'review', 'target', 'human_review', 'when', 'success'),
    JSON_OBJECT('id', 'human_review-signoff', 'source', 'human_review', 'target', 'signoff', 'when', 'success'))), 'Agents', JSON_ARRAY(JSON_OBJECT('id', 'report-organize', 'name', '资料整理', 'version', 1, 'prompt', '读取冻结清单、任务书和每份原件。按来源原文逐 1500 个字符编号，从 1 起，写 source-index.json 的 sources 数组，每项包含 id、title、sha256、excerpt。写 gaps.json 的 gaps 数组，每项有 description 和布尔 blocking。缺资料照常 pass。'),
    JSON_OBJECT('id', 'report-outline', 'name', '提纲起草', 'version', 1, 'prompt', '读取任务书、来源目录和已记录的缺项，写 outline.json 的 sections 数组，每项包含 key 和 heading。'),
    JSON_OBJECT('id', 'report-draft', 'name', '整稿撰写', 'version', 1, 'prompt', '仅以冻结来源和提纲写完整中文报告。交还 report/draft.json 与可读 Markdown。JSON 采用 loopforge.report.draft/v1，填写 contextSnapshotId、baseRevisionId、baseStructureVersion、title、sections 和 removedSectionIds。每章有 key、sectionId、heading、body、gaps，保留已有章节 ID。正文引用 [[cite:片段ID]]。缺事实时写〔待补：说明〕。如有上轮校审，逐条处理并说明。'),
    JSON_OBJECT('id', 'report-review', 'name', '独立校审', 'version', 1, 'prompt', '独立核对冻结原件、版本、口径、数量和引用。不要改写正文。通过时写 review.json 和 pass，需返工时提交 rework 并在 gate.findings 中逐项写 severity、title、evidence，reason 和 actionRequired 给出修改要求。'),
    JSON_OBJECT('id', 'report-revise', 'name', '返工修订', 'version', 1, 'prompt', '根据独立校审的反馈修订，保留有依据的内容与出处。'))), CURRENT_TIMESTAMP);
