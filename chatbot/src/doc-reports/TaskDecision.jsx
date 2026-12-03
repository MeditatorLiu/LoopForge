import React, { useEffect, useRef, useState } from "react";
import HarnessIcon from "../HarnessIcon";
import {
  control,
  decide,
  describeStatus,
  gateActions,
  nameOf,
  signoffText,
  relativeTime,
  retrySignoff,
  sign,
  signoffRecovery,
} from "./pipeline";
import { reportPath } from "./http";
import { versionRoute } from "./route";
import { useShell, useT } from "./ui";

// One question at a time: what does a person need to decide right now?
// Primary actions are solid only inside this card (approvals precedent).
export function DecisionCard({
  view,
  onView,
  onOffer,
  onRefresh,
  onOpenContext,
  compact = false,
}) {
  // A conflict swaps the card for the server's current state; the notice
  // lives here so the explanation survives that swap.
  const [notice, setNotice] = useState("");
  const props = { view, onView, onOffer, onNotice: setNotice, onRefresh };
  // A frozen release never shows a gate again, even if a stale decision
  // object is still attached: there is nothing left to sign.
  const signed =
    view.pipeline?.status === "signed_pending_run" ||
    view.pipeline?.status === "released";
  return (
    <>
      {notice && (
        <p className="dr-notice" role="status">
          <HarnessIcon
            name="info"
            size={14}
            interactive={false}
            aria-hidden="true"
          />
          {notice}
        </p>
      )}
      {view.decision && !signed ? (
        <GateCard {...props} onOpenContext={onOpenContext} compact={compact} />
      ) : (
        <StatusCard {...props} />
      )}
    </>
  );
}

// onView(value) returns whether value was a usable view for this report.
// A 2xx reply that is not (for example a malformed envelope) is never shown
// as the new state: the view is re-read from the server instead.
function useRun(onView, onNotice = () => {}, onRefresh) {
  const [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  // State updates land after a render; the ref also stops a second click
  // that arrives before the button is disabled.
  const inflight = useRef(false);
  const t = useT();
  async function run(name, op) {
    if (busy || inflight.current) return;
    inflight.current = true;
    setBusy(name);
    setError("");
    onNotice("");
    try {
      const next = await op();
      if (next !== undefined && !onView(next)) {
        let refreshed = false;
        try {
          refreshed = !!(await onRefresh?.());
        } catch {
          refreshed = false;
        }
        if (refreshed)
          onNotice(
            t(
              "服务器已受理，返回内容不完整；已重新读取最新状态。",
              "The server accepted this, but its reply was incomplete. The latest state has been reloaded.",
            ),
          );
        else
          setError(
            t(
              "操作已提交，但暂时无法读取最新状态。请刷新页面查看结果，不要重复操作。",
              "The action was submitted, but the latest state could not be read. Refresh the page to see the result; do not repeat the action.",
            ),
          );
      }
      return next;
    } catch (e) {
      const who = e.current?.lastDecision;
      if (e.current && onView(e.current)) {
        onNotice(
          e.code === "decision_conflict" && who
            ? t(
                who.actor?.name +
                  " 已于 " +
                  new Date(who.at).toLocaleTimeString() +
                  " 处理了此事项，页面已刷新。",
                who.actor?.name +
                  " handled this at " +
                  new Date(who.at).toLocaleTimeString() +
                  ". The page has been refreshed.",
              )
            : e.message,
        );
        return;
      }
      setError(
        e.code === "decision_conflict" && who
          ? t(
              who.actor?.name +
                " 已于 " +
                new Date(who.at).toLocaleTimeString() +
                " 处理了此事项，页面已刷新。",
              who.actor?.name +
                " handled this at " +
                new Date(who.at).toLocaleTimeString() +
                ". The page has been refreshed.",
            )
          : e.message,
      );
    } finally {
      inflight.current = false;
      setBusy("");
    }
  }
  return { busy, error, run, setError };
}

const gateCopy = {
  gaps: [
    "资料不足，AI 需要你决定",
    "AI needs a decision about missing material",
    "pending-approval",
  ],
  outline: ["请确认提纲", "Confirm the outline", "pending-approval"],
  human_review: ["请做人工校审", "Human review needed", "pending-review"],
  needs_rerun: [
    "这一步没有产出可用结果",
    "This step produced no usable result",
    "warning",
  ],
  failed: ["AI 步骤失败", "An AI step failed", "alert"],
  needs_merge: [
    "AI 稿基于旧版本",
    "The AI draft is based on an older version",
    "branch",
  ],
  signoff: ["整稿待签发", "The draft is ready to sign", "gate"],
};

function GateCard({
  view,
  onView,
  onNotice,
  onRefresh,
  onOpenContext,
  compact,
}) {
  const t = useT(),
    shell = useShell();
  const p = view.pipeline,
    d = view.decision;
  const allowed = gateActions(view);
  const { busy, error, run } = useRun(onView, onNotice, onRefresh);
  const [note, setNote] = useState("");
  const [bump, setBump] = useState(hasRelease(view) ? "minor" : "major");
  const [choices, setChoices] = useState({});
  const copy = gateCopy[d.gate] || [d.gate, d.gate, "pending-approval"];
  const canAct = allowed.length > 0;
  const titleId = "dr-decision-" + d.id;
  const nodeName = nameOf(
    view.nodes?.find((n) => n.id === d.nodeId) || { id: d.nodeId },
    t,
  );
  const signing = signoffText(d, bump, t);

  return (
    <section
      className="dr-task-card dr-decision"
      data-gate={d.gate}
      data-tone={
        d.gate === "failed" || d.gate === "needs_rerun" ? "bad" : "wait"
      }
      role="region"
      aria-labelledby={titleId}
    >
      <div className="dr-decision-head">
        <span className="dr-decision-icon" aria-hidden="true">
          <HarnessIcon name={copy[2]} size={16} interactive={false} />
        </span>
        <div>
          <h3 id={titleId}>{t(copy[0], copy[1])}</h3>
          <small>
            {t("等待于「" + nodeName + "」", "At “" + nodeName + "”")} ·{" "}
            {relativeTime(d.since, t)}
          </small>
        </div>
      </div>

      {(d.reason || d.actionRequired) && (
        <div className="dr-basis">
          <small>{t("判断依据", "Basis")}</small>
          {d.reason && <p>{d.reason}</p>}
          {d.actionRequired && (
            <p>
              <strong>{t("需要：", "Needed: ")}</strong>
              {d.actionRequired}
            </p>
          )}
          {d.error?.message && <p data-tone="bad">{d.error.message}</p>}
        </div>
      )}

      {d.gate === "gaps" && !!d.gaps?.length && (
        <ul
          className="dr-gaps"
          aria-label={t("缺少的资料", "Missing material")}
        >
          {d.gaps.map((g, i) => (
            <li key={i} data-blocking={g.blocking ? "true" : "false"}>
              <strong>{g.item}</strong>
              {g.why && <small>{g.why}</small>}
              {g.blocking && (
                <span className="dr-chip" data-tone="bad">
                  {t("阻塞", "Blocking")}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {d.gate === "signoff" && (
        <dl className="dr-sign-summary">
          <dt>{t("整稿", "Draft")}</dt>
          <dd>{signing.draft || "—"}</dd>
          <dt>{t("独立校审", "Independent review")}</dt>
          <dd>
            {d.reviewSummary?.decision === "pass"
              ? t("已通过", "Passed")
              : d.reviewSummary?.decision || "—"}
            {d.reviewSummary?.rounds
              ? t(
                  " · " + d.reviewSummary.rounds + " 轮",
                  " · " + d.reviewSummary.rounds + " rounds",
                )
              : ""}
          </dd>
          <dt>{t("校审意见", "Findings")}</dt>
          <dd>
            {t("未解决 ", "Open ")}
            <strong>{d.reviewSummary?.open ?? 0}</strong>
            {" / "}
            {(d.reviewSummary?.findings?.blocker ?? 0) +
              (d.reviewSummary?.findings?.major ?? 0) +
              (d.reviewSummary?.findings?.minor ?? 0)}
          </dd>
          <dt>{t("未关闭评论", "Open comments")}</dt>
          <dd>{Number.isFinite(d.openComments) ? d.openComments : "—"}</dd>
        </dl>
      )}

      {d.gate === "needs_merge" && (
        <p className="dr-basis" data-kind="merge-safety">
          {t(
            "AI 交回的稿件基于较早的底稿，平台没有把它写入报告；当前稿（含人工修改）保持不变。重新运行时，AI 以当前最新稿为底稿重写，不会覆盖人工稿。",
            "The AI returned a draft based on an older base, so it was not written to the report; the current text (with human edits) is unchanged. A rerun writes from the latest text and does not overwrite human edits.",
          )}
        </p>
      )}
      {d.gate === "needs_merge" &&
        d.merge?.sections?.length > 0 &&
        allowed.includes("merge_choose") && (
          <fieldset className="dr-merge">
            <legend>
              {t("逐章选择保留哪一版", "Choose a version for each section")}
            </legend>
            {d.merge.sections.map((s) => (
              <div
                key={s.sectionId}
                className="dr-merge-row"
                role="radiogroup"
                aria-label={s.heading}
              >
                <strong>{s.heading}</strong>
                {[
                  [
                    "current",
                    t(
                      "保留当前稿（含人工修改）",
                      "Keep the current text (with human edits)",
                    ),
                  ],
                  ["ai", t("采用 AI 稿", "Use the AI draft")],
                ].map(([value, text]) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name={"merge-" + s.sectionId}
                      checked={(choices[s.sectionId] || "current") === value}
                      onChange={() =>
                        setChoices({ ...choices, [s.sectionId]: value })
                      }
                    />
                    {text}
                  </label>
                ))}
              </div>
            ))}
          </fieldset>
        )}

      {!canAct ? (
        <p className="dr-muted">
          {d.gate === "signoff"
            ? t(
                "等待签发人签发。你可以阅读整稿和校审意见。",
                "Waiting for the signer. You can read the draft and findings.",
              )
            : t(
                "等待有权限的成员处理。",
                "Waiting for a member with permission.",
              )}
        </p>
      ) : (
        <>
          {d.gate === "signoff" && allowed.includes("sign") && (
            <fieldset className="dr-bump">
              <legend>{t("版本号", "Version")}</legend>
              {[
                ["major", signoffText(d, "major", t).option],
                ["minor", signoffText(d, "minor", t).option],
              ].map(([value, text]) => (
                <label key={value}>
                  <input
                    type="radio"
                    name={"bump-" + d.id}
                    checked={bump === value}
                    onChange={() => setBump(value)}
                  />
                  {text}
                </label>
              ))}
            </fieldset>
          )}
          <div className="dr-decision-actions">
            {allowed.includes("return") && (
              <ReturnControl
                targets={d.returnTargets || []}
                disabled={!!busy}
                onReturn={(targetNodeId) => {
                  if (!note.trim())
                    throw new Error(
                      t("请填写退回说明。", "Enter a reason for returning."),
                    );
                  return run("return", () =>
                    decide(view, "return", { targetNodeId, note: note.trim() }),
                  );
                }}
              />
            )}
            {allowed.includes("cancel") && (
              <button
                type="button"
                className="button danger-outline"
                disabled={!!busy}
                onClick={async () => {
                  if (
                    await shell.confirm({
                      title: t(
                        "取消这项报告任务？",
                        "Cancel this report task?",
                      ),
                      message: t(
                        "AI 流程会停止，已有修订和版本保留。",
                        "The AI pipeline stops. Existing revisions and versions are kept.",
                      ),
                      danger: true,
                      confirmText: t("取消任务", "Cancel task"),
                    })
                  )
                    run("cancel", () =>
                      decide(view, "cancel", { note: note.trim() }),
                    );
                }}
              >
                {t("取消任务", "Cancel task")}
              </button>
            )}
            {d.gate === "gaps" && allowed.includes("continue") && (
              <button
                type="button"
                className="button"
                disabled={!!busy}
                onClick={() =>
                  run("continue", () =>
                    decide(view, "continue", { note: note.trim() }),
                  )
                }
              >
                {t("按现有资料继续并标注缺项", "Continue and mark the gaps")}
              </button>
            )}
            {d.gate === "gaps" && view.caps?.refreshContext && (
              <button
                type="button"
                className="button primary"
                disabled={!!busy}
                onClick={onOpenContext}
              >
                <HarnessIcon name="paperclip" size={14} />
                {t("补充资料", "Add material")}
              </button>
            )}
            {(d.gate === "outline" || d.gate === "human_review") &&
              allowed.includes("approve") && (
                <button
                  type="button"
                  className="button primary"
                  disabled={!!busy}
                  onClick={() =>
                    run("approve", () =>
                      decide(view, "approve", { note: note.trim() }),
                    )
                  }
                >
                  {d.gate === "outline"
                    ? t("通过提纲", "Approve outline")
                    : t("校审通过", "Approve review")}
                </button>
              )}
            {(d.gate === "needs_rerun" ||
              d.gate === "failed" ||
              d.gate === "needs_merge") &&
              (allowed.includes("retry") || allowed.includes("rerun")) && (
                <button
                  type="button"
                  className="button primary"
                  disabled={!!busy}
                  onClick={() =>
                    run("retry", () =>
                      control(view, "retry", {
                        nodeId: d.nodeId,
                        expectedAttempt: d.attempt,
                        note: note.trim(),
                      }),
                    )
                  }
                >
                  <HarnessIcon name="refresh" size={14} />
                  {d.gate === "needs_merge"
                    ? t("让 AI 基于最新稿重写", "Rewrite from the latest text")
                    : t("重新运行这一步", "Rerun this step")}
                </button>
              )}
            {d.gate === "needs_merge" && allowed.includes("merge_choose") && (
              <button
                type="button"
                className="button"
                disabled={!!busy}
                onClick={() =>
                  run("merge_choose", () =>
                    decide(view, "merge_choose", {
                      note: note.trim(),
                      sections: d.merge.sections.map((s) => ({
                        sectionId: s.sectionId,
                        keep: choices[s.sectionId] || "current",
                      })),
                    }),
                  )
                }
              >
                {t("按所选保留并继续", "Keep my choices and continue")}
              </button>
            )}
            {d.gate === "needs_merge" && allowed.includes("merge_ai") && (
              <button
                type="button"
                className="button primary"
                disabled={!!busy}
                onClick={() =>
                  run("merge_ai", () =>
                    decide(view, "merge_ai", { note: note.trim() }),
                  )
                }
              >
                {t(
                  "让 AI 基于最新稿重做",
                  "Ask AI to redo from the latest text",
                )}
              </button>
            )}
            {d.gate === "signoff" && allowed.includes("sign") && (
              <button
                type="button"
                className="button primary dr-sign"
                data-primary="true"
                disabled={!!busy || !signing.ready}
                onClick={async () => {
                  if (
                    !(await shell.confirm({
                      title: signing.title,
                      message: signing.message,
                      confirmText: t("签发", "Sign"),
                    }))
                  )
                    return;
                  await run("sign", () =>
                    sign(view, { bump, note: note.trim() }),
                  );
                }}
              >
                <HarnessIcon name="check" size={14} />
                {busy === "sign" ? t("签发中…", "Signing…") : signing.button}
              </button>
            )}
          </div>
          {d.gate === "signoff" &&
            allowed.includes("sign") &&
            !signing.ready && (
              <p className="dr-muted" role="status">
                {t(
                  "缺少整稿版本信息，暂不能签发。请刷新页面；仍不出现时请联系管理员。",
                  "The draft revision is missing, so signing is unavailable. Refresh the page; contact an administrator if it persists.",
                )}
              </p>
            )}
          <label className="dr-note">
            {d.gate === "signoff"
              ? t(
                  "说明（签发可选；退回必填）",
                  "Note (optional to sign; required to return)",
                )
              : t(
                  "说明（交给 AI；退回时必填）",
                  "Note for the AI (required to return)",
                )}
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={2000}
            />
          </label>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function hasRelease(view) {
  return !!view.pipeline?.latestReleaseLabel;
}

function ReturnControl({ targets, onReturn, disabled }) {
  const t = useT();
  const [target, setTarget] = useState(
    targets[targets.length - 1]?.nodeId || "",
  );
  const [error, setError] = useState("");
  if (!targets.length) return null;
  return (
    <div className="dr-return">
      <label>
        <span className="dr-visually-hidden">{t("退回到", "Return to")}</span>
        <select
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          aria-label={t("退回到哪一步", "Return to step")}
        >
          {targets.map((n) => (
            <option key={n.nodeId} value={n.nodeId}>
              {t(
                "退回到「" + nameOf({ id: n.nodeId, name: n.name }, t) + "」",
                "Return to “" + nameOf({ id: n.nodeId, name: n.name }, t) + "”",
              )}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="button"
        disabled={disabled}
        onClick={async () => {
          setError("");
          try {
            await onReturn(target);
          } catch (e) {
            setError(e.message);
          }
        }}
      >
        {t("退回", "Return")}
      </button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

// No pending gate: say plainly what the AI is doing or why it cannot start.
function StatusCard({ view, onView, onOffer, onNotice, onRefresh }) {
  const t = useT(),
    shell = useShell();
  const p = view.pipeline,
    caps = view.caps || {};
  const { busy, error, run, setError } = useRun(onView, onNotice, onRefresh);
  const recovery =
    p.status === "signed_pending_run" ? signoffRecovery(view) : null;
  const overdue = useSignoffClock(recovery, !!caps.retrySignoff, onRefresh);
  const meta = describeStatus(p.status, t);
  const running = view.nodes?.find((n) => n.status === "running");
  let title = meta.label,
    body = null,
    actions = null;
  if (p.status === "blocked_no_ai") {
    title = t(
      "AI 尚不可用，任务不能启动",
      "AI is unavailable. The task cannot start",
    );
    body = (
      <>
        <p>
          {t(
            "任务和上下文已保存，但没有可用的 AI 执行器。平台不会用模拟结果代替。",
            "The task and its context are saved, but no AI executor is available. The platform never substitutes simulated output.",
          )}
        </p>
        <Blockers blockers={p.blockers} />
      </>
    );
    if (caps.start)
      actions = (
        <button
          type="button"
          className="button primary"
          disabled={!!busy}
          onClick={() => run("start", () => control(view, "start"))}
        >
          <HarnessIcon name="refresh" size={14} />
          {t("重新检查并开始", "Check again and start")}
        </button>
      );
  } else if (p.status === "dispatch_failed" || p.status === "ready") {
    title =
      p.status === "ready"
        ? t("任务已就绪", "The task is ready")
        : t("派发失败", "Dispatch failed");
    body = p.blockedCode && <p>{p.blockedCode}</p>;
    if (caps.start)
      actions = (
        <button
          type="button"
          className="button primary"
          disabled={!!busy}
          onClick={() => run("start", () => control(view, "start"))}
        >
          <HarnessIcon name="play" size={14} />
          {p.status === "ready"
            ? t("交给 AI 开始", "Start with AI")
            : t("重新派发", "Dispatch again")}
        </button>
      );
  } else if (p.status === "paused") {
    title = t("流程已暂停", "The pipeline is paused");
    body = (
      <p>
        {t(
          "暂停期间可以介入编辑或更新上下文。继续后 AI 会读取你的修改。",
          "While paused you can edit or update the context. AI reads your changes when it continues.",
        )}
      </p>
    );
    if (caps.resume)
      actions = (
        <button
          type="button"
          className="button primary"
          disabled={!!busy}
          onClick={() => run("resume", () => control(view, "resume"))}
        >
          <HarnessIcon name="play-continue" size={14} />
          {t("继续", "Resume")}
        </button>
      );
  } else if (p.status === "signed_pending_run") {
    title = t("已签发，流程正在收尾", "Signed. The pipeline is finishing");
    const canRetry = !!caps.retrySignoff && !!recovery;
    body = (
      <>
        <p>
          {t(
            "正式版本已冻结。平台正在结束 AI 流程，无需重复签发。",
            "The release is frozen. The platform is closing the pipeline; do not sign again.",
          )}
        </p>
        {canRetry ? (
          <p className="dr-muted">
            {t(
              "收尾超过预期时间仍未完成。重试只会继续结束本次流程，不会再次签发或生成新版本。",
              "Finishing is taking longer than expected. Retrying only closes this run; it does not sign again or create a new version.",
            )}
          </p>
        ) : (
          overdue && (
            <p className="dr-muted" role="status">
              {t(
                "收尾时间较长。有签发权限的成员可以在这里重试收尾；你无需操作。",
                "Finishing is taking a while. A member who can sign may retry it here; you do not need to do anything.",
              )}
            </p>
          )
        )}
      </>
    );
    if (canRetry)
      actions = (
        <button
          type="button"
          className="button primary"
          disabled={!!busy}
          aria-busy={busy === "retrySignoff" || undefined}
          onClick={() =>
            run("retrySignoff", async () => {
              try {
                const next = await retrySignoff(view);
                // Usable replies go through per-run ordering, so a slow reply
                // never overwrites a newer state from the live stream.
                if ((onOffer || onView)(next)) return undefined;
                return next;
              } catch (e) {
                if (e?.status !== 409 && e?.status !== 403) throw e;
                // The decision, release or permission changed: show the
                // server's current state and capabilities instead.
                let shown = !!(e.current && onView(e.current));
                if (!shown) {
                  try {
                    shown = !!(await onRefresh?.());
                  } catch {
                    shown = false;
                  }
                }
                const text =
                  e.status === 403
                    ? t(
                        "你没有重试收尾的权限，已重新读取当前状态。",
                        "You cannot retry finishing. The current state has been reloaded.",
                      )
                    : t(
                        "签发决定或正式版本刚有变化，已重新读取当前状态。正式版本不受影响。",
                        "The sign-off or release just changed. The current state has been reloaded; the release is unaffected.",
                      );
                if (shown) onNotice(text);
                else
                  setError(
                    text +
                      t(
                        " 读取失败，请刷新页面后再操作。",
                        " It could not be read; refresh the page before acting.",
                      ),
                  );
                return undefined;
              }
            })
          }
        >
          <HarnessIcon name="refresh" size={14} />
          {busy === "retrySignoff"
            ? t("正在重试收尾…", "Retrying…")
            : t("重试收尾", "Retry finishing")}
        </button>
      );
  } else if (p.status === "released") {
    title = t("已发布 ", "Released ") + (p.latestReleaseLabel || "");
    const files = p.latestReleaseLabel
      ? downloadsFor(p.reportId, p.latestReleaseLabel)
      : null;
    body = (
      <>
        <p>
          {t(
            "正式版已冻结。可以下载，或补充资料后开启修订。",
            "The release is frozen. Download it, or add material and start a revision.",
          )}
        </p>
        {files && (
          <p className="dr-downloads">
            <a href={versionRoute(p.reportId, p.latestReleaseLabel)}>
              {t("打开正式版", "Open release")}
            </a>
            <a href={files.md}>Markdown</a>
            <a href={files.html}>HTML</a>
            <a href={files.docx}>Word</a>
          </p>
        )}
      </>
    );
    if (caps.start)
      actions = (
        <button
          type="button"
          className="button"
          disabled={!!busy}
          onClick={() => run("start", () => control(view, "start"))}
        >
          {t("开启修订", "Start a revision")}
        </button>
      );
  } else if (p.status === "cancelled") {
    title = t("任务已取消", "Task cancelled");
  } else {
    title = t("暂无需要你决定的事项", "Nothing needs your decision");
    body = (
      <p>
        {running
          ? t(
              "AI 正在「" + nameOf(running, t) + "」。完成后会自动进入下一步。",
              "AI is working on “" +
                nameOf(running, t) +
                "”. It moves on by itself.",
            )
          : t("AI 正在推进。", "AI is working.")}
      </p>
    );
  }
  const quiet =
    !actions && (p.status === "running" || p.status === "cancelled");
  return (
    <section
      className={"dr-task-card dr-decision" + (quiet ? " is-quiet" : "")}
      data-tone={meta.tone}
      role="region"
      aria-labelledby="dr-status-card"
    >
      <div className="dr-decision-head">
        <span className="dr-decision-icon" aria-hidden="true">
          <HarnessIcon name={meta.icon} size={16} interactive={false} />
        </span>
        <div>
          <h3 id="dr-status-card">{title}</h3>
          {p.statusSince && <small>{relativeTime(p.statusSince, t)}</small>}
        </div>
      </div>
      {body}
      {actions && <div className="dr-decision-actions">{actions}</div>}
      {(caps.pause || caps.cancel) && p.status === "running" && (
        <div className="dr-decision-actions is-secondary">
          {caps.pause && (
            <button
              type="button"
              className="button"
              disabled={!!busy}
              onClick={() => run("pause", () => control(view, "pause"))}
            >
              {t("暂停", "Pause")}
            </button>
          )}
          {caps.cancel && (
            <button
              type="button"
              className="button danger-outline"
              disabled={!!busy}
              onClick={async () => {
                if (
                  await shell.confirm({
                    title: t("取消这项报告任务？", "Cancel this report task?"),
                    message: t(
                      "AI 流程会停止，已有修订和版本保留。",
                      "The AI pipeline stops. Existing revisions and versions are kept.",
                    ),
                    danger: true,
                    confirmText: t("取消任务", "Cancel task"),
                  })
                )
                  run("cancel", () => control(view, "cancel", { reason: "" }));
              }}
            >
              {t("取消任务", "Cancel task")}
            </button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

// While a frozen sign-off is finishing, the server opens caps.retrySignoff
// only after retryAt. Re-read the capabilities quietly once that time has
// passed, and once more a little later in case the two clocks differ. A tab
// in the background may delay timers, so returning to it checks again.
// Returns whether retryAt has passed by this browser's clock.
const SIGNOFF_SLACK_MS = 1500;
const SIGNOFF_RECHECK_MS = 30000;
const SIGNOFF_CHECKS = 2;
export function useSignoffClock(recovery, open, onRefresh) {
  const key = recovery?.key || "",
    at = recovery?.retryAt ?? null;
  const [overdue, setOverdue] = useState(() => at !== null && Date.now() >= at);
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  const checks = useRef({ key: "", count: 0 });
  useEffect(() => {
    if (!key || at === null) {
      setOverdue(false);
      return;
    }
    if (checks.current.key !== key) checks.current = { key, count: 0 };
    setOverdue(Date.now() >= at);
    if (open) return;
    let timer = null,
      closed = false,
      inflight = false;
    const due = () =>
      at + SIGNOFF_SLACK_MS + checks.current.count * SIGNOFF_RECHECK_MS;
    async function check() {
      timer = null;
      if (closed || inflight) return;
      if (checks.current.count >= SIGNOFF_CHECKS) return;
      if (Date.now() < due()) return schedule();
      inflight = true;
      checks.current.count += 1;
      try {
        await refreshRef.current?.();
      } catch {
        /* keep the last view; the live stream or a later check updates it */
      }
      inflight = false;
      // Said only after the server was asked, so a person who may retry does
      // not first read that they need not act.
      if (!closed) setOverdue(true);
      if (!closed) schedule();
    }
    function schedule() {
      clearTimeout(timer);
      timer = null;
      if (closed || checks.current.count >= SIGNOFF_CHECKS) return;
      timer = setTimeout(check, Math.max(0, due() - Date.now()));
    }
    const wake = () => {
      if (document.visibilityState === "hidden") return;
      if (Date.now() >= due()) check();
    };
    schedule();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => {
      closed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    };
  }, [key, at, open]);
  return overdue;
}

export function Blockers({ blockers = [] }) {
  const t = useT();
  if (!blockers.length) return null;
  const owner = {
    admin: t("项目管理员", "Project administrator"),
    responsible: t("任务负责人", "Task owner"),
    platform: t("平台管理员", "Platform administrator"),
  };
  return (
    <ul className="dr-blockers" aria-label={t("阻塞原因", "Blocking reasons")}>
      {blockers.map((b, i) => (
        <li key={b.code + i}>
          <HarnessIcon
            name="server-unavailable"
            size={14}
            interactive={false}
            aria-hidden="true"
          />
          <div>
            <strong>{b.message || b.code}</strong>
            <small>
              {b.role === "writer"
                ? t("写作 · ", "Writing · ")
                : b.role === "reviewer"
                  ? t("校审 · ", "Review · ")
                  : ""}
              {t("可处理：", "Who can fix: ")}
              {owner[b.ownerRole] || b.ownerRole || "—"}
              {b.fixHref && (
                <>
                  {" · "}
                  <a href={b.fixHref}>{t("去设置", "Open settings")}</a>
                </>
              )}
            </small>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function downloadsFor(reportId, label) {
  const url =
    reportPath(reportId) +
    "/revisions/" +
    encodeURIComponent(label) +
    "/export?format=";
  return { md: url + "md", html: url + "html", docx: url + "docx" };
}
