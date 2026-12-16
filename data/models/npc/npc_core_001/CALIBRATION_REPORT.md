# Calibration report (generated)

Every value below was measured from the model geometry. Items marked **CONFIRM** need a human decision.

## ak47  `ak47.glb`

- type: **weapon** (scale 0.174212 m per model unit, length 0.869 m)
- grip -> foregrip palm distance 0.3324 m (clip palm span 0.285 m): foregrip anchor lies on the handguard
- aim fit: bore pitch 0°, butt-to-shoulder 0.152 m, left palm needs 24.91 mm of IK
- back sling: tilt 50°, clearance 0.022 m, muzzle 1.567 m high
- **CONFIRM** the real length of the weapon (0.869 m was assumed)

## fence  `fence.glb`

- detected type: **obstacle** (confidence 0.6)
- worldScale 0.428571 m/unit — manually calibrated to the 1.50 m installed test-world height
- size 8.22 x 1.50 x 4.92 m (x,y,z)
- part_0 (Fance_4_fance_0): top 1.50 m, depth 0.051 m, length 2.430 m
- part_1 (Fance_3_fance_0): top 1.50 m, depth 0.051 m, length 2.430 m
- part_2 (Fance_2_fance_0): top 1.50 m, depth 0.051 m, length 2.430 m
- part_3 (Fance_1_fance_0, Fance_fance_0): top 1.50 m, depth 0.051 m, length 4.849 m
- your collision proxies (696 triangles) were found and ignored for measuring
- Fence height is aligned to the current test-world placement. Verify panel placement and the climb/mantle clearance in the browser lab.
- **CONFIRM**: 4 separate pieces detected: each is calibrated in calib.parts (obstacle = overall bounds)

## hedge  `hedge.glb`

- detected type: **obstacle** (confidence 0.6)
- worldScale 0.01 m/unit — weak guess - CONFIRM (measure the real hedge in your world) (hint 'hedge': a garden hedge is ~1.0 m tall -> 100.0 model units = 1.0 m)
- size 1.55 x 1.00 x 0.59 m (x,y,z)
- obstacle: top 1 m, depth 0.5938 m, length 1.5471 m, rounded top
- **CONFIRM**: obstacle height depends entirely on worldScale: measure one real-world dimension and set worldScale

## stair  `stair.glb`

- detected type: **stairs** (confidence 0.97)
- worldScale 0.014 m/unit — inferred from a real-world prior - CONFIRM (stair rise: 12.500 model units -> 0.175 m (ok for domestic/public stairs (0.15-0.19 m)))
- size 1.96 x 6.46 x 4.23 m (x,y,z)
- flight_0: 16 treads, rise 0.175 m, run 0.2275 m, width 0.8402 m, direction [0.00,1.00]
- flight_1: 16 treads, rise 0.175 m, run 0.2275 m, width 0.8402 m, direction [0.00,-1.00]

## wooden_bench  `wooden_bench.glb`

- detected type: **seat** (confidence 1)
- worldScale 0.00578031 m/unit — inferred from a real-world prior - CONFIRM (seat height: 77.850 model units -> 0.45 m (ok if the model is a normal bench/chair; confirm))
- size 1.73 x 1.10 x 1.05 m (x,y,z)
- seat surface 0.45 m, 2 slot(s), depth 0.54 m, sitter faces [0,-1]
- your collision proxies (2052 triangles) were found and ignored for measuring

