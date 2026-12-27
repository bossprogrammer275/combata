// Read-only inventory. Report optional kit entries separately from sources
// used by each world. With no arguments, inspect every saved world.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORLD_KIT_ASSET_DEFINITIONS } from '../js/world-kit.js';
import { WORLD_BRIDGE_KIT_URL } from '../js/world-bridge-kit.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const models = new Map();
const streaming = [];
function register(url, world) {
  const path = normalize(decodeURI(url));
  if (!models.has(path)) models.set(path, { path, worlds: [], missing: [] });
  const entry = models.get(path);
  if (world && !entry.worlds.includes(world)) entry.worlds.push(world);
  return entry;
}
for (const def of Object.values(WORLD_KIT_ASSET_DEFINITIONS)) register(def.path).id = def.id;
const selected = process.argv.slice(2);
const worlds = selected.length ? selected : readdirSync(join(root, 'data/worlds')).filter(f => f.endsWith('.json'));
for (const file of worlds) {
  if (!/^[\w-]+(?:\.json)?$/.test(file)) throw Error('Expected a world name or filename');
  const name = file.replace(/\.json$/, '');
  const scene = JSON.parse(readFileSync(join(root, 'data/worlds', name + '.json'), 'utf8'));
  const size = Math.min(256, Math.max(48, Number(scene.streaming?.chunkSize) || 96));
  const cells = new Map();
  for (const item of scene.glbAssets || []) {
    if (!item.url) continue;
    register(item.url, name);
    const key = Math.floor((Number(item.x) || 0) / size) + ',' + Math.floor((Number(item.z) || 0) / size);
    if (!cells.has(key)) cells.set(key, { cell: key, placements: 0, urls: new Set() });
    const cell = cells.get(key);
    cell.placements++;
    cell.urls.add(item.url);
  }
  const density = [...cells.values()].map(({ cell, placements, urls }) =>
    ({ cell, placements, uniqueModels: urls.size }));
  streaming.push({
    name, enabled: scene.streaming?.enabled !== false, chunkSize: size, totalCells: cells.size,
    placements: scene.glbAssets?.length || 0,
    mostPlacements: density.sort((a,b) => b.placements - a.placements).slice(0,5),
    mostModels: density.sort((a,b) => b.uniqueModels - a.uniqueModels).slice(0,5),
  });
  const roads = scene.roads || [];
  if (roads.some(r => !r.surface || /^(road-pack|asphalt)$/i.test(r.surface)) || scene.roadModules?.length)
    register('./data/models/assets/roads/road_pack/scene.gltf', name);
  if (roads.some(r => r.sidewalk && /^road-pack$/i.test(r.surface)) || scene.sidewalkModules?.length)
    register('./data/models/assets/roads/sidewalks/scene.gltf', name);
  if (scene.bridgeAssemblies?.length) register(WORLD_BRIDGE_KIT_URL, name);
}

for (const entry of models.values()) {
  const { path, missing } = entry;
  if (!existsSync(join(root, path))) missing.push(path);
  else if (path.endsWith('.gltf')) {
    const gltf = JSON.parse(readFileSync(join(root, path), 'utf8'));
    for (const { uri } of [...(gltf.images || []), ...(gltf.buffers || [])]) {
      if (!uri || /^(data:|https?:)/.test(uri)) continue;
      const dep = join(dirname(path), decodeURIComponent(uri));
      if (!existsSync(join(root, dep))) missing.push(dep);
    }
  }
}
const entries = [...models.values()];
const missing = entries.filter(m => m.missing.length);
const required = missing.filter(m => m.worlds.length);
const registered = entries.filter(m => m.id);
console.log(JSON.stringify({
  streaming,
  registered: registered.length,
  missingFromRegistryPaths: registered.filter(m => m.missing.includes(m.path)).length,
  missingRequiredByWorlds: required.length,
  entries,
}, null, 2));
if (required.length) process.exitCode = 1;
