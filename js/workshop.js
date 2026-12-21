import { vehicleTools, drivingTools, lookSlots } from './workshop-tools.js';
import { clearFinish, previewLights } from './vehicle-finish.js';
import {cloneVehicle} from './fleet.js';
import { variation, caps, haircuts, patterns, shirts, trousers, tones } from './wardrobe.js';
import * as T from 'three';
import { loadCarModel } from './vehicles.js';
import { cloneNpcCoreModel, loadNpcCoreBase, loadNpcCoreClip } from './npc-system/core-assets.js';
import { paintCar, dress, preferences, saveStyle } from './appearance.js';

const byId = (id) => document.getElementById(id);
const clothes = [
  ['build', 'Body build', 'range'],
  ['skin', 'Skin tone', '#74412b'],
  ['hair', 'Hairstyle', haircuts],
  ['hairColour', 'Hair colour', '#211815'],
  ['hat', 'Headwear', caps],
  ['hatColour', 'Hat colour', '#20242b'],
  ['shades', 'Sunglasses', 'checkbox'],
];
const outfit = [
  ['style', 'Top', shirts],
  ['fabric', 'Pattern', patterns],
  ['shirt', 'Shirt colour', '#576884'],
  ['cut', 'Trousers', trousers],
  ['pants', 'Fabric colour', '#444954'],
  ['shoes', 'Shoes', '#604339'],
];
const finish = [
  ['paint', 'Body', '#285278'],
  ['rim', 'Alloy', '#b3ad9e'],
  ['finish', 'Finish', ['Factory', 'Gloss', 'Metallic', 'Satin']],
];
const swatches = ['#10151b', '#d8e1e6', '#8c261e', '#cf842b', '#214f45', '#285278', '#5c4066'];

export class Workshop {
  constructor(game) {
    this.game = game;
    this.canvas = byId('workshop-preview');
    this.ctx = this.canvas.getContext('2d');
    this.scene = new T.Scene();
    this.scene.background = new T.Color(0x272d31);
    const key = new T.DirectionalLight(0xffefda, 2.6);
    key.position.set(2, 4, 3);
    const rim = new T.DirectionalLight(0xd3eaff, 2);
    rim.position.set(-3, 2, -4);
    this.scene.add(key, rim, new T.HemisphereLight(0xffffff, 0xaba19a, 1.5));
    this.camera = new T.PerspectiveCamera(32, 1, 0.02, 50);
    byId('workshop-turn').oninput = () => this.render();
    byId('workshop-reset').onclick = () => {
      this.style = {};
      this.controls();
      this.render();
    };
    byId('workshop-apply').onclick = () => this.apply();
    byId('workshop-spawn').onclick = () => {
      if (this.apply()) this.spawn();
    };
    for (const target of ['player', 'npc']) byId('edit-' + target).onclick = () => this.choose(target);
  }

  release() {
    cancelAnimationFrame(this.frame);
    this.token = null;
    if (!this.model) return;
    this.model.removeFromParent();
    this.model.traverse((m) => {
      if (m.isSkinnedMesh) m.skeleton.dispose();
      if (!this.spawn && m.material) [].concat(m.material).forEach((mat) => mat.dispose());
    });
    if (this.spawn) { paintCar(this.model, this.target, {}); clearFinish(this.model); }
    this.model = null;
  }

  async choose(target, spawn = null) {
    this.release();
    this.target = target;
    this.spawn = spawn;
    this.style = preferences(target);
    const car=this.game.vehicles.driver;
    this.current=car?.kind===target && car.activeSeat?.role==='driver' ? car : null;
    if (this.current) this.style={...structuredClone(car.finishStyle),...car.lighting};
    this.signal=this.current?.signal || 'Off';
    this.test='Front';
    this.tab = spawn ? 'Finish' : 'body';
    this.applied=null;
    byId('vehicle-spawn-title').textContent=this.current?'VEHICLE CONTROLS':'GARAGE & WARDROBE';
    if (!spawn && this.style.cap && !this.style.hat) this.style.hat = 'Baseball';
    this.controls();
    const token = (this.token = {});
    document.querySelectorAll('[data-vehicle-kind], [data-person]').forEach((el) => {
      el.setAttribute('aria-pressed', String((el.dataset.vehicleKind || el.dataset.person) === target));
    });
    byId('workshop-turn').value = spawn ? 44 : 12;
    byId('workshop-spawn').hidden = !spawn || !!this.current;
    byId('workshop-apply').textContent = this.current ? 'APPLY TO VEHICLE' : spawn ? 'SAVE DESIGN' : 'SAVE OUTFIT';
    byId('workshop-status').textContent = 'Loading model…';
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    try {
      if (spawn) {
        const base = await loadCarModel(target);
        if (this.token !== token) return;
        this.model = cloneVehicle(base);
        this.model.visible = true;
        if (this.current) {
          paintCar(this.model,target,this.style);
          this.applied=JSON.stringify(this.style);
        }
        const joints=[...(this.current?.joints || [])];
        this.model.traverse(m=>{
          if (m.userData.joint && ['hood','boot'].includes(m.userData.joint.id)) {
            const ref=joints.find(j=>j.name===m.name && j.userData.joint?.angle===m.userData.joint.angle);
            if(ref) m.rotation.copy(ref.rotation);
          }
        });
      } else {
        const [source, clip] = await Promise.all([loadNpcCoreBase(), loadNpcCoreClip('idle')]);
        if (this.token !== token) return;
        this.model = cloneNpcCoreModel(source);
        const mixer = new T.AnimationMixer(this.model);
        mixer.clipAction(clip).play();
        mixer.update(0.87);
      }
      this.scene.add(this.model);
      this.render();
    } catch (error) {
      if (token === this.token) byId('workshop-status').textContent = 'Preview unavailable';
      console.error(error);
    }
  }

  controls() {
    const form = byId('workshop-controls');
    form.replaceChildren();
    if (this.spawn && vehicleTools(this,form)) return;
    if (!this.spawn) {
      const tabs = document.createElement('div');
      tabs.className = 'person-tabs';
      for (const [tab, name] of [
        ['body', 'PERSON'],
        ['outfit', 'CLOTHES'],
        ['shuffle', 'SHUFFLE'],
      ]) {
        const button = document.createElement('button');
        button.textContent = name;
        button.id = 'style-' + tab;
        button.setAttribute('aria-pressed', String(this.tab === tab));
        button.onclick = () => {
          if (tab === 'shuffle') this.style = variation(Math.floor(Math.random() * 1e6));
          else this.tab = tab;
          this.controls();
          this.render();
        };
        tabs.append(button);
      }
      form.append(tabs);
    }
    const surfaces = this.target === 'heli'
      ? [finish[0], ['rotor','Rotors','#10151b'], finish[2]]
      : finish;
    for (const [key, label, type] of this.spawn ? surfaces : this.tab === 'body' ? clothes : outfit) {
      const row = document.createElement('label');
      row.textContent = label;
      const input = document.createElement(Array.isArray(type) ? 'select' : 'input');
      input.id = 'style-' + key;
      if (Array.isArray(type)) {
        for (const name of type) input.add(new Option(name, name));
        input.value = this.style[key] || type[0];
      } else if (type === 'checkbox') {
        input.type = type;
        input.checked = !!this.style[key];
      } else if (type === 'range') {
        Object.assign(input, { type, min: -0.3, max: 1, step: 0.025, value: this.style[key] ?? 0 });
      } else {
        input.type = 'color';
        input.value = this.style[key] || type;
      }
      input.oninput = () => {
        this.style[key] = input.type === 'checkbox' ? input.checked : input.value;
        this.render();
      };
      row.append(input);
      form.append(row);
      if (input.type === 'color' && (this.spawn || key === 'skin')) {
        const palette = document.createElement('div');
        palette.className = 'paint-chips';
        for (const color of key === 'skin' ? tones : swatches) {
          const chip = document.createElement('button');
          chip.style.backgroundColor = color;
          chip.setAttribute('aria-label', label + ' ' + color);
          chip.onclick = () => {
            input.value = color;
            input.oninput();
          };
          palette.append(chip);
        }
        form.append(palette);
      }
    }
    if (this.spawn) drivingTools(this,form);
    if (this.target==='player') lookSlots(this,form);
  }

  message(text) { byId('workshop-status').textContent=text; }

  render() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      if (!this.model) return;
      if (this.spawn) {
        const signature=JSON.stringify(this.style);
        if (this.applied!==signature) {
          paintCar(this.model, this.target, this.style);
          this.applied=signature;
        }
        previewLights(this.model,this.style,this.test==='Brake',this.test==='Reverse',true,this.signal);
      }
      else dress({ model: this.model }, this.style);
      const turn = (+byId('workshop-turn').value * Math.PI) / 180;
      const portrait = !this.spawn && this.tab === 'body';
      const distance = portrait
        ? 1.55
        : this.spawn
          ? this.target==='bus'?18.6:this.target==='heli'?13:this.target==='bike'?3.5:this.target === 'bugatti'
            ? 6.25
            : 7.3
          : 3.38;
      const cy = portrait ? 1.355 : this.target==='bus'?1.86:this.target==='van'?1.18: this.target==='heli' ? 1.5 : this.spawn ? 0.76 : 0.87;
      this.camera.position.set(
        distance * Math.sin(turn),
        cy + (this.spawn ? 1.44 : 0.16),
        distance * Math.cos(turn),
      );
      this.camera.lookAt(0, cy, 0);
      const { renderer } = this.game,
        source = renderer.domElement;
      const w = Math.min(source.width, source.height * 1.6),
        h = w / 1.6;
      this.camera.aspect = source.width / source.height;
      this.camera.zoom = h / source.height;
      this.camera.updateProjectionMatrix();
      renderer.render(this.scene, this.camera);
      this.ctx.drawImage(
        source,
        (source.width - w) / 2,
        (source.height - h) / 2,
        w,
        h,
        0,
        0,
        this.canvas.width,
        this.canvas.height,
      );
      byId('workshop-status').textContent = this.spawn
        ? this.current ? 'Current vehicle · '+this.current.kind.toUpperCase() : 'Applies to this model'
        : this.target === 'npc'
          ? 'Civilians and opponents'
          : 'Your character';
    });
  }

  apply() {
    const g = this.game;
    if (this.target === 'player') this.style.cap = !!this.style.hat && this.style.hat !== 'None';
    if (!saveStyle(this.target, this.style)) {
      this.message('Could not save · check browser storage');
      return false;
    }
    if (this.spawn) {
      for (const v of g.vehicles.vehicles)
        if (v.kind === this.target && (!this.current || v===this.current)) {
          v.finishStyle=structuredClone(this.style);
          paintCar(v.fit.model, v.kind, this.style);
          const {beam='Off',beamTint,fog,cabin,mode='Road'}=this.style;
          v.lighting={beam,beamTint,fog,cabin};
          v.physicsProfile.mode=mode;
          v.physicsProfile.limit=this.style.limit;
        }
      g.vehicles._setInteriorLights(g.vehicles.interiorView);
    } else if (this.target === 'npc') {
      for (const n of g.civilians.list) dress(n.ch, { ...variation(n.ch.wardrobeId), ...this.style });
      for (const e of g.enemyMgr.enemies) dress(e.char, { ...variation(e.char.wardrobeId), ...this.style });
    } else {
      dress(g.player.char, this.style);
      Object.assign(g.profile.data.equipped, { cap: !!this.style.cap, glasses: !!this.style.shades });
      g.profile.save();
    }
    requestAnimationFrame(() => {
      if (this.token) byId('workshop-status').textContent = 'Saved on this device';
    });
    return true;
  }
}
