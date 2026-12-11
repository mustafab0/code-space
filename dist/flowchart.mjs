// Lay out a function in rows on one level. Control arrows describe source order, not runtime traffic.
export function layoutFlowchart(scene) {
  const nodes=scene.nodes,edges=scene.edges||[],out=new Map(nodes.map(n=>[n.id,[]]));
  for(const edge of edges)out.get(edge.from).push(edge);
  const back=new Set(),state=new Map(),targets=new Set(edges.map(e=>e.to));
  const walk=id=>{state.set(id,1);for(const e of out.get(id)){if(state.get(e.to)===1)back.add(e);else if(!state.has(e.to))walk(e.to);}state.set(id,2);};
  for(const node of [...nodes.filter(n=>!targets.has(n.id)),...nodes])if(!state.has(node.id))walk(node.id);
  const before=new Map(nodes.map(n=>[n.id,[]])),depth=new Map();
  for(const e of edges)if(!back.has(e))before.get(e.to).push(e.from);
  const level=id=>{if(!depth.has(id))depth.set(id,Math.max(0,...before.get(id).map(p=>level(p)+1)));return depth.get(id);};
  const rows=[],positions=new Map();
  for(const node of nodes)(rows[level(node.id)]||=[]).push(node);
  rows.forEach((row,z)=>{
    const want=row.map(n=>{const xs=before.get(n.id).map(p=>positions.get(p).x);return xs.length?xs.reduce((a,b)=>a+b)/xs.length:0;});
    const order=row.map((n,i)=>i).sort((a,b)=>want[a]-want[b]),xs=[];
    order.forEach((i,k)=>xs.push(k?Math.max(want[i],xs[k-1]+280):want[i]));
    const shift=order.reduce((sum,i,k)=>sum+want[i]-xs[k],0)/order.length;
    order.forEach((i,k)=>positions.set(row[i].id,{x:xs[k]+shift,z:z*180,row:z}));
  });
  const placement=new Map(nodes.map(n=>{
    const p=positions.get(n.id),decision=n.category==='decision';
    return [n.id,{id:n.id,x:p.x/20,y:0,z:p.z/20,w:decision?11:10.8,d:decision?4.8:4.2,h:1.1,
      shape:decision?'decision':['return','error'].includes(n.category)?'terminator':'process'}];
  }));
  const right=Math.max(0,...[...positions.values()].map(p=>p.x))+130;
  const free=(x,from,to)=>nodes.every(n=>{const p=positions.get(n.id);return p.row<=from||p.row>=to||Math.abs(p.x-x)>=125;});
  const lastInRow=p=>[...positions.values()].every(q=>q.row!==p.row||q.x<=p.x);
  const diamond=id=>placement.get(id).shape==='decision';
  let lanes=0;
  const routes=edges.map(edge=>{
    const a=positions.get(edge.from),b=positions.get(edge.to);
    const exits=out.get(edge.from).filter(e=>!back.has(e)).sort((e,f)=>positions.get(e.to).x-positions.get(f.to).x);
    // Split branch exits on the block itself, so Yes and No never share a junction.
    const offset=exits.length>1?(exits.indexOf(edge)/(exits.length-1)-.5)*100:0;
    const sx=a.x+offset,start=a.z+(diamond(edge.from)?48*(1-Math.abs(offset)/110):42);
    const end=b.z-(diamond(edge.to)?48:42);
    let points,label;
    if(back.has(edge)){
      const lane=right+20+20*lanes++;
      points=lastInRow(a)?[[a.x+(diamond(edge.from)?110:108),a.z],[lane,a.z]]:[[a.x,a.z+48],[a.x,a.z+115],[lane,a.z+115]];
      points.push(...(edge.from===edge.to?[[lane,b.z-75],[b.x,b.z-75],[b.x,end]]:lastInRow(b)?[[lane,b.z],[b.x+(diamond(edge.to)?110:108),b.z]]:[[lane,b.z-75],[b.x,b.z-75],[b.x,end]]));
      label=[lane,a.z+10];
    }else{
      const mid=a.z+90;
      if(b.row===a.row+1)points=[[sx,start],[sx,mid],[b.x,mid],[b.x,end]];
      else {
        const lane=free(b.x,a.row,b.row)?b.x:free(sx,a.row,b.row)?sx:right+20+20*lanes++;
        points=[[sx,start],[sx,mid],[lane,mid],[lane,b.z-70],[b.x,b.z-70],[b.x,end]];
      }
      label=[sx,start+22];
    }
    return {edge,points:points.filter((p,i)=>!i||p.some((v,k)=>v!==points[i-1][k])).map(([x,z])=>[x/20,.75,z/20]),labelPosition:[label[0]/20,1.15,label[1]/20]};
  });
  const pieces=[...placement.values()],points=routes.flatMap(r=>r.points);
  const bounds={minX:Math.min(0,...pieces.map(p=>p.x-p.w/2),...points.map(p=>p[0]))-3,maxX:Math.max(0,...pieces.map(p=>p.x+p.w/2),...points.map(p=>p[0]))+3,
    minZ:Math.min(0,...pieces.map(p=>p.z-p.d/2),...points.map(p=>p[2]))-3,maxZ:Math.max(0,...pieces.map(p=>p.z+p.d/2),...points.map(p=>p[2]))+3,minY:-1,maxY:4};
  return {placement,routes,ports:[],bounds,hasFlow:edges.length>0,architecture:[],related:null};
}
