'use strict';
(() => {
const app = document.getElementById('app');
const $ = (id) => document.getElementById(id);
const state = { page: 'projects', projects: [], projectId: null, detail: null, job: null, draft: null, selection: null, timer: null, revision: 0, jobRequest: 0, reference: false };
const links = {
  projects: '/api/projects',
  project: (id) => '/api/projects/' + encodeURIComponent(id),
  jobs: (id) => '/api/jobs/' + encodeURIComponent(id),
  asset: (project, id) => links.project(project) + '/assets/' + encodeURIComponent(id)
};
const statuses = {
  queued: ['排队中','busy'], pending: ['排队中','busy'], running: ['处理中','busy'], processing: ['处理中','busy'],
  review: ['待复核','wait'], needs_review: ['待复核','wait'], ready_for_review: ['待复核','wait'], ready: ['待复核','wait'], candidate: ['待复核','wait'],
  approved: ['已批准','ok'], exported: ['已批准','ok'], completed: ['处理完成','ok'], succeeded: ['处理完成','ok'], done: ['处理完成','ok'],
  failed: ['处理失败','bad'], error: ['处理失败','bad'], cancelled: ['已取消','bad']
};
const KIND = {container:'容器',sprite:'图像',label:'文本',button:'按钮',layout:'布局'};
const busy = (job) => ['queued','pending','running','processing'].includes(job?.status);
const failed = (job) => ['failed','error','cancelled'].includes(job?.status);
const approved = (job) => ['approved','exported'].includes(job?.status);
const nameOf = (entry, fallback = '未命名') => entry?.name || entry?.filename || fallback;
const elapsed = (size) => typeof size === 'number' ? (size < 1024 ? size + ' B' : size < 1048576 ? (size/1024).toFixed(1) + ' KB' : (size/1048576).toFixed(1) + ' MB') : '';
const imageFile = (asset) => String(asset?.mime || asset?.mimeType || asset?.contentType || '').startsWith('image/') || /\.(png|jpe?g|webp|gif|avif)$/i.test(nameOf(asset, ''));
const array = (payload,key) => Array.isArray(payload) ? payload : Array.isArray(payload?.[key]) ? payload[key] : [];
const dup = (value) => value == null ? null : JSON.parse(JSON.stringify(value));
const errText = (error, fallback = '暂时无法完成，请重试。') => typeof error === 'string' && error ? error : typeof error?.message === 'string' ? error.message : fallback;
function el(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);
  for (const [k,v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') element.className = v;
    else if (k === 'text') element.textContent = String(v);
    else if (k === 'onclick') element.addEventListener('click', v);
    else if (k === 'onchange') element.addEventListener('change', v);
    else element.setAttribute(k, v === true ? '' : String(v));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') element.append(document.createTextNode(String(child)));
    else element.append(child);
  }
  return element;
}
const button = (text, fn, cls = 'secondary') => el('button', { type: 'button', class: cls, onclick: fn }, text);
const link = (text, href, cls = 'secondary') => el('a', { class: cls, href, download: true }, text);
const empty = (text) => el('p',{class:'empty'},text);
const muted = (text) => el('p',{class:'muted small'},text);
const pill = (job) => {
  const label = statuses[job?.status] || [job?.status || '未知状态',''];
  return el('span',{class:'status-pill ' + label[1]},label[0]);
};
let noticeTimer;
function notice(message, isError = false) {
  const box = $('notice'); box.textContent = message; box.className = 'notice' + (isError ? ' error' : '');
  clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { box.textContent = ''; }, isError ? 7500 : 3500);
}
async function request(path, body, secrets = []) {
  const cfg = typeof body === 'undefined' ? undefined : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)};
  let response;
  try { response = await fetch(path,cfg); }
  catch { throw new Error('无法连接服务，请稍后再试。'); }
  const json = await response.json().catch(() => null);
  if (!response.ok) {
    let message = errText(json?.error ?? json?.message, '服务请求失败（' + response.status + '）。');
    for (const token of secrets) if (token) message = message.split(token).join('［已隐藏］');
    throw new Error(message);
  }
  return json;
}
function asyncClick(btn, run) {
  return async (event) => {
    event?.preventDefault();
    if (btn.disabled) return;
    btn.disabled = true;
    try { await run(); }
    catch (error) { notice(errText(error),true); }
    finally { btn.disabled = btn.id === 'save-model' && $('model-id')?.disabled === true; }
  };
}
function refreshNav() {
  for (const name of ['projects','tasks','settings']) {
    const b=$('nav-'+name), active=state.page===name;
    b.classList.toggle('active',active);
    b.setAttribute('aria-current',active?'page':'false');
  }
}
function setSettingsPill(settings) {
  const p = $('settings-pill');
  if (!settings) {p.textContent = '模型状态未知'; p.className = 'status-pill'; return;}
  p.textContent = settings.configured ? '模型已配置' : '模型未配置';
  p.className = 'status-pill ' + (settings.configured ? 'ok' : 'wait');
}
function inWorkspace(rev) { return state.page === 'projects' && rev === state.revision; }
function showPage(page) {
  previewObserver?.disconnect();
  const oldSecret = $('api-key'); if (oldSecret) oldSecret.value = '';
  clearTimeout(state.timer);
  state.page = page;
  const rev = ++state.revision;
  refreshNav();
  if (page === 'tasks') return mountTasks(rev);
  app.replaceChildren($((page === 'settings' ? 'settings' : 'workspace') + '-template').content.cloneNode(true));
  if (page === 'settings') return mountSettings(rev);
  const form = $('new-project-form');
  $('new-project').addEventListener('click',() => { form.hidden = !form.hidden; if (!form.hidden) $('project-name').focus(); });
  const create = form.querySelector('button[type=submit]');
  form.addEventListener('submit', asyncClick(create,async () => {
    const name = $('project-name').value.trim();
    if (!name) throw new Error('请输入项目名称。');
    const payload = await request(links.projects,{name});
    if (!inWorkspace(rev)) return;
    form.reset(); form.hidden = true;
    const p = payload?.project || payload;
    notice('项目已创建。');
    await loadWorkspace(rev,p?.id || null);
  }));
  $('content').replaceChildren(muted('正在读取项目…'));
  return loadWorkspace(rev,state.projectId);
}
async function mountTasks(rev) {
  const block=el('section',{class:'settings'},
    el('p',{class:'eyebrow'},'工作台 / 任务'),el('h1',{},'最近的处理任务'),
    el('p',{class:'lede'},'查看各项目最近 100 条任务，不用逐个打开。'));
  const panel=el('div',{class:'panel'},muted('正在读取任务…'));
  block.append(el('div',{class:'actions'},button('刷新',()=>mountTasks(rev))),panel);
  app.replaceChildren(block);
  try {
    const result=await request('/api/jobs');
    if (state.page!=='tasks'||state.revision!==rev||!panel.isConnected) return;
    const jobs=array(result,'jobs');
    if (!jobs.length) {panel.replaceChildren(empty('当前没有任务。'));return;}
    panel.replaceChildren(...jobs.map(j=>{
      const open=button('打开任务',async()=>{
        state.projectId=j.projectId;
        await showPage('projects');
        if (state.page==='projects'&&state.projectId===j.projectId&&state.detail) selectJob(j.id,true);
      });
      return el('div',{class:'task-row'},el('div',{},el('strong',{},nameOf(j)),muted(j.projectName||'项目')),pill(j),open);
    }));
  } catch(e) {if(panel.isConnected)panel.replaceChildren(empty(errText(e)));}
}
async function loadWorkspace(rev, chosen) {
  try {
    const data = await request(links.projects);
    if (!inWorkspace(rev)) return;
    state.projects = array(data,'projects');
    renderProjects();
    const id = state.projects.find(p=>p.id===chosen)?.id ?? state.projects[0]?.id;
    if (id == null) {
      $('content').replaceChildren(el('p',{class:'eyebrow'},'工作台'),el('h1',{},'开始整理游戏界面'),
        el('p',{class:'lede'},'创建项目，把同一界面的图片、ZIP 和字体放在一次导入中。参考截图可以单独提供。'),
        button('新建项目',()=> { $('new-project-form').hidden=false; $('project-name').focus(); },'primary'));
      return;
    }
    await selectProject(id);
  } catch (error) { if (inWorkspace(rev)) $('content').replaceChildren(empty(errText(error)),button('重新加载',()=>loadWorkspace(rev,chosen))); }
}
function renderProjects() {
  const list = $('project-list'); if (!list) return;
  list.replaceChildren(...state.projects.map(p => el('li',{},el('button',{
    type:'button',class:'project-link'+(p.id===state.projectId?' selected':''),'aria-current':p.id===state.projectId?'true':null,
    onclick:()=> { if (p.id!==state.projectId || !state.detail) selectProject(p.id); }
  },nameOf(p)))));
  if (!state.projects.length) list.append(el('li',{class:'small muted'},'还没有项目'));
}
async function selectProject(id) {
  clearTimeout(state.timer);
  const local = ++state.jobRequest;
  state.projectId = id; state.detail = null; state.job = null; state.draft = null;
  renderProjects();
  $('content').replaceChildren(muted('正在读取项目…'));
  try {
    const detail = await request(links.project(id));
    if (state.page !== 'projects' || local!==state.jobRequest) return;
    state.detail = detail;
    renderProjectContent();
    const latestActive = array(detail,'jobs').find(busy);
    if (latestActive) selectJob(latestActive.id, false);
  } catch (error) {
    if (state.page==='projects' && local===state.jobRequest) $('content').replaceChildren(empty(errText(error)),button('重新加载',()=>selectProject(id)));
  }
}
const filesAttr = '.png,.jpg,.jpeg,.webp,.zip,.ttf,.otf';
const imageAttr = '.png,.jpg,.jpeg,.webp';
function inputLine(id,label,attrs) {
  return el('div',{},el('label',{for:id},label),el('input',{id,...attrs}));
}
function renderProjectContent() {
  const detail = state.detail;
  const project = detail?.project || state.projects.find(p=>p.id===state.projectId);
  const count = array(detail,'jobs').length;
  const form = el('form',{class:'form-grid',id:'job-form'}, 
    inputLine('job-name','任务名称',{placeholder:'例如：大厅首轮整理',maxlength:80,required:true}),
    inputLine('job-files','素材文件',{type:'file',accept:filesAttr, multiple:true}),
    el('small',{class:'muted'},'可同时选图片、ZIP 和字体。把同一界面相关素材放在这次导入中。'),
    inputLine('job-reference','参考截图（可选）',{type:'file',accept:imageAttr}),
    el('small',{class:'muted'},'参考截图用来判断整体位置，不会混入待排版切图。'),
    el('details',{},el('summary',{},'设置画布尺寸（可选）'),
      el('div',{class:'dimensions'},inputLine('job-width','宽',{type:'number',min:1,max:16384,step:1,placeholder:'自动'}),
        inputLine('job-height','高',{type:'number',min:1,max:16384,step:1,placeholder:'自动'}))),
    el('div',{class:'actions'},el('button',{type:'submit',class:'primary',id:'submit-job'},'导入并开始处理')),
    el('p',{id:'job-error',class:'inline-error',role:'alert',hidden:true})
  );
  const review = el('section',{id:'job-review',class:'panel job-review',hidden:true});
  $('content').replaceChildren(
    el('div',{class:'project-header'},el('div',{},el('p',{class:'eyebrow'},'工作台 / 项目'),el('h1',{},nameOf(project)),
      el('p',{class:'lede'},'导入同一界面的素材，再核对节点、建议和预览。')),
      link('下载整个项目 ZIP',links.project(state.projectId)+'/export.zip')),
    el('div',{class:'content-grid'},el('div',{},
      el('section',{class:'panel'},el('h2',{},'导入素材'),form),
      el('section',{class:'panel'},el('div',{class:'pane-head'},el('h2',{},'处理任务'),el('span',{id:'job-count',class:'muted small'},count+' 个')),
        el('div',{id:'jobs-list'}))),
      el('section',{class:'panel'},el('div',{class:'pane-head'},el('h2',{},'素材库'),el('span',{id:'asset-count',class:'muted small'})),
        el('p',{class:'muted small'},'查看和下载这个项目中已导入的素材。'),
        el('div',{class:'asset-search'},el('label',{for:'asset-search'},'搜索素材'),el('input',{id:'asset-search',type:'search',placeholder:'按文件名或标签搜索'})),el('div',{id:'assets-list'}))),
    review);
  $('asset-search').addEventListener('input',renderAssets);
  renderJobs(); renderAssets();
  const submit = $('submit-job');
  form.addEventListener('submit',asyncClick(submit,async () => {
    const pid=state.projectId;
    const revision=state.revision;
    const alert=$('job-error'); alert.hidden=true; alert.textContent='';
    try {
      const inputFiles=Array.from($('job-files').files);
      const ref=$('job-reference').files[0];
      const extension=/(\.png|\.jpe?g|\.webp|\.zip|\.ttf|\.otf)$/i;
      if (!inputFiles.length && !ref) throw new Error('请至少上传切图或参考截图。');
      if (inputFiles.some(f => !extension.test(f.name))) throw new Error('素材格式须为 PNG、JPG、WebP、ZIP、TTF 或 OTF。');
      if ([...inputFiles,...(ref?[ref]:[])].reduce((n,f)=>n+f.size,0)>32*1024*1024) throw new Error('本次上传超过 32 MiB，请分批缩小后再试。');
      if (ref && !/\.(png|jpe?g|webp)$/i.test(ref.name)) throw new Error('参考截图必须是 PNG、JPG 或 WebP。');
      const width=$('job-width').value, height=$('job-height').value;
      if ((width && !height) || (height && !width)) throw new Error('请同时填写画布宽和高，或都留空。');
      const name=$('job-name').value.trim();
      if (!name) throw new Error('请输入任务名称。');
      const body={name,files:await Promise.all(inputFiles.map(encodeFile))};
      if (ref) body.reference=await encodeFile(ref);
      if (width && height) {body.width=Number(width);body.height=Number(height);}
      if (!inWorkspace(revision) || pid!==state.projectId) return;
      const data=await request(links.project(pid)+'/jobs',body);
      if (!inWorkspace(revision) || pid!==state.projectId) return;
      form.reset(); const job=data?.job || data;
      if (job?.id == null) throw new Error('任务返回缺少编号。');
      state.detail.jobs=[job,...array(state.detail,'jobs').filter(j=>j.id!==job.id)];
      renderJobs(); notice('已提交任务，处理状态会自动更新。');
      selectJob(job.id, true);
      refreshDetail(pid);
    } catch (e) {alert.textContent=errText(e);alert.hidden=false;}
  }));
}
function encodeFile(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('无法读取文件「'+file.name+'」。'));
    reader.onload = () => { const data=String(reader.result); resolve({name:file.name,content:data.slice(data.indexOf(',')+1)}); };
    reader.readAsDataURL(file);
  });
}
async function refreshDetail(pid) {
  const revision=state.revision;
  try {
    const d=await request(links.project(pid));
    if (!inWorkspace(revision) || pid!==state.projectId) return;
    state.detail=d;
    renderJobs(); renderAssets();
  } catch { /* retain the latest usable state if background refresh is interrupted */ }
}
function renderJobs() {
  const box=$('jobs-list'); if (!box) return;
  const all=array(state.detail,'jobs');
  $('job-count').textContent=all.length+' 个';
  if (!all.length) {box.replaceChildren(empty('暂无任务。导入素材后，会在这里看到处理状态。'));return;}
  box.replaceChildren(el('ul',{class:'job-list'},all.map(j=>el('li',{},
    el('div',{class:'job-name'},el('button',{type:'button',onclick:()=>selectJob(j.id,true),'aria-current':state.job?.id===j.id?'true':null},
      nameOf(j,'任务 ' + j.id))),
    pill(state.job?.id===j.id?state.job:j)))));
}
function renderAssets() {
  const box=$('assets-list'); if (!box) return;
  const all=array(state.detail,'assets');
  const query=($('asset-search')?.value||'').trim().toLocaleLowerCase('zh-CN');
  const tags=(a)=>Array.isArray(a.tags)?a.tags:[];
  const matching=query?all.filter(a=>[nameOf(a),...tags(a)].some(x=>String(x).toLocaleLowerCase('zh-CN').includes(query))):all;
  $('asset-count').textContent=query?(matching.length+' / '+all.length+' 个'):(all.length+' 个');
  if (!all.length) {box.replaceChildren(empty('暂时没有素材。'));return;}
  if (!matching.length) {box.replaceChildren(empty('没有匹配的素材。试试其他名称或标签。'));return;}
  box.replaceChildren(el('ul',{class:'asset-list'},matching.map(a=>{
    const href=links.asset(state.projectId,a.id);
    const image=imageFile(a)?el('img',{class:'thumb',src:href,alt:'',loading:'lazy'}):el('span',{class:'file-kind'},nameOf(a,'').split('.').at(-1).slice(0,8).toUpperCase()||'文件');
    const uses=Array.isArray(a.usedBy)?a.usedBy.length:null;
    const more=el('div',{class:'muted small'},[elapsed(a.size??a.byteLength),uses==null?null:('用于 '+uses+' 个任务')].filter(Boolean).join(' · '));
    const labels=tags(a).length?el('div',{class:'asset-tags'},tags(a).slice(0,8).map(t=>el('span',{class:'file-kind'},String(t)))):null;
    return el('li',{},el('div',{class:'asset-details'},image,el('div',{},el('div',{},nameOf(a)),more,labels)),
      link('下载',href));
  })));

}
async function selectJob(id, focus) {
  clearTimeout(state.timer);
  const req=++state.jobRequest;
  const review=$('job-review'); if (!review) return;
  state.job=null;state.draft=null;state.selection=null;state.reference=false;
  review.hidden=false; review.replaceChildren(muted('正在读取任务…'));
  if (focus) review.scrollIntoView({block:'start',behavior:'smooth'});
  await loadJob(id,req);
}
async function loadJob(id,req) {
  if (state.page!=='projects' || req!==state.jobRequest) return;
  try {
    const payload=await request(links.jobs(id));
    if (state.page!=='projects' || req!==state.jobRequest) return;
    const prev=state.job;
    state.job=payload?.job || payload;
    if (!state.job) throw new Error('任务不存在。');
    if (!prev || prev.status!==state.job.status) {
      state.draft=dup(state.job.plan);
      renderReview();
      if (prev && !busy(state.job)) refreshDetail(state.projectId);
    }
    renderJobs();
    if (busy(state.job)) state.timer=setTimeout(()=>loadJob(id,req),1250);
  } catch(error) {
    if ($('job-review') && req===state.jobRequest) {
      const review=$('job-review');
      if (state.job && busy(state.job)) {
        const msg=review.querySelector('[data-poll-info]');
        if (msg) msg.textContent='状态连接暂时中断，正在重试…';
        state.timer=setTimeout(()=>loadJob(id,req),2500);
      } else review.replaceChildren(empty(errText(error)),button('重新加载',()=>selectJob(id,false)));
    }
  }
}
function reviewHeader(job) {
  const tools=[];
  if (approved(job)) tools.push(link('下载此任务 ZIP',links.jobs(job.id)+'/export.zip','primary'));
  if (failed(job)) {
    const retry=button('重试任务',()=>{},'primary');
    retry.addEventListener('click',asyncClick(retry,async()=>{
      const old=job.id; const token=state.jobRequest; const pid=state.projectId;
      const result=await request(links.jobs(old)+'/retry',{});
      if (token!==state.jobRequest) return;
      selectJob(result?.job?.id || result?.id || old,false);
      refreshDetail(pid);
    }));
    tools.push(retry);
  }
  return el('div',{class:'project-header'},el('div',{},el('p',{class:'eyebrow'},'工作台 / 任务详情'),el('h2',{},nameOf(job,'任务 '+job.id)),pill(job)),
    el('div',{class:'actions'},tools));
}
let previewObserver;
function renderReview() {
  const box=$('job-review'); const job=state.job;
  if (!box || !job) return;
  previewObserver?.disconnect();
  box.hidden=false;
  box.replaceChildren(reviewHeader(job));
  if (busy(job)) {
    box.append(el('p',{class:'dialogue',role:'status','data-poll-info':true},'正在整理素材与预览，状态会自动刷新。'));
    return;
  }
  if (failed(job)) {
    box.append(el('p',{class:'inline-error',role:'alert'},errText(job.error,'任务没有成功，请重试或检查素材文件。')));
    return;
  }
  if (!state.draft || !Array.isArray(state.draft.nodes)) {
    box.append(empty('这个任务还没有可预览的节点。'));return;
  }
  if (approved(job)) box.append(muted('当前显示的是已批准的结构。重新处理素材请另建任务。'));
  else box.append(muted('先核对布局和素材，再决定是否批准。预览用于检查结构，不代表游戏引擎中的最终效果。'));
  const plan=state.draft;
  const previewArea=el('div',{class:'preview-outer'});
  const previewHead=el('div',{class:'pane-head'},el('h3',{},'界面预览'));
  const treeDetails=el('details',{class:'node-details',id:'node-details'},el('summary',{},approved(job)?'查看节点结构':'调整节点与布局'));
  const nodeBox=el('p',{class:'node-info'});
  const nodes=el('ul',{class:'node-list','aria-label':'节点列表'});
  const editor=el('div',{class:'node-editor',id:'node-editor'});
  treeDetails.append(muted('可在画布上点选节点，也可以从列表中选择。'),el('div',{class:'node-grid'},nodes,el('div',{},nodeBox,editor)));
  const byId=new Map(plan.nodes.map(n=>[n.id,n]));
  let nodeDirty=false;
  const assets=array(state.detail,'assets');
  const refId=plan.referenceAssetId || job.referenceAssetId || job.reference?.assetId || job.reference?.id ||
    assets.find(a=>(a.role==='reference' || a.kind==='reference') && (a.jobId===job.id || !a.jobId))?.id;
  const refHref=job.hasReference ? links.jobs(job.id)+'/reference' : refId!=null ? links.asset(state.projectId,refId) : null;
  const layers=new Map(), rows=new Map();
  const width=Number(plan.width),height=Number(plan.height);
  if (width>0 && height>0 && Number.isFinite(width) && Number.isFinite(height)) {
    const canvas=el('div',{class:'preview-canvas','aria-label':'画布预览'});
    if (refHref) {
      const toggle=el('input',{type:'checkbox',id:'show-reference'});
      const reference=el('img',{src:refHref,class:'preview-ref',alt:'',hidden:!state.reference});
      toggle.checked=state.reference;
      toggle.addEventListener('change',()=>{state.reference=toggle.checked;reference.hidden=!state.reference;});
      previewHead.append(el('label',{class:'small muted',for:'show-reference'},toggle,' 叠加参考截图'));
      canvas.append(reference);
    }
    for (const node of plan.nodes) {
      const known=Object.prototype.hasOwnProperty.call(KIND,node.kind);
      const layer=el('button',{type:'button',class:'layer '+(known?node.kind:'unknown'),
        'aria-label': nameOf(node,'未命名节点'),onclick:()=>pickNode(node.id)});
      const coords=[node.x,node.y,node.width,node.height].map(Number);
      if (coords.every(Number.isFinite)) {
        layer.style.left=(coords[0]/width*100)+'%';layer.style.top=(coords[1]/height*100)+'%';
        layer.style.width=(Math.max(0,coords[2])/width*100)+'%';layer.style.height=(Math.max(0,coords[3])/height*100)+'%';
      } else continue;
      const assetId=node.assetId;
      if ((node.kind==='sprite' || node.kind==='button') && assetId!=null) layer.append(el('img',{src:links.asset(state.projectId,assetId),alt:''}));
      else if (node.kind==='label') layer.append(el('span',{},node.text ?? nameOf(node)));
      else if (node.kind==='button') layer.append(el('span',{},node.text ?? nameOf(node)));
      layers.set(node.id,layer);canvas.append(layer);
    }
    const resize=()=>{const maxW=Math.max(1,previewArea.clientWidth-24);const s=Math.min(1,maxW/width,630/height);canvas.style.width=width*s+'px';canvas.style.height=height*s+'px';};
    previewArea.append(canvas);
    if (typeof ResizeObserver==='function') {previewObserver=new ResizeObserver(resize);previewObserver.observe(previewArea);}
    requestAnimationFrame(resize);
  } else previewArea.append(empty('画布宽高无效。请更正高级编辑器中的尺寸。'));
  function pickNode(id) {
    treeDetails.open=true;
    if (nodeDirty && state.selection!==id) {notice('请先应用或撤销当前节点修改，再选择其他节点。',true);return;}
    if (state.selection!==id || !editor.hasChildNodes()) chooseNode(id);
  }
  function chooseNode(id) {
    state.selection=id;
    for (const [k,l] of layers) {l.classList.toggle('selected',k===id);l.setAttribute('aria-pressed',k===id?'true':'false');}
    for (const [k,r] of rows) {r.classList.toggle('selected',k===id);r.setAttribute('aria-pressed',k===id?'true':'false');}
    const n=byId.get(id);
    nodeBox.textContent=n ? [nameOf(n), (KIND[n.kind]||n.kind),
      '尺寸 '+n.width+' × '+n.height, '位置 '+n.x+', '+n.y, n.align ? '对齐 '+n.align : '', n.direction ? '排列 '+n.direction : '', Number.isFinite(n.gap)? '间距 '+n.gap : ''].filter(Boolean).join(' · ') : '选择一个节点，查看尺寸和位置。';
    editor.replaceChildren();
    nodeDirty=false;
    if (n && !approved(job)) mountNodeEditor(n);
  }
  function mountNodeEditor(n) {
    const form=el('form',{class:'form-grid'});
    const field=(key,label,input)=>el('div',{},el('label',{for:'edit-node-'+key},label),input);
    const input=(key,attributes)=>el('input',{id:'edit-node-'+key,...attributes});
    const title=input('name',{value:n.name,maxlength:100,required:true});
    const coords={x:['左边距 X',width,0],y:['顶边距 Y',height,0],width:['宽度',width,0],height:['高度',height,0]};
    const coordInputs=Object.fromEntries(Object.entries(coords).map(([key,[,max,min]])=>
      [key,input(key,{type:'number',step:'any',min,max,value:n[key],required:true,inputmode:'decimal'})]));
    const permitted=plan.nodes.filter(p=>{
      if (!['container','layout','button'].includes(p.kind)) return false;
      const seen=new Set();
      for (let x=p;x;x=byId.get(x.parentId)) {
        if (x.id===n.id || seen.has(x.id)) return false;
        seen.add(x.id);
        if (x.parentId==null) return true;
      }
      return false;
    });
    const allowedParents=new Set(permitted.map(x=>x.id));
    const parent=el('select',{id:'edit-node-parent',disabled:n.parentId==null},
      n.parentId==null?el('option',{value:''},'根节点（不可更改父节点）'):null,
      permitted.map(p=>el('option',{value:p.id},(p.parentId==null?'根节点 · ':'')+nameOf(p)+' ['+p.id+']')));
    if (n.parentId!=null) parent.value=n.parentId;
    form.append(field('name','节点名称',title),field('parent','所属父节点',parent),el('div',{class:'dimensions'},
      Object.entries(coords).map(([key,[label]])=>field(key,label,coordInputs[key]))));
    const canImage=['sprite','button'].includes(n.kind);
    const canText=n.kind==='label';
    const image=canImage?el('select',{id:'edit-node-image',required:n.kind==='sprite'},
      el('option',{value:''},n.kind==='sprite'?'请选择图片':'不绑定图片'),
      assets.filter(a=>imageFile(a) && a.role!=='reference' && a.kind!=='reference').map(a=>el('option',{value:a.id},nameOf(a)+' ['+a.id+']'))):null;
    if (image) {image.value=n.assetId??'';form.append(field('image','绑定图片',image));}
    const line=canText?el('textarea',{id:'edit-node-text',class:'node-text',rows:2,maxlength:4000}):null;
    const font=canText?el('select',{id:'edit-node-font'},el('option',{value:''},'默认字体'),
      assets.filter(a=>/\.ttf$/i.test(nameOf(a,''))||a.mime==='font/ttf').map(a=>el('option',{value:a.id},nameOf(a)+' ['+a.id+']'))):null;
    if (line) {line.value=n.text??'';form.append(field('text','显示文字',line),muted('动态文字可以留空。'));}
    if (font) {font.value=n.fontAssetId??'';form.append(field('font','绑定 TTF 字体',font));}
    const warn=el('p',{class:'inline-error',role:'alert',hidden:true});
    const apply=el('button',{type:'submit',class:'primary'},'应用到预览');
    form.append(el('div',{class:'actions'},apply,button('撤销未应用修改',()=>chooseNode(n.id))),warn);
    form.addEventListener('input',()=>{nodeDirty=true;});
    form.addEventListener('change',()=>{nodeDirty=true;});
    form.addEventListener('submit',(e)=>{
      e.preventDefault();warn.hidden=true;
      try {
        if (jsonDirty) throw new Error('高级 JSON 有未应用的修改。请在高级编辑中更新预览，或放弃 JSON 修改。');
        const name=title.value.trim();
        if (!name) throw new Error('请输入节点名称。');
        const values=Object.fromEntries(Object.entries(coordInputs).map(([k,f])=>[k,f.value===''?NaN:Number(f.value)]));
        if (!Object.values(values).every(Number.isFinite)||values.x<0||values.y<0||values.width<=0||values.height<=0||
            values.x+values.width>width+1e-9||values.y+values.height>height+1e-9) throw new Error('尺寸必须大于 0，节点不可超出画布。');
        if (n.parentId!=null && !allowedParents.has(parent.value)) throw new Error('请选择不会形成循环的父节点。');
        if (image && n.kind==='sprite' && !image.value) throw new Error('图像节点需要绑定图片。');
        Object.assign(n,values,{name,parentId:n.parentId==null?null:parent.value});
        if (image) {if (image.value) n.assetId=image.value;else delete n.assetId;}
        if (line) n.text=line.value;
        if (font) {if (font.value) n.fontAssetId=font.value;else delete n.fontAssetId;}
        renderReview();$('node-details').open=true;$('node-editor').querySelector('input')?.focus({preventScroll:true});
        notice('预览已更新。批准后才会保存为导出方案。');
      } catch (error) {warn.textContent=errText(error);warn.hidden=false;}
    });
    editor.append(form);
  }
  const children=new Map(); const ids=new Set(plan.nodes.map(n=>n.id)); const visited=new Set();
  for (const n of plan.nodes) {
    const parent=n.parentId!=null && ids.has(n.parentId) ? n.parentId : null;
    if (!children.has(parent)) children.set(parent,[]);
    children.get(parent).push(n);
  }
  const renderNode=(n,d)=>{
    if (visited.has(n.id)) return;
    visited.add(n.id);
    const b=el('button',{type:'button',class:'node-link',onclick:()=>pickNode(n.id),'aria-pressed':'false'},el('span',{},nameOf(n)),
      el('span',{class:'small muted'},KIND[n.kind]||n.kind));
    b.style.paddingLeft=(10+Math.min(d,10)*15)+'px';
    nodes.append(el('li',{},b));rows.set(n.id,b);
    for (const ch of children.get(n.id)||[]) renderNode(ch,d+1);
  };
  for (const n of children.get(null)||[]) renderNode(n,0);
  for (const n of plan.nodes) renderNode(n,0);
  chooseNode(state.selection);
  box.append(el('section',{class:'preview-section'},previewHead,previewArea));
  const issueList=el('ul',{class:'issues'});
  const issues=Array.isArray(plan.issues)?plan.issues:[];
  const reviewedMark='［已复核］';
  const acceptedMark='［已接受替代方式］';
  const isMarked=(s)=>typeof s==='string' && (s.startsWith(reviewedMark)||s.startsWith(acceptedMark));
  const advanced=el('textarea',{id:'plan-json','aria-label':'结构 JSON','spellcheck':'false',readonly:approved(job)});
  advanced.value=JSON.stringify(plan,null,2);
  let jsonDirty=false;
  advanced.addEventListener('input',()=>{jsonDirty=true;});
  const levelLabel={info:'提示',warning:'需核对',error:'阻塞'};
  issues.forEach((item)=>{
    const badge=el('span',{class:'issue-severity'},levelLabel[item.severity]||'待核对');
    const li=el('li',{},el('div',{},badge,String(item.message || '待查看的问题')));
    if (typeof item.resolution === 'string' && item.resolution.trim()) {
      const blocked=item.severity==='error';
      const suggest=el('p',{class:'muted small'},'建议：'+item.resolution);
      li.append(suggest);
      if (!approved(job) && !isMarked(item.resolution)) {
        const choose=button(blocked?'确认采用替代方式，解除阻塞':'标记建议已复核',()=>{
          if (nodeDirty || jsonDirty) {notice('请先应用或撤销未完成的修改，再操作建议。',true);return;}
          const mark=blocked ? acceptedMark : reviewedMark;
          item.resolution=mark+Array.from(item.resolution).slice(0,600-mark.length).join('');
          if (blocked) item.severity='warning';
          renderReview();
        });
        li.append(el('div',{class:'issue-control'},choose,muted(blocked?'只记录你接受了替代方式，不会改变节点。':'只记录复核，不会改变节点。')));
      } else if (isMarked(item.resolution)) li.append(muted('已复核；节点未自动修改。'));
    } else if (item.severity==='error') li.append(muted('请在高级编辑中修订结构和这条问题，再更新预览。'));
    issueList.append(li);
  });
  box.append(el('section',{class:'review-issues'},el('h3',{},'待核对问题'),issues.length?issueList:muted('未列出待核对问题。')),treeDetails);
  if (state.selection!=null) treeDetails.open=true;
  const error=el('p',{class:'inline-error',role:'alert',hidden:true});
  const details=el('details',{},el('summary',{},approved(job)?'查看结构 JSON':'高级：编辑结构 JSON'),
    muted(approved(job)?'这是已批准的节点数据。':'常用调整可直接在「调整节点与布局」中完成。只有更复杂的改动才需要编辑 JSON。'),advanced);
  function candidateFromEditor() {
    let value;try{value=JSON.parse(advanced.value);}catch{throw new Error('结构 JSON 格式有误，请检查标点和括号。');}
    if (!(value && Number.isFinite(value.width) && value.width>0 && Number.isFinite(value.height) && value.height>0 && Array.isArray(value.nodes) && Array.isArray(value.issues)))
      throw new Error('需要正数宽高，以及 nodes 和 issues 数组。');
    if (value.nodes.some(n=>!n || typeof n.id!=='string' || !n.id.trim() || ![n.x,n.y,n.width,n.height].every(Number.isFinite) || n.width<=0 || n.height<=0))
      throw new Error('每个节点都需要文本 ID、有效位置和正数尺寸。');
    if (value.issues.some(x=>!x || typeof x!=='object' || typeof x.message!=='string' || !x.message.trim())) throw new Error('每条问题需要非空的 message。');
    if (new Set(value.nodes.map(n=>String(n.id))).size!==value.nodes.length) throw new Error('节点 ID 不能重复。');
    return value;
  }
  const commitActions=el('div',{class:'actions'});
  if (!approved(job)) {
    details.id='advanced-review';
    const renderButton=button('更新预览',()=>{try{
      if (nodeDirty) throw new Error('请先应用或撤销当前节点修改。');
      state.draft=candidateFromEditor();renderReview();$('advanced-review').open=true;
    }catch(e){error.textContent=errText(e);error.hidden=false;}});
    const resetButton=button('放弃 JSON 修改',()=>{advanced.value=JSON.stringify(plan,null,2);jsonDirty=false;error.hidden=true;});
    details.append(el('div',{class:'actions'},renderButton,resetButton));
    const approve=button('批准并允许导出',()=>{},'primary');
    approve.addEventListener('click',asyncClick(approve,async()=>{
      error.hidden=true;
      try {
        if (nodeDirty) throw new Error('你修改了节点。请先点「应用到预览」，核对后再批准。');
        if (jsonDirty) throw new Error('你编辑了 JSON。请先点「更新预览」，核对后再批准。');
        const value=candidateFromEditor();const token=state.jobRequest;const pid=state.projectId;
        if (value.issues.some(x=>x.severity==='error')) throw new Error('还有阻塞问题。请先修订结构，或明确接受对应替代方式。');
        await request(links.jobs(job.id)+'/approve',{plan:value});
        if (token!==state.jobRequest) return;
        notice('任务已批准，可以下载。');await loadJob(job.id,token);refreshDetail(pid);
      } catch (e) {error.textContent=errText(e);error.hidden=false;}
    }));
    commitActions.append(approve);
  }
  box.append(el('div',{class:'review-bottom'},details,commitActions,error));
}
function mountSettings(rev) {
  const by = (id) => $(id);
  const form=by('settings-form'), fetchModel=by('load-models'), save=by('save-model'), model=by('model-id');
  const address=by('base-url'), secret=by('api-key'), status=by('saved-setting'), error=by('settings-error');
  const combo=by('model-combo'), dropdown=by('model-dropdown'), toggle=by('model-toggle'), countBadge=by('model-count');
  const still=()=>state.page==='settings'&&rev===state.revision;
  let settings=null;let inputEpoch=0;let modelList=[];let activeIndex=-1;let dropdownOpen=false;
  function showSaved(value) {
    settings=value;
    if (!still()) return;
    if (value?.baseUrl && !address.value) address.value=value.baseUrl;
    if (value?.model && !model.value) model.value=value.model;
    if (!value?.configured) status.textContent='还没有已验证的默认模型。';
    else {
      const date=value.verifiedAt ? new Date(value.verifiedAt) : null;
      const when=date && Number.isFinite(date.getTime()) ? ' · 验证于 '+date.toLocaleString('zh-CN') : '';
      status.textContent='当前默认：'+(value.model||'已配置')+when;
    }
    setSettingsPill(value);
  }
  function clearError() {error.textContent='';error.hidden=true;}
  function report(e) {error.textContent=errText(e);error.hidden=false;}
  function closeDropdown() {
    dropdownOpen=false;activeIndex=-1;
    dropdown.hidden=true;
    model.setAttribute('aria-expanded','false');
    toggle.setAttribute('aria-expanded','false');
  }
  function filteredModels() {
    const q=model.value.trim().toLowerCase();
    if (!q) return modelList;
    return modelList.filter(id=>id.toLowerCase().includes(q));
  }
  function renderDropdown() {
    const items=filteredModels();
    dropdown.replaceChildren();
    if (!modelList.length) {
      dropdown.append(el('div',{class:'model-empty'},'请先点击上方「获取模型列表」，或直接手动输入模型 ID'));
      return;
    }
    const head=el('div',{class:'model-dropdown-head'},
      el('span',{},items.length===modelList.length ? '共 '+modelList.length+' 个模型' : '匹配 '+items.length+' / '+modelList.length),
      el('span',{},'↑↓ 选择 · Enter 确认'));
    dropdown.append(head);
    if (!items.length) {
      dropdown.append(el('div',{class:'model-empty'},'没有匹配的模型，可直接按当前输入进行验证'));
      return;
    }
    if (activeIndex>=items.length) activeIndex=items.length-1;
    items.forEach((id,idx)=>{
      const isSelected=model.value.trim()===id;
      const cls='model-option'+(isSelected?' selected':'')+(idx===activeIndex?' active':'');
      const btn=el('button',{type:'button',class:cls,role:'option','aria-selected':isSelected?'true':'false'},
        el('span',{},id),
        isSelected ? el('span',{class:'model-option-check'},'✓') : '');
      btn.addEventListener('mousedown',e=>{
        e.preventDefault();
        model.value=id;
        closeDropdown();
        model.focus();
      });
      dropdown.append(btn);
    });
    const activeBtn=dropdown.querySelector('.model-option.active');
    if (activeBtn) activeBtn.scrollIntoView({block:'nearest'});
  }
  function openDropdown() {
    dropdownOpen=true;
    model.setAttribute('aria-expanded','true');
    toggle.setAttribute('aria-expanded','true');
    renderDropdown();
    dropdown.hidden=false;
  }
  function clearModels() {
    modelList=[];activeIndex=-1;
    countBadge.hidden=true;countBadge.textContent='';
    closeDropdown();
    dropdown.replaceChildren();
  }
  function args() {
    const baseUrl=address.value.trim(),apiKey=secret.value.trim();
    if (!baseUrl || !address.checkValidity()) throw new Error('请输入有效的服务地址。');
    if (!apiKey && baseUrl.replace(/\/+$/, '')!==settings?.baseUrl) throw new Error('新连接须填写 API Key。');
    const parts=new URL(baseUrl);
    if (parts.protocol!=='https:' || parts.username || parts.password || parts.search || parts.hash) throw new Error('服务地址应为 HTTPS API 根地址，不含登录信息、参数或片段。');
    return {baseUrl,apiKey};
  }
  [address,secret].forEach(i=>i.addEventListener('input',()=>{++inputEpoch;clearModels();}));
  model.addEventListener('focus',()=>{if(modelList.length) openDropdown();});
  model.addEventListener('input',()=>{activeIndex=-1;if(modelList.length) openDropdown();});
  model.addEventListener('keydown',e=>{
    if (!dropdownOpen) {
      if (e.key==='ArrowDown' && modelList.length) {e.preventDefault();openDropdown();}
      return;
    }
    const items=filteredModels();
    if (e.key==='Escape') {e.preventDefault();closeDropdown();return;}
    if (!items.length) return;
    if (e.key==='ArrowDown') {e.preventDefault();activeIndex=(activeIndex+1)%items.length;renderDropdown();}
    else if (e.key==='ArrowUp') {e.preventDefault();activeIndex=(activeIndex<=0?items.length-1:activeIndex-1);renderDropdown();}
    else if (e.key==='Enter' && activeIndex>=0) {e.preventDefault();model.value=items[activeIndex];closeDropdown();}
  });
  toggle.addEventListener('click',()=>{if(dropdownOpen) closeDropdown();else {openDropdown();model.focus();}});
  document.addEventListener('click',e=>{if(still() && dropdownOpen && !combo.contains(e.target)) closeDropdown();});
  request('/api/settings').then(showSaved).catch(e=>{if(still()){status.textContent='暂时无法读取已保存设置。';report(e);}});
  fetchModel.addEventListener('click',asyncClick(fetchModel,async()=>{
    clearError();clearModels();
    try {
      const cfg=args();const epoch=++inputEpoch;
      const payload=await request('/api/settings/models',cfg,[cfg.apiKey]);
      if (!still() || epoch!==inputEpoch) return;
      const ids=array(payload,'models').map(x=>typeof x==='string'?x:x?.id??x?.name)
        .filter(x=>typeof x==='string' && x.trim() && (!cfg.apiKey || !x.includes(cfg.apiKey)));
      const unique=[...new Set(ids)];
      if (!unique.length) throw new Error('服务没有返回模型，可手动输入模型 ID 再验证。');
      modelList=unique;
      countBadge.textContent=unique.length+' 个';countBadge.hidden=false;
      if (unique.includes(settings?.model)) model.value=settings.model;
      model.disabled=false;save.disabled=false;
      openDropdown();
      notice('获取到 '+unique.length+' 个模型。');
    } catch (e) {if(still()) report(e);}
  }));
  form.addEventListener('submit',asyncClick(save,async()=>{
    clearError();
    try {
      const cfg=args();const selection=model.value.trim();
      if (!selection) throw new Error('请选择或填写模型 ID。');
      const epoch=++inputEpoch;
      address.disabled=true;secret.disabled=true;model.disabled=true;fetchModel.disabled=true;
      try {
        await request('/api/settings/default',{...cfg,model:selection},[cfg.apiKey]);
        if (!still() || epoch!==inputEpoch) return;
        secret.value='';clearModels();
        const s=await request('/api/settings');
        if (still()) {showSaved(s);notice('已验证并保存默认模型。');}
      } finally { if(still()) {address.disabled=false;secret.disabled=false;fetchModel.disabled=false;model.disabled=false;} }
    } catch (e) {if(still()) report(e);}
  }));
  window.addEventListener('pagehide',()=>{secret.value='';},{once:true});
}
$('brand').addEventListener('click',()=>showPage('projects'));
$('nav-projects').addEventListener('click',()=>{if(state.page!=='projects')showPage('projects');});
$('nav-tasks').addEventListener('click',()=>{if(state.page!=='tasks')showPage('tasks');});
$('nav-settings').addEventListener('click',()=>{if(state.page!=='settings')showPage('settings');});
request('/api/settings').then(setSettingsPill).catch(()=>setSettingsPill(null));
showPage('projects');
})();
