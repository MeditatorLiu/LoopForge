import React, { useEffect, useState } from "react";
import { api, reportPath, transition } from "./http";
import { versionRoute } from "./route";
import { useT, Action, Select, Loading, useResource } from "./ui";
import { Check, Seed } from "./Project";
export function stateLabel(state, t) {
  const labels = {
    drafting: ["编写中", "Drafting"],
    in_review: ["校审中", "In review"],
    reviewed: ["校审完成", "Reviewed"],
    returned: ["已退回", "Returned"],
    released: ["已定稿", "Released"],
    archived: ["已归档", "Archived"],
  };
  return labels[state] ? t(...labels[state]) : state;
}
export function Review({
  data,
  space,
  withSavedDraft,
  apply,
  open,
  commentVersion,
  reloadCount,
}) {
  const t = useT(),
    a = data.allowedActions,
    r = data.report;
  const [summary, setSummary] = useState(""),
    [seed, setSeed] = useState(""),
    [bump, setBump] = useState("major"),
    [confirmed, setConfirmed] = useState(null),
    [blocked, setBlocked] = useState(false);
  const signature = JSON.stringify([
    commentVersion,
    open,
    bump,
    r.stateVersion,
    r.latestRevisionId,
  ]);
  async function run(op, params) {
    await withSavedDraft(async () => apply(await transition(r, op, params)));
  }
  return (
    <section className="dr-actions">
      <div className="dr-row">
        <strong>{stateLabel(r.state, t)}</strong>
        {data.latestRevision && (
          <span>
            {data.latestRevision.kind === "submission"
              ? t("送审版本 ", "Submitted ")
              : t("校审修订 ", "Review revision ")}
            {data.latestRevision.label}
            {data.openRound &&
              " · " + t("第 ", "Round ") + data.openRound.round + t(" 轮", "")}
          </span>
        )}
        {[
          ["submit", "送审", "Submit"],
          ["withdraw", "撤回送审", "Withdraw"],
          ["claim", "认领校审", "Claim review"],
          ["unclaim", "交接校审", "Hand off review"],
          ["revise", "继续编写", "Continue writing"],
        ].map(
          ([op, zh, en]) =>
            a.includes(op) && (
              <Action
                key={op}
                primary={op === "submit" || op === "claim"}
                onClick={() => run(op)}
              >
                {t(zh, en)}
              </Action>
            ),
        )}
        {data.releases?.[0] && (
          <a href={versionRoute(r.id, data.releases[0].label)}>
            {t("查看正式版 ", "View release ")}
            {data.releases[0].label}
          </a>
        )}
      </div>
      {data.openRound?.summary && (
        <p>
          {t("校审意见 · ", "Review · ")}
          {data.openRound.summary}
        </p>
      )}
      {a.includes("return") && (
        <>
          <label>
            {t("校审意见", "Review notes")}
            <textarea
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </label>
          <Action
            onClick={() =>
              run("return", {
                summary,
              })
            }
          >
            {t("退回编写", "Return to writer")}
          </Action>
          <Action
            primary
            onClick={() =>
              run("complete_review", {
                summary,
              })
            }
          >
            {t("完成校审", "Complete review")}
          </Action>
        </>
      )}
      {a.includes("release") && (
        <details>
          <summary>{t("正式定稿", "Publish release")}</summary>
          <p>
            {t("定稿来源 ", "Release basis ")}
            {data.latestRevision?.label}
            {t(" · 未解决评论 ", " · Open comments ")}
            {open}
            {t(" 条", "")}
          </p>
          <Select
            label={t("发版方式", "Release type")}
            value={bump}
            onChange={setBump}
            options={[
              ["major", t("大版本 ", "Major ") + "v" + (r.releaseMajor + 1)],
              ...(r.releaseMajor > 0
                ? [
                    [
                      "minor",
                      t("小版本 ", "Minor ") +
                        "v" +
                        r.releaseMajor +
                        "." +
                        (r.releaseMinor + 1),
                    ],
                  ]
                : []),
            ]}
          />
          <p>
            {r.state === "returned"
              ? t(
                  "已核对退回意见，无需再次校审，按当前稿定稿",
                  "I reviewed the return notes and approve publication without another review.",
                )
              : t(
                  "已核对校审结果和剩余评论，按当前稿定稿",
                  "I reviewed the outcome and remaining comments.",
                )}
          </p>
          <Check
            name={t("确认按当前稿定稿", "Confirm release of this version")}
            checked={confirmed === signature}
            disabled={blocked}
            change={() =>
              setConfirmed(confirmed === signature ? null : signature)
            }
          />
          <Action
            primary
            disabled={blocked || confirmed !== signature}
            onClick={async () => {
              try {
                await run("release", {
                  bump,
                  expectedRevisionId: r.latestRevisionId,
                  acknowledgeOpenComments: true,
                  expectedOpenComments: open,
                });
              } catch (e) {
                if (e.code === "comment_count_changed") {
                  setConfirmed(null);
                  setBlocked(true);
                }
                throw e;
              }
            }}
          >
            {t("确认定稿", "Confirm publication")}
          </Action>
          {blocked && (
            <Action
              onClick={async () => {
                await reloadCount();
                setBlocked(false);
              }}
            >
              {t("刷新评论数并重新核对", "Refresh count and review again")}
            </Action>
          )}
        </details>
      )}
      {a.includes("start_draft") && (
        <>
          <Seed space={space} value={seed} change={setSeed} />
          <Action
            onClick={() =>
              run("start_draft", {
                seedReleaseId: seed,
              })
            }
          >
            {t("开启下一版草稿", "Start next draft")}
          </Action>
        </>
      )}
      {(a.includes("archive") || a.includes("unarchive")) && (
        <details>
          <summary>{t("归档管理", "Archive settings")}</summary>
          <Action
            onClick={() =>
              run(r.state === "archived" ? "unarchive" : "archive")
            }
          >
            {r.state === "archived"
              ? t("恢复报告", "Restore report")
              : t("归档报告", "Archive report")}
          </Action>
        </details>
      )}
    </section>
  );
}
export function Comments({ data, space, section, sync }) {
  const t = useT(),
    path = reportPath(data.report.id) + "/comments";
  const rows = useResource(() => api(path), [path, data.report.stateVersion]),
    [body, setBody] = useState(""),
    [replies, setReplies] = useState({});
  useEffect(() => {
    if (rows.value) sync(rows.value);
  }, [rows.value]);
  async function mutate(uri, params) {
    await api(uri, "POST", params);
    rows.retry();
  }
  return (
    <section>
      <h3>{t("评论", "Comments")}</h3>
      {!rows.value ? (
        <Loading resource={rows} />
      ) : (
        rows.value.map((r) => (
          <div className="dr-card" key={r.id}>
            <strong>
              {data.sections.find((s) => s.sectionId === r.sectionId)?.heading}
            </strong>
            <small>
              {r.status === "open"
                ? t("待处理", "Open")
                : t("已解决", "Resolved")}{" "}
              ·{" "}
              {space.members.find((m) => m.userId === r.authorId)?.name ||
                "#" + r.authorId}
            </small>
            <p>{r.body}</p>
            {r.quote && <blockquote>{r.quote}</blockquote>}
            {r.parentId && (
              <small>
                {t("回复 · ", "Reply to · ")}
                {rows.value.find((c) => c.id === r.parentId)?.body}
              </small>
            )}
            {data.allowedActions.includes("comment") && (
              <details>
                <summary>{t("回复评论", "Reply")}</summary>
                <textarea
                  aria-label={t("回复正文", "Reply text")}
                  value={replies[r.id] || ""}
                  onChange={(e) =>
                    setReplies({
                      ...replies,
                      [r.id]: e.target.value,
                    })
                  }
                />
                <Action
                  onClick={async () => {
                    await mutate(path, {
                      body: replies[r.id],
                      parentId: r.id,
                      sectionId: r.sectionId,
                      revisionRef: r.revisionId || "draft",
                    });
                    setReplies((old) => ({
                      ...old,
                      [r.id]: "",
                    }));
                  }}
                >
                  {t("提交回复", "Post reply")}
                </Action>
              </details>
            )}
            {data.allowedActions.includes("comment_status") &&
              (data.caps.admin ||
                data.caps.assignedWriter ||
                data.caps.assignedReviewer ||
                r.authorId === data.actorId) && (
                <Action
                  onClick={() =>
                    mutate(
                      "/api/doc-report-comments/" +
                        encodeURIComponent(r.id) +
                        "/status",
                      {
                        status: r.status === "open" ? "resolved" : "open",
                        rowVersion: r.rowVersion,
                      },
                    )
                  }
                >
                  {r.status === "open"
                    ? t("标为已解决", "Mark resolved")
                    : t("重新打开", "Reopen")}
                </Action>
              )}
          </div>
        ))
      )}
      {data.allowedActions.includes("comment") && (
        <>
          <textarea
            aria-label={t("评论正文", "Comment text")}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <Action
            disabled={!body.trim()}
            onClick={async () => {
              await mutate(path, {
                body,
                sectionId: section.sectionId,
              });
              setBody("");
            }}
          >
            {t("添加章节评论", "Add section comment")}
          </Action>
        </>
      )}
    </section>
  );
}
