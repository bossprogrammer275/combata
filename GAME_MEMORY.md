# Combata — Game Memory

## Current Development Direction

Combata is entering a controlled redevelopment. The current game build is not the quality baseline we want. Audit what is already present, identify broken or incomplete systems, and rebuild in small, verifiable stages.

Do not keep stacking patches onto a broken foundation. Do not rewrite working systems without first identifying a concrete defect. Every stage should have a clear scope, files involved, expected behaviour, and a way to test it in-game.

## Division of Work

### Claude Sonnet — specialist 3D asset work

Delegate asset-authoring tasks to Claude and handle them manually outside the repository/IDE workflow:

- Creating, editing and refining 3D models.
- Adding or correcting model detail and geometry.
- GLB/GLTF calibration: scale, orientation, pivots/origins, ground alignment and component placement.
- Rigging models and preparing skeletons.
- Authoring or correcting animation clips and other model-side work.
- Preparing clean, correctly named assets for runtime integration.

Do not try to reproduce specialist model-editing work in gameplay code. Ask Claude to return the edited asset files and a concise handoff describing the changes.

### ChatGPT — repository and runtime engineering

Work directly in the codebase and IDE-oriented workflow:

- Inspect the existing implementation and trace bugs to their source.
- Design and implement gameplay/runtime systems.
- Integrate Claude-prepared models, rigs and animation clips into the game.
- Build and maintain character controllers, animation state logic, NPC systems, interactions and supporting architecture.
- Run code checks, test the result, and fix integration problems.
- Keep changes focused, modular and testable.

For animation work, Claude handles model-side rigging and clip authoring; ChatGPT handles runtime loading, state selection, transitions, blending and integration with gameplay code.

## Asset Handoff Requirements

Whenever Claude supplies or edits an asset, record:

- Exact asset path and format.
- Units and final dimensions.
- Forward/up axes, orientation correction and pivot/origin.
- Ground-contact assumptions.
- Skeleton and important bone names.
- Exact animation clip names and what each clip represents.
- Any collision meshes, helper nodes or sidecar files.
- Any runtime assumptions or known limitations.

Runtime code must use the documented asset contract. Do not guess clip names, bone names, scale or orientation. Handle missing optional clips gracefully and report required missing assets clearly.

## Redevelopment Priorities

1. **Audit the current build.** Inspect the existing code and assets, reproduce visible or functional failures, and maintain a concrete issue list. Separate broken behaviour from unfinished features.
2. **Player character foundation.** Review the player model, rig, movement/controller integration, ground contact, facing direction, camera relationship and animation state flow. Establish reliable idle and locomotion transitions before adding more states.
3. **NPC foundation.** Review NPC models and rigs, spawning/lifecycle, animation integration, movement, navigation, collision and basic behaviour. Make NPCs use the same documented asset and animation contracts where appropriate.
4. **Interactions and supporting gameplay systems.** Add these only after the player/NPC foundation is stable and testable.
5. **Iterate.** Test each subsystem in the actual game, fix regressions, and only then move to the next dependency.

The immediate development focus is the player character animation/controller foundation and the overall NPC system. Do not start by adding unrelated features.

## Existing Technical Conventions

Preserve the established project conventions unless an audit demonstrates a specific reason to change them:

- Three.js rendering with PBR materials.
- Rapier 3D (WASM) for character/world physics.
- three-mesh-bvh for accelerated mesh queries.
- World units are metres (1 world unit = 1 metre).
- General world axes: +Y up, +X east/right, and -Z north/forward.
- Vehicle-local axes are a separate asset convention documented in the main README; do not apply vehicle axes blindly to player or world assets.

The main README remains the reference for the existing world, vehicle and GLB pipeline details.
