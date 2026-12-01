import React, {createContext, useContext, useEffect, useRef, useState} from 'react';
import DOMPurify from 'dompurify';
import HarnessSelect from '../HarnessSelect';
import SlidingTabs from '../SlidingTabs';
export const Shell = createContext(null);
export const useShell = () => useContext(Shell);
export const useT = () => useShell().t;
export function useResource(load, deps) {
  const [count, setCount] = useState(0);
  const [result, set] = useState({});
  const key=JSON.stringify(deps);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    Promise.resolve().then(() => load(controller.signal)).then(value => active && set({value,key}),
      error => active && set({error,key}));
    return () => {active = false; controller.abort();};
  }, [...deps, count]);
  return {...(result.key===key?result:{}), retry: () => setCount(n => n + 1)};
}
export function Loading({resource}) {
  const t = useT();
  return resource.error ? <div role="alert">{resource.error.message} <Action onClick={resource.retry}>{t('重试','Retry')}</Action></div> :
    <p role="status">{t('读取中…','Loading…')}</p>;
}
export function Action({onClick, children, primary, disabled, ...props}) {
  const [busy,setBusy] = useState(false), [error,setError] = useState('');
  const lock = useRef(false);
  return <><button type="button" className={'button' + (primary ? ' primary' : '')} {...props} disabled={disabled || busy}
    onClick={async () => {
      if (lock.current) return;
      lock.current = true; setBusy(true); setError('');
      try {await onClick();} catch(e) {setError(e.message);} finally {lock.current = false; setBusy(false);}
    }}>{children}</button>{error && <span role="alert">{error}</span>}</>;
}
export function Select({label, value, options, onChange, disabled}) {
  const t = useT();
  return <HarnessSelect ariaLabel={label} value={value} onChange={e => onChange(e.target.value)} disabled={disabled}
    options={options.map(([value,label]) => ({value,label}))} skipTranslation searchLabel={t('搜索选项','Search options')}
    placeholder={t('请选择','Select')} emptyLabel={t('没有匹配的选项','No matching options')}/>;
}
export function Tabs({items, value, change, label}) {
  return <SlidingTabs aria-label={label} activeSelector={'[aria-selected="true"]'}>{items.map(([key,text]) =>
    <button type="button" role="tab" key={key} aria-selected={key===value} onClick={() => change(key)}>{text}</button>)}</SlidingTabs>;
}
export function SafeHTML({html, heading, onReference}) {
  const article = useRef(null);
  useEffect(() => {
    const root = article.current;
    for (const table of root.querySelectorAll('table')) {
      if (table.parentElement.classList.contains('dr-table')) continue;
      const wrap = document.createElement('div');
      wrap.className='dr-table'; wrap.tabIndex=0; wrap.setAttribute('role','region');
      wrap.setAttribute('aria-label',heading); table.before(wrap); wrap.append(table);
    }
  }, [html, heading]);
  return <article ref={article} onClick={e => {
    const n=e.target.closest('button[data-source-number]'); if(n) onReference?.(Number(n.dataset.sourceNumber));
  }} dangerouslySetInnerHTML={{__html: DOMPurify.sanitize(html, {ADD_ATTR:['data-source-number']})}}/>;
}
