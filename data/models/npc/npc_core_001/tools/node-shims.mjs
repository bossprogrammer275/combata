// Minimal DOM shims so three.js FBX/GLTF loaders run headless in Node (analysis + tests only; the browser needs none of this).
import * as THREE from 'three';
globalThis.self = globalThis; globalThis.window = globalThis;
class FakeImg { constructor(){this.width=1;this.height=1;} addEventListener(t,f){this['_'+t]=f;} removeEventListener(){} set src(v){ setTimeout(()=>this._load&&this._load({}),0);} }
globalThis.document = { createElementNS: () => new FakeImg() };
const warn = console.warn; console.warn = (...a)=>{ if(String(a[0]).includes('skinning weights')) return; warn(...a); };
const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
import fs from 'fs';
export { THREE };
const ab = f => { const b=fs.readFileSync(f); return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength); };
export const loadFBX = f => new FBXLoader().parse(ab(f),'');
export const loadGLB = f => new Promise((res,rej)=>new GLTFLoader().parse(ab(f),'',res,rej));
