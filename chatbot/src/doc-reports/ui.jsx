import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import SlidingTabs from "../SlidingTabs";
export const Shell = createContext(null);
export const useShell = () => useContext(Shell);
export const useT = () => useShell().t;
export function useResource(load, deps) {
  const [count, setCount] = useState(0);
  const [result, set] = useState({});
  const key = JSON.stringify(deps);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    Promise.resolve()
      .then(() => load(controller.signal))
      .then(
        (value) => active && set({ value, key }),
        (error) => active && set({ error, key }),
      );
    return () => {
      active = false;
      controller.abort();
    };
  }, [...deps, count]);
  return {
    ...(result.key === key ? result : {}),
    retry: () => setCount((n) => n + 1),
  };
}
export function Loading({ resource }) {
  const t = useT();
  return resource.error ? (
    <div role="alert">
      {resource.error.message}{" "}
      <Action onClick={resource.retry}>{t("重试", "Retry")}</Action>
    </div>
  ) : (
    <p role="status">{t("读取中…", "Loading…")}</p>
  );
}
export function Action({ onClick, children, primary, disabled, ...props }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  return (
    <>
      <button
        type="button"
        className={"button" + (primary ? " primary" : "")}
        {...props}
        disabled={disabled || busy}
        onClick={async () => {
          if (lock.current) return;
          lock.current = true;
          setBusy(true);
          setError("");
          try {
            await onClick();
          } catch (e) {
            setError(e.message);
          } finally {
            lock.current = false;
            setBusy(false);
          }
        }}
      >
        {children}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
export { Select } from "./ReportSelect";
export function Tabs({ items, value, change, label }) {
  return (
    <SlidingTabs aria-label={label} activeSelector={'[aria-selected="true"]'}>
      {items.map(([key, text]) => (
        <button
          type="button"
          role="tab"
          key={key}
          aria-selected={key === value}
          onClick={() => change(key)}
        >
          {text}
        </button>
      ))}
    </SlidingTabs>
  );
}
export { SafeHTML } from "./SafeHTML";
