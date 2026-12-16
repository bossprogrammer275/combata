# What you must calibrate in EVERY model

The tool measures geometry exactly. Only the items in bold need a human. Run `node tools/calibrate-prop.mjs` then read the `needsHumanCheck` lines (or `CALIBRATION_REPORT.md`).

## 0. Every prop
1. **Real-world size (`worldScale`, metres per model unit).** Pick one dimension you know (seat height 0.45, stair rise 0.175, hedge 1.0, door 2.0) and set `--scale`. Everything else follows. Wrong scale is the #1 reason things don't connect.
2. **Floor = the lowest vertex.** Nothing (stringers, bases, shadow planes) may hang below the real ground, or every height is off by that amount (the stair had 1.6 units).
3. **Y up, one object per physical thing.** Separate pieces (fence panels) are measured separately (`calib.parts[]`); touching pieces are merged.
4. **Name it.** Names containing bench/seat/chair, stair/step, ladder, hedge/fence/wall/crate help detection. Collision proxies named `col_*` / `collision_proxies/*` are ignored when measuring (kept for your physics).
5. Keep the prop's *pivot* where you want the placement point; calibration stores everything relative to the model origin.

## 1. Seats (bench, chair, sofa, stool)
- Seat surface height (target 0.40–0.50 m), **sitter facing** (auto from the backrest; set `seat.facing` if there is none), seat depth ≥ 0.45 m (the pelvis sits 0.43 m behind the front edge, knees on the edge), slots: one per 0.6 m of width.
- Backrest within 0.1 m behind the pelvis position is fine; no armrests inside the sitter's thigh width (0.30 m each side of the slot).

## 2. Stairs
- Rise 0.14–0.20 m, run 0.22–0.34 m (the tool warns outside this), width ≥ 0.8 m, treads flat and horizontal, **one mesh face set per tread top** (the tool finds treads from up-facing faces).
- Flights are detected separately (U-shaped stairs = two flights) plus the landing as the last tread. Landing depth ≥ 0.9 m so the exit step has room.
- Handrails must stay ≥ 0.45 m from the lane centre (shoulders).

## 3. Ladders
- Rung spacing 0.25–0.30 m (the clip is built for 0.2465 m; it is stretched ≤ 14 %), rung radius ≤ 0.03 m, inner width 0.40–0.50 m.
- **Rung axis to wall ≥ 0.26 m** (toes go 0.22 m past the axis). Rails extend 0.9 m above the top rung for the exit.
- Ladder front must face the climber (`face` = direction from climber toward the ladder).

## 4. Obstacles (hedge, fence, wall, crate, car body…)
Heights drive the resolver (`npc-interaction/resolver.js`, edit `LIMITS` if you want different gameplay):

| top height | action | needs |
|---|---|---|
| ≤ 0.30 m | walk over | foot IK only |
| ≤ 0.65 m | step-up | any depth |
| ≤ 1.30 m and ≤ 1.2 m deep | vault | 1.6 m free landing run behind, 1.4 m take-off run before |
| 1.30 – 2.65 m | climb | **a wall face directly under a flat top lip, top deep ≥ 1.0 m** (the kneel-over-the-edge pose needs it) |
| > 2.65 m | blocked | use a ladder/stairs |

- Hedges (rounded tops) work as obstacles; the measured top is the highest point, hand plants use the profile in `topProfileAcrossDepth`.
- **Climbable walls need holds or accept finger/toe intersection** (see README).
- Mark long fences: each panel is its own part; a 5.7 m panel only needs one approach point.

## 5. Weapons (gun)
- **Real length in metres** (`--length`; AK-47 0.869). Everything scales from it.
- The tool finds barrel axis, up axis, pistol grip, handguard, sights, magazine. **Confirm** `foregripOnHandguard: true` and that the sling pose has `minClearanceM > 0.01` (see `docs/qa/gun_*`).
- Model should have its origin anywhere (it is re-framed), +Y/−Y/X orientation is detected from mass distribution (magazine hangs below).
- A different weapon needs its own hold clips if its grip-to-foregrip distance is not 0.285 m (the Mixamo rifle clips fix it); the left hand IK closes ≤ 5 cm, beyond that use another clip.

## 6. Missing animations (create procedurally here; replace when you have clips)
sit-down/stand-up, vault with hands, jump-grab mantle, stair walk, ladder mount/dismount, rifle draw/holster.


## Runtime asset links (no asset copies)

The interaction runtime reads props from their existing game locations. Do not copy or rename these files into the NPC folder.

| Live game asset | Calibration | Reference measurement |
|---|---|---|
| `data/models/assets/others/wooden_bench.glb` | `calibration/wooden_bench.calib.json` | seat surface 0.45 m; overall height 1.099 m |
| `data/models/assets/others/stair.glb` | `calibration/stair.calib.json` | 0.175 m rise, 0.2275 m run, 16 treads per flight |
| `data/models/assets/others/hedge.glb` | `calibration/hedge.calib.json` | 1.00 m reference height |
| `data/models/assets/others/fence_-_11mb.glb` | `calibration/fence.calib.json` | manually fitted to 1.50 m in the test world |
| `data/models/npc/npc_core_001/models/low-poly_axl-47.glb` | `calibration/ak47.calib.json` | 0.869 m reference length (assumed; confirm) |

The game stair placement uses a 6.462 m overall target height so its two flights retain the measured 0.175 m risers. Runtime interaction measurements are adjusted to the actual placed model scale, so scene-level scale changes remain aligned with the props.
