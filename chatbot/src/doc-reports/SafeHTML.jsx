import React, { useRef, useLayoutEffect } from "react";
import DOMPurify from "dompurify";
export function SafeHTML({ html, heading, onReference }) {
  const article = useRef(null);
  useLayoutEffect(() => {
    const root = article.current;
    root.replaceChildren(
      DOMPurify.sanitize(html, {
        RETURN_DOM_FRAGMENT: true,
        ADD_ATTR: ["data-source-number"],
      }),
    );
    for (const table of root.querySelectorAll("table")) {
      if (table.parentElement.classList.contains("dr-table")) continue;
      const wrap = document.createElement("div");
      wrap.className = "dr-table";
      wrap.tabIndex = 0;
      wrap.setAttribute("role", "region");
      wrap.setAttribute("aria-label", heading);
      table.before(wrap);
      wrap.append(table);
    }
  }, [html, heading]);
  return (
    <article
      ref={article}
      onClick={(e) => {
        const n = e.target.closest("button[data-source-number]");
        if (n) onReference?.(Number(n.dataset.sourceNumber));
      }}
    />
  );
}
