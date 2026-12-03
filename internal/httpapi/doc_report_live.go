package httpapi

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"

	"agentflow/internal/repo"
	"github.com/gin-gonic/gin"
)

func (h *docReportsHandlers) reportLive(c *gin.Context, actor repo.DocReportActor, q repo.DocReportRequest) {
	ctx := c.Request.Context()
	load := func() (map[string]any, error) {
		v, err := h.repo.DocReportOperation(ctx, actor, "pipeline", q)
		if err != nil {
			return nil, err
		}
		return v.(map[string]any), nil
	}
	view, err := load()
	if err != nil {
		reportError(c, err)
		return
	}
	if view["pipeline"] == nil {
		c.JSON(404, gin.H{"code": "pipeline_not_found"})
		return
	}
	after := q.After
	runID := c.Query("runId")
	revision, _ := strconv.Atoi(c.Query("runRevision"))
	if c.Query("after") == "" {
		pieces := strings.Split(c.GetHeader("Last-Event-ID"), ":")
		if len(pieces) == 3 {
			after, _ = strconv.ParseInt(pieces[0], 10, 64)
			runID = pieces[1]
			revision, _ = strconv.Atoi(pieces[2])
		}
	}
	c.Header("Content-Type", "text/event-stream; charset=utf-8")
	c.Header("Cache-Control", "no-store")
	c.Header("X-Accel-Buffering", "no")
	send := func(kind string, v any, id string, rev int) error {
		raw, err := json.Marshal(v)
		if err != nil {
			return err
		}
		_, err = fmt.Fprintf(c.Writer, "id: %d:%s:%d\nevent: %s\ndata: %s\n\n", after, id, rev, kind, raw)
		if err == nil {
			c.Writer.Flush()
		}
		return err
	}
	version := -1
	first := true
	poll := time.NewTicker(2 * time.Second)
	heartbeat := time.NewTicker(15 * time.Second)
	defer poll.Stop()
	defer heartbeat.Stop()
	for {
		p := view["pipeline"].(map[string]any)
		id := p["runId"].(string)
		rev := p["runRevision"].(int)
		row := p["rowVersion"].(int)
		if first {
			if send("snapshot", view, id, rev) != nil {
				return
			}
		} else if id != runID || rev != revision || version != row {
			if send("pipeline", view, id, rev) != nil {
				return
			}
		}
		// Events are paged independently of run revisions. A reconnect always
		// starts with a complete view even when a new run has a smaller revision.
		for {
			q.After = after
			q.Limit = 100
			value, err := h.repo.DocReportOperation(ctx, actor, "live_events", q)
			if err != nil {
				return
			}
			rows := value.([]repo.ReportLiveEvent)
			for _, e := range rows {
				after = e.ID
				if send("report_event", e, id, rev) != nil {
					return
				}
			}
			if len(rows) < 100 {
				break
			}
		}
		if id == runID && rev > revision {
			if send("run", gin.H{"runId": id, "runRevision": rev, "nodes": view["nodes"]}, id, rev) != nil {
				return
			}
		}
		runID, revision, version, first = id, rev, row, false
		select {
		case <-ctx.Done():
			return
		case <-heartbeat.C:
			if _, err := c.Writer.WriteString(": heartbeat\n\n"); err != nil {
				return
			}
			c.Writer.Flush()
		case <-poll.C:
		}
		view, err = load()
		if err != nil || view["pipeline"] == nil {
			return
		}
	}
}
