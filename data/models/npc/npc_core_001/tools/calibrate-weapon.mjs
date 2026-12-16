// Usage: node tools/calibrate-weapon.mjs <npc_dir> <weapon.glb> <out.calib.json> [--length 0.869] [--id ak47]
// Finds the gun's axes + anchors from its geometry, scales it to real size, then solves how it must sit in the
// right hand (grip) with the left palm on the handguard, using the shared rifle clip poses. Also finds a back-sling pose
// that does not intersect the body mesh. Everything is written as scale-free metre offsets in bone frames.
import fs from 'fs';
import { THREE, loadFBX, loadGLB } from './node-shims.mjs';
const argv = process.argv.slice(2); const flag = (n,d)=>{ const i=argv.indexOf('--'+n); return i>=0? argv[i+1]: d; };
const [npcDir, glbPath, outPath] = argv; const REAL_LEN = +flag('length', 0.869); const ID = flag('id','ak47');
const TARGET_H = 1.74, SRC_H = 1.874, K = TARGET_H/SRC_H;
const V = (...a)=>new THREE.Vector3(...a);

// ---------- 1. gun geometry (skin-evaluated, model space) ----------
const gltf = await loadGLB(glbPath); gltf.scene.updateMatrixWorld(true);
const pts=[]; { const v=V(); gltf.scene.traverse(o=>{ if(!(o.isMesh)) return; const p=o.geometry.attributes.position; for(let i=0;i<p.count;i++){ if(o.isSkinnedMesh){ o.skeleton.update(); o.getVertexPosition(i,v);} else v.fromBufferAttribute(p,i); v.applyMatrix4(o.matrixWorld); pts.push(v.clone()); } }); }
const bb = new THREE.Box3().setFromPoints(pts); const size = bb.getSize(V());
const ax = size.x>=size.y && size.x>=size.z ? 'x' : size.y>=size.z ? 'y' : 'z';           // longest axis = barrel axis
const spread = (sel)=>{ const s=pts.filter(sel); const b=new THREE.Box3().setFromPoints(s); const z=b.getSize(V()); return z.x*z.y*z.z + 1e-9; };
const len = size[ax]; const lo = bb.min[ax], hi = bb.max[ax];
const endLo = spread(p=>p[ax] < lo+0.06*len), endHi = spread(p=>p[ax] > hi-0.06*len);
const muzzleSign = endHi < endLo ? 1 : -1;                                              // thinner end = muzzle
const fwd = V(); fwd[ax] = muzzleSign;
const others = ['x','y','z'].filter(a=>a!==ax); const belowExtent = {}; const cen = V(); pts.forEach(p=>cen.add(p)); cen.multiplyScalar(1/pts.length);   // mean of vertices (NOT bbox centre) - the heavy side is the top
let upAxis=null, upSign=1, best=-1; for(const a of others){ const up = bb.max[a]-cen[a], dn = cen[a]-bb.min[a]; if(Math.abs(up-dn)>best){ best=Math.abs(up-dn); upAxis=a; upSign = dn>up ? 1 : -1; } } // mag/grip hang down => bigger extent below centre
const up = V(); up[upAxis]=upSign; const left = up.clone().cross(fwd);                 // canonical X = Y x Z
const toCanon = p => V(left.dot(p), up.dot(p), fwd.dot(p));                              // model -> canonical (unscaled)
const cp = pts.map(toCanon); const cbb = new THREE.Box3().setFromPoints(cp);
const S = REAL_LEN / (cbb.max.z - cbb.min.z);
// anchors in canonical frame, still unscaled, origin = model origin; z along barrel
const zmin = cbb.min.z, zmax = cbb.max.z;
const slice = (f)=>cp.filter(f);
const centroid = a=>{ const c=V(); a.forEach(p=>c.add(p)); return c.multiplyScalar(1/Math.max(1,a.length)); };
const muzzle = centroid(slice(p=>p.z>zmax-0.02*(zmax-zmin))); muzzle.z = zmax;
const butt = centroid(slice(p=>p.z<zmin+0.02*(zmax-zmin))); butt.z = zmin;
// receiver underside: median of per-bin lowest y over the forward third of the gun (handguard bottom)
const binsLow=[]; for(let z=zmin+0.45*(zmax-zmin); z<zmin+0.75*(zmax-zmin); z+=0.05*(zmax-zmin)){ const s=slice(p=>p.z>=z&&p.z<z+0.05*(zmax-zmin)); if(s.length) binsLow.push(Math.min(...s.map(p=>p.y))); }
binsLow.sort((a,b)=>a-b); const recvBottom = binsLow[Math.floor(binsLow.length/2)];
// things hanging below the receiver (pistol grip + magazine) in the rear half: split by histogram minimum
const hang = slice(p=>p.y<recvBottom-0.05*(cbb.max.y-cbb.min.y) && p.z<zmin+0.62*(zmax-zmin) && p.z>zmin+0.2*(zmax-zmin));
const hz = hang.map(p=>p.z); const hmin=Math.min(...hz), hmax=Math.max(...hz); const nb=24; const hist=new Array(nb).fill(0); hz.forEach(z=>hist[Math.min(nb-1,Math.floor((z-hmin)/(hmax-hmin)*nb))]++);
let split=0, mn=1e9; for(let i=Math.floor(nb*0.25); i<Math.floor(nb*0.75); i++){ if(hist[i]<mn){mn=hist[i]; split=i;} }
const splitZ = hmin+(split+0.5)/nb*(hmax-hmin);
const gripPts = hang.filter(p=>p.z<splitZ), magPts = hang.filter(p=>p.z>=splitZ);
const gbb = new THREE.Box3().setFromPoints(gripPts); const gripTopY = recvBottom;
const grip = V(0.5*(gbb.min.x+gbb.max.x), gripTopY - 0.54*(gripTopY-gbb.min.y), 0.5*(gbb.min.z+gbb.max.z));   // palm centre: just under the receiver, over the upper grip
// handguard (forward of receiver) : the section between the mag well and the gas block
const hgPts = slice(p=>p.z>zmin+0.58*(zmax-zmin) && p.z<zmin+0.80*(zmax-zmin) && p.y<cbb.min.y+0.8*(cbb.max.y-cbb.min.y));
const hgb = new THREE.Box3().setFromPoints(hgPts);
const handguardMid = V(0, 0.5*(recvBottom + Math.min(hgb.max.y, recvBottom+0.40*(gripTopY-gbb.min.y))), 0.5*(hgb.min.z+hgb.max.z));
// the LEFT PALM supports the handguard from below: palm centre ~1.5 cm under the underside plane
const foregripPalm = V(0, recvBottom - 0.015/S, handguardMid.z);
const topPts = slice(p=>p.y>cbb.max.y-0.12*(cbb.max.y-cbb.min.y));
const rearSight = centroid(topPts.filter(p=>p.z<zmin+0.35*(zmax-zmin))); const frontSight = centroid(topPts.filter(p=>p.z>zmin+0.8*(zmax-zmin)));
const bore = V(0, centroid(slice(p=>p.z>zmax-0.08*(zmax-zmin)&&p.z<zmax)).y, 0);
const magBottom = new THREE.Box3().setFromPoints(magPts).min.y;
const toG = p => p.clone().sub(grip).multiplyScalar(S);                                     // canonical gun frame, metres, origin = grip anchor
const A = { grip:V(0,0,0), foregripPalm:toG(V(grip.x, foregripPalm.y, handguardMid.z)), muzzle:toG(muzzle), buttPad:toG(butt), rearSight:toG(rearSight), frontSight:toG(frontSight), magBottom:toG(V(0,magBottom,centroid(magPts).z)), boreAtMuzzle:toG(V(0,bore.y,zmax)) };
A.foregripPalm.x = 0; A.foregripPalm.z = (handguardMid.z-grip.z)*S;
const out = { id:ID, source:glbPath.split('/').pop(), unit:'metres', frame:'canonical gun frame: origin=right-palm grip point, +Z muzzle, +Y up, +X gun-left',
  model:{ longestAxis:ax, muzzleDirModel:fwd.toArray(), upDirModel:up.toArray(), leftDirModel:left.toArray(), scale:+S.toFixed(6), gripPointModelSpace:grip.toArray().map(v=>+v.toFixed(4)), toCanonicalNote:'canonical = scale * [left.p, up.p, fwd.p] - gripPoint' , realLengthMetres:REAL_LEN },
  anchors:Object.fromEntries(Object.entries(A).map(([k,v])=>[k,v.toArray().map(x=>+x.toFixed(4))])),
  measured:{ lengthM:+((cbb.max.z-cbb.min.z)*S).toFixed(4), heightM:+((cbb.max.y-cbb.min.y)*S).toFixed(4), widthM:+((cbb.max.x-cbb.min.x)*S).toFixed(4), gripToForegripM:+A.foregripPalm.length().toFixed(4) } };

// ---------- 2. character poses ----------
const dir=`${npcDir}/animations/`; const base=loadFBX(dir+'Idle.fbx'); base.scale.setScalar(K);
const clipOf = n => n==='Idle' ? base.animations[0] : loadFBX(dir+n+'.fbx').animations[0];
const mixer=new THREE.AnimationMixer(base); const bones={}; base.traverse(o=>{ if(o.isBone&&o.name.startsWith('mixamorig')) bones[o.name.slice(9)]??=o; });
const bodies=[]; base.traverse(o=>{ if(o.isSkinnedMesh && ['baseobj','male_casualsuit01obj','shoes01obj'].includes(o.name)) bodies.push(o); });
function pose(clip,t){ mixer.stopAllAction(); const a=mixer.clipAction(clip); a.play(); a.time=t; mixer.update(0); base.updateMatrixWorld(true); }
const bp = n=>bones[n].getWorldPosition(V()); const bq = n=>bones[n].getWorldQuaternion(new THREE.Quaternion());
const palm = side=>{ const c=V(); ['Index1','Middle1','Ring1','Pinky1'].forEach(f=>c.add(bp(side+'Hand'+f))); return c.multiplyScalar(.25).add(bp(side+'Hand')).multiplyScalar(.5); };
const bodyPts = ()=>{ const v=V(),r=[]; for(const s of bodies){ s.skeleton.update(); const p=s.geometry.attributes.position; for(let i=0;i<p.count;i+=4){ s.getVertexPosition(i,v); v.applyMatrix4(s.matrixWorld); r.push(v.clone()); } } return r; };
// ---------- 3. aim fit: grip palm on right palm, foregrip palm on left palm, gun upright ----------
pose(clipOf('Rifle Aiming Idle'),0);
const pR=palm('Right'), pL=palm('Left');
// The Mixamo rifle clips fix the palm-to-palm span (the rifle they were authored for). Put the foregrip palm anchor at that span along the handguard,
// and report whether it still lands on the real handguard geometry of this model.
{ const span=pL.distanceTo(pR), yF=A.foregripPalm.y; A.foregripPalm.z=Math.sqrt(Math.max(1e-6,span*span-yF*yF));
  const hgLo=(hgb.min.z-grip.z)*S, hgHi=(hgb.max.z-grip.z)*S; out.anchors.foregripPalm=A.foregripPalm.toArray().map(x=>+x.toFixed(4));
  out.measured.clipPalmSpanM=+span.toFixed(4); out.measured.handguardZRangeM=[+hgLo.toFixed(3),+hgHi.toFixed(3)]; out.measured.foregripOnHandguard = A.foregripPalm.z>=hgLo && A.foregripPalm.z<=hgHi; }
const dC=A.foregripPalm.clone().normalize(), dW=pL.clone().sub(pR).normalize();
const q1=new THREE.Quaternion().setFromUnitVectors(dC,dW);
const upG=V(0,1,0).applyQuaternion(q1), upW=V(0,1,0);
const proj=(v)=>v.clone().sub(dW.clone().multiplyScalar(v.dot(dW))).normalize(); const pg=proj(upG), pw=proj(upW);
const ang=Math.atan2(dW.dot(pg.clone().cross(pw)), pg.dot(pw)); const Rg=new THREE.Quaternion().setFromAxisAngle(dW,ang).multiply(q1);
// Level the bore: the two palm anchors alone would droop the muzzle a few degrees (the clip's left palm sits ~2 cm lower than the rifle's handguard).
// Keep the clip's yaw, force the requested bore pitch, then re-upright the roll. The left hand IK closes the small remaining gap at the foregrip.
{ const PITCH=THREE.MathUtils.degToRad(+flag('pitch',0)); const f0=V(0,0,1).applyQuaternion(Rg); const fl=V(f0.x,0,f0.z).normalize(); const f1=fl.clone().multiplyScalar(Math.cos(PITCH)).add(V(0,Math.sin(PITCH),0));
  Rg.premultiply(new THREE.Quaternion().setFromUnitVectors(f0,f1)); const u0=V(0,1,0).applyQuaternion(Rg); const pu=u0.clone().sub(f1.clone().multiplyScalar(u0.dot(f1))).normalize(); const pw2=V(0,1,0).sub(f1.clone().multiplyScalar(f1.y)).normalize();
  const tw=Math.atan2(f1.dot(pu.clone().cross(pw2)), pu.dot(pw2)); Rg.premultiply(new THREE.Quaternion().setFromAxisAngle(f1,tw)); }
const hq=bq('RightHand'), hp=bp('RightHand'); const hqi=hq.clone().invert();
out.handheld={ bone:'RightHand', fitPose:'Rifle Aiming Idle @0s (rig scaled to 1.74 m)', posBoneFrameM:pR.clone().sub(hp).applyQuaternion(hqi).toArray().map(v=>+v.toFixed(5)), quatBoneFrame:hqi.clone().multiply(Rg).toArray().map(v=>+v.toFixed(6)) };
const lp=bp('LeftHand'), lq=bq('LeftHand'); const rpOff=pR.clone().sub(hp).applyQuaternion(hqi), lpOff=pL.clone().sub(lp).applyQuaternion(lq.clone().invert());
out.palm={ rightPalmOffsetFromRightHandBoneM:rpOff.toArray().map(v=>+v.toFixed(5)), leftPalmOffsetFromLeftHandBoneM:lpOff.toArray().map(v=>+v.toFixed(5)), definition:'mean(wrist, mean(index1,middle1,ring1,pinky1)) per hand, expressed in the hand bone frame (scale-free metres)' };
const gunW = (grip4)=>{ const m=new THREE.Matrix4().compose(pR,Rg,V(1,1,1)); return m; };
const M=gunW(); const toW=p=>p.clone().applyMatrix4(M);
const fitRes={ gripToRightPalmMm:0, foregripToLeftPalmMm:+(toW(A.foregripPalm).distanceTo(pL)*1000).toFixed(2) };
const fwdW=V(0,0,1).applyQuaternion(Rg); const sh=bp('RightArm'); const buttW=toW(A.buttPad);
const head=bp('Head'); const rsW=toW(A.rearSight);
out.aimFit={ ...fitRes, borePitchDeg:+THREE.MathUtils.radToDeg(Math.asin(fwdW.y)).toFixed(2), boreYawLeftDeg:+THREE.MathUtils.radToDeg(Math.atan2(fwdW.x,fwdW.z)).toFixed(2), buttToRightShoulderJointM:+buttW.distanceTo(sh).toFixed(3), buttPadWorld:buttW.toArray().map(v=>+v.toFixed(3)), rearSightAboveHeadBoneM:+(rsW.y-head.y).toFixed(3), rearSightForwardOfHeadBoneM:+(rsW.z-head.z).toFixed(3), muzzleWorld:toW(A.muzzle).toArray().map(v=>+v.toFixed(3)), note:'rear sight is expected a little below the eye; head bone sits at the skull base ~0.10 m below the eyes' };
// body clearance: min distance from the gun surface points to the body in the aim pose (hands/fingers excluded by 5 cm margin)
const gcan = cp.map(p=>toG(p)); const gw=gcan.map(p=>toW(p)); const bpts=bodyPts();
const nearest=(a,b,skip)=>{ let m=1e9; for(const p of a){ for(const q of b){ const d=p.distanceToSquared(q); if(d<m) m=d; } } return Math.sqrt(m); };
const sub=(arr,n)=>arr.filter((_,i)=>i%n===0);
// ---------- 4. back sling ----------
pose(clipOf('Idle'),0); const bodyIdle=bodyPts(); const s2q=bq('Spine2'), s2p=bp('Spine2'); const s2qi=s2q.clone().invert();
const gSub=sub(gcan,6); const bSub=sub(bodyIdle,5); let bestSling=null;
const shoulderR=bp('RightArm'); const REACH=+flag('reach',0.40);
for(const tiltDeg of [20,30,40,50]) for(const roll of [0,90,180,270]) for(const lateral of [0,-0.04,-0.08,-0.12]) for(const drop of [-0.02,0.02,0.06,0.10,0.16,0.22]) for(const back of [0.08,0.10,0.12,0.14,0.16,0.18,0.20,0.24]){
  const f=V(Math.sin(THREE.MathUtils.degToRad(tiltDeg)),Math.cos(THREE.MathUtils.degToRad(tiltDeg)),-0.12).normalize();         // muzzle up, leaning to the character's left, slightly back
  const outward=V(0,0,-1); const upv=outward.clone().sub(f.clone().multiplyScalar(outward.dot(f))).normalize().applyAxisAngle(f,THREE.MathUtils.degToRad(roll));
  const xv=upv.clone().cross(f).normalize(); const Rm=new THREE.Matrix4().makeBasis(xv,upv,f); const q=new THREE.Quaternion().setFromRotationMatrix(Rm);
  const pos=V(lateral, s2p.y-drop, s2p.z-back); if(pos.distanceTo(shoulderR)>REACH) continue;   // the right hand must be able to reach the grip (arm reach ~0.45 m)        // grip point sits behind the chest, a bit below Spine2
  const mat=new THREE.Matrix4().compose(pos,q,V(1,1,1)); const clear=nearest(gSub.map(p=>p.clone().applyMatrix4(mat)),bSub);
  const mzY=A.muzzle.clone().applyMatrix4(mat).y, btY=A.buttPad.clone().applyMatrix4(mat).y; if(mzY>1.66||btY<0.9) continue;
  if(clear>=0.012 && (!bestSling || back<bestSling.back-1e-6 || (back===bestSling.back && clear>bestSling.clear))) bestSling={tiltDeg,roll,back,drop,lateral,clear,pos,q,mzY,btY};
}
if(bestSling){ const {pos,q}=bestSling; out.sling={ bone:'Spine2', description:'rifle slung on the back, muzzle up and to the character\'s left; solved against the skin-evaluated body mesh', tiltDeg:bestSling.tiltDeg, gripToRightShoulderM:+bestSling.pos.distanceTo(shoulderR).toFixed(3), rollDeg:bestSling.roll, minClearanceM:+bestSling.clear.toFixed(4), muzzleHeightM:+bestSling.mzY.toFixed(3), buttHeightM:+bestSling.btY.toFixed(3), posBoneFrameM:pos.clone().sub(s2p).applyQuaternion(s2qi).toArray().map(v=>+v.toFixed(5)), quatBoneFrame:s2qi.clone().multiply(q).toArray().map(v=>+v.toFixed(6)) }; }
else out.sling={ error:'no collision-free sling pose found - place manually' };
fs.writeFileSync(outPath, JSON.stringify(out,null,1));
// debug dump for the plot
const dbg={ aim:{ bones:null }, gun_aim:sub(gw,3).map(p=>p.toArray()), gun_sling:null };
fs.writeFileSync(outPath.replace('.calib.json','.debug.json'), JSON.stringify({ gunAim:sub(gw,4).map(p=>p.toArray()), anchorsAim:Object.fromEntries(Object.entries(A).map(([k,v])=>[k,toW(v).toArray()])), bodyIdle:sub(bodyIdle,3).map(p=>p.toArray()), slingMat: bestSling? new THREE.Matrix4().compose(bestSling.pos,bestSling.q,V(1,1,1)).toArray():null, gunCanon:sub(gcan,4).map(p=>p.toArray()) }));
console.log(JSON.stringify({axis:ax,muzzleSign,upAxis,upSign,scale:S,measured:out.measured,anchors:out.anchors,aimFit:out.aimFit,sling:{...out.sling,posBoneFrameM:undefined,quatBoneFrame:undefined}},null,1));
