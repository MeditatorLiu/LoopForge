import { useEffect, useState } from "react";
import { api, recovery } from "./http";
import { useShell } from "./ui";

// Keep one editor session per selected section. Requests carry their own base
// and never write through a ref that has been reassigned to another section.
export function useEditor(path, section, onSaved) {
  const shell = useShell(),
    [, paint] = useState(0);
  const [s] = useState(() => ({
    base: section,
    heading: section.heading,
    body: section.body,
    status: "saved",
    alive: true,
  }));
  const notify = () => {
    if (s.alive) paint((i) => i + 1);
  };
  const dirty = () => s.heading !== s.base.heading || s.body !== s.base.body;
  const prefix = JSON.stringify([shell.user().id, path, section.sectionId]);
  function remember() {
    recovery.set(prefix, {
      heading: s.heading,
      body: s.body,
      baseVersion: s.base.version,
    });
  }
  async function flush() {
    clearTimeout(s.timer);
    if (s.composing)
      throw new Error(shell.t("请先完成输入。", "Finish composing first."));
    if (s.pending) return s.pending;
    if (s.remote || s.frozen) throw new Error(s.error);
    if (!dirty()) return;
    s.status = "saving";
    notify();
    s.pending = (async () => {
      try {
        while (dirty() && s.alive) {
          if (s.composing) break;
          const change = {
            heading: s.heading,
            body: s.body,
            baseVersion: s.base.version,
          };
          const next = await api(
            path + "/sections/" + encodeURIComponent(section.sectionId),
            "PUT",
            change,
          );
          // Adopt normalization only while the submitted field is still current.
          if (s.heading === change.heading) s.heading = next.heading;
          if (s.body === change.body) s.body = next.body;
          s.base = next;
          if (s.alive) onSaved(next);
        }
        s.status = dirty() ? "dirty" : "saved";
        s.error = "";
        if (s.alive && !dirty()) recovery.delete(prefix);
      } catch (e) {
        s.remote = e.code === "section_conflict" ? e.current : null;
        s.frozen = [
          "draft_frozen",
          "project_archived",
          "forbidden",
          "not_found",
        ].includes(e.code);
        s.error = e.message;
        s.status = "failed";
        remember();
        throw e;
      } finally {
        s.pending = null;
        notify();
      }
    })();
    return s.pending;
  }
  function schedule() {
    clearTimeout(s.timer);
    if (dirty() && !s.remote && !s.frozen && !s.composing)
      s.timer = setTimeout(() => flush().catch(() => {}), 1500);
  }
  function edit(values) {
    Object.assign(s, values);
    s.status = "dirty";
    notify();
    schedule();
  }
  async function guard() {
    if (s.leaving || (!dirty() && !s.pending && !s.composing)) return true;
    let timeout;
    try {
      const saved = await Promise.race([
        flush().then(() => true),
        new Promise((resolve) => {
          timeout = setTimeout(() => resolve(false), 5000);
        }),
      ]);
      if (saved && !dirty() && !s.composing) return true;
    } catch {
      /* keep the local buffer until the user decides */
    } finally {
      clearTimeout(timeout);
    }
    const discard = await shell.confirm({
      title: shell.t("未保存的修改", "Unsaved changes"),
      message: s.pending
        ? shell.t("正在保存，是否放弃并离开？", "Save in progress. Leave?")
        : s.error || shell.t("仍有本地修改。", "Local changes remain."),
      confirmText: shell.t("放弃并离开", "Leave"),
      cancelText: shell.t("留在此页", "Stay"),
    });
    if (discard) {
      remember();
      s.leaving = true;
    }
    return discard;
  }
  useEffect(() => {
    s.alive = true;
    shell.guard.current = guard;
    function unload(e) {
      if (!s.leaving && (dirty() || s.pending)) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", unload);
    return () => {
      s.alive = false;
      clearTimeout(s.timer);
      shell.guard.current = null;
      window.removeEventListener("beforeunload", unload);
    };
  }, [s]);
  function adopt(local) {
    s.base = s.remote;
    s.remote = null;
    s.error = "";
    onSaved(s.base);
    if (local) return flush();
    recovery.delete(prefix);
    edit({ body: s.base.body, heading: s.base.heading });
    s.status = "saved";
    notify();
  }
  return {
    s,
    edit,
    flush,
    adopt,
    discard: () => {
      recovery.delete(prefix);
      s.leaving = true;
    },
    backup: recovery.get(prefix),
    forget: () => {
      recovery.delete(prefix);
      notify();
    },
    composition: (start) => {
      s.composing = start;
      if (start) clearTimeout(s.timer);
      else schedule();
    },
  };
}
