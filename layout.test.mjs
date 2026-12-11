import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout } from './dist/layout.mjs';

// Check a routed link against the occupied volume of unrelated machinery.
function intersects(a, b, p) {
  let low = 0, high = 1;
  for (const [axis, center, size] of [[0,p.x,p.w],[1,p.y+p.h/2,p.h],[2,p.z,p.d]]) {
    const delta=b[axis]-a[axis],min=center-size/2-.15,max=center+size/2+.15;
    if (Math.abs(delta)<1e-9) {if(a[axis]<min||a[axis]>max)return false;continue;}
    const t1=(min-a[axis])/delta,t2=(max-a[axis])/delta;
    low=Math.max(low,Math.min(t1,t2));high=Math.min(high,Math.max(t1,t2));
    if(low>high)return false;
  }
  return true;
}

// Unrelated signals must not share a visible run of pipe between their ports.
function sharedLength(a,b) {
  let length=0;
  for(let i=2;i<a.points.length-1;i++)for(let j=2;j<b.points.length-1;j++){
    const p=a.points[i-1],q=a.points[i],r=b.points[j-1],s=b.points[j];
    const axis=p.findIndex((v,k)=>Math.abs(v-q[k])>1e-6);
    if(axis<0||p.some((v,k)=>k!==axis&&(Math.abs(v-q[k])>1e-6||Math.abs(v-r[k])>1e-6||Math.abs(v-s[k])>1e-6)))continue;
    length+=Math.max(0,Math.min(Math.max(p[axis],q[axis]),Math.max(r[axis],s[axis]))-Math.max(Math.min(p[axis],q[axis]),Math.min(r[axis],s[axis])));
  }
  return length;
}

test('3D layouts are repeatable, separate occupied volumes, and keep links clear of machinery', () => {
  const nodes=Array.from({length:8},(_,i)=>({id:`n${i}`,name:`Worker ${i}`,kind:'component'}));
  const pairs=[[0,1],[0,2],[1,3],[2,3],[3,4],[3,5],[4,6],[5,6],[6,7]];
  const scene={id:'routing',nodes,edges:pairs.map(([a,b],i)=>({from:`n${a}`,to:`n${b}`,kind:i%2?'call':'data',label:`signal ${i}`})),steps:[{node:'n0'}]};
  const model={scenes:[scene]};
  const scenes=new Map(model.scenes.map(s=>[s.id,s]));
  for(const scene of model.scenes.filter(s=>s.steps.length)) {
    const city=layout(scene,scenes),buildings=[...city.placement.values()];
    assert.deepEqual(city,layout(scene,scenes),scene.id);
    assert.equal(city.routes.length,scene.edges.length);
    assert(buildings.every(p=>p.y===0),`${scene.id}: connectivity must not elevate machinery`);
    for(let i=0;i<city.routes.length;i++)for(let j=i+1;j<city.routes.length;j++){
      const a=city.routes[i],b=city.routes[j];
      if(a.fromPort!==b.fromPort&&a.toPort!==b.toPort)assert(sharedLength(a,b)<1e-6,`${scene.id}: unrelated pipes merge`);
    }
    for(const {fromPort,toPort,points} of city.routes){
      assert.deepEqual(points[0],city.ports.find(p=>p.id===fromPort).position);
      assert.deepEqual(points.at(-1),city.ports.find(p=>p.id===toPort).position);
    }
    for(let i=0;i<buildings.length;i++)for(let j=i+1;j<buildings.length;j++){
      const a=buildings[i],b=buildings[j];
      assert(Math.abs(a.x-b.x)>=(a.w+b.w)/2 || Math.abs(a.z-b.z)>=(a.d+b.d)/2 || a.y>=b.y+b.h || b.y>=a.y+a.h,`${scene.id}: overlapping buildings`);
    }
    for(const {edge,points} of city.routes)for(const p of buildings){
      if(p.id===edge.from||p.id===edge.to)continue;
      for(let i=1;i<points.length;i++)assert(!intersects(points[i-1],points[i],p),`${scene.id}: ${edge.from} to ${edge.to} crosses ${p.id}`);
    }
  }
});

test('authored layers preserve depth, separate peers and route between all eight heights', () => {
  const nodes=Array.from({length:16},(_,i)=>({id:`n${i}`,name:`Worker ${i}`,kind:'component',level:Math.floor(i/2)-1}));
  delete nodes[2].level;
  const edges=nodes.slice(1).map((node,i)=>({from:nodes[i].id,to:node.id,label:'calls',kind:'call'}));
  const scene={id:'layers',nodes,edges,steps:[],levels:Array.from({length:8},(_,i)=>({level:i-1,name:`Layer ${i}`,host:i>=4}))};
  const scenes=new Map([[scene.id,scene]]),city=layout(scene,scenes),pieces=[...city.placement.values()];
  assert.deepEqual(city,layout(scene,scenes));
  assert.equal(city.architecture.length,8);
  for(const label of city.architecture){
    const peers=pieces.filter(p=>p.y===label.level*8);
    assert(peers.some(p=>Math.abs(label.x-(p.x-p.w/2-.85))<1e-6&&label.z===p.z&&label.y===p.y+.15),'Each layer name stays beside a platform on its own level');
  }
  for(const node of nodes)assert.equal(city.placement.get(node.id).y,(node.level??0)*8);
  assert(new Set(pieces.map(p=>p.z.toFixed(2))).size>1,'Architectural layers must retain depth');
  assert(city.bounds.minY < -8,'The lowest layer must fit inside routing bounds');
  for(let i=0;i<pieces.length;i++)for(let j=i+1;j<pieces.length;j++){
    const a=pieces[i],b=pieces[j];
    assert(Math.abs(a.x-b.x)>=(a.w+b.w)/2||Math.abs(a.z-b.z)>=(a.d+b.d)/2||a.y>=b.y+b.h||b.y>=a.y+a.h);
  }
  for(const {edge,points,fromPort,toPort} of city.routes){
    assert.deepEqual(points[0],city.ports.find(p=>p.id===fromPort).position);
    assert.deepEqual(points.at(-1),city.ports.find(p=>p.id===toPort).position);
    for(const piece of pieces)if(![edge.from,edge.to].includes(piece.id))for(let i=1;i<points.length;i++)assert(!intersects(points[i-1],points[i],piece));
  }
});

test('explicit threads use drums, ordinary parts use boxes, and data stays cylindrical', () => {
  const nodes=[{id:'thread',kind:'component',thread:true},{id:'part',kind:'component'},
    {id:'data',kind:'data',thread:true},{id:'other',kind:'component',thread:false}];
  const edges=['thread','data','other'].map(to=>({from:'part',to,kind:'call',label:'uses'}));
  const scene={id:'thread-contract',nodes,edges},scenes=new Map([[scene.id,scene]]);
  const city=layout(scene,scenes);
  assert.deepEqual([...city.placement.values()].map(p=>p.shape),['hub','capsule','tank','capsule']);
  assert.equal(city.placement.get('thread').outputs,0,'A quiet thread is still a drum');
  const source=layout({...scene,nodes:nodes.map(({thread,...node})=>node)},scenes,true);
  assert.equal(source.placement.get('part').shape,'hub','Source structure retains connectivity-driven shapes');
});

test('landscape rooms put what others use first, keep related pieces close and unrelated ones apart', () => {
  const piece=(id,dependsOn,changedLines)=>({id,kind:'component',dependsOn,changedLines});
  const nodes=[piece('cfg',[],1),piece('use_a',['exe'],9),piece('dir',[],4),piece('exe',['dir'],10),piece('use_b',['exe'],4),
    {id:'diff',kind:'component'},piece('test',['elsewhere'],3)];
  const scene={id:'landscape',nodes,edges:[]},city=layout(scene,new Map([[scene.id,scene]]));
  const at=new Map([...city.placement.values()].map(p=>[p.id,p]));
  assert.deepEqual(city,layout(scene,new Map([[scene.id,scene]])));
  const order=[...at.values()].sort((a,b)=>a.step-b.step).map(p=>p.id);
  assert.deepEqual(order,['dir','exe','use_a','use_b','test','cfg','diff'],'Foundations first, dependents after, unrelated last');
  assert(order.every((id,i)=>!i||at.get(id).x>=at.get(order[i-1]).x),'The path runs left to right');
  assert.equal(at.get('use_a').x,at.get('use_b').x,'Pieces that use the same thing stand together');
  const gap=(a,b)=>at.get(b).x-at.get(b).w/2-(at.get(a).x+at.get(a).w/2);
  assert(gap('use_b','test')>2*gap('dir','exe'),'An unrelated piece follows after a clear gap');
  assert(at.get('exe').w>at.get('cfg').w&&at.get('diff').quiet,'Size follows changed lines; context stays quiet');
  assert.deepEqual([...city.related.get('dir')].sort(),['exe','use_a','use_b'],'A piece lights everything that relies on it');
});

test('function flowcharts keep decision branches, loop returns and exits readable in 3D', () => {
  const scene={id:'function',view:'flowchart',nodes:[
    {id:'start',category:'action'},{id:'check',category:'decision'},{id:'work',category:'action'},
    {id:'done',category:'return'},{id:'fail',category:'error'}],edges:[
    {from:'start',to:'check',kind:'control'}, {from:'check',to:'work',kind:'control',label:'Yes'},
    {from:'check',to:'done',kind:'control',label:'No'}, {from:'work',to:'check',kind:'control',label:'Next'},
    {from:'work',to:'fail',kind:'control',label:'Error'}]};
  const city=layout(scene,new Map([[scene.id,scene]]));
  assert.deepEqual(city,layout(scene,new Map([[scene.id,scene]])));
  assert.deepEqual([...city.placement.values()].map(p=>p.shape),['process','decision','process','terminator','terminator']);
  assert([...city.placement.values()].every(p=>p.y===0&&p.h>0));
  assert.equal(city.ports.length,0,'Control steps do not invent data/RPC ports');
  const branches=city.routes.filter(r=>r.edge.from==='check');
  assert.notDeepEqual(branches[0].points[0],branches[1].points[0],'Branches leave separate points on the condition');
  assert(city.placement.get('work').z>city.placement.get('check').z,'Loop bodies follow their condition');
  for(const {edge,points,labelPosition} of city.routes){
    assert(points.flat().every(Number.isFinite));assert(labelPosition.every(Number.isFinite));
    for(const p of city.placement.values())if(![edge.from,edge.to].includes(p.id))for(let i=1;i<points.length;i++)assert(!intersects(points[i-1],points[i],p),`${edge.from} to ${edge.to} crosses ${p.id}`);
  }
});


test('a port exit stays below the floor above it', () => {
  const scene={id:'stacked-loop',nodes:[
    {id:'bridge',kind:'component',level:2,thread:true},
    {id:'rec',kind:'component',level:2,thread:true},
    {id:'desc',kind:'data',level:2},
    {id:'loop',kind:'component',level:1,thread:true,inside:'loop-inside'}
  ],edges:[
    {from:'bridge',to:'loop',kind:'data',label:'target mailbox'},
    {from:'bridge',to:'loop',kind:'data',label:'Stop / Resume'},
    {from:'loop',to:'bridge',kind:'data',label:'state mailbox'},
    {from:'loop',to:'rec',kind:'data',label:'record queues'},
    {from:'desc',to:'loop',kind:'data',label:'read once at startup'}
  ]};
  const scenes=new Map([[scene.id,scene],['loop-inside',{nodes:Array.from({length:21},(_,i)=>({id:String(i)}))}]]);
  const city=layout(scene,scenes);
  assert.equal(city.routes.length,scene.edges.length);
  for(const {edge,points,toPort} of city.routes){
    assert.deepEqual(points.at(-1),city.ports.find(p=>p.id===toPort).position);
    for(const piece of city.placement.values())if(![edge.from,edge.to].includes(piece.id))
      for(let i=1;i<points.length;i++)assert(!intersects(points[i-1],points[i],piece),`${edge.label} crosses ${piece.id}`);
  }
});
