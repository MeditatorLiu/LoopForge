import {messages} from './messages';
import {newUUID} from './ids';
export const recovery = new Map();
const retries = new Map();
let user;
export function setUser(id) {
  if (id !== user) { recovery.clear(); retries.clear(); user = id; }
}
export const spacePath = id => '/api/doc-report-spaces/' + encodeURIComponent(id);
export const reportPath = id => '/api/doc-reports/' + encodeURIComponent(id);
export async function api(path, method = 'GET', body, signal) {
  const form = body instanceof FormData;
  const res = await fetch(path, {method, signal, credentials: 'same-origin', cache: 'no-store',
    headers: body === undefined || form ? {} : {'Content-Type': 'application/json'},
    body: form ? body : JSON.stringify(body)});
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = undefined; }
  if (res.status === 401 || data?.code === 'authentication_required') {
    setUser(undefined);
    location.replace('/login.html');
  }
  if (!res.ok || data === undefined) {
    const err = new Error(messages[data?.code] || ('服务暂时不可用（HTTP ' + res.status + '）。请稍后重试。'));
    throw Object.assign(err, {code: data?.code, status: res.status, current: data?.current});
  }
  return data;
}
export async function transition(report, op, params = {}) {
  const key = JSON.stringify([report.id, op, report.stateVersion, params]);
  if (!retries.has(key)) retries.set(key, newUUID());
  const value = await api(reportPath(report.id) + '/actions/' + op, 'POST',
    {...params, expectedStateVersion: report.stateVersion, idempotencyKey: retries.get(key)});
  retries.delete(key);
  return value;
}
