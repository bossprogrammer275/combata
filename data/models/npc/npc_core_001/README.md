# npc_core_001 interaction system

Identifies what a GLB prop *is*, measures it, and drives the NPC to use it: **sit on benches, climb stairs up/down, ladders, climb/vault/step over obstacles by height, and equip/unequip a gun** (back sling ⇄ hands ⇄ back to normal Idle).
Built for the Mixamo rig in `npc_core_001` (runtime height 1.74 m, source skeleton from `Idle.fbx`). Car animations are not touched.

## Put it in your project
```
your-game/
  npc_core_001/            <- your unzipped folder (unchanged)
  models/                  <- wooden_bench.glb stair.glb hedge.glb fence.glb ak47.glb   (see models/README.txt)
  npc-interaction/         <- this package (ES modules, three.js >= r160)
  calibration/             <- *.calib.json  (generated, hand-editable)
  lab/  tools/  tests/  docs/
```
`npm i` (installs three@0.160 for the tools/tests). I did not have your `js/npc-system/*` files, so this lives in its own folder (`npc-interaction/`) and does not touch them.

## Use it in the game
```js
import { NPCRig, PropInstance, planInteraction, WeaponSystem, buildGun, LOCO } from './npc-interaction/index.js';
const rig = new NPCRig(idleFbx);                       // idleFbx = FBXLoader result of npc_core_001/animations/Idle.fbx
for (const [role, file] of Object.entries(CLIP_FILES)) rig.addClip(role, clipFromFbx(file));   // see lab/lab.js
scene.add(rig.root);                                    // rig.root origin = feet; rig.root.rotation.y = facing

// 1. props: identify + calibrate once (offline tool), place at runtime
const bench = new PropInstance(benchCalib, position, yaw);           // benchCalib = calibration/wooden_bench.calib.json
const plan = planInteraction(rig, clipData, bench, { action: 'sit', slot: 0 });   // 'stand' | 'seated'
// each frame:  t += dt;  plan.evaluate(t);  (plan.duration tells you when it is done; seated is Infinity)

// obstacles: the resolver picks walk / step_up / vault / climb / blocked from the real height
const p = planInteraction(rig, clipData, hedge, { action: 'cross', approach: [0, 1] });  // p.resolved === 'vault'
// stairs: { action: 'up'|'down', flight: 0 }   ladder: { action: 'up'|'down' }

// 2. gun
const weapon = new WeaponSystem(rig, buildGun(akGltf.scene, akCalib), akCalib);
weapon.toggle();                                         // equip <-> unequip, returns to Idle by itself
// per frame, instead of a plan:
weapon.tick(dt); const a = weapon.armedBlend;            // 0 = unarmed ... 1 = armed
rig.samplePose([{role:'idle',time:ti,weight:1-a},{role:'rifle_aim_idle',time:ta,weight:a}]);  // or your own locomotion roles: weapon.roles() -> LOCO.armed / LOCO.unarmed
weapon.apply();                                          // right/left-hand IK + gun placement
weapon.fire();  weapon.reloading = true/false;           // recoil kick / disables left-hand IK during Reloading
```
`rig.samplePose(layers)` must be used (not a free-running mixer) when IK is involved: three.js only writes a bone when its animated value changes, so last frame's IK would stick. `samplePose` undoes it for you.

## Calibrate a new model (any prop in your game)
```
node tools/calibrate-prop.mjs models/new_thing.glb calibration/new_thing.calib.json [--scale 0.01] [--hint ladder]
node tools/calibration-report.mjs calibration CALIBRATION_REPORT.md        # lists what to CONFIRM per model
```
It identifies the type (seat / stairs / ladder / obstacle), measures everything in metres, flags what only a human can know (see `CALIBRATION_GUIDE.md`). Gun: `node tools/calibrate-weapon.mjs npc_core_001 models/ak47.glb calibration/ak47.calib.json --length 0.869`.
New/changed NPC clips: `node tools/analyze-clips.mjs npc_core_001 calibration/clip-calibration.json`.

## Lab (see it with your own eyes)
`npx serve .` → open `/lab/`. Scenarios: bench sit/stand, stairs up/down, ladder up/down, hedge, fence, a box obstacle with a height slider (the resolver decides), gun equip/unequip (E). Scrub the time slider to inspect any frame.
**I could not open a browser here: the lab was syntax-checked only. The library modules it calls were run headless (below).**

## What is verified (headless, real rig + your real GLBs) — `VERIFICATION.md`
| | result |
|---|---|
| IK | 320 random reachable targets, 0.0000 mm error |
| Gun | right palm on grip 0.00 mm, left palm on foregrip 0.00 mm over a 3 s loop; unequip returns to Idle; gun lands on the sling |
| Sit | thighs on seat plane −0.1 mm, soles on floor 0.0 mm, feet slide 48 mm total |
| Stairs | planted soles within 0.8 mm of tread, 0 mm (up) / 0.5 mm (down) penetration, legs ≤ 92 % extended |
| Ladder | palms and feet on rungs within 0.1 mm over 3 cycles |
| Climb | every wall/edge/top hold on the real geometry within 0.1 mm (one transient 35 mm), soles 1.4 mm from the top at the end, 1.3–2.65 m |
| Vault | 0–3 mm body-in-obstacle over 0.6–1.2 m obstacles |
Side-view frame plots for sit, stairs, climb, ladder and the gun are in `docs/qa/` (I looked at them; they are not renders from your engine).

## Honest limits — read before shipping
- **Stairs, sit transition, vault, draw/holster are procedural** (npc_core_001 has no clips for them). They are exact on contact points but the *style* is plain: stairs look like a careful, knees-bent climb; the vault is a hands-free hop (the Jumping clip tucks too high to touch the top, so tall obstacles arc 0.5–1.25 m higher than a human would). Tune in the lab (`hipsDrop`, `stepTime`, `peak`) or download real clips: sit/stand-from-chair, vault/hurdle, hang-and-mantle, stair walk, ladder mount/dismount, rifle draw/sling.
- **Climbing a flat wall**: Climbing.fbx has fingers/toes pressed into the wall (~3–4 cm intersection in the first 0.4 s, then pinned 0.1 mm). Give climbable walls visible holds, or accept the touch.
- **Ladder**: climb up/down only, no mount/dismount transitions yet. Rung-to-wall clearance must be ≥ 0.26 m (toes reach 0.22 m past the rung axis).
- **worldScale is a guess for 3 of 4 props** (measured units are exact; real-world size is not knowable from a GLB). Bench 0.00578 and stairs 0.014 come from "seat = 0.45 m / rise = 0.175 m"; hedge 0.01 assumes a 1 m hedge; **fence = 3.5 m tall as exported → the resolver says "blocked"**. If it should be climbable, rescale it (a 1.0–2.4 m fence needs ×0.3–0.7).
- Gun: reload plays the existing Reloading clip with the gun still glued to the right hand (no magazine animation); recoil is a procedural kick; `Gunplay.fbx` is not used.
- Rig numbers assume the manifest's 1.74 m normalisation. Soles sit 5.9 mm below the root origin (the mesh's own offset): place the root at floor level.
