This folder holds NPC-side weapon models used by npc_core_001.

Keep the original AK model at:
  low-poly_axl-47.glb

Do not rename or duplicate it. The interaction runtime loads this exact file and uses:
  ../calibration/ak47.calib.json

World props are not stored here. They stay in their existing game locations:
  ../../assets/others/wooden_bench.glb
  ../../assets/others/stair.glb
  ../../assets/others/hedge.glb
  ../../assets/others/fence_-_11mb.glb

The interaction runtime links those original assets to their calibration files.
