// The shell owns navigation and login. Report components mount only while this view is active.
Object.assign(window.LF_I18N_EN || {}, { '业务报告': 'Reports' });
(() => {
  let mounted, loading, generation = 0;
  let currentHash = '';
  window.docReportsConfirmLeave = async () => !mounted || mounted.confirmLeave();
  window.docReportsRestoreRoute = () => history.pushState(null, '', currentHash);
  window.renderDocReportsView = async () => {
    if (mounted || loading) return;
    const ticket = ++generation;
    loading = true;
    try {
      if (!window.LoopForgeDocReports) await import('/chatbot/doc-reports.js');
      if (ticket !== generation) return;
      const instance = await window.LoopForgeDocReports.mount(document.getElementById('reportsHost'), {
        route: () => location.hash,
        user: () => state.currentUser,
        preferredProjectId: () => state.projectFilter,
        t: (zh, en) => window.lfT(zh, en),
        confirm: opts => afConfirm(opts),
        toast: (message, kind) => toast(message, kind),
        navigate: hash => { location.hash = hash; },
      }, () => ticket === generation);
      if (ticket !== generation) return;
      mounted = instance;
      currentHash = location.hash;
    } catch (error) {
      if (ticket === generation) toast(error.message, 'err');
    } finally {
      if (ticket === generation) loading = false;
    }
  };
  window.docReportsApplyRoute = async () => {
    if (!mounted) return window.renderDocReportsView();
    const target = location.hash;
    if (target === currentHash) return;
    const allowed = await mounted.confirmLeave(target);
    if (location.hash !== target || !mounted) return;
    if (!allowed) return window.docReportsRestoreRoute();
    currentHash = target;
    mounted.applyRoute(target);
  };
  window.docReportsDispose = () => {
    ++generation;
    loading = false;
    mounted?.dispose();
    mounted = null;
  };
})();
