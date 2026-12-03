import { test, expect } from "vitest";
import {
  parseRoute,
  sectionRoute,
  versionRoute,
} from "../src/doc-reports/route";
import { newUUID } from "../src/doc-reports/ids";
test("round trips report and section identifiers without aliases", () => {
  expect(parseRoute(sectionRoute("a/b", "正文"))).toEqual({
    page: "workspace",
    id: "a/b",
    tab: "draft",
    section: "正文",
  });
  expect(parseRoute(versionRoute("doc", "v1.1")).ref).toBe("v1.1");
  expect(parseRoute("#/reports/r/%")).toBeNull();
  expect(parseRoute("#/something")).toBeNull();
});
test("generates a version four operation id", () =>
  expect(newUUID()).toMatch(/^[a-f\d-]{14}4[a-f\d-]{3}-[89ab]/));
