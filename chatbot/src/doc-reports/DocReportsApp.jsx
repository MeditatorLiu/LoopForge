import React from "react";
import { createRoot } from "react-dom/client";
import { parseRoute, base } from "./route";
import { setUser } from "./http";
import { VersionPage } from "./Versions";
import { Workspace } from "./Workspace";
import { Home, Project } from "./Project";
import { Shell } from "./ui";
import "./doc-reports.css";

export function mountReports(host, ctx) {
  const root = createRoot(host);
  const shell = { ...ctx, guard: { current: null } };
  setUser(ctx.user()?.id);
  function applyRoute(hash = ctx.route()) {
    const route = parseRoute(hash);
    root.render(
      <Shell.Provider value={shell}>
        {!route ? (
          <>
            <p role="alert">{ctx.t("找不到此页面", "Page not found")}</p>
            <a href={base}>{ctx.t("报告空间", "Report spaces")}</a>
          </>
        ) : route.page === "version" ? (
          <VersionPage key={route.id + ":" + route.ref} route={route} />
        ) : route.page === "workspace" ? (
          <Workspace key={route.id} route={route} />
        ) : route.page === "project" ? (
          <Project key={route.id} route={route} />
        ) : (
          <Home />
        )}
      </Shell.Provider>,
    );
  }
  applyRoute();
  return {
    applyRoute,
    confirmLeave: () => shell.guard.current?.() ?? true,
    dispose: () => root.unmount(),
  };
}
