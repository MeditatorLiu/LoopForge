export const base = "#/reports";
export const segment = encodeURIComponent;
export const projectRoute = (id, tab = "") =>
  base + "/p/" + segment(id) + (tab ? "/" + tab : "");
export const reportRoute = (id, tab = "") =>
  base + "/r/" + segment(id) + (tab && tab !== "draft" ? "/" + tab : "");
export const sectionRoute = (id, section) =>
  reportRoute(id) + "/s/" + segment(section);
export const versionRoute = (id, ref) => reportRoute(id) + "/v/" + segment(ref);
export const changesRoute = (id, from, to) =>
  reportRoute(id) +
  "/changes" +
  (from && to ? "/" + segment(from) + ".." + segment(to) : "");

const versionRef = /^(draft|rev-\d+|v\d+(\.\d+)?)$/;
const projectTabs = new Set(["", "decisions", "context", "learnings", "settings"]);

export function parseRoute(hash) {
  if (hash === base) return { page: "home" };
  try {
    const [prefix, view, type, key, tail, sub, ...extra] = hash.split("/");
    if (prefix !== "#" || view !== "reports" || !key || extra.length)
      return null;
    const id = decodeURIComponent(key);
    if (type === "p") {
      const tab = tail ?? "";
      if (!projectTabs.has(tab) || sub !== undefined) return null;
      return { page: "project", id, tab };
    }
    if (type !== "r") return null;
    if (tail === undefined) return { page: "workspace", id, tab: "draft" };
    if (tail === "s" && sub)
      return {
        page: "workspace",
        id,
        tab: "draft",
        section: decodeURIComponent(sub),
      };
    if ((tail === "review" || tail === "context") && sub === undefined)
      return { page: "workspace", id, tab: tail };
    if (tail === "changes") {
      if (sub === undefined) return { page: "workspace", id, tab: "changes" };
      const [from, to, more] = sub.split("..");
      const a = decodeURIComponent(from || ""),
        b = decodeURIComponent(to || "");
      if (more === undefined && versionRef.test(a) && versionRef.test(b))
        return { page: "workspace", id, tab: "changes", from: a, to: b };
      return null;
    }
    if (tail === "v" && versionRef.test(sub))
      return { page: "version", id, ref: sub };
  } catch {
    /* malformed encoded segment */
  }
  return null;
}
