import * as THREE from 'three';

// Keep the same scene and controls when an embedded browser cannot provide WebGL2.
export async function createRenderer(software = false) {
  if(!software)for(const antialias of [true,false]){
    const canvas=document.createElement('canvas');let context;
    try {
      context=canvas.getContext('webgl2',{alpha:true,antialias});
      if(context)return new THREE.WebGLRenderer({canvas,context,alpha:true,antialias});
    }catch(error){
      context?.getExtension('WEBGL_lose_context')?.loseContext();
      console.warn('WebGL initialization failed; trying compatible rendering.',error);
    }
  }
  const {SVGRenderer}=await import('./vendor/SVGRenderer.js');
  const renderer=new SVGRenderer(),render=renderer.render.bind(renderer);
  renderer.isSoftwareRenderer=true;renderer.setPrecision(2);renderer.overdraw=.1;
  renderer.render=(scene,camera)=>{render(scene,camera);renderer.domElement.style.backgroundColor='transparent';};
  return renderer;
}

// Draw the same short data dashes and oscillating call pulse without a GPU shader.
export function softwareFlow(curve,color,returnTrip) {
  const length=curve.getLength(),positions=new Float32Array((Math.ceil(length/3)+2)*6);
  const geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.BufferAttribute(positions,3));
  const line=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color,transparent:true,opacity:.95,linewidth:2}));
  line.frustumCulled=false;
  line.userData.updateFlow=offset=>{
    let count=0;
    const dash=(start,end)=>{
      curve.getPointAt(Math.max(0,start)/length).toArray(positions,count);count+=3;
      curve.getPointAt(Math.min(length,end)/length).toArray(positions,count);count+=3;
    };
    if(returnTrip){
      const phase=offset%12,head=phase<5?phase/5:phase<6?1:phase<11?1-(phase-6)/5:0;
      dash(head*length-.3,head*length+.3);
    }else for(let start=offset%3-3;start<length;start+=3)if(start+.6>0)dash(start,start+.6);
    geometry.setDrawRange(0,count/3);geometry.attributes.position.needsUpdate=true;
  };
  line.userData.updateFlow(0);
  return line;
}
