import { layoutFlowchart } from './flowchart.mjs?v=flowchart-3d-1';

// Give each signal one input/output per owner, including declared unconnected ports.
export function portsFor(scene) {
  const ports=new Map(),key=(node,direction,kind,name)=>JSON.stringify([node,direction,kind,name]);
  for(const node of scene.nodes)for(const spec of node.ports || []){
    if(!spec.name || !['in','out'].includes(spec.direction) || !['call','data'].includes(spec.kind || 'data'))throw new Error(`Invalid port on ${node.id}`);
    const kind=spec.kind || 'data',id=key(node.id,spec.direction,kind,spec.name);
    if(ports.has(id))throw new Error(`Duplicate port ${spec.name} on ${node.id}`);
    ports.set(id,{...spec,id,node:node.id,kind,edges:[]});
  }
  (scene.edges || []).forEach((edge,i)=>{
    for(const [node,direction] of [[edge.from,'out'],[edge.to,'in']]){
      const name=edge.topic || edge.label,id=key(node,direction,edge.kind,name);
      if(!ports.has(id))ports.set(id,{id,node,direction,kind:edge.kind,name,topic:edge.topic,type:edge.type,edges:[]});
      const port=ports.get(id);port.edges.push(i);port.topic??=edge.topic;port.type??=edge.type;
    }
  });
  return [...ports.values()];
}

// Place pieces along a walking path, left to right, in review order: what others use comes
// first, pieces that use the same things stand together, unrelated pieces follow after a gap.
// Returns, for each piece, every piece it uses or is used by, directly or through others.
function landscape(nodes, placement) {
  const ids=new Set(nodes.map(n=>n.id)),index=new Map(nodes.map((n,i)=>[n.id,i]));
  const uses=new Map(nodes.map(n=>[n.id,[...new Set(n.dependsOn||[])].filter(id=>ids.has(id)&&id!==n.id)]));
  const users=new Map(nodes.map(n=>[n.id,[]]));
  for(const [id,list] of uses)for(const used of list)users.get(used).push(id);
  // Size follows changed lines, so the room's main change is its largest piece;
  // a piece without a count is unchanged context and stays small and quiet.
  const most=Math.max(16,...nodes.map(n=>n.changedLines??0));
  for(const n of nodes){
    const r=(n.changedLines??0)/most,p=placement.get(n.id);
    Object.assign(p,n.changedLines===undefined?{w:3,d:2.3,h:.6,quiet:true}:{w:4+r*5,d:3+r*3.2,h:.8+r*4.5},{shape:p.shape==='tank'?'tank':'capsule'});
  }
  // Tier: the longest chain of used pieces below this one; a cycle stops the count.
  const tier=new Map(),depth=(id,seen=new Set([id]))=>{
    if(!tier.has(id)){const below=uses.get(id).filter(u=>!seen.has(u)).map(u=>depth(u,new Set([...seen,u])));tier.set(id,below.length?1+Math.max(...below):0);}
    return tier.get(id);
  };
  // Pieces that use one another, or use the same thing, belong to one related group.
  const root=new Map(nodes.map(n=>[n.id,n.id])),find=id=>root.get(id)===id?id:find(root.get(id));
  const join=(a,b)=>{const [x,y]=[find(a),find(b)].sort((p,q)=>index.get(p)-index.get(q));root.set(y,x);};
  const firstUser=new Map();
  for(const n of nodes)for(const used of n.dependsOn||[]){
    if(ids.has(used))join(n.id,used);
    if(firstUser.has(used))join(n.id,firstUser.get(used));else firstUser.set(used,n.id);
  }
  const members=id=>nodes.filter(n=>find(n.id)===find(id)).length;
  const loose=nodes.filter(n=>members(n.id)===1&&!n.dependsOn?.length);
  const key=n=>JSON.stringify([...n.dependsOn||[]].sort());
  const position=new Map(),stops=[];
  for(const group of [...new Set(nodes.filter(n=>!loose.includes(n)).map(n=>find(n.id)))]){
    const pieces=nodes.filter(n=>find(n.id)===group);
    for(const t of [...new Set(pieces.map(n=>depth(n.id)))].sort((a,b)=>a-b)){
      // Within a tier, follow the latest piece each one uses, so dependents trail their foundation;
      // pieces that use exactly the same things then stand together.
      const anchor=n=>Math.max(-1,...uses.get(n.id).map(u=>position.get(u)));
      const row=pieces.filter(n=>depth(n.id)===t).sort((a,b)=>anchor(a)-anchor(b)||index.get(a.id)-index.get(b.id));
      const keys=[...new Set(row.map(key))];
      row.sort((a,b)=>keys.indexOf(key(a))-keys.indexOf(key(b)));
      for(const n of row){
        const last=stops.at(-1);
        if(last&&last.group===group&&last.tier===t&&last.key===key(n))last.ids.push(n.id);
        else stops.push({group,tier:t,key:key(n),ids:[n.id]});
        position.set(n.id,position.size);
      }
    }
  }
  loose.sort((a,b)=>(a.changedLines===undefined)-(b.changedLines===undefined)||(b.changedLines??0)-(a.changedLines??0)||index.get(a.id)-index.get(b.id));
  for(const n of loose){stops.push({group:n.id,ids:[n.id]});position.set(n.id,position.size);}
  // Close spacing means related; a wide gap means the next stop shares nothing with this one.
  // The path winds between a near and a far lane, so neighbouring names do not collide.
  let x=0,previous=null;
  for(const [n,stop] of stops.entries()){
    const related=previous&&stop.ids.some(id=>uses.get(id).some(u=>previous.ids.includes(u)));
    x+=!previous?0:stop.group!==previous.group?10:related?3.8:6.5;
    const columns=[];stop.ids.forEach((id,i)=>(columns[Math.floor(i/3)]||=[]).push(placement.get(id)));
    for(const column of columns){
      const width=Math.max(...column.map(p=>p.w)),depthTotal=column.reduce((sum,p)=>sum+p.d,0)+(column.length-1)*3.8;
      let z=(n%2?-6.5:0)-depthTotal/2;
      for(const p of column){Object.assign(p,{x:x+width/2,z:z+p.d/2,step:position.get(p.id)+1});z+=p.d+3.8;}
      x+=width+3.8;
    }
    x-=3.8;previous=stop;
  }
  const reach=(id,next,seen=new Set())=>{for(const other of next.get(id))if(!seen.has(other)){seen.add(other);reach(other,next,seen);}return seen;};
  return new Map(nodes.map(n=>[n.id,new Set([...reach(n.id,uses),...reach(n.id,users)])]));
}

// Arrange machinery from its connections; route flows through free 3D space.
// Rooms without connections whose pieces list dependsOn are laid out as a landscape instead.
export function layout(scene, scenes, preserveShapes = false) {
  if(scene.view==='flowchart')return layoutFlowchart(scene);
  const edges = scene.edges || [], nodes = scene.nodes;
  const ordered = !edges.length && nodes.some(node=>Object.hasOwn(node,'dependsOn'));
  preserveShapes &&= !nodes.some(node=>Object.hasOwn(node,'thread'));
  const outgoing = new Map(nodes.map(n => [n.id, []]));
  const incoming = new Map(nodes.map(n => [n.id, []]));
  for (const e of edges) { outgoing.get(e.from).push(e.to); incoming.get(e.to).push(e.from); }
  // Condense cycles before assigning flow levels. A cycle cannot have a first node.
  let serial = 0;
  const index = new Map(), low = new Map(), stack = [], active = new Set(), groups = [];
  function visit(id) {
    index.set(id, serial); low.set(id, serial++); stack.push(id); active.add(id);
    for (const next of outgoing.get(id)) {
      if (!index.has(next)) { visit(next); low.set(id, Math.min(low.get(id), low.get(next))); }
      else if (active.has(next)) low.set(id, Math.min(low.get(id), index.get(next)));
    }
    if (low.get(id) === index.get(id)) {
      const group = []; let member;
      do { member = stack.pop(); active.delete(member); group.push(member); } while (member !== id);
      groups.push(group.reverse());
    }
  }
  for (const n of nodes) if (!index.has(n.id)) visit(n.id);
  const owner = new Map(groups.flatMap((g, i) => g.map(id => [id, i])));
  const rank = new Map();
  function level(g) {
    if (rank.has(g)) return rank.get(g);
    const parents = groups[g].flatMap(id => incoming.get(id)).map(id => owner.get(id)).filter(i => i !== g);
    const result = parents.length ? 1 + Math.max(...parents.map(level)) : 0;
    rank.set(g, result); return result;
  }
  const placement = new Map();
  for (const node of nodes) {
    const inside = node.inside ? scenes.get(node.inside) : null;
    const count = inside ? (inside.pages?.length > 1 ? inside.pages.reduce((total, p) => total + scenes.get(p.id).nodes.length, 0) : inside.nodes.length) : 0;
    const outputs = outgoing.get(node.id).length, inputs = incoming.get(node.id).length;
    const cycle = groups[owner.get(node.id)].length > 1 || outgoing.get(node.id).includes(node.id);
    const shape = node.kind === 'data' ? 'tank' : node.thread === true ? 'hub' : !preserveShapes ? 'capsule' : /^(For|AsyncFor|While)$/.test(node.category || '') ? 'loop' : /^(If|Match)$/.test(node.category || '') || outputs > 1 ? 'junction' : count > 3 ? 'workshop' : 'capsule';
    const scale = Math.min(2.2, Math.log2(count + 1) * .32);
    placement.set(node.id, {id:node.id, x:0, y:0, z:0, w:shape === 'tank' ? 3 : 4.1 + scale,
      d:shape === 'tank' ? 3 : 3.1 + scale * .7, h:shape === 'tank' ? 2.5 : shape === 'hub' ? Math.max(3.8,1.2 + scale * 1.6) : 1.2 + scale * 1.6,
      shape, cycle, count, outputs, inputs});
  }
  const layers = [], detached = [];
  groups.forEach((group, i) => {
    if (edges.length && group.every(id => !outgoing.get(id).length && !incoming.get(id).length)) detached.push(i);
    else (layers[level(i)] ||= []).push(i);
  });
  // Order neighbouring groups towards their connected peers to reduce crossings.
  const order = new Map();
  layers.forEach(layer => layer.forEach((g, i) => order.set(g, i)));
  for (let pass = 0; pass < 6; pass++) {
    const forward = pass % 2 === 0, sequence = forward ? layers : [...layers].reverse();
    for (const layer of sequence) {
      const barycenter = g => {
        const neighbors = groups[g].flatMap(id => (forward ? incoming : outgoing).get(id)).map(id => owner.get(id)).filter(i => i !== g);
        return neighbors.length ? neighbors.reduce((sum, i) => sum + order.get(i), 0) / neighbors.length : order.get(g);
      };
      layer.sort((a, b) => barycenter(a) - barycenter(b));
      layer.forEach((g, i) => order.set(g, i));
    }
  }
  let related = null;
  if (ordered) related = landscape(nodes, placement);
  else if (!edges.length) {
    // With no relationship evidence, this is a courtyard of contents, not fake flow.
    const cols = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
    nodes.forEach((n, i) => Object.assign(placement.get(n.id), {x:(i % cols) * 8.5, z:Math.floor(i / cols) * 8}));
  } else {
    const span = g => groups[g].length > 1 ? 12 + groups[g].length * 1.7 : 8;
    const columns = Math.min(4, Math.ceil(Math.sqrt(layers.length * 1.6)));
    const laneWidth = Math.max(8,...groups.map((_,g) => span(g))) + 3;
    const laneDepth = Math.max(...layers.map(layer => layer.reduce((sum,g) => sum + span(g),0))) + 8;
    for (const [layerIndex,layer] of layers.entries()) {
      const row = Math.floor(layerIndex / columns), column = layerIndex % columns;
      const x = (row % 2 ? columns - 1 - column : column) * laneWidth;
      const sizes = layer.map(g => groups[g].length > 1 ? 12 + groups[g].length * 1.7 : 8);
      let z = -sizes.reduce((a, b) => a + b, 0) / 2;
      layer.forEach((g, i) => {
        const members = groups[g], center = z + sizes[i] / 2 + row * laneDepth;
        members.forEach((id, j) => {
          const angle = j / members.length * Math.PI * 2;
          Object.assign(placement.get(id), {x:x + (members.length > 1 ? Math.cos(angle) * sizes[i] * .34 : 0),
            z:center + (members.length > 1 ? Math.sin(angle) * sizes[i] * .34 : 0)});
        });
        z += sizes[i];
      });
    }
    const bottom = Math.max(...[...placement.values()].map(p => p.z + p.d / 2), 0) + 9;
    detached.forEach((g, i) => Object.assign(placement.get(groups[g][0]), {x:i * 8, z:bottom}));
  }
  const values = [...placement.values()];
  const reach = p => p.outputs * 2 + p.inputs;
  const maxReach = Math.max(1,...values.map(reach));
  for(const p of values) {
    // Connectivity still sizes pieces; only source-structure views infer shapes from it.
    const prominent = p.shape !== 'tank' && p.outputs >= 2 && reach(p) >= maxReach * .75;
    if(prominent) {if(preserveShapes)p.shape='hub';p.w*=1.3;p.d*=1.25;p.h=Math.max(p.h,3.8);}
    if (!ordered) { p.x *= .78; p.z *= .78; }
  }
  const tiered = nodes.some(node => Number.isFinite(node.level));
  if (tiered) {
    const anchors = new Map(values.map(p => [p.id, {x:p.x, z:p.z}]));
    for (const node of nodes) placement.get(node.id).y = (Number.isFinite(node.level) ? node.level : 0) * 8;
    // Keep the flow layout as an anchor while bringing connected layers closer in depth and width.
    for (let pass = 0; pass < 8; pass++) {
      const next = values.map(p => {
        const peers = [...incoming.get(p.id), ...outgoing.get(p.id)].map(id => placement.get(id)).filter(other => other.y !== p.y);
        const anchor = anchors.get(p.id);
        return peers.length ? {x:anchor.x*.65 + peers.reduce((sum,q)=>sum+q.x,0)/peers.length*.35,
          z:anchor.z*.65 + peers.reduce((sum,q)=>sum+q.z,0)/peers.length*.35} : anchor;
      });
      values.forEach((p,i) => Object.assign(p,next[i]));
    }
  }
  // Separate occupied volumes without changing their architectural layer.
  for(let pass=0;pass<24;pass++)for(let i=0;i<values.length;i++)for(let j=i+1;j<values.length;j++){
    const a=values[i],b=values[j];
    if(a.y > b.y+b.h+1.5 || b.y > a.y+a.h+1.5)continue;
    const dx=b.x-a.x,dz=b.z-a.z,overX=(a.w+b.w)/2+3.6-Math.abs(dx),overZ=(a.d+b.d)/2+3.6-Math.abs(dz);
    if(overX<=0||overZ<=0)continue;
    if(overX<overZ){const push=(overX+.01)/2*(Math.sign(dx)||1);a.x-=push;b.x+=push;}
    else {const push=(overZ+.01)/2*(Math.sign(dz)||1);a.z-=push;b.z+=push;}
  }
  const bounds = () => ({minX:Math.min(0,...values.map(p => p.x-p.w/2))-4, maxX:Math.max(0,...values.map(p => p.x+p.w/2))+4,
    minZ:Math.min(0,...values.map(p => p.z-p.d/2))-4, maxZ:Math.max(0,...values.map(p => p.z+p.d/2))+4,
    minY:Math.min(-1,...values.map(p=>p.y-1)),maxY:Math.max(0,...values.map(p=>p.y+p.h))+4});
  const initial = bounds(), cx=(initial.minX+initial.maxX)/2, cz=(initial.minZ+initial.maxZ)/2;
  values.forEach(p => {p.x-=cx;p.z-=cz;});
  const extent = bounds(), used = new Map(),ports=portsFor(scene);
  for(const p of values)for(const direction of ['in','out']){
    const group=ports.filter(port=>port.node===p.id&&port.direction===direction),cols=Math.min(5,group.length),rows=Math.ceil(group.length/5);
    group.forEach((port,i)=>{
      const row=Math.floor(i/5),columns=Math.min(5,group.length-row*5),cell=p.w/(cols+1);
      port.position=[p.x+(i%5-(columns-1)/2)*cell,p.y+p.h+.25,p.z+(direction==='out'?-1:1)*p.d*(.28+(rows>1?row/(rows-1)*.14:0))];
      port.size=Math.min(.65,cell*.72);
      // Stagger neighbouring port exits so they do not all turn at one height.
      port.escapeLift=1.6+(i%3)*.6;
    });
  }
  // Every connection in this room sees the same building obstacles.
  const blockedCache=new Map();
  const routes = edges.map((edge,i) => {
    const from=ports.find(p=>p.direction==='out'&&p.edges.includes(i)),to=ports.find(p=>p.direction==='in'&&p.edges.includes(i));
    return {edge,fromPort:from.id,toPort:to.id,points:route(from,to,values,extent,used,blockedCache)};
  });
  const architecture = tiered ? [...new Set(nodes.map(n => Number.isFinite(n.level) ? n.level : 0))].sort((a,b)=>a-b).map(level => {
    const metadata = (scene.levels || []).find(item => item.level === level);
    const platform = values.filter(p=>p.y===level*8).reduce((left,p)=>p.x-p.w/2<left.x-left.w/2?p:left);
    return {level, name:metadata?.name || `Layer ${level}`, host:metadata?.host,
      x:platform.x-platform.w/2-.85, y:platform.y+.15, z:platform.z};
  }) : [];
  return {placement, ports, routes, bounds:extent, hasFlow:edges.length > 0, architecture, related};
}

function route(from, to, buildings, bounds, used, blockedCache) {
  const cell=.6,padding=.7;
  const gate=port=>({port:port.position,outside:port.position.map((v,i)=>v+(i===1?port.escapeLift:0))});
  const start=gate(from),end=gate(to);
  const snap=p=>p.map(v=>Math.round(v/cell)),a=snap(start.outside),b=snap(end.outside);
  const minimum=[bounds.minX,bounds.minY,bounds.minZ].map(v=>Math.floor(v/cell));
  const maximum=[bounds.maxX,bounds.maxY,bounds.maxZ].map(v=>Math.ceil(v/cell));
  // Numeric cell keys avoid allocating coordinate strings throughout the search.
  const height=maximum[1]-minimum[1]+1,depth=maximum[2]-minimum[2]+1;
  const key=p=>((p[0]-minimum[0])*height+p[1]-minimum[1])*depth+p[2]-minimum[2];
  const inside=p=>p[0]>=minimum[0]&&p[0]<=maximum[0]&&p[1]>=minimum[1]&&p[1]<=maximum[1]&&p[2]>=minimum[2]&&p[2]<=maximum[2];
  function blocked(p){
    const k=key(p);if(blockedCache.has(k))return blockedCache.get(k);
    const [x,y,z]=[p[0]*cell,p[1]*cell,p[2]*cell];
    const result=buildings.some(n=>Math.abs(x-n.x)<n.w/2+padding&&Math.abs(z-n.z)<n.d/2+padding&&y>n.y-.5&&y<n.y+n.h+padding);
    blockedCache.set(k,result);return result;
  }
  // A floor above can obstruct the lifted port exit. Stay below it, above the port.
  for(const [point,port] of [[a,from],[b,to]]){
    if(!blocked(point))continue;
    const lower=[...point];
    while((lower[1]-1)*cell>port.position[1]){
      lower[1]--;
      if(!blocked(lower)){point[1]=lower[1];break;}
    }
  }
  if(blocked(a)||blocked(b))throw new Error(`Cannot route connection ${from.id} to ${to.id}: port exit is obstructed.`);
  const congestionCache=new Map();
  const heap=[];
  function push(v){heap.push(v);let i=heap.length-1;while(i){const p=(i-1)>>1;if(heap[p].score<=v.score)break;heap[i]=heap[p];i=p;}heap[i]=v;}
  function pop(){const first=heap[0],last=heap.pop();if(heap.length){let i=0;while(i*2+1<heap.length){let c=i*2+1;if(c+1<heap.length&&heap[c+1].score<heap[c].score)c++;if(heap[c].score>=last.score)break;heap[i]=heap[c];i=c;}heap[i]=last;}return first;}
  const costs=new Map(),previous=new Map(),directions=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
  push({p:a,direction:-1,cost:0,score:0,state:key(a)*7+6});
  let found;
  while(heap.length){
    const current=pop();
    if(current.cost>(costs.get(current.state)??Infinity))continue;
    if(current.p[0]===b[0]&&current.p[1]===b[1]&&current.p[2]===b[2]){found=current;break;}
    directions.forEach((delta,direction)=>{
      const p=[current.p[0]+delta[0],current.p[1]+delta[1],current.p[2]+delta[2]];
      if(!inside(p)||blocked(p))return;
      // Only a short branch at the same real port is cheap to share.
      const cellKey=key(p);
      let traffic=congestionCache.get(cellKey);
      if(!traffic){
        traffic={occupied:used.get(cellKey),nearby:Number(p[0]<maximum[0]&&used.has(cellKey+height*depth))+Number(p[0]>minimum[0]&&used.has(cellKey-height*depth))+
          Number(p[1]<maximum[1]&&used.has(cellKey+depth))+Number(p[1]>minimum[1]&&used.has(cellKey-depth))+
          Number(p[2]<maximum[2]&&used.has(cellKey+1))+Number(p[2]>minimum[2]&&used.has(cellKey-1))};
        congestionCache.set(cellKey,traffic);
      }
      const {occupied,nearby}=traffic;
      const near=(point)=>Math.abs(p[0]-point[0])+Math.abs(p[1]-point[1])+Math.abs(p[2]-point[2])<=2;
      const shared=occupied && ((occupied.has(from.id)&&near(a))||(occupied.has(to.id)&&near(b)));
      const congestion=occupied&&!shared?24:0;
      const state=cellKey*7+direction,cost=current.cost+1+(current.direction>=0&&direction!==current.direction?.4:0)+congestion+nearby*.25;
      if(cost>=(costs.get(state)??Infinity))return;
      costs.set(state,cost);previous.set(state,current);
      push({p,direction,cost,state,score:cost+(Math.abs(p[0]-b[0])+Math.abs(p[1]-b[1])+Math.abs(p[2]-b[2]))});
    });
  }
  if(!found)throw new Error(`Cannot route connection ${from.id} to ${to.id}`);
  const path=[];
  while(found){path.push(found.p.map(v=>v*cell));const owners=used.get(key(found.p))||new Set();owners.add(from.id);owners.add(to.id);used.set(key(found.p),owners);found=previous.get(found.state);}
  path.reverse();
  const corners=path.filter((p,i)=>i===0||i===path.length-1||p.some((v,axis)=>Math.sign(v-path[i-1][axis])!==Math.sign(path[i+1][axis]-v)));
  return [start.port,...corners,end.port];
}
