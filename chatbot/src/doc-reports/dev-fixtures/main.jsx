// LF_DOC_REPORTS_FIXTURE — development preview only. Mounts the real report
// views inside a minimal stand-in of the workbench shell (56px rail, static
// page heading, Harness tokens) with synthetic data. Not acceptance evidence.
import "../../../../web/app/sliding-tabs.css";
import "../../../../web/app/harness-ui.css";
import { installFixtures } from "./server";

const q = new URLSearchParams(location.search);
const scenario = q.get("scenario") || "signoff";
const lang = q.get("lang") === "en" ? "en" : "zh";
const theme = q.get("theme") === "dark" ? "dark" : "light";
document.documentElement.dataset.theme = theme;
document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
window.lfT = (zh, en) => (lang === "en" ? en : zh);
installFixtures(scenario);

const routes = {
  project: "#/reports/p/p-river",
  "composer-ready": "#/reports/p/p-river",
  home: "#/reports",
};
if (!location.hash.startsWith("#/reports"))
  location.hash =
    routes[scenario] ||
    "#/reports/r/r-river" + (q.get("tab") ? "/" + q.get("tab") : "");

const toastHost = document.getElementById("fixture-toast");
const { mountReports } = await import("../DocReportsApp.jsx");
const app = mountReports(document.getElementById("reportsHost"), {
  route: () => location.hash,
  user: () => ({ id: 11 }),
  preferredProjectId: () => "p-river",
  t: window.lfT,
  // The real shell opens afConfirm; the preview confirms and shows what was asked.
  confirm: async (opts) => {
    toastHost.textContent = "已确认（样例）：" + (opts.title || "");
    return true;
  },
  toast: (message) => {
    toastHost.textContent = message;
  },
  navigate: (hash) => {
    location.hash = hash;
  },
});
window.addEventListener("hashchange", () => app.applyRoute(location.hash));
