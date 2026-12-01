import React from 'react';
import {createRoot} from 'react-dom/client';
import './doc-reports.css';

export function mountReports(host, ctx) {
  const root = createRoot(host);
  function applyRoute() {
    root.render(<h2>{ctx.t('我的项目', 'My projects')}</h2>);
  }
  applyRoute();
  return {applyRoute, confirmLeave: async () => true, dispose: () => root.unmount()};
}
