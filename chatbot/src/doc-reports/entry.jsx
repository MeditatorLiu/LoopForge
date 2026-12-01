export async function mount(host, ctx, isCurrent) {
  const { mountReports } = await import('./DocReportsApp.jsx');
  if (isCurrent()) return mountReports(host, ctx);
}

window.LoopForgeDocReports = { mount };
