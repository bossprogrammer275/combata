// Usage: node tools/analyze-clips.mjs <npc_dir> <out.json>
// Measures every clip on the shared Mixamo rig: root motion, effector contact windows, key poses, mesh-derived seat/grip metrics.
import fs from 'fs';
import { THREE, loadFBX } from './node-shims.mjs';
const [,, dir='../npc_core_001', out='clip-calibration.json'] = process.argv;
const base = loadFBX(`${dir}/animations/Idle.fbx`);
const mixer = new THREE.AnimationMixer(base);
const bones = {}; base.traverse(o=>{ if(o.isBone && o.name.startsWith('mixamorig')){ const n=o.name.slice(9); bones[n] ??= o; }});
const skinned=[]; base.traverse(o=>{ if(o.isSkinnedMesh) skinned.push(o); });
const body = skinned.filter(s=>['baseobj','male_casualsuit01obj','shoes01obj'].includes(s.name));
const P = (n,v=new THREE.Vector3()) => bones[n].getWorldPosition(v);
const EFF = ['LeftHand','RightHand','LeftFoot','RightFoot'];
const r3 = v => [+v.x.toFixed(4),+v.y.toFixed(4),+v.z.toFixed(4)];
const palm = side => { const c=new THREE.Vector3(); const ids=['Index1','Middle1','Ring1','Pinky1']; ids.forEach(f=>c.add(P(side+'Hand'+f))); c.multiplyScalar(1/ids.length); return c.add(P(side+'Hand')).multiplyScalar(.5); };
function pose(clip,t){ mixer.stopAllAction(); const a=mixer.clipAction(clip); a.reset().play(); a.time=t; mixer.update(0); base.updateMatrixWorld(true); }
function meshStats(filter){ const v=new THREE.Vector3(); let minY=1e9,maxY=-1e9; const pts=[]; for(const s of body){ s.skeleton.update(); const p=s.geometry.attributes.position; for(let i=0;i<p.count;i+=3){ s.getVertexPosition(i,v); v.applyMatrix4(s.matrixWorld); if(filter&&!filter(v)) continue; minY=Math.min(minY,v.y); maxY=Math.max(maxY,v.y); pts.push(v.clone()); } } return {minY,maxY,pts}; }
const clips = {}; for (const f of fs.readdirSync(`${dir}/animations`)) { const n=f.replace('.fbx',''); clips[n] = n==='Idle'? base.animations[0] : loadFBX(`${dir}/animations/${f}`).animations[0]; }
const report = { rig:{ unit:'metres, Y-up, character faces +Z, character LEFT is +X' }, clips:{} };
// standing reference
pose(clips['Idle'],0); { const m=meshStats(); const ms=skinned.find(s=>s.name==='baseobj'); report.rig.bodyHeightWithHair=+(Math.max(...skinned.map(s=>{s.computeBoundingBox();return s.boundingBox.max.y}))).toFixed(3); report.rig.hipsHeightStanding=+P('Hips').y.toFixed(4); report.rig.footBoneHeight=+P('LeftFoot').y.toFixed(4); report.rig.meshMinY=+m.minY.toFixed(4); report.rig.meshMaxY_noHair=+m.maxY.toFixed(4);
  report.rig.shoulderHeight=+P('LeftArm').y.toFixed(3); report.rig.wristToMiddleKnuckle=+P('LeftHand').distanceTo(P('LeftHandMiddle1')).toFixed(4); report.rig.wristToThumbBase=+P('LeftHand').distanceTo(P('LeftHandThumb1')).toFixed(4); report.rig.reachHeightArmsUpClimbStart=null; }
for (const [name,clip] of Object.entries(clips)) {
  const fps=30, N=Math.max(2,Math.round(clip.duration*fps)+1); const traj={}; EFF.forEach(e=>traj[e]=[]); const hips=[];
  for(let i=0;i<N;i++){ const t=Math.min(clip.duration,i/fps); pose(clip,t); hips.push(P('Hips').clone()); EFF.forEach(e=>traj[e].push(P(e).clone())); }
  const hq=new THREE.Quaternion(); bones.Hips.getWorldQuaternion(hq); const fw=new THREE.Vector3(0,0,1).applyQuaternion(hq);
  const info={ facingYawDeg:+THREE.MathUtils.radToDeg(Math.atan2(fw.x,fw.z)).toFixed(1), duration:+clip.duration.toFixed(3), frames:N, fps, hipsStart:r3(hips[0]), hipsEnd:r3(hips[N-1]), hipsDelta:r3(hips[N-1].clone().sub(hips[0])), hipsYRange:[+Math.min(...hips.map(h=>h.y)).toFixed(3),+Math.max(...hips.map(h=>h.y)).toFixed(3)], contacts:{} };
  for(const e of EFF){ const wins=[]; let s=null; const sp=[]; for(let i=1;i<N;i++) sp.push(traj[e][i].distanceTo(traj[e][i-1])*fps);
    const th=0.2; for(let i=0;i<sp.length;i++){ if(sp[i]<th){ if(s===null) s=i; } else { if(s!==null && i-s>=3) wins.push([s,i]); s=null; } } if(s!==null && sp.length-s>=3) wins.push([s,sp.length]);
    info.contacts[e]=wins.map(([a,b])=>({ t0:+(a/fps).toFixed(3), t1:+(b/fps).toFixed(3), pos:r3(traj[e].slice(a,b+1).reduce((acc,p)=>acc.add(p),new THREE.Vector3()).multiplyScalar(1/(b-a+1))) })); }
  info.effStart=Object.fromEntries(EFF.map(e=>[e,r3(traj[e][0])])); info.effEnd=Object.fromEntries(EFF.map(e=>[e,r3(traj[e][N-1])]));
  report.clips[name]=info;
}
// ---- Sitting: seat plane the mesh rests on, measured from the skinned mesh
{ const clip=clips['Sitting Idle']; pose(clip,0); const h=P('Hips'); const thigh=meshStats(v=>v.z>h.z-0.02&&v.z<h.z+0.35&&Math.abs(v.x)<0.3&&v.y<h.y+0.05); const butt=meshStats(v=>v.z<h.z+0.05&&v.z>h.z-0.25&&v.y<h.y); report.clips['Sitting Idle'].seat={ hipsAboveSeatPlane:+(h.y-thigh.minY).toFixed(4), seatPlaneFromThighUndersideY:+thigh.minY.toFixed(4), seatPlaneFromButtockY:+butt.minY.toFixed(4), feetBoneY:+P('LeftFoot').y.toFixed(4), footForwardOfHips:+(P('LeftFoot').z-h.z).toFixed(4), kneeForwardOfHips:+(P('LeftLeg').z-h.z).toFixed(4), seatPlaneAboveFootSoleY:+(thigh.minY-report.rig.meshMinY).toFixed(4), hipsZ:+h.z.toFixed(4) }; }
// ---- Climbing: ledge geometry implied by the hand/feet plants
{ const c=report.clips['Climbing']; c.ledge={ gripStartHandsY:c.effStart.LeftHand[1], finalHandsY:c.effEnd.LeftHand[1], finalFeetY:c.effEnd.LeftFoot[1], startFeetY:c.effStart.LeftFoot[1], note:'surface heights are in clip space (origin = start root/ground reference)' }; }
// ---- Rifle clips: gun-hand geometry per frame (right palm = grip, left palm = foregrip)
for (const name of ['Rifle Aiming Idle','Idle Crouching Aiming','Reloading','Rifle Run','Walking (1)','Crouch Walking','Gunplay']) {
  const clip=clips[name]; const N=Math.round(clip.duration*30)+1; const rows=[];
  for(let i=0;i<N;i+=Math.max(1,Math.floor(N/24))){ pose(clip,Math.min(clip.duration,i/30)); const h=P('Hips'); const R=palm('Right'), L=palm('Left');
    const toLocal=v=>v.clone().sub(h); rows.push({ t:+(i/30).toFixed(3), rightPalmRelHips:r3(toLocal(R)), leftPalmRelHips:r3(toLocal(L)), handSpan:+R.distanceTo(L).toFixed(4), axis:r3(L.clone().sub(R).normalize()) }); }
  report.clips[name].gunHands=rows; }
fs.writeFileSync(out, JSON.stringify(report,null,1)); console.log('wrote',out,'clips',Object.keys(report.clips).length);
