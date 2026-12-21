import * as T from 'three';

// Width, height above road, longitudinal centre, distance from centreline.
// Use the bind pose so the artwork follows opening lids and door hinges.
const panels = {
  bugatti: [1.62, .65, .1, .72], bus: [5.8, 1.56, .56, 1.18],
  van: [2.8, 1.53, -.86, .85], bike: [.4, .85, .065, .105], heli: [1.68, 1.31, .31, .54],
};
const instances = new WeakMap();
const frames = new WeakMap();
export const beams = ['Off','Low','High'];
export const signals = ['Off','Left','Right','Hazards'];

export function drawDesign(canvas, layers) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.lineJoin = ctx.lineCap = 'round';
  for (const layer of layers) {
    ctx.fillStyle = ctx.strokeStyle = layer.color;
    if (layer.text) {
      ctx.save();
      ctx.translate(layer.x, layer.y);
      ctx.rotate(layer.angle * Math.PI/180);
      ctx.font = '900 ' + layer.size + 'px ' + layer.font;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(layer.text,0,0,992);
      ctx.restore();
    } else {
      ctx.lineWidth = layer.width;
      ctx.beginPath();
      for (const [x,y] of layer.points) ctx.lineTo(x,y);
      ctx.stroke();
    }
  }
}

function lens(kind, name, id) {
  // Masks in metres on the actual imported headlamp/taillamp geometry.
  if (kind === 'bus') {
    if (name === 'HeadlightLowBeam' || id === 'Object_158') return 'head = 1.; indicator = step(1.125,x);';
    if (name === 'Foglight' || id==='Object_236') return 'fog = 1.;';
    if (name === 'Taillight_acrylic_texture' || id==='Object_306')
      return 'tail = 1.; indicator = band(y,1.51,.08);';
    if (id==='Object_52') return 'reverse = 1.;';
    if (id==='Object_111' || name==='M_orange') return 'marker=1.; indicator=1.;';
    if (/LED_WHITE_interior|Ambient_Interior/.test(name)) return 'cabin = 1.;';
  }
  if (kind === 'bugatti') {
    if (name==='RED_GLASS') return 'tail=1.; indicator=step(.63,x);';
    if (/LightA_Material|Window_Material/.test(name)) return `
      head=step(1.44,z)*band(y,.647,.094)*band(x,.69,.275);
      tail=step(z,-1.84)*band(y,.68,.055);
      indicator=max(head*step(.853,x),tail*step(.65,x));
      reverse=tail*band(x,.56,.068);`;
  }
  if (kind === 'bike' && name === 'Lights') return `
    head=step(.1,z); tail=step(z,-.1); indicator=step(.107,x);`;
  if (kind === 'van' && /^(Window|Body_exterior_[12]|Other)$/.test(name)) return `
    head=step(2.49,z)*band(x,.796,.18)*band(y,.915+.35*(x-.8),.083);
    fog=step(2.68,z)*band(x,.672,.088)*band(y,.5,.056);
    tail=step(z,-2.69)*band(x,.945,.066)*band(y,1.00,.31);
    reverse=tail*band(y,.89,.064);
    indicator=max(head*step(.913,x),tail*band(y,1.13,.064));
    marker=step(1.,x)*band(y,.56,.036)*max(band(z,-2.27,.07),band(z,.51,.07));`;
  return '';
}

const lamps = `
  float x=abs(vehicleP.x),y=vehicleP.y,z=vehicleP.z;
  float head=0., tail=0., indicator=0., reverse=0., fog=0., marker=0., cabin=0.;
  LENSES
  float turn = indicator * (vehicleP.x>0. ? aux.x : aux.y);
  vec3 signalLight=vec3(1.,.26,.008)*max(turn*1.8,marker*lamps.x*.45);
  vec3 running = beamTint*(head*lamps.x+fog*aux.z)*3.5 +
    vec3(1.,.001,.0001)*tail*max(.14*min(lamps.x,1.),lamps.y*1.38) +
    vec3(2.5)*reverse*lamps.z + vec3(1.,.86,.66)*cabin*aux.w;
  totalEmissiveRadiance += signalLight + running*(1.-turn);
`;
const livery = `
  vec2 uvArt = vec2(-sign(vehicleP.x)*(vehicleP.z-design.z),3.*(vehicleP.y-design.y))/design.x+.5;
  if (abs(vehicleP.x)>design.w && vehicleP.x*bank>=0. && all(greaterThanEqual(uvArt,vec2(0.))) && all(lessThanEqual(uvArt,vec2(1.)))) {
    vec4 ink = texture2D(artwork,uvArt);
    diffuseColor.rgb=mix(diffuseColor.rgb,ink.rgb,ink.a);
  }
`;

export function clearFinish(model) {
  const state = instances.get(model);
  if (!state) return;
  for (const [mesh,original] of state.materials) {
    mesh.material.dispose();
    mesh.material=original;
  }
  state.art?.dispose();
  instances.delete(model);
}

export function applyFinish(model,kind,style,painted) {
  const state = { materials:[], lamps:new T.Vector4(0,0,0,0), aux:new T.Vector4(0,0,0,0),
    tint:new T.Color(style.beamTint || '#fff5df') };
  instances.set(model,state);
  const [width,y,z,edge]=panels[kind];
  const design=new T.Vector4(width*(style.zoom || 1), y+Number(style.lift||0), z+Number(style.slide||0),edge);
  if (style.layers?.length) {
    const canvas=document.createElement('canvas');
    canvas.width=1024; canvas.height=342;
    drawDesign(canvas,style.layers);
    state.art=new T.CanvasTexture(canvas);
    state.art.colorSpace=T.SRGBColorSpace;
    state.art.anisotropy=4;
  }
  model.updateWorldMatrix(true,true);
  const inverse=model.parent ? model.parent.matrixWorld.clone().invert() : new T.Matrix4();
  model.traverse(m=>{
    if (!m.isMesh || !m.material?.isMaterial) return;
    const base=m.material;
    const mask=lens(kind,base.name,m.name);
    const decal=state.art && painted.has(m);
    if (!mask && !painted.has(m)) return;
    if (!frames.has(m)) frames.set(m,inverse.clone().multiply(m.matrixWorld));
    if (!decal && !mask) return;
    const mat=base.clone();
    state.materials.push([m,base]);
    m.material=mat;
    const programKey=base.customProgramCacheKey()+'|'+mask+'|'+!!decal;
    mat.customProgramCacheKey=()=>programKey;
    mat.onBeforeCompile=(shader,renderer)=>{
      base.onBeforeCompile(shader,renderer);
      Object.assign(shader.uniforms,{
        bindFrame:{value:frames.get(m)}, lamps:{value:state.lamps}, aux:{value:state.aux},
        beamTint:{value:state.tint}, design:{value:design}, artwork:{value:state.art},
        bank:{value:style.bank==='Left'?1:style.bank==='Right'?-1:0},
      });
      shader.vertexShader='uniform mat4 bindFrame; varying vec3 vehicleP;\n'+shader.vertexShader.replace(
        '#include <begin_vertex>','#include <begin_vertex>\n vehicleP=(bindFrame*vec4(position,1.)).xyz;');
      shader.fragmentShader=`varying vec3 vehicleP;
        uniform vec4 lamps,aux,design;
        uniform vec3 beamTint;
        uniform float bank;
        uniform sampler2D artwork;
        float band(float a,float b,float w){return 1.-smoothstep(.86*w,w,abs(a-b));}
      `+shader.fragmentShader;
      if (decal) shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\n'+livery);
      if (mask) shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n'+lamps.replace('LENSES',mask));
    };
  });
  previewLights(model,style);
}

export function previewLights(model, style, brake=false, reverse=false, blink=true, signal='Off') {
  const state=instances.get(model);
  if (!state) return;
  const power=Math.max(0,beams.indexOf(style.beam));
  state.lamps.set(power,+brake,+reverse,0);
  state.aux.set(+(blink && (signal==='Left'||signal==='Hazards')),
    +(blink && (signal==='Right'||signal==='Hazards')), +!!style.fog,+!!style.cabin);
  state.tint.set(style.beamTint || '#fff5df');
}

// Only the active driver casts moving beams. Parked lamps retain their
// emissive lenses without adding scene lights for every parked vehicle.
const anchors={ bugatti:[.71,.65,2.05], van:[.77,.89,2.99], bus:[.98,1.1,7.43], bike:[0,.89,.72] };
export function updateLights(v,dt,active) {
  if (!v.lighting || !anchors[v.kind]) return;
  const style=v.lighting, power=Math.max(0,beams.indexOf(style.beam));
  const input=active && v._lastDriveInput;
  const brake=!!(input && (input.handbrake || (input.throttle<0 && v.speed>-.02) || (input.throttle>0 && v.speed<-.2)));
  v.brakeLights=brake;
  const reverse=v.speed<-.12;
  v.reverseLights=reverse;
  v.flash=(v.flash+dt)%.84;
  previewLights(v.fit.model,style,brake,reverse,v.flash<.42,v.signal);
  if (active && (power || style.fog) && !v.headlamps) {
    const [x,y,z]=anchors[v.kind];
    v.headlamps=(x ? [-x,x] : [0]).map(side=>{
      const spot=new T.SpotLight();
      spot.position.set(side,y,z);
      spot.penumbra=.64;
      v.root.add(spot,spot.target);
      return spot;
    });
  }
  for (const spot of v.headlamps || []) {
    spot.visible=!!(active && (power || style.fog));
    if (!spot.visible) continue;
    spot.color.set(style.beamTint || '#fff5df');
    spot.intensity=[42,170,490][power];
    spot.distance=[14,40,75][power];
    spot.angle=[.55,.34,.22][power];
    spot.target.position.set(spot.position.x*1.6,0,spot.position.z+[5,10,24][power]);
  }
}

export function signalCar(v, signal) {
  v.signal=v.signal===signal?'Off':signal;
  v.flash=0;
}
