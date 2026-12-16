# npc_core_001 interaction system

The interaction system is integrated with the game's existing NPC runtime.

- Live adapter: `js/npc-system/interaction-runtime.js`
- Existing NPC instance: `js/npc-system/npc-instance.js`
- Live civilian activities: `js/civilians.js`
- Interaction algorithms: `data/models/npc/npc_core_001/npc-interaction/`
- Calibration files: `data/models/npc/npc_core_001/calibration/`

## Asset locations

World props remain in their original `data/models/assets/others/` locations. They are linked by URL and are not copied into this NPC folder. The rifle is loaded from the existing `data/models/npc/npc_core_001/models/low-poly_axl-47.glb`; its calibration is `calibration/ak47.calib.json`.

The runtime compares each placed model's world scale with its calibration scale and adjusts the interaction measurements to match. Change the original model's scene `targetH` or its calibration when manually calibrating it; do not resize only the rendered mesh.

## Available plans

- Sit and stand on calibrated seats, using the planted-foot transition.
- Procedural stair gait from measured tread positions.
- Ladder up/down and obstacle step-up, vault, climb or blocked resolution.
- Visual rifle sling/equip/unequip through `NpcInstance.toggleWeapon()`. This is an animation/attachment feature, not a gameplay firing system.

The first live civilian seat interaction loads its required clips lazily. Other interaction clips load only when their plan type is requested.
