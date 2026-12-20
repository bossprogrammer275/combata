# Combata gameplay and fitting

Start the server with `npm start`. The existing test world loads its authored Bugatti. The other three cars load on demand. No new map is required.

| Control | Result |
| --- | --- |
| K | Open the garage and wardrobe. Rotate the preview with the slider. |
| 1–7 or scroll near a stopped car | Highlight an available seat. The labels use the occupant's left and right. |
| E | Sit immediately in the selected seat or exit a stopped vehicle. |
| Shift + E | Pick the front passenger seat directly. |
| V | Switch viewpoint, including the cockpit while seated. |
| W A S D and Space while driving | Throttle, brake, steer and handbrake. Passengers have no drive controls. |
| Q, right mouse, left mouse | Sling or draw the rifle, aim and fire. |
| R | Reload while standing still with the rifle drawn and aim released. |
| P, hold H | Punch or guard. |
| J | Spawn one practice opponent in open space when no hostile is alive. |
| Z or F | Tap once facing a climbable within 1.15 m. Thin fences take you over. On a surface at least 0.90 m deep with standing room you stop on top. Release and tap again for another climb. F also interacts with nearby loot. |

The workshop saves to the current browser. **Save finish** applies the finish to the selected car model, including existing copies. **Save & spawn** also requests a new car in a clear spot. Reset and save to restore the factory finish. Player and NPC changes have separate settings. NPC settings override the corresponding randomized values on civilians and practice opponents. Reset and save the NPC profile to restore individual variation.

## Adding assets

- Keep a canonical feet origin and the existing Mixamo bone names on characters. The wardrobe uses the supplied suit's texture atlas, bind coordinates and mesh names. Another atlas needs its own masks. The body slider affects the mesh, clothing and clearance, while movement keeps the gameplay capsule.
- Register new takes in the NPC manifest. Run `npm run pack:animations` whenever an FBX changes, including replacements under the same name. This regenerates the compressed track bank and checks every key against the imported clip. Missing entries fall back to FBX. The base idle model always loads separately.
- The rifle uses the calibration in `data/models/npc/npc_core_001/calibration/ak47.calib.json`. The grip point is already expressed in the calibrated axes. Keep the mesh transformation, palm sockets and first-person sight anchors in that frame.
- Register a new car's model and chassis tuning in `js/vehicles.js`. The supplied four cars use a fitted frame with +Y up, +Z forward and +X on the driver's left. Check the nose, tyre pivot and radius of each wheel, then measure pelvis position, sill and door edges in `js/vehicle-rig.js`. Confirm the steering column centre, radius and tilt. Check each row against the [footwell calibration guide](tools/new-car.md#seat-and-footwell-calibration). Imported reviewed seat anchors take priority over the estimates. A fused door uses a temporary clipped shell, so a new body shape needs visual seam checks. Rear access on the SUV uses the second-row door.
- Add a new paint material or texture mask to `js/appearance.js`. Keep tyres, window glass and interior surfaces separate from painted regions.

## Checks

Run `npm run test:npc`, `npm run test:test-world`, `npm run test:asset-calibration` and `npm run test:vehicles` for the headless checks. Run `node data/models/npc/npc_core_001/tests/weapon.test.mjs` for the real rifle and skeleton.

With the server running, `npm run test:gameplay` steps the actual game and Rapier in Chromium. `npm run test:fit` isolates the models, renders wardrobe and cockpit samples, checks seat separation and tests both steering limits. Use the Playwright browser or set `CHROMIUM` to the system browser executable. The optional `BASE` and `SHOTS` environment variables select the server and capture folder. Inspect the images for intersections as well as the numerical results. Palm targets measure contact points, not every fingertip. Software WebGL timings do not predict device frame rates.
