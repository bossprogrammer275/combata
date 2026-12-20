import { AnimationClip, QuaternionKeyframeTrack, VectorKeyframeTrack, NumberKeyframeTrack } from 'three';
import { gunzipSync } from '../lib/fflate.module.js';
const types = {
  quaternion: QuaternionKeyframeTrack,
  vector: VectorKeyframeTrack,
  number: NumberKeyframeTrack,
};
export function decodeTracks(bytes) {
  const raw = gunzipSync(bytes);
  const offset = new DataView(raw.buffer, raw.byteOffset).getUint32(0, true);
  const table = JSON.parse(new TextDecoder().decode(raw.subarray(4, offset)));
  const floats = (i, count) => new Float32Array(raw.buffer, raw.byteOffset + offset + i * 4, count);
  return (key, file) => {
    const clip = table[key];
    if (clip?.file !== file) return null;
    return new AnimationClip(
      key,
      clip.duration,
      clip.tracks.map(
        ([name, type, mode, t, nt, v, nv]) => new types[type](name, floats(t, nt), floats(v, nv), mode),
      ),
    );
  };
}

let bank;
export async function packedClip(root, key, file) {
  bank ??= fetch(root + 'tracks.bin')
    .then(async (response) => {
      if (!response.ok) throw Error(response.status);
      return decodeTracks(new Uint8Array(await response.arrayBuffer()));
    })
    .catch((error) => {
      console.warn('Using source FBX takes', error);
      return () => null;
    });
  return (await bank)(key, file);
}
