// Live pipeline view over SSE with a polling fallback.
// Contract: docs/api/doc-report-pipeline.md §6. The server always opens with a
// full snapshot; cursors are tracked per run so a new run is never dropped.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  liveQuery,
  livePath,
  loadPipeline,
  newerView,
  viewFrom,
} from "./pipeline";

const BACKOFF = [1000, 2000, 5000, 10000];
const POLL_MS = 5000;
const SSE_RETRY_WHILE_POLLING = 30000;

export function useReportLive(reportId, initial) {
  const [view, setView] = useState(initial);
  const [status, setStatus] = useState("connecting");
  const cursor = useRef({
    after: 0,
    runId: initial?.pipeline?.runId || "",
    runRevision: initial?.pipeline?.runRevision || 0,
  });
  const current = useRef(initial);

  // Returns whether the value was a usable view for this report. Envelopes
  // such as the sign-off reply are unwrapped; anything else is ignored.
  const accept = useCallback(
    (value, force = false) => {
      const next = viewFrom(value, reportId);
      if (!next) return false;
      if (!force && !newerView(current.current, next)) return true;
      current.current = next;
      const c = cursor.current;
      if (c.runId !== next.pipeline.runId) {
        c.runId = next.pipeline.runId;
        c.runRevision = 0;
      }
      c.runRevision = Math.max(c.runRevision, next.pipeline.runRevision || 0);
      setView(next);
      return true;
    },
    [reportId],
  );

  useEffect(() => {
    let closed = false,
      source = null,
      timer = null,
      failures = 0,
      polling = false;
    const Source = globalThis.EventSource;
    const clear = () => {
      clearTimeout(timer);
      timer = null;
    };
    async function poll() {
      if (closed) return;
      try {
        accept(await loadPipeline(reportId));
      } catch {
        /* keep last view; status already says polling */
      }
      timer = setTimeout(poll, POLL_MS);
    }
    function startPolling() {
      if (polling) return;
      polling = true;
      setStatus("polling");
      clear();
      poll();
      setTimeout(() => {
        if (!closed && polling) {
          polling = false;
          clear();
          connect();
        }
      }, SSE_RETRY_WHILE_POLLING);
    }
    function connect() {
      if (closed) return;
      if (!Source) return startPolling();
      source?.close();
      setStatus(failures ? "reconnecting" : "connecting");
      source = new Source(livePath(reportId) + liveQuery(cursor.current), {
        withCredentials: true,
      });
      const onView = (event) => {
        failures = 0;
        setStatus("live");
        try {
          accept(JSON.parse(event.data), event.type === "snapshot");
        } catch {
          /* ignore malformed frame */
        }
      };
      source.addEventListener("snapshot", onView);
      source.addEventListener("pipeline", onView);
      source.addEventListener("report_event", (event) => {
        try {
          const row = JSON.parse(event.data);
          if (row?.id)
            cursor.current.after = Math.max(
              cursor.current.after,
              Number(row.id) || 0,
            );
        } catch {
          /* ignore */
        }
      });
      source.addEventListener("run", (event) => {
        try {
          const delta = JSON.parse(event.data);
          const base = current.current;
          if (!base?.pipeline || delta.runId !== base.pipeline.runId) return;
          if ((delta.runRevision || 0) <= (base.pipeline.runRevision || 0))
            return;
          const nodes = (base.nodes || []).map((n) => {
            const changed = delta.nodes?.find((d) => d.id === n.id);
            return changed ? { ...n, ...changed } : n;
          });
          accept({
            ...base,
            nodes,
            pipeline: {
              ...base.pipeline,
              runRevision: delta.runRevision,
              activity: delta.activity ?? base.pipeline.activity,
            },
          });
        } catch {
          /* ignore */
        }
      });
      source.onerror = () => {
        source?.close();
        source = null;
        if (closed) return;
        failures += 1;
        if (failures >= 3) return startPolling();
        setStatus("reconnecting");
        timer = setTimeout(
          connect,
          BACKOFF[Math.min(failures - 1, BACKOFF.length - 1)],
        );
      };
    }
    connect();
    return () => {
      closed = true;
      clear();
      source?.close();
    };
  }, [reportId, accept]);

  // Re-read the authoritative view, e.g. after a reply that was not usable.
  const refresh = useCallback(
    async () => accept(await loadPipeline(reportId), true),
    [reportId, accept],
  );

  // offer() keeps per-run ordering: a slow reply older than what the live
  // stream already showed is accepted as valid but not rendered.
  return {
    view,
    status,
    apply: (next) => accept(next, true),
    offer: (next) => accept(next, false),
    refresh,
  };
}
