import React from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Shell } from "../src/doc-reports/ui";
import { useEditor } from "../src/doc-reports/useEditor";
import { api, recovery, setUser, transition } from "../src/doc-reports/http";
import { messages, english } from "../src/doc-reports/messages";
import { newUUID } from "../src/doc-reports/ids";

const section = { sectionId: "s", version: 1, heading: "签收", body: "45" },
  report = { id: "r", stateVersion: 2 };
const t = (zh, en) => zh;
function editor() {
  const shell = {
    user: () => ({ id: 7 }),
    t,
    guard: { current: null },
    confirm: vi.fn(async () => false),
  };
  const saved = vi.fn();
  const hook = renderHook(() => useEditor("/report", section, saved), {
    wrapper: ({ children }) => (
      <Shell.Provider value={shell}>{children}</Shell.Provider>
    ),
  });
  const session = () => hook.result.current;
  return { session, shell, saved, ...hook };
}
function response(data, status = 200) {
  return new Response(JSON.stringify(data), { status });
}
beforeEach(() => {
  setUser(7);
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  setUser(undefined);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
test("idempotency, authentication-scoped recovery, paired errors and HTTP UUIDs", async () => {
  expect(Object.keys(english).sort()).toEqual(Object.keys(messages).sort());
  vi.stubGlobal("crypto", { getRandomValues: (a) => a.fill(1) });
  expect(newUUID()).toBe("01010101-0101-4101-8101-010101010101");
  const payload = { bump: "minor" };
  fetch
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(response({ ok: true }));
  await expect(transition(report, "release", payload)).rejects.toThrow("网络");
  await expect(transition(report, "release", payload)).resolves.toEqual({
    ok: true,
  });
  const calls = fetch.mock.calls.map((c) => JSON.parse(c[1].body));
  expect(calls[0]).toEqual(calls[1]);
  expect(calls[0].expectedStateVersion).toBe(2);
  recovery.set("held", "local");
  setUser(7);
  expect(recovery.size).toBe(1);
  setUser(8);
  expect(recovery.size).toBe(0);
  vi.stubGlobal("crypto", {});
  expect(newUUID).toThrow();
  const abort = new DOMException("Aborted", "AbortError");
  fetch.mockRejectedValueOnce(abort);
  await expect(api("/x")).rejects.toBe(abort);
  fetch.mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
  await expect(api("/x")).rejects.toThrow("503");
  const f = new FormData();
  f.set("file", "text");
  fetch.mockResolvedValueOnce(response(null));
  await api("/files", "POST", f);
  expect(fetch.mock.lastCall[1].body).toBe(f);
});
test("serializes edits typed during a save and cancels the leave warning after acknowledgement", async () => {
  const { session, shell, saved } = editor();
  const gate = Promise.withResolvers();
  fetch
    .mockImplementationOnce(() => gate.promise)
    .mockResolvedValueOnce(response({ ...section, version: 3, body: "47" }));
  await expect(shell.guard.current()).resolves.toBe(true);
  act(() => session().edit({ body: "46" }));
  const unload = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  let task;
  act(() => {
    task = session().flush();
    session().edit({ body: "47" });
  });
  const guard = shell.guard.current();
  await act(async () => {
    gate.resolve(response({ ...section, body: "46", version: 2 }));
    await task;
  });
  expect(await guard).toBe(true);
  expect(saved).toHaveBeenCalledTimes(2);
  expect(
    fetch.mock.calls.map((c) => JSON.parse(c[1].body).baseVersion),
  ).toEqual([1, 2]);
  expect(session().s.status).toBe("saved");
});
for (const keep of [false, true])
  test("explicit conflict resolution, keep local = " + keep, async () => {
    const { session } = editor(),
      current = { ...section, heading: "校审稿", body: "46", version: 2 };
    fetch.mockResolvedValueOnce(
      response({ code: "section_conflict", current }, 409),
    );
    act(() => session().edit({ body: "47" }));
    await act(async () => {
      await expect(session().flush()).rejects.toThrow("合并");
    });
    expect(session().s.remote).toEqual(current);
    await expect(session().flush()).rejects.toThrow("合并");
    fetch.mockResolvedValueOnce(
      response({ ...current, body: "47", version: 3 }),
    );
    await act(() => session().adopt(keep));
    expect(session().s.body).toBe(keep ? "47" : "46");
    expect(session().s.status).toBe("saved");
    expect(recovery.size).toBe(0);
  });
test("composition, frozen text, stay, leave, restore and discard", async () => {
  vi.useFakeTimers();
  const { session, shell, unmount } = editor();
  act(() => {
    session().composition(true);
    session().edit({ body: "编辑" });
  });
  await vi.advanceTimersByTimeAsync(2000);
  expect(fetch).not.toHaveBeenCalled();
  await expect(session().flush()).rejects.toThrow("完成输入");
  expect(await shell.guard.current()).toBe(false);
  fetch.mockResolvedValueOnce(response({ code: "draft_frozen" }, 403));
  act(() => session().composition(false));
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(session().s.frozen).toBe(true);
  expect(session().backup.body).toBe("编辑");
  shell.confirm.mockResolvedValueOnce(true);
  expect(await shell.guard.current()).toBe(true);
  expect(await shell.guard.current()).toBe(true);
  unmount();
  const next = editor();
  expect(next.session().backup.baseVersion).toBe(1);
  act(() => next.session().forget());
  expect(next.session().backup).toBeUndefined();
  next.session().discard();
});
test("pending timeout keeps the editor alive and a late response after unmount cannot write to another section", async () => {
  vi.useFakeTimers();
  const { session, shell, unmount, saved } = editor(),
    gate = Promise.withResolvers();
  fetch.mockReturnValue(gate.promise);
  act(() => session().edit({ body: "待保存" }));
  let guard;
  act(() => {
    guard = shell.guard.current();
  });
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(await guard).toBe(false);
  expect(shell.confirm.mock.calls[0][0].message).toContain("正在保存");
  unmount();
  gate.resolve(response({ ...section, version: 2, body: "待保存" }));
  await vi.advanceTimersByTimeAsync(0);
  expect(saved).not.toHaveBeenCalled();
});

test("composition beginning during a pending save keeps new text and title until composition ends", async () => {
  const { session } = editor(),
    gate = Promise.withResolvers();
  fetch
    .mockReturnValueOnce(gate.promise)
    .mockResolvedValueOnce(
      response({ ...section, heading: "补测", body: "47", version: 3 }),
    );
  const leaveEvent = () => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };
  expect(leaveEvent()).toBe(false);
  act(() => session().edit({ body: "46" }));
  let save;
  act(() => {
    save = session().flush();
    session().composition(true);
    session().edit({ heading: "补测", body: "47" });
  });
  await act(async () => {
    gate.resolve(response({ ...section, body: "46", version: 2 }));
    await save;
  });
  expect(session().s.status).toBe("dirty");
  act(() => session().composition(false));
  await act(() => session().flush());
  expect(session().s.base.version).toBe(3);
  session().discard();
  expect(leaveEvent()).toBe(false);
});
test("authentication-required clears cached recovery and empty success is handled", async () => {
  vi.stubGlobal("location", { replace: vi.fn() });
  recovery.set("note", "local");
  fetch.mockResolvedValueOnce(
    response({ code: "authentication_required" }, 401),
  );
  await expect(api("/report")).rejects.toThrow("登录");
  expect(location.replace).toHaveBeenCalledWith("/login.html");
  expect(recovery.size).toBe(0);
  fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect(await api("/report", "DELETE")).toBeNull();
});
