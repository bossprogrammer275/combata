# Combata gameplay and fitting

Start the server with `npm start`. The existing test world loads its authored Bugatti. The Iveco Daily, Scania Touring 2026, motorcycle and Little Bird load from the garage on demand.

| Control | Result |
| --- | --- |
| K | Open the garage and wardrobe. Choose Scania Touring and Save & Spawn for the new coach. K in the driver seat opens the current vehicle controls. |
| Number keys or scroll near a stopped car | Highlight an available seat. The labels use the occupant's left and right. |
| E | Sit immediately in the selected seat or exit a stopped vehicle. |
| Shift + E | Pick the front passenger seat directly. |
| V | Switch viewpoint. In the cockpit, acceleration leaves your seat position, viewing angle and field of view unchanged. |
| W A S D and Space while driving | Throttle, brake, steer and handbrake. Passengers have no drive controls. |
| Q, right mouse, left mouse | Sling or draw the rifle, aim and fire. |
| R | Reload while standing still with the rifle drawn and aim released. |
| P, hold H | Punch or guard. |
| J | Spawn one practice opponent in open space when no hostile is alive. |
| Space, Z or F | Tap once facing a climbable within 1.15 m. Thin fences take you over. On a surface at least 0.90 m deep with standing room you stop on top. Release and tap again for another climb. F also interacts with nearby loot. |
| E next to the bench | Sit down. Press E again to stand. |
| W or ↑ / S or ↓ on stairs and ladders | Approach the bottom facing the steps or rungs. Hold W or ↑ to climb, S or ↓ to descend. Release to pause. Reverse direction at any point. You turn on the stairs and stay facing the ladder. |
| T near a stopped bus | Board the aisle. Use WASD and mouse to explore. Scroll to select a nearby free seat and press E to sit. There are 63 passenger seats. T stands up from a seat or exits from the aisle. |
| N near a stopped bus | Invite a free civilian within 22 m of the door. They reserve a seat, walk aboard, sit and leave at a stop after 30 seconds. |
| I or L beside or in a stopped vehicle | Toggle the hood or boot. The Iveco uses the front hood and rear cargo doors. The rear-engine Chiron uses the rear covers and front luggage lid. On the Scania, I opens the rear engine hatch and L raises the luggage bays. |
| H while driving | Cycle headlights through off, low and high beam. |
| Comma, period or slash while driving | Toggle left, right or hazard indicators. Brake lights and reverse lights respond automatically. |
| Shift or C in the Little Bird | Climb or descend. W and S fly forward and backward. A and D turn. Land and slow down before exiting. |

The ladder is on the yellow rails at (52, 54.21) in the test world. Approach the staircase at (78.42, 65.81). The bench is near (21.6, 29.3). Coordinates are X and Z in metres. Tap J on open ground for a practice fight, then close the distance and press P to strike.

The Little Bird has a pilot seat and one passenger seat. Use **K** to customize the fuselage, main and tail rotor color, and body finish. The pilot’s right hand follows the cyclic as you steer and the left follows the collective as you climb or descend. The passenger rests both hands on their thighs. The gauge displays height above ground in metres and horizontal speed in km/h. Wait for the skids to touch down and slow before pressing **E**. The rotors coast to a stop after exit.

With Rapier active, the cabin, skids, boom, tail and spinning rotor sweep for obstacles. Hard impacts damage the aircraft and can push loose props. The main rotor uses a solid disc at speed. Open cargo doors and lids use boxes attached to their hinges. These shapes approximate the visible parts.

### Garage and wardrobe

- **Finish** changes paint and wheels. Road vehicles have Comfort, Road and Sport throttle response and an optional speed limiter in km/h. These are gameplay estimates.
- **Design** lets you draw or enter text and tap the canvas to place it once. Use Undo, Redo, the side selector, scale and position controls to fit the artwork to the painted area.
- **Lights** previews the lamps, signals and beam tint. Fog lamps are available on the Iveco and Scania.
- **My Character** has four personal looks. Store saves the current choices to a slot. Load previews the slot. Save Outfit applies it to your character.

The workshop saves to the current browser. **Save Design** updates existing copies of the selected model. **Apply to Vehicle** updates the current vehicle and the saved default for future spawns. **Save & spawn** also requests a new car in a clear spot. Reset and save to restore the factory finish. Player and NPC changes have separate settings. NPC settings override the corresponding randomized values on civilians and practice opponents. Reset and save the NPC profile to restore individual variation.

## Adding assets

- Keep a canonical feet origin and the existing Mixamo bone names on characters. The wardrobe uses the supplied suit's texture atlas, bind coordinates and mesh names. Another atlas needs its own masks. The body slider affects the mesh, clothing and clearance, while movement keeps the gameplay capsule.
- Register new takes in the NPC manifest. Run `npm run pack:animations` whenever an FBX changes, including replacements under the same name. This regenerates the compressed track bank and checks every key against the imported clip. Missing entries fall back to FBX. The base idle model always loads separately.
- The rifle uses the calibration in `data/models/npc/npc_core_001/calibration/ak47.calib.json`. The grip point is already expressed in the calibrated axes. Keep the mesh transformation, palm sockets and first-person sight anchors in that frame.
- Register a vehicle in `js/fleet.js` and configure the fitted scale, yaw, chassis, wheel positions, seat directions and control pivots. Use +Y up, +Z forward and +X on the driver's left. The Chiron uses the original loader in `js/vehicles.js`. Test each seat against the [footwell calibration guide](tools/new-car.md#seat-and-footwell-calibration). A rear-facing seat needs its footwell behind the hip anchor. Review actual mesh groups before enabling a hood, luggage lid, steering control or rotor. The pivots reuse the supplied model geometry.
- To give a rigid GLB prop or test obstacle a movable box collider, add a positive `mass` in kilograms to its world placement. The test scene uses 32 kg for the plastic stack, 115 kg for the climbable crate and 1,450 kg for the concrete barrier. These are gameplay estimates. Boxes can slide and fall but stay upright. Leave mass unset for fixed structures and detailed walkable geometry. Damage reduces vehicle acceleration and is tracked on the struck prop. There is no mesh deformation.
- Register additional bench and staircase placements with their calibrated approach and seat locations in `js/prop-actions.js`. Broad surfaces require a clear standing footprint. Thin obstacles require a safe landing on the far side.
- Add a new paint material or texture mask to `js/appearance.js`. Keep tyres, window glass and interior surfaces separate from painted regions.

## Hand and clothing calibration

The wrist and finger poses in `js/control-grips.js` are specific to the current vehicles and `npc_core_001`. Measure the wrist in millimetres in the rotating pivot's frame. Record an XYZW wrist quaternion and a thumb rotation vector in radians. For each finger from index to pinky, record three absolute angles in degrees from hand-local +Y toward +Z. Seat a driver with the production mesh and test both steering limits. The Scania uses a separate steering wheel pivot. The helicopter has separate cyclic and collective pivots. Passengers use thigh targets.

For the rifle, `grips` in `ak47.calib.json` stores weapon-local wrist orientations and parent-relative finger rotations. The two palm anchors remain in metres. Check the pose during recoil and steep aim before accepting a new fit. The skin coverage mask in `js/wardrobe.js` follows the supplied long sleeves, collar and trousers. Re-measure it when replacing that suit or changing sleeve lengths.

## World asset inventory

Run `node tools/audit-world-assets.mjs test` to check the current test scene, or omit the name for all authored worlds. The JSON inventory distinguishes catalogue entries from files directly used by a saved scene. It checks placed models, bridge assemblies and external glTF textures and buffers. The command exits with status 1 when a selected world references a missing source or dependency. Procedural assets loaded by code still need a browser smoke test.

## Driving checks

The gauge shows road speed, gear and the average rendered FPS over the last sampling window. The simulation runs tyre and suspension calculations at 120 Hz. Driving can catch up to 200 ms per rendered frame. A longer stall drops excess time so resuming a background tab does not launch the car across the map.

Run `npm run test:vehicles` to compare the four road vehicles on a flat test surface with a full throttle launch lasting five seconds followed by one second of steering. The `DRIVE_FPS` lines report speed, distance, time to 100 km/h if reached, and heading change for simulated 5, 10, 15, 30, 60 and 120 FPS. With the server running, `npm run test:driving` sends the W key in Chromium, compares three seconds on the service road at simulated 10 and 60 FPS and saves cockpit, chase and HUD views. These tests check simulation timing. Measure actual rendering performance on the target hardware.

## Checks

Run `npm run test:npc`, `npm run test:test-world`, `npm run test:asset-calibration` and `npm run test:vehicles` for the headless checks. Run `node data/models/npc/npc_core_001/tests/weapon.test.mjs` for the real rifle and skeleton.

With the server running, `npm run test:contacts` checks open and closed van doors, pedal lights and flying into a thin wall. `npm run test:workshop` exercises the design canvas, lighting, panel controls, saved coach and personal looks. `npm run test:flight` checks the workshop, spawning, flight controls, grip, landing and rotor shutdown. `npm run test:gameplay` steps the actual game and Rapier in Chromium. `npm run test:interactions` covers the bench, ladder, stairs, bus, panels, collisions, motorcycle and flight. It checks the walk up to the stairs and ladder, a 30-frame pause, a reversal, the middle landing on both flights and the heading and ground contact at each exit. `npm run test:fit` isolates the models, renders wardrobe and cockpit samples, checks seat separation and tests both steering limits. It also measures forearm-to-palm angles and verifies that the camera keeps the same view relative to the vehicle at different speeds. Use the Playwright browser or set `CHROMIUM` to the system browser executable. The optional `BASE` and `SHOTS` environment variables select the server and capture folder. Inspect the images for intersections as well as the numerical results. The fit test also checks intersections between the skinned hand triangles and the moving control surfaces across three body builds. It measures the nearest point on each digit, with limits of 2 mm for vehicles and 5 mm for the rifle. These samples cannot rule out clipping throughout a continuous animation. Software WebGL timings do not predict device frame rates.
