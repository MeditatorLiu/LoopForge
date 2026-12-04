// The dev-only fixture preview must never reach the production bundle.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "vitest";

// vitest runs from the chatbot package root.
const root = process.cwd();
const src = join(root, "src/doc-reports");
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

test("no production report module imports the fixture preview", () => {
  const offenders = walk(src)
    .filter((f) => !relative(src, f).startsWith("dev-fixtures"))
    .filter((f) =>
      /dev-fixtures|LF_DOC_REPORTS_FIXTURE/.test(readFileSync(f, "utf8")),
    );
  expect(offenders).toEqual([]);
});

test("the production build config has no fixture entry", () => {
  const config = readFileSync(join(root, "vite.config.js"), "utf8");
  expect(config).not.toMatch(/fixture/i);
  expect(readFileSync(join(root, "index.html"), "utf8")).not.toMatch(
    /fixture/i,
  );
});

test("built assets, when present, carry no fixture marker", () => {
  const out = join(root, "../web/native-chat");
  if (!existsSync(out)) return;
  const hits = walk(out).filter(
    (f) =>
      /\.(js|html|css)$/.test(f) &&
      readFileSync(f, "utf8").includes("LF_DOC_REPORTS_FIXTURE"),
  );
  expect(hits).toEqual([]);
});
