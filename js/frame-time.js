// Keep gameplay updates short enough for contact and camera sampling. A slow
// render can cover several updates, but a suspended tab must not replay minutes.
export function advancePlaying(game, elapsed) {
  const driving = !!game.vehicles?.driver && !game.overview && !game.drone;
  if (driving) {
    const system = game.vehicles;
    system.frameSeconds = (system.frameSeconds || 0) + elapsed;
    system.frameCount = (system.frameCount || 0) + 1;
    if (system.frameSeconds >= 0.5) {
      system.renderFps = system.frameCount / system.frameSeconds;
      system.frameSeconds = system.frameCount = 0;
    }
  }
  const duration = Math.min(elapsed, driving ? 0.2 : 0.05);
  const steps = Math.max(1, Math.ceil(duration / 0.05));
  for (let i = 0; i < steps && game.state === 'playing'; i++) {
    game.tickPlaying(duration / steps, i === steps - 1);
  }
}
