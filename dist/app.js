import * as THREE from 'three';
import { createRenderer, softwareFlow } from './graphics.js?v=stable-graphics-1';
import { ReviewPanel } from './review.js?v=panels-1';
import { WorkspacePanel } from './workspace.js?v=tools-only-1';
import { FeaturePanel } from './feature.js?v=single-pulse-1';
import { signalColors } from './colors.mjs?v=single-pulse-1';
import { layout, portsFor } from './layout.mjs?v=route-cache-1';
import { OrbitControls } from './vendor/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from './vendor/CSS2DRenderer.js';

const $ = id => document.getElementById(id);
const swatch = signal => `<i class="signal-swatch" style="--signal:${signalColor(signal)}"></i>`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
let model, scenes, sources, area, room, selected = null, trail = [], step = -1, timer;
let renderer, labels, camera, controls, world, contents, raycaster, resizeObserver;
let renderFrame=0, renderTimer=0, lastRenderTime=0, graphicsReady=false;
let objects = [], links = [], targetFlight = null, pointer, city, signalColor, dark = localStorage.getItem('atoms-theme') === 'dark';
let loadedFromDisk = false, sourcePromise, sourceUrl = 'sources.json';
let hovered=null, selectedPort=null, kindFilter=null, signalFilter=null, ports=[], dragging=false;
const review = new ReviewPanel();
const workspaces = new WorkspacePanel(openWorkspace);
const feature = new FeaturePanel(sourceFiles);
let showNames=localStorage.getItem('code-workspace-names')!=='false';
let showConnectionLabels=localStorage.getItem('code-workspace-connection-labels')==='true';
const motionPreference=matchMedia('(prefers-reduced-motion: reduce)');
let reducedMotion=motionPreference.matches, flowEnabled=localStorage.getItem('code-workspace-flow')!=='false', lastFlowTime=0;
const flowOffset={value:0};
motionPreference.addEventListener('change',event=>{reducedMotion=event.matches;if(room)repaintTiles();});


let layouts=new WeakMap();
let tiles=[],activeTile=null,comparisonViews=null,restoredViews=false,syncEnabled=false;
const captureView=()=>({area,room,selected,trail,step,labels,camera,controls,world,contents,objects,links,targetFlight,pointer,city,signalColor,hovered,selectedPort,kindFilter,signalFilter,ports});
function useView(v){({area,room,selected,trail,step,labels,camera,controls,world,contents,objects,links,targetFlight,pointer,city,signalColor,hovered,selectedPort,kindFilter,signalFilter,ports}=v);}
function stashView(){if(activeTile)activeTile.state=captureView();}
function roomState(){return {selected,selectedPort,step,kindFilter,signalFilter};}
function rememberView(){if(!activeTile||!room)return;activeTile.rooms[room.id]=roomState();activeTile.areas[area.id]={scene:room.id,trail:[...trail]};stashView();}
function restoreRoomState(saved){
  fit();
  selected=room.nodes.some(n=>n.id===saved.selected)?saved.selected:null;selectedPort=saved.selectedPort;
  step=Math.min(saved.step??-1,(room.steps||[]).length-1);kindFilter=saved.kindFilter;signalFilter=saved.signalFilter;
  controls.update();paintFocus();renderStep();showDetail(room.nodes.find(n=>n.id===selected));
}
function viewKey(data=model){return 'code-workspace-views:'+JSON.stringify([data?.workspaceId||data?.root||data?.title,data?.revision]);}
function viewSnapshot(){
  rememberView();
  return {sync:syncEnabled,active:tiles.indexOf(activeTile),tiles:tiles.filter(t=>t.state.room).map(t=>({area:t.state.area.id,scene:t.state.room.id,trail:t.state.trail,rooms:t.rooms,areas:t.areas}))};
}
function saveViews(){if(model&&activeTile?.state?.room)sessionStorage.setItem(viewKey(),JSON.stringify(viewSnapshot()));}
function disposeView(tile){
  tile.state.controls?.dispose();tile.state.contents?.traverse(o=>{o.geometry?.dispose();if(o.material)for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();if(o.isCSS2DObject)o.element.remove();});tile.host.remove();
}
function clearTiles(){stashView();for(const tile of tiles)disposeView(tile);tiles=[];activeTile=null;room=null;contents=null;}
function tileLayout(){
  $('tile-grid').style.gridTemplateColumns=`repeat(${Math.ceil(Math.sqrt(tiles.length))},minmax(0,1fr))`;
  document.body.classList.toggle('tiled',tiles.length>1);
  $('sync-views').hidden=tiles.length<2;$('sync-views').setAttribute('aria-pressed',String(syncEnabled));
  for(const tile of tiles){tile.host.classList.toggle('active',tile===activeTile);tile.close.hidden=tiles.length===1;tile.host.dataset.tile=String(tiles.indexOf(tile));}
  resize();requestRender();
}
function createTile(){
  stashView();
  const host=document.createElement('section');host.className='map-tile';
  host.innerHTML='<div class="tile-heading"><select class="tile-area" aria-label="View in this tile"></select><span class="tile-name"></span><select class="tile-page" aria-label="Page in this tile" hidden></select><button class="close-tile" aria-label="Close tile">×</button></div><div class="tile-viewport"></div>';
  $('tile-grid').append(host);
  const tile={host,viewport:host.querySelector('.tile-viewport'),picker:host.querySelector('.tile-area'),page:host.querySelector('.tile-page'),close:host.querySelector('button'),rooms:{},areas:{}};
  tiles.push(tile);activeTile=tile;
  area=null;room=null;selected=null;trail=[];step=-1;contents=null;objects=[];links=[];targetFlight=null;pointer=null;city=null;hovered=null;selectedPort=null;kindFilter=null;signalFilter=null;ports=[];
  setupView(tile);tile.state=captureView();
  host.addEventListener('pointerdown',()=>activateTile(tile),true);host.addEventListener('focusin',()=>activateTile(tile),true);
  tile.viewport.addEventListener('wheel',()=>activateTile(tile),{capture:true,passive:true});
  tile.picker.onchange=()=>{const id=tile.picker.value;activateTile(tile);openArea(id);};
  tile.page.onchange=()=>{const id=tile.page.value;activateTile(tile);trail.pop();navigate(id);};
  tile.close.onclick=()=>{
    if(tiles.length===1)return;
    if(tile===activeTile)activateTile(tiles.find(t=>t!==tile));
    disposeView(tile);tiles=tiles.filter(t=>t!==tile);tileLayout();saveViews();
  };
  tileLayout();return tile;
}
function activateTile(tile){
  if(tile===activeTile)return;
  stop();if(room)setHover(null);rememberView();activeTile=tile;useView(tile.state);hovered=null;
  syncRoomUI();$('search').value='';renderFiles();renderStep();showDetail(room.nodes.find(n=>n.id===selected));paintFocus();tileLayout();reviewSelection(room.nodes.find(n=>n.id===selected),selectedPort);
}
function duplicateTile(){
  rememberView();const previous=activeTile,saved=roomState(),path=[...trail],currentArea=area;
  const tile=createTile();tile.rooms=structuredClone(previous.rooms);tile.areas=structuredClone(previous.areas);
  area=currentArea;trail=path.slice(0,-1);navigate(path.at(-1));restoreRoomState(saved);stashView();saveViews();
}
function restoreViews(snapshot){
  syncEnabled=false;clearTiles();
  for(const saved of snapshot.tiles){
    if(!scenes.has(saved.scene)||!model.areas.some(a=>a.id===saved.area))continue;
    const tile=createTile();tile.rooms=saved.rooms||{};tile.areas=saved.areas||{};
    area=model.areas.find(a=>a.id===saved.area);trail=saved.trail.filter(id=>scenes.has(id)).slice(0,-1);navigate(saved.scene);stashView();
  }
  if(!tiles.length){createTile();openArea(model.areas[0].id);}
  activateTile(tiles[Math.min(snapshot.active||0,tiles.length-1)]);syncEnabled=Boolean(snapshot.sync);tileLayout();
}
// Navigation follows only tiles of the same map; all tiles share the active camera.
function syncNavigation(){
  if(!syncEnabled||tiles.length<2)return;
  rememberView();const leader=activeTile,path=[...trail];
  try{
    for(const tile of tiles){
      if(tile===leader||tile.state.area.id!==leader.state.area.id)continue;
      activeTile=tile;useView(tile.state);
      if(room.id!==leader.state.room.id){trail=path.slice(0,-1);navigate(leader.state.room.id,null,false);}
      trail=[...path];targetFlight=null;rememberView();
    }
  }finally{
    activeTile=leader;useView(leader.state);syncRoomUI();renderStep();showDetail(room.nodes.find(n=>n.id===selected));paintFocus();
  }
}
function syncCameras(){
  if(!syncEnabled)return;
  const leader=activeTile.state;
  for(const tile of tiles){
    if(tile===activeTile||!tile.state.room)continue;
    const view=tile.state;
    view.targetFlight=null;
    const damping=view.controls.enableDamping;view.controls.enableDamping=false;view.controls.update();
    view.camera.position.copy(leader.camera.position);view.camera.up.copy(leader.camera.up);
    view.camera.zoom=leader.camera.zoom;view.camera.fov=leader.camera.fov;view.camera.updateProjectionMatrix();
    view.controls.target.copy(leader.controls.target);view.controls.maxDistance=leader.controls.maxDistance;
    view.controls.update();view.controls.enableDamping=damping;
  }
}
function syncRoomUI(){
  const isFlow=room.view==='flowchart';
  for(const id of ['spatial-key','visual-key','walkthrough'])$(id).hidden=isFlow;
  $('stage').parentElement.classList.toggle('flowchart-view',isFlow);
  $('stage').dataset.scene=room.id;
  $('areas').querySelectorAll('button').forEach(b=>b.classList.toggle('active',b.dataset.area===area.id));
  for(const tile of tiles){
    const current=tile===activeTile?area:tile.state.area;
    tile.picker.replaceChildren(...model.areas.map(a=>new Option(a.title,a.id)));tile.picker.value=current?.id||area.id;
  }
  activeTile.page.hidden=!(room.pages?.length>1);activeTile.page.replaceChildren(...(room.pages||[]).map(p=>new Option('Page '+p.name,p.id)));activeTile.page.value=room.id;
  activeTile.host.querySelector('.tile-name').textContent=room.title;
  activeTile.host.title=room.description||room.title;
  $('scene-title').textContent=room.title;$('scene-description').textContent=room.description;
  $('breadcrumbs').innerHTML=trail.map((key,i)=>`${i?'<span class="muted">/</span>':''}<button data-index="${i}">${esc(scenes.get(key).title)}</button>`).join('');
  $('breadcrumbs').querySelectorAll('button').forEach(b=>b.onclick=()=>navigate(trail[+b.dataset.index],+b.dataset.index));
  $('pages').innerHTML=(room.pages?.length>1?room.pages:[]).map(p=>`<button class="${p.id===room.id?'active':''}" data-page="${esc(p.id)}">${esc(p.name)}</button>`).join('');
  $('pages').querySelectorAll('button').forEach(b=>b.onclick=()=>{trail.pop();navigate(b.dataset.page);});
  $('signal-filter').innerHTML='<option value="">All connections</option>'+[...new Set((room.edges||[]).map(e=>JSON.stringify([e.kind,e.topic||e.label])))].map(key=>`<option value="${esc(key)}">${esc(JSON.parse(key)[1])}</option>`).join('');
  $('signal-filter').value=signalFilter||'';
}
function repaintTiles(rebuild=false){
  stashView();const current=activeTile;
  for(const tile of tiles){activeTile=tile;useView(tile.state);if(rebuild)draw();paintFocus();tile.state=captureView();}
  activeTile=current;useView(current.state);syncRoomUI();paintFocus();showDetail(room.nodes.find(n=>n.id===selected));requestRender();
}
async function loadComparison(id=model.workspaceId){
  const response=await fetch(`/api/workspaces/${encodeURIComponent(id)}/comparison.json`);
  if(!response.ok){const value=await response.json();throw new Error(value.error||'Before/after maps are unavailable.');}
  return response.json();
}
function mergeComparison(data,comparison){
  for(const item of comparison.scenes)if(!data.scenes.some(s=>s.id===item.id))data.scenes.push(item);
  for(const item of comparison.areas)if(!data.areas.some(a=>a.id===item.id))data.areas.push(item);
}
async function compareViews(){
  const button=$('compare-views');button.disabled=true;
  try{
    const node=room.nodes.find(n=>n.id===selected),path=(node?.diffPath||node?.source?.displayPath||node?.source?.path||room.source?.displayPath||room.source?.path||'').replace(/^before:/,''),name=node?.name||room.title.replace(/^(Before|After) · /,'');
    comparisonViews ||= await loadComparison();mergeComparison(model,comparisonViews);scenes=new Map(model.scenes.map(s=>[s.id,s]));
    const file=comparisonViews.files[path],pair=file?.functions[name]||file||{before:comparisonViews.areas[0].id,after:comparisonViews.areas[1].id};
    for(const side of ['before','after']){
      let tile=tiles.find(t=>t.state.area?.id===`compare:${side}:root`)||(side==='before'?activeTile:null);
      if(tile)activateTile(tile);else createTile();
      openArea(`compare:${side}:root`);if(pair[side]!==room.id)navigate(pair[side]);
    }
    saveViews();
  }catch(error){showError(error);}finally{button.disabled=false;}
}

function validate(data) {
  if (data.version !== 1 || !Array.isArray(data.scenes) || !Array.isArray(data.areas) || !data.areas.length)
    throw new Error('Expected a version 1 map with areas and scenes.');
  const ids = new Set();
  for (const scene of data.scenes) {
    if (!scene.id || ids.has(scene.id) || !Array.isArray(scene.nodes)) throw new Error('Scene IDs must be unique, with a nodes array.');
    ids.add(scene.id);
  }
  for (const scene of data.scenes) {
    for(const edge of scene.edges||[])if(!(scene.view==='flowchart'?['control']:['call','data']).includes(edge.kind)||!(edge.topic||edge.label||scene.view==='flowchart'))throw new Error(`Invalid connection in ${scene.id}`);
    if(scene.view!=='flowchart')portsFor(scene);
    const nodes = new Set(scene.nodes.map(n => n.id));
    if (nodes.size !== scene.nodes.length) throw new Error(`Repeated object in ${scene.id}`);
    for (const node of scene.nodes) if (node.inside && !ids.has(node.inside)) throw new Error(`Missing interior ${node.inside}`);
    for (const e of scene.edges || []) if (!nodes.has(e.from) || !nodes.has(e.to)) throw new Error(`Broken connection in ${scene.id}`);
    for (const s of scene.steps || []) if (!nodes.has(s.node)) throw new Error(`Broken walkthrough in ${scene.id}`);
  }
  for (const item of data.areas) if (!ids.has(item.id)) throw new Error(`Missing area ${item.id}`);
  return data;
}

function emptyWorkspace() {
  saveViews();stop();clearTiles();model=null;area=null;scenes=new Map();sources=null;sourcePromise=null;
  objects=[];links=[];ports=[];selected=null;hovered=null;trail=[];syncEnabled=false;
  $('areas').replaceChildren();$('files').replaceChildren();$('file-count').textContent='';$('revision').textContent='';
  $('map-status').hidden=true;$('fatal').hidden=true;
  setWorkspaceEmpty(true);
}
function setWorkspaceEmpty(empty) {
  document.body.classList.toggle('empty-workspace',empty);$('welcome').hidden=!empty;
  document.querySelectorAll('.scene-tools button, #export, #search').forEach(button=>button.disabled=empty);
}
function install(data) {
  setWorkspaceEmpty(false);
  saveViews();syncEnabled=false;clearTiles();stop(); model = validate(data); feature.install(model); scenes = new Map(model.scenes.map(s => [s.id, s]));layouts=new WeakMap();
  $('revision').textContent = model.revision ? `Source ${model.revision.slice(0, 8)}` : 'Imported map';
  $('revision').title = model.origin || model.root || '';
  const ordered = model.areas;
  $('areas').innerHTML = ordered.map(a => `<button data-area="${esc(a.id)}"><span class="area-icon">◇</span><span>${esc(a.title)}<small>Explore the machinery</small></span></button>`).join('');
  $('areas').querySelectorAll('button').forEach(b => b.onclick = () => openArea(b.dataset.area));
  const saved=JSON.parse(sessionStorage.getItem(viewKey())||'null');restoredViews=Boolean(saved?.tiles?.length);
  if(restoredViews)restoreViews(saved);else{createTile();openArea(ordered[0].id);}
  $('compare-views').hidden=!model.comparison||!model.workspaceId;
}

function openArea(id) {
  rememberView();const saved=activeTile.areas[id];room=null;
  area=model.areas.find(a=>a.id===id);trail=saved?.trail?.filter(key=>scenes.has(key)).slice(0,-1)||[];
  $('search').value='';renderFiles();navigate(saved&&scenes.has(saved.scene)?saved.scene:id);
}

function navigate(id,backIndex=null,publish=true) {
  stop();rememberView();const next=scenes.get(id);if(!next)throw new Error(`Scene not found: ${id}`);
  if(backIndex!==null)trail=trail.slice(0,backIndex+1);else if(trail.at(-1)!==id)trail.push(id);
  room=next;selected=null;selectedPort=null;hovered=null;kindFilter=null;signalFilter=null;step=-1;$('port-tooltip').hidden=true;
  syncRoomUI();draw();showDetail();renderStep();
  const saved=activeTile.rooms[id];if(saved)restoreRoomState(saved);else fit();
  stashView();if(publish){syncNavigation();saveViews();reviewSelection(room.nodes.find(n=>n.id===selected),selectedPort);}
  document.querySelectorAll('.file').forEach(b=>b.classList.toggle('active',b.dataset.scene===id));
}

function renderFiles() {
  const term = $('search').value.trim().toLowerCase();
  const scope = {core:'dimos/core',control:'dimos/control',sim2:'dimos/sim2',alfred:'alfred'}[area.id];
  const side=area.id.startsWith('compare:')?area.id.split(':')[1]:null;
  const inventory=side&&comparisonViews?Object.entries(comparisonViews.files).map(([path,pair])=>({path,scene:pair[side]})):model.inventory||[];
  const files = inventory.filter(f => !scope || f.path.toLowerCase().includes(scope) || (area.id === 'core' && f.path.startsWith('dimos/cli')));
  $('file-count').textContent = files.length;
  if (term) {
    const matches = model.scenes.filter(s => (side?s.comparisonSide===side:!s.comparisonSide)&&(s.title.toLowerCase().includes(term)||s.source?.path.toLowerCase().includes(term)));
    $('files').innerHTML = matches.map(s => `<button class="search-match" data-scene="${esc(s.id)}">${esc(s.title)}<small>${esc(s.source?.path || 'Guided scene')}</small></button>`).join('') || '<p class="muted">No matching files or machinery.</p>';
  } else {
    const grouped = new Map();
    for (const file of files) {
      const folder = file.path.split('/').slice(0,-1).join('/');
      if (!grouped.has(folder)) grouped.set(folder, []);
      grouped.get(folder).push(file);
    }
    $('files').innerHTML = [...grouped].map(([folder,items],i) => `<details ${i === 0 ? 'open' : ''}><summary>${esc(folder.replace(/^dimos\//,''))} <small style="display:inline">${items.length}</small></summary>${items.map(f => `<button class="file" data-scene="${esc(f.scene)}">${esc(f.path.split('/').at(-1))}</button>`).join('')}</details>`).join('');
    if (!files.length) $('files').innerHTML = '<p class="muted">Use the guided objects to inspect the source for this area.</p>';
  }
  $('files').querySelectorAll('[data-scene]').forEach(b => b.onclick = () => { trail = [area.id]; navigate(b.dataset.scene); });
}

function pieceDescription(piece){
  return piece.summary || piece.docstring?.trim().split(/\n\s*\n/)[0] || piece.description || scenes.get(piece.inside)?.description || 'No description included in this map.';
}
function showDetail(node = null) {
  const el = $('detail');
  if(room.view==='flowchart'){
    const source=node?.source||room.source;
    el.innerHTML=`<h2>${esc(node?.name||room.title)}</h2><p class="flow-summary">${esc(pieceDescription(node||room))}</p>${node?.comparisonStatus?`<p class="change-note">${esc(node.comparisonStatus)} source on the ${esc(room.comparisonSide)} side</p>`:''}${!node?`<h3>INPUTS</h3><p>${esc(room.inputs||'')}</p><h3>RETURNS</h3><p>${esc(room.outputs||'')}</p><p>Select an exit to highlight the decisions that reach it. ${room.comparisonSide?'Diamonds are questions. Green/red mark added/removed source; grey marks unchanged context.':'Diamonds are questions; red is an error.'}</p>`:''}<div class="detail-actions">${node?.inside?'<button class="primary" id="enter">Open its flowchart</button>':''}${source?'<button id="view-source">View source</button>':''}</div>`;
    if(source)$('view-source').onclick=()=>showSource(source);
    if(node?.inside)$('enter').onclick=()=>navigate(node.inside);
    return;
  }
  if (!node && (kindFilter || signalFilter)) {
    const rows=(room.edges||[]).filter(e=>(!kindFilter||e.kind===kindFilter)&&(!signalFilter||signalFilter===JSON.stringify([e.kind,e.topic||e.label])));
    const name=id=>room.nodes.find(n=>n.id===id).name;
    el.innerHTML=`<h2>${esc(signalFilter?JSON.parse(signalFilter)[1]:kindFilter==='data'?'Data paths':'Calls')}</h2><p>${rows.length} connections in this view. Hover a port to trace its senders and receivers.</p>${rows.map(e=>`<div class="connection">${swatch(e)}<b>${esc(e.topic||e.label)}</b><small>From: ${esc(name(e.from))}</small><small>To: ${esc(name(e.to))}</small></div>`).join('')}`;
    return;
  }
  if (!node) {
    el.innerHTML = `<div class="empty-icon">◇</div><h2>${esc(room.title)}</h2><p class="piece-description">${esc(pieceDescription(room))}</p><p>Select a piece to see what it does, what it connects to, and the code behind it.</p><div class="fact"><span>Pieces in this room</span><strong>${room.nodes.length}</strong></div><div class="fact"><span>Walkthrough steps</span><strong>${room.steps?.length || 0}</strong></div>${room.source ? '<div class="detail-actions"><button id="view-source">View room source</button></div>' : ''}<div class="memory-note"><h3>SPACE & MEMORY</h3><p>${city.related ? 'Pieces stand along a path in review order: numbers start with what others use. Close pieces are related; a wide gap means unrelated. Size shows changed lines; small faint pieces are unchanged context.' : `${city.architecture.length ? 'Height follows the map’s architectural layers.' : 'Machinery shares one base level.'} Shape and size reflect connections and contents, not RAM. Connections can travel through 3D space.`}</p><strong>Runtime memory: not connected</strong></div>`;
    const signals=[...new Map((room.edges||[]).map(e=>[JSON.stringify([e.kind,e.topic||e.label]),e])).entries()];
    if(signals.length){
      const legend=document.createElement('section');legend.className='signal-legend';
      legend.innerHTML='<h3>CONNECTION COLOURS</h3><p>Match a pipe to its ports by colour and name. Select a signal to trace it.</p>'+signals.map(([key,e])=>`<button data-signal="${esc(key)}">${swatch(e)}<span>${esc(e.topic||e.label)}</span></button>`).join('');
      legend.querySelectorAll('button').forEach(button=>button.onclick=()=>{$('signal-filter').value=button.dataset.signal;$('signal-filter').dispatchEvent(new Event('change'));});
      el.querySelector('.memory-note').before(legend);
    }
    if (room.source) $('view-source').onclick = () => showSource(room.source);
    return;
  }
  const related = (room.edges || []).filter(e => e.from === node.id || e.to === node.id);
  const inside = node.inside ? scenes.get(node.inside) : null;
  el.innerHTML = `<h2>${esc(node.name)}</h2><p class="piece-description">${esc(pieceDescription(node))}</p><span class="badge">${node.kind === 'data' ? 'DATA' : 'MACHINERY'}${node.category ? ` · ${esc(node.category)}` : ''}${node.subscriber === true ? ' · Subscriber' : ''}${node.publisher === true ? ' · Publisher' : ''}${node.rpc === true ? ' · RPC' : ''}</span><div class="detail-actions">${inside ? '<button class="primary" id="enter">Open inside</button>' : ''}${node.source ? '<button id="view-source">View source</button>' : ''}</div>${node.source ? `<div class="source-location">${esc(node.source.path)}:${node.source.line}${node.source.ref ? `<small>${esc(node.source.ref)}</small>` : ''}</div>` : ''}${inside ? `<h3>INSIDE</h3><p>${inside.nodes.length} pieces${inside.pages?.length > 1 ? ` on this page · ${inside.pages.length} pages` : ''}</p>` : ''}${related.length ? '<h3>CONNECTIONS</h3>' : ''}${related.map(e => {const other = room.nodes.find(n => n.id === (e.from === node.id ? e.to : e.from));return `<div class="connection">${swatch(e)}<small>${e.from === node.id ? 'To' : 'From'} · ${esc(e.label)}</small><button class="ghost" data-neighbor="${esc(other.id)}">${esc(other.name)}</button></div>`;}).join('')}<div class="memory-note"><h3>MEMORY</h3><p>No live measurements attached. No allocation size is inferred from this shape.</p></div>`;
  if (node.diffPath && model.comparison) {
    const button=document.createElement('button'); button.textContent='View changes'; button.id='view-diff'; button.onclick=()=>feature.open(node.diffPath); el.querySelector('.detail-actions').append(button);
  }
  if (node.featureIntent) {
    const button=document.createElement('button'); button.textContent='Read author’s description'; button.id='view-intent'; button.onclick=()=>feature.intent(); el.querySelector('.detail-actions').append(button);
  }
  if (inside) $('enter').onclick = () => navigate(node.inside);
  if (node.source) $('view-source').onclick = () => showSource(node.source);
  el.querySelectorAll('[data-neighbor]').forEach(b => b.onclick = () => select(b.dataset.neighbor, true));
  if(node.dependsOn){
    // Pieces outside this room are named by their definition and file.
    const name=id=>room.nodes.find(n=>n.id===id)?.name||id.replace(/^change:/,'').replace(/^feature:(.*\/)?([^/:]*):(.*)$/,'$3 · $2');
    const row=(title,ids)=>ids.length?`<h3>${title}</h3>`+ids.map(id=>`<div class="connection">${room.nodes.some(n=>n.id===id)?`<button class="ghost" style="overflow-wrap:anywhere;text-align:left" data-neighbor="${esc(id)}">${esc(name(id))}</button>`:`<small>${esc(name(id))}</small>`}</div>`).join(''):'';
    const uses=document.createElement('section');
    uses.innerHTML=row('USES',node.dependsOn)+row('USED BY',room.nodes.filter(n=>n.dependsOn?.includes(node.id)).map(n=>n.id));
    uses.querySelectorAll('[data-neighbor]').forEach(b=>b.onclick=()=>select(b.dataset.neighbor,true));
    el.querySelector('.memory-note').before(uses);
  }
  const list=document.createElement('section');list.className='port-list';
  for(const direction of ['out','in']){
    const items=ports.filter(p=>p.node===node.id&&p.direction===direction);
    if(!items.length)continue;
    const heading=document.createElement('h3');heading.textContent=direction==='out'?'OUTPUT PORTS':'INPUT PORTS';list.append(heading);
    for(const port of items){
      const button=document.createElement('button');button.className='port-button';button.dataset.port=port.id;
      button.innerHTML=`<i class="port-icon ${direction} ${port.kind}" style="--signal:${signalColor(port)}"></i><span>${esc(port.name)}<small>${port.kind==='call'?'Call':port.topic?'Topic':'Data path'}${port.type?' · '+esc(port.type):''}</small></span>`;
      button.onpointerenter=e=>setHover({id:node.id,port:port.id},e,true);button.onpointerleave=e=>setHover(null,e,true);
      button.onfocus=()=>setHover({id:node.id,port:port.id},null,true);button.onblur=()=>setHover(null,null,true);
      button.onclick=()=>{selectedPort=port.id;select(node.id,false,port.id);};list.append(button);
    }
  }
  el.querySelector('.detail-actions').after(list);
}

function paintFocus() {
  requestRender();
  const isFlow=room.view==='flowchart';
  $('flow').classList.toggle('active',flowEnabled&&!reducedMotion);
  $('flow').setAttribute('aria-pressed',String(flowEnabled&&!reducedMotion));
  $('flow').disabled=reducedMotion;$('flow').title=reducedMotion?'Motion disabled by your system preference':'Animate data paths and calls';
  $('connection-labels').classList.toggle('active',showConnectionLabels);
  $('connection-labels').setAttribute('aria-pressed',String(showConnectionLabels));
  $('node-labels').classList.toggle('active',showNames);
  $('node-labels').setAttribute('aria-pressed',String(showNames));
  for(const label of contents.children.filter(o=>o.userData.layerLevel!==undefined)){
    label.visible=showNames||objects.some(o=>(o.node.id===selected||o.node.id===hovered?.id)&&o.building.y===label.userData.layerLevel*8);
  }
  const focus=selected || hovered?.id,portId=selectedPort || ((!selected || selected===hovered?.id) && hovered?.port);
  const port=ports.find(p=>p.id===portId);
  const ancestors=new Set(focus?[focus]:[]);
  if(isFlow&&focus)for(let pass=0;pass<room.nodes.length;pass++)for(const edge of room.edges||[])if(ancestors.has(edge.to))ancestors.add(edge.from);
  const lit=link=>(!kindFilter||link.edge.kind===kindFilter)&&(!signalFilter||signalFilter===JSON.stringify([link.edge.kind,link.edge.topic||link.edge.label]))&&(!focus||(isFlow?ancestors.has(link.edge.from)&&ancestors.has(link.edge.to):link.edge.from===focus||link.edge.to===focus))&&(!port||port.edges.includes(link.index));
  const filtered=Boolean(focus||kindFilter||signalFilter),involved=new Set(focus?[focus,...city.related?.get(focus)||[]]:[]);
  for(const link of links){
    const on=lit(link);if(on){involved.add(link.edge.from);involved.add(link.edge.to);}
    link.line.material.opacity=on?.9:.035;if(link.roadMaterial)link.roadMaterial.opacity=on?.35:.025;
    if(link.flow)link.flow.visible=on&&flowEnabled&&!reducedMotion;link.arrow.visible=on;link.label.visible=on&&Boolean(link.edge.topic||link.edge.label)&&(isFlow||showConnectionLabels||Boolean(focus));
  }
  for(const p of ports)if(!focus&&(!kindFilter||p.kind===kindFilter)&&(!signalFilter||signalFilter===JSON.stringify([p.kind,p.name])))involved.add(p.node);
  for(const item of objects){
    item.dim=(!filtered||involved.has(item.node.id)?1:.18)*(item.building.quiet?.55:1);
    const active=item.node.id===focus;
    item.label.visible=showNames||item.node.id===selected||item.node.id===hovered?.id;
    item.label.element.classList.toggle('selected',item.node.id===selected);
    item.label.element.classList.toggle('hovered',active&&!selected);
    item.label.element.style.opacity=item.dim;
    item.group.traverse(part=>{if(part.material&&part!==item.shell&&part!==item.outline){for(const m of Array.isArray(part.material)?part.material:[part.material]){m.userData.baseOpacity??=m.opacity;m.transparent=true;m.opacity=m.userData.baseOpacity*item.dim;m.depthWrite=m.opacity>=.95;}}});
    item.outline.material.color.setHex(active?(dark?0xffffff:0x172d40):(dark?0x8397a8:0x81909e));
    item.outline.material.opacity=active?1:.5*item.dim;
    item.shell.material.emissive.setHex(active?(dark?0x34546b:0x20384a):0);item.shell.material.emissiveIntensity=.2;
  }
  for(const p of ports){
    const on=(!kindFilter||p.kind===kindFilter)&&(!signalFilter||signalFilter===JSON.stringify([p.kind,p.name]))&&(!filtered||p.node===focus&&!port||p.id===portId||links.some(l=>lit(l)&&p.edges.includes(l.index)));
    p.marker.material.opacity=on?1:.12;p.marker.scale.setScalar(p.id===portId?1.25:1);
  }
  document.querySelectorAll('.port-button').forEach(b=>{b.classList.toggle('active',b.dataset.port===selectedPort);b.setAttribute('aria-pressed',String(b.dataset.port===selectedPort));});
  document.querySelectorAll('[data-kind]').forEach(b=>{b.classList.toggle('active',b.dataset.kind===kindFilter);b.setAttribute('aria-pressed',String(b.dataset.kind===kindFilter));});
}

function portDetails(port) {
  const node=room.nodes.find(n=>n.id===port.node),out=port.direction==='out';
  const peers=[...new Set(port.edges.map(i=>room.edges[i][out?'to':'from']))].map(id=>room.nodes.find(n=>n.id===id).name);
  const verb=port.kind==='call'?(out?'Calls':'Called through'):port.topic?(out?'Publishes':'Subscribes to'):(out?'Sends':'Receives');
  return `<strong>${esc(node.name)}</strong><div>${verb} <b>${esc(port.name)}</b></div>${port.type?`<div>Type: ${esc(port.type)}</div>`:''}<small>${peers.length?(out?'To: ':'From: ')+esc(peers.join(', ')):'No partner drawn in this map.'}</small>${port.summary?`<small>${esc(port.summary)}</small>`:''}`;
}

function setHover(next,event,fromPanel=false) {
  const changed=hovered?.id!==next?.id||hovered?.port!==next?.port;
  hovered=next;
  const tip=$('port-tooltip'),port=next?.port&&ports.find(p=>p.id===next.port);
  tip.hidden=!port;
  if(port){
    tip.innerHTML=portDetails(port);tip.style.borderLeft=`4px solid ${signalColor(port)}`;
    const x=event?.clientX??$('inspector').getBoundingClientRect().left,y=event?.clientY??120;
    tip.style.left=`${Math.max(8,Math.min(innerWidth-tip.offsetWidth-8,x+16))}px`;
    tip.style.top=`${Math.max(8,Math.min(innerHeight-tip.offsetHeight-8,y+16))}px`;
  }
  if(changed){paintFocus();if(!selected&&!fromPanel)showDetail(next?room.nodes.find(n=>n.id===next.id):null);}
}

function select(id, focus=false, port=null) {
  selected=id;selectedPort=port;
  const obj=objects.find(o=>o.node.id===id);if(!obj)return;
  const keyboardPort=document.activeElement?.classList.contains('port-button')?document.activeElement.dataset.port:null;
  showDetail(obj.node);paintFocus();reviewSelection(obj.node, port);
  if(keyboardPort)[...document.querySelectorAll('.port-button')].find(b=>b.dataset.port===keyboardPort)?.focus({preventScroll:true});
  if(focus){const p=obj.group.position;targetFlight={target:new THREE.Vector3(p.x,p.y+obj.building.h*.5,p.z),position:new THREE.Vector3(p.x+9,p.y+10,p.z+14)};}
}

function clearFocus(resetFilter=false) {
  selected=null;selectedPort=null;hovered=null;if(resetFilter){kindFilter=null;signalFilter=null;$('signal-filter').value='';}
  $('port-tooltip').hidden=true;paintFocus();showDetail();reviewSelection();
}

function renderStep() {
  requestRender();
  const steps = room.steps || [], current = steps[step];
  $('step-number').textContent = current ? String(step+1).padStart(2,'0') : '—';
  $('step-title').textContent = current?.title || (steps.length ? 'Follow what happens, one step at a time' : 'Explore the source structure');
  $('step-detail').textContent = current?.detail || (steps.length ? `${steps.length} explained steps. Press Next to follow this machinery; parallel work is described explicitly.` : 'This room shows the code’s contents. Select a piece to inspect it. No execution sequence has been authored here.');
  $('prev').disabled = step < 0; $('next').disabled = !steps.length || step === steps.length-1;
  $('play').disabled = !steps.length; $('step-source').disabled = !current?.source;
  $('step-dots').innerHTML = steps.map((_,i) => `<button class="${i === step ? 'active' : ''}" data-step="${i}" aria-label="Step ${i+1}"></button>`).join('');
  $('step-dots').querySelectorAll('button').forEach(b => b.onclick = () => { stop(); setStep(+b.dataset.step); });
  if (pointer) {
    pointer.visible = Boolean(current);
    const object = current && objects.find(o => o.node.id === current.node);
    if (object) pointer.position.copy(object.group.position).add(new THREE.Vector3(0,object.building.h+1.6,0));
  }
  if (current) select(current.node);
}
function setStep(index) { step = index; renderStep(); }
function stop() { clearInterval(timer); timer = null; $('play').textContent = 'Play'; }

function sourceFiles() {
  if (sources || loadedFromDisk) return Promise.resolve(sources);
  sourcePromise ||= fetch(sourceUrl).then(r => {if (!r.ok) throw new Error('Source snapshot is unavailable.'); return r.json();});
  return sourcePromise;
}

function reviewSelection(node = null, portId = null) {
  saveViews();
  const port = ports.find(p => p.id === portId);
  const context = {
    key:JSON.stringify([model.workspaceId || model.root, model.revision, room.id, node?.id, portId]),
    root:model.root, origin:model.origin, workspaceId:model.workspaceId, revision:model.revision,
    areaId:area.id, comparisonSide:room.comparisonSide,
    scene:{id:room.id, title:room.title, description:pieceDescription(room)},
    object:node ? {id:node.id, name:node.name, kind:node.kind, summary:pieceDescription(node)} : null,
    source:node?.source || room.source || null,
    port:port ? {name:port.name, direction:port.direction, kind:port.kind, type:port.type} : null,
    comparison:model.comparison ? {head:model.comparison.head, base:model.comparison.base, mergeBase:model.comparison.mergeBase, branch:model.comparison.branch, title:model.comparison.title, intent:model.comparison.intent, intentSource:model.comparison.intentSource, url:model.comparison.url} : null,
    diffPath:node?.diffPath,
    connections:(room.edges || []).filter(e => (!node || e.from === node.id || e.to === node.id) && (!port || port.edges.includes(room.edges.indexOf(e)))).map(e => ({...e, fromName:room.nodes.find(n => n.id === e.from).name, toName:room.nodes.find(n => n.id === e.to).name}))
  };
  review.select(context, context.source ? sourceFiles().then(files => files?.[context.source.path]) : Promise.resolve(null));
}

async function showSource(src) {
  try {
    const file = (await sourceFiles())?.[src.path];
    $('source-title').textContent = `${src.displayPath||src.path}:${src.line}`;
    $('source-meta').textContent = src.ref || (file?.sha256 ? `Snapshot · SHA-256 ${file.sha256.slice(0,12)}` : 'Source not included in this map');
    $('source-code').innerHTML = file ? file.text.split('\n').map((line,i) => `<span class="code-line ${i+1 === src.line ? 'highlight' : ''}" id="line-${i+1}"><span class="line-num">${i+1}</span>${esc(line) || ' '}</span>`).join('') : '<span class="code-line">This imported map does not contain this source file. Export with sources to include it.</span>';
    $('source-dialog').showModal();
    requestAnimationFrame(() => $('source-code').scrollTop = Math.max(0,(src.line - 5) * 22.1));
  } catch (error) { showError(error); }
}

async function init3D(software=false) {
  const saved=model?viewSnapshot():null;
  graphicsReady=false;cancelAnimationFrame(renderFrame);clearTimeout(renderTimer);renderFrame=0;renderTimer=0;
  clearTiles();resizeObserver?.disconnect();renderer?.setAnimationLoop?.(null);renderer?.dispose?.();renderer?.domElement.remove();
  renderer=await createRenderer(software);renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.setClearColor(0,0);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.domElement.classList.add('shared-renderer');$('stage').prepend(renderer.domElement);$('stage').dataset.renderer=renderer.isSoftwareRenderer?'software':'webgl';$('retry-graphics').hidden=!renderer.isSoftwareRenderer;
  if(!renderer.isSoftwareRenderer){renderer.autoClear=false;renderer.domElement.addEventListener('webglcontextlost',event=>{event.preventDefault();recoverGraphics().catch(showError);},{once:true});}
  resizeObserver=new ResizeObserver(resize);resizeObserver.observe($('stage'));graphicsReady=true;
  if(saved)restoreViews(saved);else createTile();requestRender();
}
function setupView(tile) {
  labels = new CSS2DRenderer(); Object.assign(labels.domElement.style,{position:'absolute',top:0,left:0,pointerEvents:'none'}); tile.viewport.append(labels.domElement);
  world = new THREE.Scene(); camera = new THREE.PerspectiveCamera(38,1,.1,500);
  world.add(renderer.isSoftwareRenderer?new THREE.AmbientLight(0xffffff,.45):new THREE.HemisphereLight(0xffffff,0x8593a4,2.5));
  const light = new THREE.DirectionalLight(0xffffff,renderer.isSoftwareRenderer?.4:3); light.position.set(8,18,9); world.add(light);
  controls = new OrbitControls(camera,tile.viewport); controls.enableDamping = true; controls.dampingFactor = .09; controls.maxPolarAngle = Math.PI*.48; controls.minDistance = 4; controls.maxDistance = 90;
  controls.addEventListener('start',()=>{tile.state.targetFlight=null;if(activeTile===tile)targetFlight=null;});
  controls.addEventListener('end',saveViews);
  controls.addEventListener('change',requestRender);
  raycaster = new THREE.Raycaster();
  let down;
  function hit(event) {
    const bounds=tile.viewport.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2((event.clientX-bounds.left)/bounds.width*2-1,-(event.clientY-bounds.top)/bounds.height*2+1),camera);
    const hits=raycaster.intersectObjects([...ports.map(p=>p.pick),...objects.map(o=>o.shell)]);
    const nearest=hits[0],port=hits.find(h=>h.object.userData.port);
    const chosen=port&&(!nearest.object.userData.node||nearest.object.userData.node.id===port.object.userData.id)?port:nearest;
    return chosen?(chosen.object.userData.port?chosen.object.userData:{id:chosen.object.userData.node.id}):null;
  }
  tile.viewport.addEventListener('pointerdown',e=>{if(e.target.closest('.node-label'))return;down=[e.clientX,e.clientY];dragging=false;});
  tile.viewport.addEventListener('pointermove',e=>{if(e.target.closest('.node-label'))return;
    if(activeTile!==tile)return;
    if(down&&e.buttons&&Math.hypot(e.clientX-down[0],e.clientY-down[1])>5){dragging=true;setHover(null,e);return;}
    const target=hit(e);tile.viewport.style.cursor=target?'pointer':'grab';setHover(target,e);
  });
  tile.viewport.addEventListener('pointerleave',e=>{if(activeTile===tile)setHover(null,e);});
  tile.viewport.addEventListener('pointerup',e=>{if(e.target.closest('.node-label'))return;
    const moved=dragging||!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>5;down=null;dragging=false;if(moved)return;
    const target=hit(e);if(target)select(target.id,false,target.port||null);else {clearFocus();fit();}
  });
  tile.viewport.addEventListener('dblclick',e=>{if(e.target.closest('.node-label'))return;const target=hit(e),node=room.nodes.find(n=>n.id===target?.id);if(!target?.port&&node?.inside)navigate(node.inside);});
}
async function recoverGraphics(software=true){await init3D(software);}
function resize() {
  if(!renderer)return;
  const {width,height}=$('stage').getBoundingClientRect();if(!width||!height)return;
  if(!renderer.isSoftwareRenderer)renderer.setSize(width,height);
  stashView();
  const current=activeTile;
  for(const tile of tiles){const {width:w,height:h}=tile.viewport.getBoundingClientRect();if(!w||!h)continue;const changed=tile.width!==w||tile.height!==h;tile.width=w;tile.height=h;tile.state.camera.aspect=w/h;tile.state.camera.updateProjectionMatrix();tile.state.labels.setSize(w,h);if(changed&&tile.state.room&&tile.state.city){useView(tile.state);fit();tile.state=captureView();}}
  if(current)useView(current.state);
  requestRender();
}

// Shared by architectural layer labels and the exposed sides of their platforms.
const layerColor = layer => layer?.host===true?0x3b82c4:layer?.host===false?0xc8902a:0x82919e;

function material(color,opacity=1) {return new THREE.MeshStandardMaterial({color,transparent:opacity<1,opacity,roughness:.75,metalness:.05,depthWrite:opacity>=1});}
function mesh(geometry,color,x,y,z,opacity=1) {const m=new THREE.Mesh(geometry,material(color,opacity));m.position.set(x,y,z);return m;}

function machineryGeometry(p) {
  if (p.shape === 'tank') return new THREE.CylinderGeometry(p.w/2,p.w/2,p.h,40).translate(0,p.h/2,0);
  const w=p.w/2,d=p.d/2,shape=new THREE.Shape();
  if (p.shape === 'decision') {
    shape.moveTo(0,-d);shape.lineTo(w,0);shape.lineTo(0,d);shape.lineTo(-w,0);shape.closePath();
  } else if (p.shape === 'hub') {
    for(let i=0;i<8;i++){const angle=i/8*Math.PI*2,x=Math.cos(angle)*w,z=Math.sin(angle)*d;i?shape.lineTo(x,z):shape.moveTo(x,z);}shape.closePath();
    const chamber=new THREE.Path();chamber.absellipse(0,0,w*.55,d*.5,0,Math.PI*2,true);shape.holes.push(chamber);
  } else if (p.shape === 'junction') {
    const points=[[-w*.45,-d],[w*.45,-d],[w,-d*.25],[w,d*.35],[w*.35,d],[0,d*.6],[-w*.35,d],[-w,d*.35],[-w,-d*.25]];
    points.forEach(([x,z],i)=>i?shape.lineTo(x,z):shape.moveTo(x,z));shape.closePath();
  } else if (p.shape === 'workshop') {
    [[-w,-d],[w,-d],[w,0],[w*.2,0],[w*.2,d],[-w,d]].forEach(([x,z],i)=>i?shape.lineTo(x,z):shape.moveTo(x,z));shape.closePath();
  } else {
    const r=p.shape==='terminator'?Math.min(w,d):p.shape==='process'?.12:Math.min(w,d)*.45;
    shape.moveTo(-w+r,-d);shape.lineTo(w-r,-d);shape.quadraticCurveTo(w,-d,w,-d+r);
    shape.lineTo(w,d-r);shape.quadraticCurveTo(w,d,w-r,d);shape.lineTo(-w+r,d);shape.quadraticCurveTo(-w,d,-w,d-r);
    shape.lineTo(-w,-d+r);shape.quadraticCurveTo(-w,-d,-w+r,-d);
  }
  if(p.shape==='loop') {const hole=new THREE.Path();hole.absellipse(0,0,w*.55,d*.55,0,Math.PI*2,true);shape.holes.push(hole);}
  return new THREE.ExtrudeGeometry(shape,{depth:p.h,bevelEnabled:true,bevelThickness:.08,bevelSize:.08,bevelSegments:2,steps:1}).rotateX(-Math.PI/2);
}

function draw() {
  if (contents) {contents.traverse(o=>{o.geometry?.dispose();if(o.material) for (const m of Array.isArray(o.material)?o.material:[o.material]) m.dispose();if(o.isCSS2DObject)o.element.remove();});world.remove(contents);}
  contents = new THREE.Group(); world.add(contents); objects=[];links=[];ports=[];
  const isFlow=room.view==='flowchart';
  resize();
  const sourceStructure=Array.isArray(model.inventory)&&!room.steps?.length&&!room.nodes.some(node=>Object.hasOwn(node,'thread'));
  city=layouts.get(room);
  if(!city){city=layout(room,scenes,sourceStructure);layouts.set(room,city);}
  signalColor=signalColors(isFlow?room.edges||[]:city.ports,dark);
  $('shape-key').textContent=sourceStructure?'Source view: shapes show code structure; threads are not inferred.':'Round with a ring = runs on its own (a thread or a loop).\nDish = receives a stream (subscriber). Mast = sends a stream (publisher).\nArch = RPC: other modules call it and get an answer back.';
  pointer = new THREE.Group();
  const head = mesh(new THREE.ConeGeometry(.25,.5,4),dark?0xffffff:0x172d40,0,.2,0);
  head.rotation.z = Math.PI; pointer.add(head); pointer.visible = false; contents.add(pointer);
  const {minX,maxX,minZ,maxZ}=city.bounds;
  const grid=new THREE.GridHelper(Math.max(maxX-minX,maxZ-minZ)+4,24,dark?0x345063:0xaebfcd,dark?0x263746:0xd5dfe7);grid.position.set((minX+maxX)/2,-.6,(minZ+maxZ)/2);if(renderer.isSoftwareRenderer){grid.material.vertexColors=false;grid.material.color.setHex(dark?0x263746:0xd5dfe7);}grid.material.transparent=true;grid.material.opacity=city.architecture.length?.12:.38;if(city.architecture.length)grid.position.y=city.bounds.minY+.4;contents.add(grid);
  for (const layer of city.architecture) {
    const el=document.createElement('div');el.className='layer-label';el.textContent=layer.name;
    el.style.cssText='font:600 12px system-ui;padding:3px 7px;border-radius:4px;white-space:nowrap;pointer-events:none;color:var(--text);background:var(--panel);border-left:3px solid #'+layerColor(layer).toString(16).padStart(6,'0');
    const label=new CSS2DObject(el);label.position.set(layer.x,layer.y,layer.z);label.center.set(1,.5);label.userData.layerLevel=layer.level;contents.add(label);
  }
  const owner=activeTile;
  // Unit-sized roof markers shared by every piece in the room, scaled per piece: a dish for a subscriber, a mast with a ring for a publisher, an upright arch for RPCs.
  const dish=new THREE.CylinderGeometry(1,.2,.45,16,1,true).translate(0,.225,0),pole=new THREE.CylinderGeometry(1,1,1,8).translate(0,.5,0),ring=new THREE.TorusGeometry(1,.22,6,20).rotateX(Math.PI/2),arch=new THREE.TorusGeometry(1,.22,6,12,Math.PI);
  room.nodes.forEach(node=>{
    const building=city.placement.get(node.id),{x,y,z,w,d,h}=building,group=new THREE.Group();
    group.position.set(x,y,z);contents.add(group);
    const foundation=mesh(isFlow?machineryGeometry({...building,h:.4}):new THREE.BoxGeometry(w+1.1,.45,d+1.1),dark?0x3a5267:0xdce7ee,0,isFlow?-.28:-.135,0,.55);
    const top=foundation.material,side=material(layerColor(city.architecture.find(layer=>layer.level*8===y)));
    // Keep the top at the same height; the thicker, coloured edge extends downwards.
    foundation.material=foundation.geometry.type==='BoxGeometry'?[side,side,top,top,side,side]:foundation.geometry.type==='CylinderGeometry'?[side,top,top]:[top,side];
    group.add(foundation);
    if(y>0&&!city.architecture.length){
      const guide=new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x,-.5,z),new THREE.Vector3(x,y,z)]),new THREE.LineDashedMaterial({color:dark?0x516b80:0xa1b1bd,dashSize:.25,gapSize:.35,transparent:true,opacity:.25}));guide.computeLineDistances();contents.add(guide);
      const footprint=new THREE.Mesh(new THREE.RingGeometry(.6,.7,32),new THREE.MeshBasicMaterial({color:dark?0x526e85:0xb5c5d1,transparent:true,opacity:.35,side:THREE.DoubleSide}));footprint.rotation.x=-Math.PI/2;footprint.position.set(x,-.48,z);contents.add(footprint);
    }
    const isData=node.kind==='data',geometry=machineryGeometry(building);
    const flowColor=({decision:dark?0xab843d:0xf0cf83,return:dark?0x408a7d:0xa6d9cf,error:dark?0xb45e68:0xf1a9af})[node.category]??(dark?0x688399:0xc5d8e9);
    const changeColor=({added:dark?0x398b62:0x9bd4b2,removed:dark?0xa95361:0xe7a5ae,changed:dark?0xa9873a:0xe8cd87,absent:dark?0x45505c:0xd4d9df,unchanged:dark?0x688399:0xc5d8e9})[node.comparisonStatus];
    const shell=mesh(geometry,changeColor??(isFlow?flowColor:isData?(dark?0x4b8c8a:0xa6d9cf):(dark?0x688399:0xc5d8e9)),0,.12,0,.76);shell.userData.node=node;group.add(shell);
    const outline=new THREE.LineSegments(new THREE.EdgesGeometry(geometry,25),new THREE.LineBasicMaterial({color:dark?0xb6c6d1:0x697f90,transparent:true,opacity:.55}));outline.position.y=.12;group.add(outline);
    const internal=new THREE.Group();group.add(internal);
    const children=!isFlow&&node.inside?scenes.get(node.inside)?.nodes.slice(0,5):[];
    (children||[]).forEach((child,j)=>{
      const part=mesh(child.kind==='data'?new THREE.CylinderGeometry(.27,.27,h*.6,16):new THREE.BoxGeometry(.58,h*.6,.58),dark?0xc5d0d8:0x566d80,(j%3-1)*.85,h*.3+.2,(Math.floor(j/3)-.5)*.95);internal.add(part);
    });
    if(building.shape==='hub'){
      const rim=new THREE.Mesh(new THREE.TorusGeometry(1,.035,8,64),material(dark?0xc2d8e5:0x587389));rim.rotation.x=Math.PI/2;rim.scale.set(w*.45,d*.45,1);rim.position.y=h+.2;group.add(rim);
    }
    // Markers stand on the roof's midline, clear of the input ports in front and output ports behind:
    // the dish at the right end, the arch at the left end, the mast at a free end or, with both, the middle.
    const s=Math.max(.6,w/6),markMaterial=node.subscriber===true||node.publisher===true||node.rpc===true?material(dark?0xd5e3ec:0x3e5568):null;
    const mark=(geometry,px,py,sx,sy=sx)=>{const part=new THREE.Mesh(geometry,markMaterial);part.position.set(px,h+.2+py,0);part.scale.set(sx,sy,sx);group.add(part);};
    if(markMaterial)markMaterial.side=THREE.DoubleSide;
    if(node.subscriber===true)mark(dish,w/2-.6*s,0,s);
    if(node.rpc===true)mark(arch,.75*s-w/2,0,.6*s);
    if(node.publisher===true){const px=node.subscriber!==true?w/2-.45*s:node.rpc!==true?.45*s-w/2:0,tall=Math.max(1.5,h);mark(pole,px,0,.1*s,tall);mark(ring,px,tall*.88,.45*s);}
    internal.visible=true;
    const labelEl=document.createElement('div');labelEl.className=`node-label ${isData?'data':''} ${isFlow?'flow-block '+(node.category||'action'):''}`;labelEl.tabIndex=0;labelEl.setAttribute('role','button');labelEl.setAttribute('aria-label',node.name);
    // A landscape names each piece in full after its review step, wrapping paths at slashes and names at dots.
    const short=isFlow?esc(node.name):building.step?`<em style="font-style:normal;color:var(--accent);margin-right:6px">${building.step}</em>${esc(node.name).replace(node.name.includes('/')?/(\/)/g:/(\.)/g,'$1<wbr>')}`:esc(node.name.length>38?node.name.slice(0,35)+'…':node.name);
    if(building.step)labelEl.style.maxWidth='175px';
    labelEl.innerHTML=`<b${building.step?' style="white-space:normal;max-width:175px"':''}>${short}</b><span>${node.inside?'Double-click to open':isData?'Data':'Inspect source'}</span>`;
    labelEl.onpointerenter=e=>{if(activeTile===owner)setHover({id:node.id},e);};labelEl.onpointerleave=e=>{if(activeTile===owner)setHover(null,e);};
    labelEl.onfocus=()=>{activateTile(owner);setHover({id:node.id});};labelEl.onblur=()=>{if(activeTile===owner)setHover(null);};
    labelEl.onpointerdown=e=>e.stopPropagation();labelEl.onpointerup=e=>e.stopPropagation();
    labelEl.onclick=()=>select(node.id,false);labelEl.ondblclick=()=>{if(node.inside)navigate(node.inside);};labelEl.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();if(node.inside)navigate(node.inside);else select(node.id,false);}if(e.key===' '){e.preventDefault();select(node.id,false);}};
    if(node.comparisonStatus){labelEl.dataset.change=node.comparisonStatus;labelEl.title=`${node.comparisonStatus}: ${node.summary||node.name}`;}
    if(isFlow){labelEl.title=node.summary||node.name;labelEl.dataset.node=node.id;if(node.inside)labelEl.classList.add('opens-function');}
    const label=new CSS2DObject(labelEl);label.center.set(.5,isFlow?.5:0);label.position.set(0,isFlow?h+.25:-.45,0);group.add(label);
    objects.push({node,group,shell,outline,label,internal,building,markMaterial,dim:1});
  });
  for(const [routeIndex,{edge,points,labelPosition}] of city.routes.entries()){
    const color=signalColor(edge);
    const curve=new THREE.CurvePath(),vertices=points.map(p=>new THREE.Vector3(...p));
    // Round corners only inside the clearance already reserved by the route planner.
    let previous=vertices[0];
    for(let i=1;i<vertices.length-1;i++){
      const point=vertices[i],radius=Math.min(.22,point.distanceTo(previous)*.35,point.distanceTo(vertices[i+1])*.35);
      const before=point.clone().addScaledVector(previous.clone().sub(point).normalize(),radius),after=point.clone().addScaledVector(vertices[i+1].clone().sub(point).normalize(),radius);
      curve.add(new THREE.LineCurve3(previous,before));curve.add(new THREE.QuadraticBezierCurve3(before,point,after));previous=after;
    }
    curve.add(new THREE.LineCurve3(previous,vertices.at(-1)));
    const moving=edge.kind==='call'||edge.kind==='data'&&edge.once!==true;
    const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(180)),new THREE.LineBasicMaterial({color,transparent:true,opacity:.9}));
    contents.add(line);
    let roadMaterial=null,flow=null;
    if(moving&&renderer.isSoftwareRenderer){flow=softwareFlow(curve,color,edge.kind==='call');contents.add(flow);}
    else if(moving){
      const geometry=new THREE.TubeGeometry(curve,160,.075,6,false);
      roadMaterial=new THREE.MeshBasicMaterial({color,transparent:true,opacity:.35,depthWrite:false});
      contents.add(new THREE.Mesh(geometry,roadMaterial));
      flow=new THREE.Mesh(geometry,new THREE.ShaderMaterial({
        uniforms:{flowOffset,returnTrip:{value:edge.kind==='call'},routeLength:{value:curve.getLength()},color:{value:new THREE.Color(color)}},
        vertexShader:'varying float distanceAlong; uniform float routeLength; void main(){distanceAlong=uv.x*routeLength;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader:`uniform float flowOffset; uniform float routeLength; uniform bool returnTrip; uniform vec3 color; varying float distanceAlong;
          void main(){
            if(returnTrip){
              float phase=mod(flowOffset,12.);
              // One short pulse travels the whole call path, then returns.
              float head=phase<5.?phase/5.:phase<6.?1.:phase<11.?1.-(phase-6.)/5.:0.;
              if(abs(distanceAlong-head*routeLength)>.3)discard;
            }else{
              if(mod(distanceAlong-flowOffset,3.)>.6)discard;
            }
            gl_FragColor=vec4(color,.95);
          #include <colorspace_fragment>
          }`,
        transparent:true,depthWrite:false,toneMapped:false,
      }));
      contents.add(flow);
    }
    const direction=vertices.at(-1).clone().sub(curve.getPointAt(.98)).normalize();
    const arrow=new THREE.ArrowHelper(direction,vertices.at(-1).clone().addScaledVector(direction,-.55),.55,color,.4,.24);contents.add(arrow);
    const el=document.createElement('div');el.className='edge-label';el.textContent=edge.topic||edge.label;el.style.borderLeft=`3px solid ${color}`;
    const label=new CSS2DObject(el);label.position.copy(labelPosition?new THREE.Vector3(...labelPosition):curve.getPoint(.5));label.visible=false;contents.add(label);
    links.push({index:routeIndex,edge,line,label,curve,flow,arrow,roadMaterial});
  }
  for(const port of city.ports){
    const color=signalColor(port),size=port.size;
    let geometry;
    if(port.kind==='call')geometry=port.direction==='out'?new THREE.SphereGeometry(size*.5,16,10):new THREE.TorusGeometry(size*.35,size*.09,8,20).rotateX(-Math.PI/2);
    else if(port.direction==='out')geometry=new THREE.BoxGeometry(size,.25,size);
    else {
      const shape=new THREE.Shape(),r=size/2,q=r*.55;
      shape.moveTo(-r,-r);shape.lineTo(r,-r);shape.lineTo(r,r);shape.lineTo(-r,r);shape.closePath();
      const hole=new THREE.Path();hole.moveTo(-q,-q);hole.lineTo(-q,q);hole.lineTo(q,q);hole.lineTo(q,-q);hole.closePath();shape.holes.push(hole);
      geometry=new THREE.ExtrudeGeometry(shape,{depth:.14,bevelEnabled:false}).rotateX(-Math.PI/2);
    }
    const marker=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color,transparent:true}));marker.position.set(...port.position);contents.add(marker);
    const pick=new THREE.Mesh(new THREE.BoxGeometry(Math.max(size,.7),.45,Math.max(size,.7)),new THREE.MeshBasicMaterial({transparent:true,opacity:0,depthWrite:false,colorWrite:false}));
    pick.position.copy(marker.position);pick.userData={id:port.node,port:port.id};contents.add(pick);
    ports.push({...port,marker,pick});
  }
  paintFocus();
  $('stage').dataset.scene=room.id;
  $('help').textContent=isFlow?'Drag to orbit · Diamonds are conditions · Follow the labelled arrows · Select an exit to trace its conditions · Double-click to enter':city.hasFlow?'Drag to orbit · Scroll to zoom · Double-click to enter · Hover a piece or port to trace connections':city.related?'Numbers give a review order: what others use comes first · Larger means more changed lines · Hover a piece to light what it uses and what uses it':'Drag to orbit · Scroll to zoom · Contents only; no flow connections supplied';
}

function fit(view='perspective') {
  const points=[];
  for(const p of city.placement.values())for(const dx of [-p.w/2-.5,p.w/2+.5])for(const dz of [-p.d/2-.5,p.d/2+.5])for(const dy of [0,p.h+1.5])points.push(new THREE.Vector3(p.x+dx,p.y+dy,p.z+dz));
  for(const route of city.routes)for(const point of route.points)points.push(new THREE.Vector3(...point));
  for(const layer of city.architecture)points.push(new THREE.Vector3(layer.x-10,layer.y,layer.z));
  if(!points.length)points.push(new THREE.Vector3(-4,0,-4),new THREE.Vector3(4,4,4));
  const volume=new THREE.Box3().setFromPoints(points),center=volume.getCenter(new THREE.Vector3()),size=volume.getSize(new THREE.Vector3());
  const direction=(view==='top'?new THREE.Vector3(room.view==='flowchart'?0:.001,1,.001):view==='side'?new THREE.Vector3(.2,.12,1):room.view==='flowchart'?new THREE.Vector3(.12,1,.65):city.architecture.length?new THREE.Vector3(.35,.28,1):city.related?new THREE.Vector3(.15,.8,1):size.z>size.x?new THREE.Vector3(-1,.55,.35):new THREE.Vector3(.35,.55,1)).normalize();
  const right=new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0),direction).normalize(),up=new THREE.Vector3().crossVectors(direction,right).normalize();
  const tanV=Math.tan(THREE.MathUtils.degToRad(camera.fov/2)),tanH=tanV*camera.aspect;
  let distance=8;
  for(const point of points){
    const p=point.clone().sub(center),depth=p.dot(direction);
    distance=Math.max(distance,Math.abs(p.dot(right))/tanH+depth,Math.abs(p.dot(up))/tanV+depth);
  }
  controls.maxDistance=Math.max(90,distance*2);controls.target.copy(center);camera.position.copy(center).addScaledVector(direction,distance*1.04);camera.lookAt(center);
  for(let pass=0;pass<2;pass++){
    camera.updateMatrixWorld();
    const projected=points.map(p=>p.clone().project(camera));
    const x=(Math.min(...projected.map(p=>p.x))+Math.max(...projected.map(p=>p.x)))/2,y=(Math.min(...projected.map(p=>p.y))+Math.max(...projected.map(p=>p.y)))/2;
    const offset=right.clone().multiplyScalar(x*distance*tanH).addScaledVector(up,y*distance*tanV);
    controls.target.add(offset);camera.position.add(offset);camera.lookAt(controls.target);
  }
  targetFlight=null;controls.update();
  camera.userData.labelFitPosition=camera.position.clone();
}

// Font sizes are CSS pixels; fitted camera distance preserves each label's original size.
const LABEL_MIN_PX=9, LABEL_MAX_PX=18;
const labelPosition=new THREE.Vector3();
function positionNames(){
  if(room.view==='flowchart')return;
  // Anchor names below the projected platform edge, including in top and side views.
  for(const {label,group,building} of objects){
    if(!label.visible)continue;
    const center=labelPosition.set(0,-.45,0).applyMatrix4(group.matrixWorld).project(camera).clone();
    let bottom=center.y;
    for(const x of [-building.w/2-.5,building.w/2+.5])for(const z of [-building.d/2-.5,building.d/2+.5]){
      labelPosition.set(x,-.45,z).applyMatrix4(group.matrixWorld).project(camera);
      bottom=Math.min(bottom,labelPosition.y);
    }
    center.y=bottom;group.worldToLocal(center.unproject(camera));label.position.copy(center);
  }
}
function scaleLabels(){
  contents.traverse(label=>{
    if(!label.isCSS2DObject)return;
    const el=label.element;
    if(label.userData.baseFontSize===undefined){
      if(!el.isConnected)labels.domElement.append(el);
      label.userData.baseFontSize=parseFloat(getComputedStyle(el).fontSize);
    }
    label.getWorldPosition(labelPosition);
    const ratio=camera.userData.labelFitPosition.distanceTo(labelPosition)/Math.max(.001,camera.position.distanceTo(labelPosition));
    el.style.fontSize=`${THREE.MathUtils.clamp(label.userData.baseFontSize*ratio,LABEL_MIN_PX,LABEL_MAX_PX)}px`;
  });
}

// Render only changes, capped at 30 frames/s (20 in software mode).
function requestRender() {
  if(!graphicsReady||renderFrame||renderTimer||document.hidden)return;
  const delay=Math.max(0,(renderer.isSoftwareRenderer?50:1000/30)-(performance.now()-lastRenderTime));
  renderTimer=setTimeout(()=>{renderTimer=0;renderFrame=requestAnimationFrame(animate);},delay);
}

document.addEventListener('visibilitychange',()=>{
  if(document.hidden){cancelAnimationFrame(renderFrame);clearTimeout(renderTimer);renderFrame=0;renderTimer=0;}
  else requestRender();
});

function animate(time) {
  renderFrame=0;if(!room||document.hidden||!graphicsReady)return;
  const now=performance.now(),elapsed=Math.min(100,now-lastRenderTime);lastRenderTime=now;
  if(flowEnabled&&!reducedMotion){flowOffset.value=(flowOffset.value+Math.min(time-lastFlowTime,100)*.0015)%240;}lastFlowTime=time;
  if(targetFlight){camera.position.lerp(targetFlight.position,reducedMotion?1:1-Math.pow(.915,elapsed/(1000/60)));controls.target.lerp(targetFlight.target,reducedMotion?1:1-Math.pow(.915,elapsed/(1000/60)));if(camera.position.distanceTo(targetFlight.position)<.03)targetFlight=null;}
  controls.update();stashView();syncCameras();const current=activeTile,base=$('stage').getBoundingClientRect();
  if(!renderer.isSoftwareRenderer){renderer.setScissorTest(false);renderer.clear();renderer.setScissorTest(true);}
  for(const tile of tiles){
    if(!tile.state.room)continue;
    const rect=tile.viewport.getBoundingClientRect();if(!rect.width||!rect.height||rect.right<=base.left||rect.left>=base.right||rect.bottom<=base.top||rect.top>=base.bottom)continue;
    useView(tile.state);
  if(tile!==current&&!syncEnabled&&targetFlight){camera.position.lerp(targetFlight.position,reducedMotion?1:1-Math.pow(.915,elapsed/(1000/60)));controls.target.lerp(targetFlight.target,reducedMotion?1:1-Math.pow(.915,elapsed/(1000/60)));if(camera.position.distanceTo(targetFlight.position)<.03)targetFlight=null;}
  for(const obj of objects){
    const distance=camera.position.distanceTo(obj.group.position),open=selected===obj.node.id||distance<13;
    obj.shell.material.opacity=(room.view==='flowchart'?.88:open?.15:obj.building.shape==='hub'?.62:.82)*obj.dim;obj.internal.visible=true;
    if(obj.markMaterial)obj.markMaterial.opacity=(open?.5:.9)*obj.dim;
    if(room.view==='flowchart'){
      const pixels=tile.viewport.clientHeight/(2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*distance);
      const width=Math.min(155,obj.building.w*pixels*.8),label=obj.label.element;
      label.style.width=`${width}px`;label.classList.toggle('overview',width<100);
      label.querySelector('b').style.webkitLineClamp=String(Math.max(1,Math.min(4,Math.floor(obj.building.d*pixels*.5/16))));
    }
  }
  if(tile!==current&&!syncEnabled)controls.update();
  if(renderer.isSoftwareRenderer)for(const link of links)if(link.flow?.visible)link.flow.userData.updateFlow(flowOffset.value);
  if(renderer.isSoftwareRenderer){
    renderer.setSize(rect.width,rect.height);renderer.render(world,camera);tile.image?.remove();tile.image=renderer.domElement.cloneNode(true);tile.image.classList.remove('shared-renderer');tile.image.classList.add('software-tile');tile.viewport.prepend(tile.image);
  }else{
    renderer.setViewport(rect.left-base.left,base.bottom-rect.bottom,rect.width,rect.height);renderer.setScissor(Math.max(0,rect.left-base.left),Math.max(0,base.bottom-rect.bottom),Math.min(rect.right,base.right)-Math.max(rect.left,base.left),Math.min(rect.bottom,base.bottom)-Math.max(rect.top,base.top));renderer.render(world,camera);
  }
  positionNames();scaleLabels();labels.render(world,camera);
  if(targetFlight||flowEnabled&&!reducedMotion&&links.some(link=>link.flow?.visible))requestRender();
    tile.state=captureView();
  }
  useView(current.state);if(!renderer.isSoftwareRenderer)renderer.setScissorTest(false);
}

function applyTheme(){document.documentElement.dataset.theme=dark?'dark':'light';$('theme').textContent=dark?'Light':'Dark';localStorage.setItem('atoms-theme',dark?'dark':'light');if(room)repaintTiles(true);}

function showError(error){$('fatal').hidden=false;$('fatal').textContent=error.message || String(error);console.error(error);}
for(const [id,name] of [['explorer','workspace'],['inspector','details']]){
  const button=$('toggle-'+id),key='code-workspace-sidebar-'+id;
  const setCollapsed=collapsed=>{
    $(id).hidden=collapsed;document.body.classList.toggle(id+'-collapsed',collapsed);
    button.setAttribute('aria-expanded',String(!collapsed));button.title=`${collapsed?'Show':'Hide'} ${name} sidebar`;button.setAttribute('aria-label',button.title);
  };
  setCollapsed(localStorage.getItem(key)==='closed');
  button.onclick=()=>{const collapsed=!$(id).hidden;setCollapsed(collapsed);localStorage.setItem(key,collapsed?'closed':'open');};
}
$('welcome-open').onclick=()=>$('open-workspace').click();
$('welcome-prompt').onclick=()=>$('open-agent-prompt').click();
$('search').oninput=renderFiles;
$('sync-views').onclick=()=>{syncEnabled=!syncEnabled;syncNavigation();tileLayout();saveViews();};
$('tile-view').onclick=duplicateTile;$('compare-views').onclick=compareViews;
window.addEventListener('pagehide',saveViews);
$('fit').onclick=()=>{clearFocus(true);fit();};
document.querySelectorAll('[data-kind]').forEach(button=>button.onclick=()=>{const next=kindFilter===button.dataset.kind?null:button.dataset.kind;clearFocus();kindFilter=next;signalFilter=null;$('signal-filter').value='';paintFocus();showDetail();});
$('signal-filter').onchange=e=>{clearFocus();signalFilter=e.target.value||null;kindFilter=null;paintFocus();showDetail();};$('overhead').onclick=()=>fit('top');$('sideview').onclick=()=>fit('side');
$('flow').onclick=()=>{flowEnabled=!flowEnabled;localStorage.setItem('code-workspace-flow',String(flowEnabled));repaintTiles();};
$('node-labels').onclick=()=>{showNames=!showNames;localStorage.setItem('code-workspace-names',String(showNames));repaintTiles();};
$('connection-labels').onclick=()=>{showConnectionLabels=!showConnectionLabels;localStorage.setItem('code-workspace-connection-labels',String(showConnectionLabels));repaintTiles();};
$('retry-graphics').onclick=async()=>{const button=$('retry-graphics');button.disabled=true;try{await recoverGraphics(false);}catch(error){showError(error);}finally{button.disabled=false;}};
$('theme').onclick=()=>{dark=!dark;applyTheme();};
$('prev').onclick=()=>{stop();setStep(Math.max(-1,step-1));};$('next').onclick=()=>{stop();setStep(Math.min(room.steps.length-1,step+1));};
$('play').onclick=()=>{if(timer){stop();return;}if(step>=room.steps.length-1)step=-1;setStep(step+1);$('play').textContent='Pause';timer=setInterval(()=>{if(step>=room.steps.length-1){stop();return;}setStep(step+1);},5500);};
$('step-source').onclick=()=>showSource(room.steps[step].source);
$('close-source').onclick=()=>$('source-dialog').close();
document.addEventListener('keydown',e=>{if(!room)return;if(e.key==='Escape'&&!document.querySelector('dialog[open]')){if(trail.length>1)navigate(trail.at(-2),trail.length-2);else {clearFocus(true);fit();}}});
$('load').onclick=()=>$('map-file').click();
$('map-file').onchange=async e=>{
  $('load').disabled=true;
  try {
    const file=e.target.files[0];if(!file)return;
    const data=validate(JSON.parse(await file.text()));
    let item;
    try {item=await workspaces.uploadMap(data,file.name);}
    catch(error){
      loadedFromDisk=true;sources=data.sources||{};sourcePromise=null;install(data);
      localStorage.removeItem('atoms-workspace');workspaces.current='imported';
      $('workspace-picker').querySelector('option[value="imported"]')?.remove();
      const option=new Option('Imported map · not saved','imported');option.disabled=true;$('workspace-picker').append(option);$('workspace-picker').value='imported';
      $('map-status').textContent='Map not saved; open only in this browser.';$('map-status').title=error.message;$('map-status').hidden=false;$('fatal').hidden=true;
      return;
    }
    await workspaces.refresh();await workspaces.activate(item.id);
    $('map-status').textContent='Map saved to the shared workspace.';$('map-status').title='';$('map-status').hidden=false;
  } catch(error){showError(error);}
  finally {e.target.value='';$('load').disabled=false;}
};
$('export').onclick=async()=>{try{const snapshot=model, files=await sourceFiles();const blob=new Blob([JSON.stringify({...snapshot,sources:files},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='code-workspace.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(error){showError(error);}};

async function openWorkspace(id, context = null) {
  if(!id){emptyWorkspace();return;}
  const base = id ? `/api/workspaces/${encodeURIComponent(id)}/` : '';
  const response = await fetch(base + 'model.json');
  if (!response.ok) throw new Error('Workspace map is unavailable. Open the folder or repository again to rebuild it.');
  const data = validate(await response.json());
  if(id)data.workspaceId=id;
  $('map-status').hidden=true;
  sourceUrl = base + 'sources.json'; sources = null; sourcePromise = null; loadedFromDisk = false;
  comparisonViews=null;
  const saved=JSON.parse(sessionStorage.getItem(viewKey(data))||'null');
  if(data.comparison&&(saved?.tiles?.some(t=>t.scene.startsWith('compare:'))||context?.scene?.id.startsWith('compare:'))){comparisonViews=await loadComparison(id);mergeComparison(data,comparisonViews);}
  install(data);
  if (!restoredViews && context && context.revision === model.revision && scenes.has(context.scene?.id)) {
    const savedArea = model.areas.find(item => item.id === (context.areaId || context.scene.id));
    if (savedArea && savedArea.id !== area.id) openArea(savedArea.id);
    trail = [area.id]; if (context.scene.id !== area.id) navigate(context.scene.id);
    if (room.nodes.some(node => node.id === context.object?.id)) {
      const port = context.port && ports.find(port => port.node === context.object.id && port.name === context.port.name && port.direction === context.port.direction && port.kind === context.port.kind);
      select(context.object.id, false, port?.id || null);
      $('discuss-tab').click();
    }
  }
  resize();$('fatal').hidden = true;
}
try {applyTheme();await init3D();await workspaces.start();} catch(error) {showError(error);}
