# Optimizing Combata for a 4 GB computer

Choose **Pause → Settings → Graphics quality → 4 GB · 30 FPS target**. This preset is selected at first launch when the browser reports 4 GB. Existing saves keep their choice. If the browser hides its memory hint you can select it manually. A graphics change reloads the game.

Aim for **33.3 ms per frame** on the slowest supported device. Pause → Settings reports the last 120 gameplay frames, including the 95th percentile frame time and drawing buffer size. A 30 FPS average can hide frequent stutters. Check the 95th percentile as well as the average while driving through a busy block.

## How quality scales

| Preset | Pixel ceiling | Ordinary maps | Dense color / other | Character | Distant vehicles | Max shadow map |
|---|---:|---:|---:|---:|---:|---:|
| Ultra Low | 0.52 MP | 256 | 192 / 128 | 512 | 12 m | Off |
| Low | 1.05 MP | 512 | 320 / 256 | 768 | 18 m | Off |
| 4 GB target | 1.44 MP | 768 | 448 / 320 | 1024 | 24 m | 1024² |
| Medium | 1.60 MP | 768 | 512 / 384 | 1024 | 32 m | 1024² |
| High | 2.56 MP | 1024 | 768 / 512 | 1536 | 50 m | 2048² |
| Ultra | 3.69 MP | 2048 | 2048 / 1024 | 2048 | 80 m | 4096² |

- All presets aim to keep frames within 33.3 ms. Faster machines can run above 30 FPS. The 4 GB preset starts at up to 1600 × 900 on a 16∶9 display. It scales down to 60% per axis under sustained load and recovers in smaller steps. The interface stays at CSS resolution.
- Medium and above refresh the sun shadow map up to 30 times a second. The 4 GB preset uses a smaller near field at up to 15 updates per second. Ultra reuses the scene depth for half-resolution ambient occlusion. A separate normal render would redraw all visible geometry.
- With repeated slow frames, High and Ultra switch refractive glass to tinted alpha glass. Ultra pauses ambient occlusion, bloom and SMAA and releases the large render targets. Shadows shrink to the near field. Further overload pauses shadows. Each stage can recover after eight seconds of headroom. With a known software renderer, the 4 GB preset starts with shadows paused so Chromium can skip compiling a second set of shaders during gameplay. The pause panel shows the current fallback and flags known software renderers. If you see the software warning in Chrome, check hardware acceleration under Settings → System and the WebGL status in `chrome://gpu`.
- Texture numbers are longest edges in pixels. A glTF or GLB with at least 16 images gets a separate budget for base color, including text, decals and alpha cutouts. At 4 GB or below, character maps stop at 1024 px, dense color at 512 px, other dense maps at 384 px and concurrent image jobs at two. Constrained High uses 1.92 MP and 1024² shadows. Ultra requires a supported GPU and memory configuration.
- Caps apply to gameplay bitmap decoding. Original downloads still count and the browser can temporarily decode a full image. A failed bitmap decode retries with the browser image loader, which can keep the original size. The shared character rig waits for its texture requests. Editing tools keep full resolution.
- The vehicle distances are approximate. The runtime adds the vehicle half-length, extends the distance for zoom and keeps a 15% gap between thresholds. The driver and the vehicle being entered keep full detail. A worker prepares reduced indices for distant rigid parts, preserving UVs and reinserting disconnected pieces that would vanish. High and Ultra lock open borders. Parts switch together after preparation. Worker or WASM failure leaves the original geometry in place.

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

6. **Test the final path.** Copy the reviewed candidate to its final asset path. Regenerate collision data for changed geometry and review calibration if transforms or node paths changed. For example, substitute the actual path below. Commit the sidecar with its model. For a vehicle, also follow [the vehicle guide](tools/new-car.md) and check seats, wheels and opening panels before adding it to a map. The service worker caches vehicle URLs across launches. Use a versioned directory for a changed vehicle and its buffers and textures, or increment the vehicle cache version in `service-worker.js` when reusing the same URLs. Test both a fresh launch and a return visit.

```sh
node tools/process-glbs.js data/models/assets/your_model.glb
npm run test:asset-calibration
npm run test:vehicles
```

## Preparing a much larger world

Keep the world as a placement list of small reusable assets. **One giant GLB loads as one unit**, even when it spans multiple grid cells. Split it at street or district boundaries so a single origin never owns the entire map. Keep destination signs, collision and entrances with their visible block. Ground, authored roads, kits and other non-placement systems have separate loading paths. The placement streamer alone cannot bound them.

For an inspected, rigid building with many small opaque parts, set `"batchStatic": true` on its placement alongside `"building": true`. The Ilorin Innovation Hub uses this in both maps. The runtime combines compatible details per placement after collision registration. Doors, animated pieces, transparent surfaces, non-static roles and large meshes stay separate. Keep this switch off for buildings whose parts move or change visibility at runtime. Compare both views, inspect doors, signs and collision, and check draw counts before enabling it elsewhere.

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

The loader indexes placements by X/Z, checks nearby cells and unloads distant residents. It always includes the occupied cell and normally measures from cell centres. If the cell half-diagonal exceeds the initial radius, the query measures distance to the placement bounds instead, so a building across a cell boundary can load before you cross it. Leave room between load and unload radii to avoid constant reloading. At 30 m/s, two seconds of load latency already consumes 60 m of travel. Check bridges, corners, flight, fast travel and high-speed approaches for late collisions. Use smaller cells or fewer unique assets in especially dense districts.

Run `node tools/audit-world-assets.mjs your-world` before launch. Inspect the five cells with the most placements and most unique models. The command exits nonzero for missing required assets. In the console, `window.__game.world.getStreamingStats()` shows resident cells and placements. Travel A → B → A twice and compare the renderer counts in `window.__graphics.rendererInfo.memory`. Monitor Chrome Task Manager too. An increasing high-water mark alone does not prove a leak. Check whether repeated visits settle.

## Reproducing the fleet stress test

Use Node 22 or 24, install dependencies and run `npm start`. Keep both versions of Three installed. The game uses the r160 add-ons compatible with its bundled renderer, and the worker imports the newer standalone mesh simplifier. In another terminal run the following commands. Set CHROMIUM to the executable on the test machine or install Playwright's Chromium.

```sh
node --test tools/*.test.mjs
CHROMIUM=/usr/bin/chromium SHOTS=artifacts/gameplay/graphics node tools/verify-graphics.mjs
npm run test:test-world
npm run test:gameplay
CHROMIUM=/usr/bin/chromium GB=4 FRAMES=120 npm run test:memory -- balanced low
CHROMIUM=/usr/bin/chromium GB=4 SCENE=your-world.json npm run test:memory -- balanced
```

The graphics check uses simulated device hints and frame intervals to exercise all six profiles. It checks texture references, building batches, WebGL errors and recovery. It can save close-up images of the Bugatti and Innovation Hub in the SHOTS directory. Use it to catch regressions, never to measure hardware FPS.

The memory test starts a fresh browser per preset, pauses simulation, spawns missing vehicle kinds, renders each vehicle, then waits for the distance worker to settle before measuring the group. It counts all passes, including shadow updates. The timed output averages draw calls and triangles over the sampled frames. It reports the effective preset. FRAMES optionally measures the group view with adaptive rendering after ten warm-up frames. This isolates rendering. Repeat in live gameplay to include physics, AI and streaming. GB only overrides the browser hint. Use GB=0 for the actual hint, and SOFTWARE=1 to explicitly force SwiftShader for automated smoke tests.

### Ultra rendering check

In the 480 × 300 starting view on the test map, an Ultra frame refreshing its shadows dropped from **921 to 274 draw calls** and **877,463 to 389,070 submitted triangles**. Both frames included ambient occlusion, bloom, SMAA and the 4096² sun shadow map. The earlier build submitted 816 shadow draws, including a duplicate pass. The current build combines small building details, culls offscreen rigs and reuses depth. With simulated sustained overload the same view reached 35 calls, then returned to 274 after simulated recovery. These are scene submission counts from SwiftShader with the Ultra gate enabled for testing.

### Fleet measurements

Headless Chromium 156, SwiftShader, 960 × 600, 4 GB memory hint, test.json. The group view includes the Bugatti, Scania bus, van, motorcycle and helicopter. Each column shows one run. The original build is 1e94c57 and the previous optimization is 83d02a6.

| Metric | Original Low | Earlier Low | Earlier 4 GB | Current 4 GB |
|---|---:|---:|---:|---:|
| Unique scene image pixels as RGBA, MiB | 533 | 71 | 112 | 126 |
| JS heap after forced collection, MiB | 42 | 34 | 35 | 35 |
| Buffer backing stores, MiB | 104 | 91 | 90 | 91 |
| Browser process group PSS after collection, MiB | 2361 | 1140 | 1222 | 1124 |
| Sampled peak process group PSS, MiB | 2417 | 1217 | 1331 | 1404 |
| Group view draw calls | 1509 | 779 | 779 | 589 |
| Group view triangles | 2,000,705 | 785,746 | 782,787 | 595,868 |

The current run started with one vehicle at 29 MiB of JS heap and 796 MiB process group PSS. Higher-resolution color maps increased estimated image memory by 14 MiB in the group view. Sampled peak PSS rose by 73 MiB from the earlier 4 GB run. The earlier triangle snapshots could catch the worker partway through simplification. The new measurement waits for it to finish.

**The 30 FPS target remains unverified on physical 4 GB hardware.** In the software-rendered fleet view the current build averaged 3.3 FPS over 40 timed frames with a 283 ms median and 550 ms 95th percentile. The earlier build recorded 3.0 FPS, 300 ms median and 733 ms 95th percentile. Both reached 576 × 360 with shadows paused. These short CPU-only runs vary substantially. During development an intermediate build that switched shadow shaders mid-run recorded just 1.8 FPS. Measure on a physical integrated GPU before setting minimum specifications.

PSS apportions shared memory across Linux processes and includes the browser and GPU process. It differs from Chrome's per-tab readout. The rows overlap and must not be added. Image estimates exclude mipmaps, render targets and shader uniforms. Samples vary with garbage collection, shader compilation and background worker timing.

### City A

A repeated visit to city-a.json returned to 52 of 294 placements, 17 cached model sources, 7,742 world colliders and 106 renderer textures. The road pack, sidewalk and modular bridge files are absent in this checkout. The audit still flags all three so a fallback cannot be mistaken for a complete import. The game uses authored road and sidewalk ribbons plus flyover decks and guardrails when the kits are unavailable. The road test probes visible tyre-contact geometry for all 21 routes, including the overlapping access road and both elevated spans. Two optional vegetation calibration files also returned 404. The default test map passed its inventory check. Run the audit again after importing a new map.

## References

[Three.js texture memory](https://threejs.org/manual/#textures) · [Three.js resource disposal](https://threejs.org/manual/#how-to-dispose-of-objects) · [InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html) · [MDN WebGL performance practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices) · [Chrome memory profiling](https://developer.chrome.com/docs/devtools/memory-problems) · [Device memory hints](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/deviceMemory)
