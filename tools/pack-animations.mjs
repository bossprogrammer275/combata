// Rebuild after replacing a take. Reuse the runtime FBX parser and preserve
// each optimized track's native float32 buffers, interpolation and duration.
import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { FBXLoader } from '../js/lib/FBXLoader.js';
import { decodeTracks } from '../js/npc-system/packed-tracks.js';
const dir = 'data/models/npc/npc_core_001/';
const manifest = JSON.parse(await readFile(dir + 'manifest.json'));
const loader = new FBXLoader(),
  meta = {},
  buffers = [],
  clips = {};
let offset = 0,
  total = 0;
function append(values) {
  const start = offset;
  offset += values.length;
  buffers.push(Buffer.from(values.buffer, values.byteOffset, values.byteLength));
  return [start, values.length];
}
for (const [key, { file }] of Object.entries(manifest.animations)) {
  if (key === 'idle') continue;
  const bytes = await readFile(file);
  total += bytes.length;
  const clip = loader
    .parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '')
    .animations[0].optimize();
  clips[key] = clip;
  meta[key] = {
    file,
    duration: clip.duration,
    tracks: clip.tracks.map((t) => [
      t.name,
      t.ValueTypeName,
      t.getInterpolation(),
      ...append(t.times),
      ...append(t.values),
    ]),
  };
}
const json = Buffer.from(JSON.stringify(meta));
const header = Buffer.alloc(4 + Math.ceil(json.length / 4) * 4, 32);
header.writeUInt32LE(header.length);
json.copy(header, 4);
const packed = gzipSync(Buffer.concat([header, ...buffers]), { level: 9 });
const decoded = decodeTracks(packed);
for (const [key, clip] of Object.entries(clips)) {
  const restored = decoded(key, meta[key].file);
  clip.tracks.forEach((track, i) => {
    const t = restored.tracks[i];
    if (
      track.name !== t.name ||
      t.getInterpolation() !== track.getInterpolation() ||
      ['times', 'values'].some(
        (k) => track[k].length !== t[k].length || track[k].some((n, j) => !Object.is(n, t[k][j])),
      )
    )
      throw Error(key + ' track mismatch ' + i);
  });
}
await writeFile(dir + 'tracks.bin', packed);
console.log('Verified', Object.keys(clips).length, 'clips.', total, 'source bytes to', packed.length);
