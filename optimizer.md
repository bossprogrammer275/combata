# Optimizing Combata for a 4 GB computer

Choose **Pause → Settings → Graphics quality → 4 GB · 30 FPS target**. This preset is selected at first launch when the browser reports 4 GB. Existing saves keep their choice. If the browser hides its memory hint you can select it manually. A graphics change reloads the game.

Aim for **33.3 ms per frame** on the slowest supported device. Pause → Settings reports the last 120 gameplay frames, including the 95th percentile frame time and drawing buffer size. A 30 FPS average can hide frequent stutters. Check the 95th percentile as well as the average while driving through a busy block.

## How quality scales

| Preset | Pixel ceiling | Longest edge of ordinary / dense model textures | Character edge | Distant vehicles | Shadows |
|---|---:|---:|---:|---:|---|
| Ultra Low | 0.52 MP | 256 / 128 px | 512 px | 12 m | Off |
| Low | 1.05 MP | 512 / 256 px | 768 px | 18 m | Off |
| 4 GB target | 1.44 MP | 768 / 320 px | 1024 px | 24 m | 1024² near field, up to 15 updates/s |
| Medium | 1.60 MP | 768 / 384 px | 1024 px | 32 m | 1024² |
| High | 2.56 MP | 1024 / 512 px | 1536 px | 50 m | 2048² |
| Ultra | 3.69 MP | 2048 / 1024 px | 2048 px | 80 m | 4096² |

- These are ceilings. At 4 GB or below, character maps stop at 1024 px, dense maps at 384 px and concurrent image loads at two. Constrained High uses 1.92 MP and 1024² shadows. Ultra requires a supported GPU and memory configuration.
- The 4 GB preset starts at up to 1600 × 900 on a 16∶9 display. It backs off under sustained load, down to 60% per axis, and recovers in smaller steps. It can pause shadows under load. UI stays at CSS resolution. The target allows faster rendering when there is headroom.
- A GLB or glTF declaring at least 16 images uses the dense cap. Large windshields and windows use cheaper alpha glass through Medium and on memory-limited devices. High and Ultra retain refraction on capable hardware.
- Caps apply to the gameplay bitmap path in Chrome. The runtime keeps the original downloads and can temporarily decode a full image before resizing it. Source optimization still matters. Unsupported bitmap resize paths retain original images. Editing tools keep full resolution.
- A worker prepares simplified triangle indices for eligible rigid vehicle parts. It shares vertex attributes across levels. The current vehicle keeps full detail, and a 15% distance gap prevents rapid switching. Worker or WASM failure keeps original geometry. New scenery needs its own authoring pass.

## Importing a model

1. **Save an editable master outside the runtime directory.** Export a copy as GLB or glTF. Keep metre units, applied transforms, pivots, UVs, collision and interaction names, wheel centres, door hinges, bones and skin weights. Preserve licensing and attribution. See [asset registration](asset-registration.md) and [the world kit](README.md).
2. **Measure decoded images.** One uncompressed 2048² RGBA map needs 16 MiB before mipmaps, about 21.3 MiB with a full chain. Ten such maps cost about 213 MiB on the GPU alone. Estimate with width × height × 4 × 4/3. A JPEG or WebP may save transfer bytes while decoding to the same dimensions.
3. **Spend pixels where they show.** Start with 256–512 px props, 512–1024 px building tiles and 1024 px close-up details. Tile large walls, atlas small props that share a material and combine compatible occlusion, roughness and metalness channels. Avoid 2K textures for a single button. Keep alpha for hair and foliage, color maps in sRGB and normals and masks in linear space.
4. **Cut geometry costs in the source.** Remove invisible interiors on sealed buildings, duplicate faces and unused materials. Combine rigid parts that share a material within a block. Keep independently animated pieces separate. Make a simplified distant shell for landmarks. Preserve openings, silhouette and UV seams. For many repeated objects, reuse one URL and prefer instancing by cell when adding a new renderer. An authored LOD file requires explicit runtime selection.
5. **Inspect and resize a copy.** The following optional example uses the glTF Transform CLI from the project root. Inspect both files and compare materials, node paths and bounds before promoting a copy. Avoid lossy re-encoding of masks and normals. Use plain glTF/GLB unless all relevant loaders have the corresponding decoder configured.

```sh
npx --yes @gltf-transform/cli@4 inspect source.glb
npx --yes @gltf-transform/cli@4 resize source.glb candidate.glb --width 1024 --height 1024
npx --yes @gltf-transform/cli@4 inspect candidate.glb
```

6. **Test the final path.** Copy the reviewed candidate to its final asset path. Regenerate collision data for changed geometry and review calibration if transforms or node paths changed. For example, substitute the actual path below. Commit the sidecar with its model. For a vehicle, also follow [the vehicle guide](tools/new-car.md) and check seats, wheels and opening panels before adding it to a map.

```sh
node tools/process-glbs.js data/models/assets/your_model.glb
npm run test:asset-calibration
npm run test:vehicles
```

## Preparing a much larger world

Keep the world as a placement list of small reusable assets. **One giant GLB loads as one unit**, even when it spans multiple grid cells. Split it at street or district boundaries so a single origin never owns the entire map. Keep destination signs, collision and entrances with their visible block. Ground, authored roads, kits and other non-placement systems have separate loading paths. The placement streamer alone cannot bound them.

Start with these settings in the new world JSON and tune them against driving speed and measured network latency. Leave the curated test map unchanged.

```json
{
  "streaming": {
    "enabled": true,
    "chunkSize": 96,
    "initialRadius": 96,
    "loadRadius": 144,
    "unloadRadius": 224,
    "updateInterval": 0.4,
    "loadMoveThreshold": 6,
    "assetConcurrency": 1
  }
}
```

The loader indexes placements by X/Z, checks nearby cells and unloads distant residents. It measures radius from cell centres and always includes the occupied cell. Leave room between load and unload radii to avoid constant reloading. At 30 m/s, two seconds of load latency already consumes 60 m of travel. Check bridges, corners, flight, fast travel and high-speed approaches for late collisions. Use smaller cells or fewer unique assets in especially dense districts.

Run `node tools/audit-world-assets.mjs your-world` before launch. Inspect the five cells with the most placements and most unique models. The command exits nonzero for missing required assets. In the console, `window.__game.world.getStreamingStats()` shows resident cells and placements. Travel A → B → A twice and compare the renderer counts in `window.__graphics.rendererInfo.memory`. Monitor Chrome Task Manager too. An increasing high-water mark alone does not prove a leak. Check whether repeated visits settle.

## Reproducing the fleet stress test

Use Node 22 or 24, install dependencies and run `npm start`. Keep both versions of Three installed. The game uses the r160 add-ons compatible with its bundled renderer, and the worker imports the newer standalone mesh simplifier. In another terminal run the following commands. Set CHROMIUM to the executable on the test machine or install Playwright's Chromium.

```sh
node --test tools/performance.test.mjs
npm run test:test-world
npm run test:gameplay
CHROMIUM=/usr/bin/chromium GB=4 FRAMES=120 npm run test:memory -- balanced low
CHROMIUM=/usr/bin/chromium GB=4 SCENE=your-world.json npm run test:memory -- balanced
```

The test starts a fresh browser per preset, pauses simulation, spawns any missing vehicle kinds and renders each before measuring the group. It reports the effective preset. FRAMES optionally measures the group view with adaptive rendering after ten warm-up frames. This isolates rendering. Repeat in live gameplay to include physics, AI and streaming. GB only overrides the browser hint. Use GB=0 for the actual hint, and SOFTWARE=1 to explicitly force SwiftShader for automated smoke tests.

### Reference run

Headless Chromium 156, SwiftShader, 960 × 600, 4 GB hint, test.json, all five registered vehicles. The original checkout was 1e94c57. Results vary by hardware. Each column shows a single run.

| Metric | Original Low | Optimized Low | 4 GB preset |
|---|---:|---:|---:|
| Unique scene image pixels as RGBA, MiB | 533 | 71 | 112 |
| JS heap after forced collection, MiB | 42 | 34 | 35 |
| Buffer backing stores, MiB | 104 | 91 | 90 |
| Browser process group PSS after collection, MiB | 2361 | 1140 | 1222 |
| Sampled peak process group PSS, MiB | 2417 | 1217 | 1331 |
| Group view draw calls | 1509 | 779 | 779 |
| Group view triangles | 2,000,705 | 785,746 | 782,787 |

**The 30 FPS target remains unverified on physical 4 GB hardware.** The 4 GB preset averaged 3.0 FPS over 40 timed frames in this software-rendered fleet view, with a 300 ms median and 733 ms 95th percentile. It reached the 576 × 360 resolution floor and paused shadows. This CPU-only graphics path is useful for comparing resource use. Run on a real integrated GPU before setting minimum specifications.

PSS apportions shared memory across Linux processes and includes the browser and GPU process. It differs from Chrome's per-tab readout. The rows overlap and must not be added. Image estimates exclude mipmaps, render targets and shader uniforms. Samples vary with garbage collection, shader compilation and background worker timing.

The larger city-a.json test returned to 52 of 294 placements, 17 cached model sources, 7,725 world colliders and 106 renderer textures on repeated visits. Its road pack, sidewalk and modular bridge files are absent in this checkout. Two optional vegetation calibration files also returned 404. The default test map passed its inventory check. Run the audit again after importing a new map.

## References

[Three.js texture memory](https://threejs.org/manual/#textures) · [Three.js resource disposal](https://threejs.org/manual/#how-to-dispose-of-objects) · [InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html) · [MDN WebGL performance practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices) · [Chrome memory profiling](https://developer.chrome.com/docs/devtools/memory-problems) · [Device memory hints](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/deviceMemory)
