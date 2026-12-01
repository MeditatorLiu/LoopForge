import React,{useEffect,useRef,useState} from 'react';
import {reportPath,spacePath,api} from './http';
import {sectionRoute,projectRoute} from './route';
import {useResource,useT,useShell,Action,Tabs,SafeHTML,Loading} from './ui';
import {useEditor} from './useEditor';
import {TeamPicker} from './Project';
import {Knowledge,Materials,Learnings} from './Panels';
import {Versions} from './Versions';
import {Comments,Review} from './Review';
import {Suggestions} from './Suggestions';

export function Workspace({route}){
  const path=reportPath(route.id);
  const loaded=useResource(async()=>{
    const data=await api(path);
    return {data,space:await api(spacePath(data.report.projectId))};
  },[path]);
  return loaded.value?<Workbench initial={loaded.value} route={route}/>:<Loading resource={loaded}/>;
}
function Workbench({initial,route}){
  const [data,D]=useState(initial.data),[space,S]=useState(initial.space),[epoch,U]=useState(0),[tab,T]=useState('materials'),[seen,V]=useState(['materials']);
  const t=useT(),shell=useShell(),editor=useRef(null),path=reportPath(route.id);
  const section=data.sections.find(s=>s.sectionId===route.section)||data.sections[0];
  const editable=data.allowedActions.includes('edit');
  async function flush(){await editor.current?.flush();}
  async function apply(next){
    D(next);setCounts({open:next.openComments,signature:''});U(i=>i+1);
    S(old=>({...old,releases:[...(next.releases||[]),...(old.releases||[]).filter(r=>r.reportId!==route.id)]}));
  }
  const refresh=async()=>apply(await api(path));
  async function mutate(method,suffix,payload){await flush();try{await apply(await api(path+suffix,method,payload));}catch(e){if(e.code==='structure_conflict')await refresh();throw e;}}
  const [counts,setCounts]=useState({open:data.openComments,signature:''});
  function sync(rows){setCounts({open:rows.filter(r=>r.status==='open').length,signature:JSON.stringify(rows.map(r=>[r.id,r.rowVersion]))});}
  const props={data,space,section,flush,refresh,apply};
  const title=data.report.state==='released'?data.latestRelease?.title:data.report.state==='in_review'&&!editable?(data.latestRevision?.title||t('历史送审稿（原始标题未记录）','Historical submission')):data.report.title;
  const labels=[['materials',t('资料','Materials')],['ai','AI'],['comments',t('评论','Comments')],['versions',t('版本','Versions')],['knowledge',t('知识','Knowledge')],['learnings',t('经验','Experience')]];
  return <><a href={projectRoute(space.projectId)}>{space.name}</a><h2>{title}</h2><Review key={data.report.stateVersion} {...props} open={counts.open} commentVersion={counts.signature} reloadCount={async()=>sync(await api(path+'/comments'))}/>
    <Metadata key={data.report.stateVersion} {...{data,space,mutate}}/>
    <div className="dr-bench"><nav aria-label={t('章节','Sections')}><h3>{t('章节','Sections')}</h3>
      {data.sections.map(s=><a key={s.sectionId} aria-current={section.sectionId===s.sectionId} href={sectionRoute(route.id,s.sectionId)}>{s.heading}</a>)}
      {editable&&<Action onClick={()=>mutate('POST','/sections',{afterSectionId:section.sectionId,baseStructureVersion:data.report.structureVersion})}>{t('添加章节','Add section')}</Action>}</nav>
    <Editor key={section.sectionId+':'+epoch} {...{editor,path,section,editable,data,mutate}} saved={updated=>D(old=>({...old,sections:old.sections.map(s=>s.sectionId===updated.sectionId?updated:s)}))}/>
    <aside><Tabs items={labels} value={tab} change={v=>{T(v);V(old=>old.includes(v)?old:[...old,v]);}}/>
      {seen.map(key=><div hidden={tab!==key} key={key}>
        {key==='versions'?<Versions data={data}/>:key==='comments'?<Comments {...props} sync={sync}/>:key==='materials'?<Materials {...props}/>:key==='knowledge'?<Knowledge {...props}/>:key==='learnings'?<Learnings {...props}/>:key==='ai'?<Suggestions {...props} active={tab===key}/>:null}
      </div>)}</aside></div></>;
}
function Metadata({data,space,mutate}){
  const t=useT(),[title,T]=useState(data.report.title);
  const ids=role=>data.participants.filter(p=>p.role===role).map(p=>p.userId);
  const [writers,W]=useState(ids('writer')),[reviewers,R]=useState(ids('reviewer'));
  const save=fields=>mutate('PATCH','',{expectedStateVersion:data.report.stateVersion,...fields});
  return <>{data.allowedActions.includes('rename')&&<details><summary>{t('修改报告标题','Rename report')}</summary><input aria-label={t('报告标题','Report title')} value={title} onChange={e=>T(e.target.value)}/><Action onClick={()=>save({title})}>{t('保存标题','Save title')}</Action></details>}
    {data.allowedActions.includes('assign')&&<details><summary>{t('报告成员分工','Report assignments')}</summary><TeamPicker space={space} role="writer" value={writers} onChange={W}/><TeamPicker space={space} role="reviewer" value={reviewers} onChange={R}/>
    <Action onClick={()=>save({writers,reviewers})}>{t('保存报告成员','Save assignments')}</Action></details>}</>;
}
function Editor({editor,path,data,section,editable,mutate,saved}){
  const t=useT(),shell=useShell(),session=useEditor(path,section,saved),{s,edit,flush}=session;
  const [preview,P]=useState(!editable),[result,H]=useState(null),[copy,C]=useState(false),body=useRef(),recovery=useRef();
  useEffect(()=>{editor.current=session;return()=>{editor.current=null;};},[]);
  useEffect(()=>{
    if(!preview)return;
    let active=true;
    const promise=editable?api('/api/doc-reports/preview','POST',{projectId:data.report.projectId,reportId:data.report.id,markdown:s.body}):api(path+'/sections/'+encodeURIComponent(section.sectionId)+'/preview');
    promise.then(v=>active&&H(v),e=>active&&H({error:e.message}));
    return()=>{active=false;};
  },[preview]);
  const readonly=!editable||s.frozen;
  const idx=data.sections.findIndex(v=>v.sectionId===section.sectionId);
  function move(delta){
    const order=data.sections.map(v=>v.sectionId);[order[idx],order[idx+delta]]=[order[idx+delta],order[idx]];
    return mutate('PUT','/structure',{order,baseStructureVersion:data.report.structureVersion});
  }
  function insert(mark){
    const node=body.current;const at=node.selectionStart;
    edit({body:s.body.slice(0,at)+mark+s.body.slice(node.selectionEnd)});node.focus();
  }
  return <section className="dr-sheet" onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==='s'){e.preventDefault();flush().catch(()=>{});}}}>
    <div className="dr-heading"><h3>{t('章节正文','Section text')}</h3><small role="status">{!editable?t('只读','Read only'):({saved:t('已保存','Saved'),dirty:t('待保存','Unsaved'),saving:t('保存中…','Saving…'),failed:t('未保存','Not saved')})[s.status]}</small></div>
    <Action onClick={()=>P(!preview)}>{preview?t('查看原文','Show source'):editable?t('预览','Preview'):t('查看排版','Show preview')}</Action>
    <div hidden={preview} onCompositionStart={()=>session.composition(true)} onCompositionEnd={()=>session.composition(false)}>
    <input aria-label={t('章节标题','Section title')} readOnly={readonly} value={s.heading} onChange={e=>edit({heading:e.target.value})}/>
    {!readonly&&<div className="dr-row">{[['## ',t('标题','Heading')],['- ',t('列表','List')],['**文字**',t('加粗','Bold')],['[[cite:]]',t('插入引用','Citation')]].map(([mark,label])=><Action key={mark} onClick={()=>insert(mark)}>{label}</Action>)}</div>}
    <textarea className="dr-body" ref={body} aria-label={t('章节正文','Section text')} readOnly={readonly} value={s.body} onChange={e=>edit({body:e.target.value})}/></div>
    {preview&&result&&<><SafeHTML html={result.html||''} heading={s.heading}/>{result.error}{result.lint?.map(l=><small key={l}>{l}</small>)}</>}
    {editable&&<details><summary>{t('章节操作','Section actions')}</summary><Action onClick={flush}>{t('立即保存','Save now')}</Action>
    {idx>0&&<Action onClick={()=>move(-1)}>{t('上移','Move up')}</Action>}{idx<data.sections.length-1&&<Action onClick={()=>move(1)}>{t('下移','Move down')}</Action>}
    {data.sections.length>1&&<Action onClick={async()=>{await flush();if(await shell.confirm({title:t('删除本章及其正文？','Delete section and text?'),danger:true}))await mutate('DELETE','/sections/'+encodeURIComponent(section.sectionId)+'?baseVersion='+s.base.version+'&baseStructureVersion='+data.report.structureVersion);}}>{t('删除本章','Delete section')}</Action>}</details>}
    {s.error&&<p role="alert">{s.error}</p>}
    {s.remote&&<><h4>{t('章节已有其他修改','Section changed elsewhere')}</h4><pre>{s.base.heading}{'\n'}{s.base.body}</pre><pre>{s.remote.heading}{'\n'}{s.remote.body}</pre>
    <Action onClick={()=>session.adopt(false)}>{t('采用服务端版本','Use server version')}</Action><Action onClick={async()=>{if(await shell.confirm({title:t('保存合并后的修改？','Save merged changes?')}))await session.adopt(true);}}>{t('保存合并后的修改','Save merged changes')}</Action></>}
    {s.frozen&&<><Action onClick={async()=>{C(true);requestAnimationFrame(()=>{recovery.current?.focus();recovery.current?.select();});try{await navigator.clipboard.writeText(s.heading+'\n'+s.body);}catch{/* selection is available on HTTP */}}}>{t('复制未保存文字','Copy unsaved text')}</Action>
    {copy&&<textarea ref={recovery} aria-label={t('未保存文字','Unsaved text')} readOnly value={s.heading+'\n'+s.body}/>}</>}
    {session.backup&&!s.error&&<div><p>{t('有一段未保存的文字','Unsaved text available')} {session.backup.baseVersion!==s.base.version&&t('基于较早版本','Based on an older version')}</p><pre>{session.backup.body}</pre><Action onClick={()=>edit({heading:session.backup.heading,body:session.backup.body})}>{t('恢复到编辑框','Restore text')}</Action><Action onClick={session.forget}>{t('丢弃','Discard')}</Action></div>}
  </section>;
}
