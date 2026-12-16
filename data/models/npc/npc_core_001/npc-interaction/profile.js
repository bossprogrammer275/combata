// Clip roles for npc_core_001 (ids match manifest.json). Armed/unarmed lookups used by the weapon system and the controller.
export const CLIP_FILES = {
  idle:'Idle', walk:'Walking', walk_aim:'Walking (1)', run:'Running', rifle_run:'Rifle Run', sprint:'Sprint',
  crouch_idle:'Crouching Idle', crouch_walk:'Crouched Walking', crouch_walk_aim:'Crouch Walking',
  rifle_aim_idle:'Rifle Aiming Idle', crouch_aim_idle:'Idle Crouching Aiming', reload_idle:'Reloading', gunplay:'Gunplay',
  jump_idle:'Jumping', hard_landing:'Hard Landing', obstacle_climb:'Climbing', ladder_climb_up:'Climbing Ladder',
  sit_idle:'Sitting Idle', knocked_down:'Knocked Down', stand_up_ground:'Standing Up',
};
/** What plays for each locomotion state, with and without a rifle in hand. */
export const LOCO = {
  unarmed: { idle:'idle', walk:'walk', run:'run', sprint:'sprint', crouch_idle:'crouch_idle', crouch_walk:'crouch_walk' },
  armed:   { idle:'rifle_aim_idle', walk:'walk_aim', run:'rifle_run', sprint:'rifle_run', crouch_idle:'crouch_aim_idle', crouch_walk:'crouch_walk_aim', reload:'reload_idle' },
};
export const smoothstep = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
