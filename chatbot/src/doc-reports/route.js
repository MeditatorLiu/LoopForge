export const base = "#/reports";
export const segment = encodeURIComponent;
export const projectRoute = (id, tab = "") =>
  base + "/p/" + segment(id) + (tab ? "/" + tab : "");
export const reportRoute = (id) => base + "/r/" + segment(id);
export const sectionRoute = (id, section) =>
  reportRoute(id) + "/s/" + segment(section);
export const versionRoute = (id, ref) => reportRoute(id) + "/v/" + segment(ref);
export function parseRoute(hash) {
  if (hash === base) return { page: "home" };
  try {
    const [prefix, view, type, key, tail, sub, ...extra] = hash.split("/");
    if (prefix !== "#" || view !== "reports" || !key || extra.length)
      return null;
    const id = decodeURIComponent(key);
    if (
      type === "p" &&
      sub === undefined &&
      [
        undefined,
        "queue",
        "materials",
        "knowledge",
        "learnings",
        "settings",
      ].includes(tail)
    )
      return { page: "project", id, tab: tail || "" };
    if (type !== "r") return null;
    if (tail === undefined || (tail === "s" && sub))
      return { page: "workspace", id, section: sub && decodeURIComponent(sub) };
    if (tail === "v" && /^(draft|rev-\d+|v\d+(\.\d+)?)$/.test(sub))
      return { page: "version", id, ref: sub };
  } catch {
    /* malformed encoded segment */
  }
  return null;
}
