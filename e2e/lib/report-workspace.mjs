import { expect } from "@playwright/test";
import { api } from "./api.mjs";
import { reportTeam } from "./doc-reports.mjs";
import { cfg } from "./env.mjs";
export async function preparedReport() {
  const team = await reportTeam(),
    { owner, writer, reviewer, project, headers } = team;
  const req = (actor, method, path, body) =>
    api(method, path, body, { cookie: actor.cookie, headers });
  const space = "/api/doc-report-spaces/" + project.id;
  await req(owner, "PUT", space, { enabled: true, rowVersion: 0 });
  for (const [actor, role] of [
    [writer, "writer"],
    [reviewer, "reviewer"],
  ])
    await req(owner, "PUT", space + "/roles/" + actor.id, { roles: [role] });
  const data = await req(owner, "POST", space + "/reports", {
    title: "澄湾河段校核",
    template: "standard",
    writers: [writer.id],
    reviewers: [reviewer.id],
  });
  return {
    ...team,
    data,
    req,
    space,
    path: "/api/doc-reports/" + data.report.id,
    href: "/#/reports/r/" + data.report.id,
  };
}
export async function login(page, actor, network = false) {
  const url = new URL(cfg.base);
  if (network) url.hostname = "loopforge-doc-report.test";
  const [name, value] = actor.cookie.split(";")[0].split("=");
  await page.context().addCookies([{ name, value, url: url.origin }]);
  return url.origin;
}
export async function checkHTTP(page) {
  expect(
    await page.evaluate(() => [
      window.isSecureContext,
      typeof crypto.randomUUID,
    ]),
  ).toEqual([false, "undefined"]);
}
