// Calibration lab: pick a scenario, scrub or play it, read the numbers. Run from the package root with any static server, e.g.  npx serve .   then open /lab/
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { NPCRig, CLIP_FILES, LOCO, PropInstance, planInteraction, resolveObstacle, makeBoxLadder, makeBoxObstacle, WeaponSystem, buildGun, planClimb, planVault, planStepUp, planSit } from '../npc-interaction/index.js';

const $ = id => document.getElementById(id), logEl = $('log'), errEl = $('err');
const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setSize(innerWidth, innerHeight); renderer.shadowMap.enabled = true; document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x12151a); const cam = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 200); cam.position.set(5, 2.6, 6);
const orbit = new OrbitControls(cam, renderer.domElement); orbit.target.set(0, 1.2, 0);
scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.1)); const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(4, 8, 3); scene.add(sun);
scene.add(new THREE.GridHelper(40, 40, 0x444c5a, 0x2a303a)); addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); });

const fbx = new FBXLoader(), gltf = new GLTFLoader(); const j = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' -> ' + r.status); return r.json(); });
const tryGLB = async u => { try { return (await gltf.loadAsync(u)).scene; } catch (e) { errEl.textContent += `missing ${u} (put your GLB there; a box prototype is used instead)\n`; return null; } };

const clipData = await j('../calibration/clip-calibration.json');
const idle = await fbx.loadAsync('../npc_core_001/animations/Idle.fbx'); const rig = new NPCRig(idle); scene.add(rig.root);
for (const [role, f] of Object.entries(CLIP_FILES)) rig.addClip(role, f === 'Idle' ? idle.animations[0] : (await fbx.loadAsync(`../npc_core_001/animations/${f}.fbx`)).animations[0]);
const calibs = Object.fromEntries(await Promise.all(['wooden_bench', 'stair', 'hedge', 'fence'].map(async n => [n, await j(`../calibration/${n}.calib.json`)])));
const models = { wooden_bench: await tryGLB('../models/wooden_bench.glb'), stair: await tryGLB('../models/stair.glb'), hedge: await tryGLB('../models/hedge.glb'), fence: await tryGLB('../models/fence.glb') };
const place = (name, pos, yaw = 0) => { const c = calibs[name], m = models[name]; const prop = new PropInstance(c, pos, yaw); if (m) { m.scale.setScalar(c.worldScale); m.position.copy(pos).y -= c.floorY * 0; m.rotation.y = yaw; m.position.y = pos.y - c.floorY; scene.add(m); } return prop; };
const bench = place('wooden_bench', new THREE.Vector3(0, 0, 0), 0), stairs = place('stair', new THREE.Vector3(-6, 0, 0), 0), hedge = place('hedge', new THREE.Vector3(5, 0, 0), 0), fence = place('fence', new THREE.Vector3(-4, 0, -8), 0);
const ladderProto = makeBoxLadder({ center: new THREE.Vector3(8, 0, 3), face: [0, 1], spacing: 0.28, rungs: 14 }); scene.add(ladderProto.object);
let ledgeObj = null;

// weapon
const akCalib = await j('../calibration/ak47.calib.json'); const akScene = await tryGLB('../models/ak47.glb'); let weapon = null;
if (akScene) { weapon = new WeaponSystem(rig, buildGun(akScene, akCalib), akCalib); }

const scenarios = {
  'sit on bench': () => planInteraction(rig, clipData, bench, { action: 'sit', slot: 0 }),
  'stand up from bench': () => planInteraction(rig, clipData, bench, { action: 'stand', slot: 0 }),
  'stairs up': () => planInteraction(rig, clipData, stairs, { action: 'up', flight: 0 }),
  'stairs down': () => planInteraction(rig, clipData, stairs, { action: 'down', flight: 0 }),
  'ladder up (box prototype)': () => planInteraction(rig, clipData, new PropInstance({ type: 'ladder', ladder: { spacing: 0.28, rungHeights: ladderProto.spec.rungHeights, width: 0.45, rungRadius: 0.016, center: [0, 0, 0] } }, new THREE.Vector3(8, 0, 3), 0), { action: 'up', cycles: 4 }),
  'ladder down (box prototype)': () => planInteraction(rig, clipData, new PropInstance({ type: 'ladder', ladder: { spacing: 0.28, rungHeights: ladderProto.spec.rungHeights, width: 0.45, rungRadius: 0.016, center: [0, 0, 0] } }, new THREE.Vector3(8, 0, 3), 0), { action: 'down', cycles: 4 }),
  'hedge (resolver decides)': () => planInteraction(rig, clipData, hedge, { action: 'cross', approach: [0, 1] }),
  'fence (resolver decides)': () => planInteraction(rig, clipData, fence, { action: 'cross', approach: [0, 1], part: 0 }),
  'box obstacle at slider height': () => { if (ledgeObj) scene.remove(ledgeObj); const H = +$('h').value; const b = makeBoxObstacle({ height: H, depth: 0.6, length: 3, center: new THREE.Vector3(0, 0, -12) }); ledgeObj = b.object; scene.add(ledgeObj);
    const ob = { H, depth: 0.6, edge: new THREE.Vector3(0, H, -12 - 0.3), approach: [0, 1], floorY: 0, length: 3 }; ob.edge.z = -12 - 0.3; const k = resolveObstacle(H, 0.6).kind;
    // approach +z means "walk towards +z": put the box so its near face is at z=-12.3 and the NPC comes from -z
    const o2 = { ...ob, edge: new THREE.Vector3(0, H, -12.3 + 0.0) }; return k === 'climb' ? Object.assign(planClimb(rig, clipData, o2) ?? { duration: 0, evaluate() {} }, { resolved: k }) : k === 'vault' ? Object.assign(planVault(rig, clipData, o2), { resolved: k }) : k === 'step_up' ? Object.assign(planStepUp(rig, clipData, o2), { resolved: k }) : { duration: 0, evaluate() {}, resolved: k }; },
  'gun: equip then unequip': null, 'idle': null,
};
for (const k of Object.keys(scenarios)) { const o = document.createElement('option'); o.textContent = k; $('scn').appendChild(o); }
let plan = null, t = 0, playing = true, gunClock = 0;
function pick() { const name = $('scn').value; t = 0; gunClock = 0; if (ledgeObj && !name.startsWith('box')) { scene.remove(ledgeObj); ledgeObj = null; }
  try { plan = scenarios[name] ? scenarios[name]() : null; errEl.textContent = errEl.textContent.split('\n').filter(l => l.startsWith('missing')).join('\n'); } catch (e) { plan = null; errEl.textContent += e.stack + '\n'; } $('hv').textContent = name.startsWith('box') ? $('h').value + ' m -> ' + resolveObstacle(+$('h').value, 0.6).kind : '';
  logEl.textContent = plan ? `plan: ${plan.name ?? plan.resolved}${plan.resolved ? ' (' + plan.resolved + ')' : ''}\nduration: ${Number.isFinite(plan.duration) ? plan.duration.toFixed(2) + ' s' : 'hold'}` : 'free playback'; }
$('scn').onchange = pick; $('h').oninput = () => { if ($('scn').value.startsWith('box')) pick(); }; $('play').onclick = () => { playing = !playing; $('play').textContent = playing ? 'pause' : 'play'; };
$('t').oninput = () => { playing = false; $('play').textContent = 'play'; if (plan && Number.isFinite(plan.duration)) t = +$('t').value * plan.duration; };
const toggleGun = () => { if (!weapon) { errEl.textContent += 'gun disabled: models/ak47.glb missing\n'; return; } plan = null; $('scn').value = 'gun: equip then unequip'; weapon.toggle(); };
$('gun').onclick = toggleGun; addEventListener('keydown', e => { if (e.key === 'e' || e.key === 'E') toggleGun(); });
pick();
const clock = new THREE.Clock(); let idleT = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta()); idleT += dt;
  try {
    if (plan && plan.evaluate) { if (playing && Number.isFinite(plan.duration) && plan.duration > 0) { t += dt; if (t > plan.duration + 0.8) t = 0; } else if (playing) t += dt; plan.evaluate(Math.min(t, plan.duration)); if (Number.isFinite(plan.duration) && plan.duration > 0) { $('t').value = Math.min(1, t / plan.duration); $('tv').textContent = t.toFixed(2) + ' s'; } if (weapon) weapon.gun.visible = true; }
    else { rig.root.position.set(0, 0, 4); rig.root.rotation.set(0, Math.PI, 0); rig.root.updateMatrixWorld(true);
      if (weapon) { weapon.tick(dt); const a = weapon.armedBlend; const L = []; if (a < 1) L.push({ role: 'idle', time: idleT % rig.clips.idle.duration, weight: 1 - a }); if (a > 0) L.push({ role: 'rifle_aim_idle', time: idleT % rig.clips.rifle_aim_idle.duration, weight: a }); rig.samplePose(L); weapon.apply(); logEl.textContent = `weapon: ${weapon.state}\narmed blend ${a.toFixed(2)}\nright IK ${weapon.rightIK.toFixed(2)}  left IK ${weapon.leftIK.toFixed(2)}`; }
      else rig.samplePose([{ role: 'idle', time: idleT % rig.clips.idle.duration }]); }
  } catch (e) { errEl.textContent = e.stack; }
  orbit.update(); renderer.render(scene, cam);
});
