import test from 'node:test';
import assert from 'node:assert/strict';
import {loadApp} from '../lib/load-app.mjs';

test('report mount, denied leave, canonical route, disposal and superseded loads',async t=>{
  const app=await loadApp();t.after(app.close);
  const {window}=app,visits=[];let allowed=false,disposals=0;
  const instance={applyRoute:hash=>visits.push(hash),confirmLeave:()=>allowed,dispose:()=>disposals++};
  window.LoopForgeDocReports={mount:async(host,ctx,alive)=>{
    assert.equal(host.id,'reportsHost');assert.equal(ctx.route(),window.location.hash);assert.equal(alive(),true);
    return instance;
  }};
  window.history.replaceState(null,'','#/reports');await window.renderDocReportsView();
  await window.renderDocReportsView();assert.equal(await window.docReportsConfirmLeave(),false);
  window.history.pushState(null,'','#/reports/p/p');await window.docReportsApplyRoute();assert.equal(window.location.hash,'#/reports');
  allowed=true;window.history.pushState(null,'','#/reports/p/q');await window.docReportsApplyRoute();await window.docReportsApplyRoute();
  assert.deepEqual(visits,['#/reports/p/q']);window.docReportsDispose();assert.equal(disposals,1);
  const waiting=Promise.withResolvers();window.LoopForgeDocReports.mount=()=>waiting.promise;
  const late=window.docReportsApplyRoute();window.docReportsDispose();waiting.resolve(instance);await late;
  assert.equal(await window.docReportsConfirmLeave(),true);
});
