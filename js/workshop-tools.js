import { beams, drawDesign, signals } from './vehicle-finish.js';
import { togglePanel } from './fleet.js';
import { preferences, saveStyle } from './appearance.js';

function node(parent, tag, props={}) {
  const el=Object.assign(document.createElement(tag),props);
  parent.append(el);
  return el;
}
function button(parent, text, onclick) {
  return node(parent,'button',{type:'button',textContent:text,onclick});
}
function field(form,label,key,props,change) {
  const row=node(form,'label',{textContent:label});
  const options=Array.isArray(props);
  const el=node(row, options?'select':'input',{id:'style-'+key});
  if (options) for (const name of props) el.add(new Option(name,name));
  else Object.assign(el,props);
  el.oninput=()=>change(el.type==='checkbox'?el.checked:el.value);
  return el;
}

export function lookSlots(w,form) {
  const actions=node(form,'div',{className:'tool-row'});
  const select=node(actions,'select');
  select.setAttribute('aria-label','Personal looks');
  for (const n of [1,2,3,4]) select.add(new Option('Look '+n,n));
  select.value=w.slot || 1;
  select.onchange=()=>w.slot=select.value;
  const key=()=>'look-'+select.value;
  button(actions,'Store',()=>{
    w.message(saveStyle(key(),{outfit:w.style})?'Stored look '+select.value:'Device storage full');
  });
  button(actions,'Load',()=>{
    const style=preferences(key()).outfit;
    if (!style) return w.message('Empty look slot');
    w.style=style;
    w.controls();
    w.render();
  });
}

function designTools(w,form) {
  const style=w.style;
  const layers=style.layers ??= [];
  const canvas=node(form,'canvas',{id:'design-pad',width:1024,height:342});
  canvas.setAttribute('aria-label','Draw artwork here');
  const edit=w.brush ??= {color:'#ffffff',width:14,size:160,font:'sans-serif',angle:0,text:''};
  let stroke=null,redo=[];
  function refresh() { drawDesign(canvas,layers); w.render(); }
  function point(e) {
    const b=canvas.getBoundingClientRect();
    return [Math.round((e.clientX-b.left)*canvas.width/b.width), Math.round((e.clientY-b.top)*canvas.height/b.height)];
  }
  canvas.onpointerdown=e=>{
    if (e.button!==0 || stroke) return;
    canvas.setPointerCapture(e.pointerId);
    const [x,y]=point(e);
    redo=[];
    if (edit.text.trim()) {
      layers.push({...edit,x,y});
      edit.text=text.value='';
    } else {
      stroke={color:edit.color,width:edit.width,points:[[x,y],[x+.1,y]]};
      layers.push(stroke);
    }
    refresh();
  };
  canvas.onpointermove=e=>{
    if (!stroke || !canvas.hasPointerCapture(e.pointerId)) return;
    const p=point(e), last=stroke.points.at(-1);
    if (Math.hypot(p[0]-last[0],p[1]-last[1])<2) return;
    stroke.points.push(p);
    drawDesign(canvas,layers);
  };
  canvas.onlostpointercapture=()=>{ stroke=null; refresh(); };
  drawDesign(canvas,layers);
  const actions=node(form,'div',{className:'tool-row'});
  button(actions,'Undo',()=>{if (layers.length) redo.push([layers.pop()]); refresh();});
  button(actions,'Redo',()=>{if (redo.length) layers.push(...redo.pop()); refresh();});
  button(actions,'Clear',()=>{if (layers.length) redo.push(layers.splice(0)); refresh();});
  const text=field(form,'Text','lettering',{type:'text',placeholder:'Type, then tap canvas',value:edit.text,maxLength:48},v=>edit.text=v);
  field(form,'Ink','ink',{type:'color',value:edit.color},v=>edit.color=v);
  const range=(label,key,obj,min,max,step,initial,update)=>field(form,label,key,
    {type:'range',min,max,step,value:obj[key]??initial},v=>{obj[key]=Number(v);update?.();});
  range('Brush','width',edit,2,80,1,14);
  field(form,'Typeface','font',['sans-serif','serif','monospace','cursive'],v=>edit.font=v).value=edit.font;
  range('Type size','size',edit,32,300,2,160);
  range('Text angle','angle',edit,-90,90,1,0);
  field(form,'Side','bank',['Both','Left','Right'],v=>{
    style.bank=v;
    document.getElementById('workshop-turn').value=v==='Right'?-90:90;
    w.render();
  }).value=style.bank||'Both';
  const span={bus:6,van:2.6,bike:.7,bugatti:1.6,heli:2}[w.target];
  range('Scale','zoom',style,.2,2.3,.02,1,()=>w.render());
  range('Front / back','slide',style,-span,span,.01,0,()=>w.render());
  range('Height','lift',style,-.8,.8,.01,0,()=>w.render());
}

function lampTools(w,form) {
  const style=w.style;
  const setting=(label,key,props,defaultValue)=>{
    const el=field(form,label,key,props,v=>{style[key]=v;w.render();});
    if (el.type==='checkbox') el.checked=!!style[key];
    else el.value=style[key]||defaultValue;
  };
  setting('Headlights · H','beam',beams,'Off');
  setting('Light colour','beamTint',{type:'color'},'#fff5df');
  if (['bus','van'].includes(w.target)) setting('Fog lamps','fog',{type:'checkbox'});
  if (w.target!=='bike') setting('Cabin lights','cabin',{type:'checkbox'});
  const car=w.current;
  field(form,'Signals · , . /','signal',signals,v=>{
    w.signal=v;
    if (car) { car.signal=v; car.flash=0; }
    w.render();
  }).value=w.signal;
  node(form,'small',{textContent:'Lamp test · brake and reverse work automatically'});
  const actions=node(form,'div',{className:'tool-row'});
  for (const test of ['Front','Brake','Reverse']) {
    button(actions,test,()=>{
      w.test=test;
      document.getElementById('workshop-turn').value=test==='Front'?10:170;
      w.render();
    });
  }
}

export function vehicleTools(w, form) {
  const nav=node(form,'div',{className:'person-tabs'});
  const names=['Finish','Design'];
  if (w.target!=='heli') names.push('Lights');
  for (const tab of names) {
    const item=button(nav,tab,()=>{
      w.tab=tab;
      w.test='Front';
      document.getElementById('workshop-turn').value=tab==='Design'?(w.style.bank==='Right'?-90:90):tab==='Lights'?10:44;
      w.controls();
      w.render();
    });
    item.setAttribute('aria-pressed',String(w.tab===tab));
  }
  if (w.tab==='Design') { designTools(w,form); return true; }
  if (w.tab==='Lights') { lampTools(w,form); return true; }
  return false;
}

export function drivingTools(w, form) {
  if (w.target==='heli') return;
  field(form,'Throttle','mode',['Road','Comfort','Sport'],v=>{w.style.mode=v;}).value=w.style.mode||'Road';
  const limits=['Factory','30','50','80','100','120','160','200','250'].filter(n=>
    n==='Factory' || Number(n)<({bus:100,bike:185,van:140,bugatti:350})[w.target]);
  field(form,'Limit · km/h','limit',limits,v=>{w.style.limit=v;}).value=w.style.limit||'Factory';
  if (w.target==='bike') return;
  const actions=node(form,'div',{className:'tool-row'});
  for (const [id,key] of [['hood','I'],['boot','L']]) {
    const label=w.target==='bus'?(id==='hood'?'Engine':'Luggage'):id==='hood'?'Hood':'Boot';
    button(actions,label+' · '+key,()=>{
      if (!w.model) return;
      if (w.current && !togglePanel(w.current,id)) return w.message('Stop the vehicle first');
      const joints=[];
      w.model.traverse(m=>{if(m.userData.joint) joints.push(m);});
      if (!togglePanel({joints,speed:0},id)) return w.message('Panel unavailable');
      document.getElementById('workshop-turn').value=w.target==='bus'&&id==='boot'?-90:
        (w.target==='van')===(id==='hood')?40:145;
      w.render();
    });
  }
}
