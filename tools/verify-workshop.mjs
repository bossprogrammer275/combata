import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

export async function checkWorkshop(page,dir,capture) {
  const press=key=>page.keyboard.press(key);
  const tab=name=>page.locator('#workshop-controls').getByRole('button',{name,exact:true}).click();
  const ready=()=>page.waitForFunction(()=>window.__game.workshop?.model);
  const preview=async name=>{
    const data=await page.evaluate(async ()=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return document.querySelector('#workshop-preview').toDataURL('image/jpeg',.95).split(',')[1];
    });
    await writeFile(dir+'/'+name+'.jpg',Buffer.from(data,'base64'));
    console.log('Preview',name);
    return data;
  };
  const rotate=angle=>page.locator('#workshop-turn').evaluate((el,a)=>{
    el.value=a;
    el.dispatchEvent(new Event('input'));
  },angle);
  await page.setViewportSize({width:1320,height:940});
  await press('k');
  await ready();
  for (const kind of ['bus','bugatti','van','bike']) {
    await page.locator('[data-vehicle-kind="'+kind+'"]').click();
    await ready();
    await page.locator('#style-paint').evaluate(el=>{el.value='#164771';el.dispatchEvent(new Event('input'));});
    await page.locator('#style-mode').selectOption('Comfort');
    await tab('Design');
    const before=await preview(kind+'-plain');
    await page.locator('#style-lettering').pressSequentially('SKY 07');
    const pad=page.locator('#design-pad');
    await pad.scrollIntoViewIfNeeded();
    const b=await pad.boundingBox();
    const move=(x,y)=>page.mouse.move(b.x+b.width*x,b.y+b.height*y);
    await move(.5,.42);
    await page.mouse.click(b.x+b.width*.5,b.y+b.height*.42);
    await page.locator('#style-ink').evaluate(el=>{el.value='#ffc335';el.dispatchEvent(new Event('input'));});
    await move(.12,.80);
    await page.mouse.down();
    await move(.7,.80);
    await move(.87,.55);
    await page.mouse.up();
    await tab('Undo');
    await tab('Redo');
    assert.notEqual(before,await preview(kind+'-ink'));
    if(kind==='bus')await page.screenshot({path:dir+'/canvas.jpg'});
    await tab('Lights');
    await page.locator('#style-beam').selectOption('High');
    await page.locator('#style-signal').selectOption('Hazards');
    await preview(kind+'-lights');
    await tab('Brake');
    const stop=await preview(kind+'-brake');
    await tab('Reverse');
    assert.notEqual(stop,await preview(kind+'-reverse'));
    await page.locator('#workshop-apply').click();
    const style=await page.evaluate(k=>JSON.parse(localStorage['combata.workshop.1'])[k],kind);
    assert.equal(style.layers[0].text,'SKY 07');
    assert.equal(style.layers.length,2);
    assert.equal(style.beam,'High');
    assert.equal(style.mode,'Comfort');
    if(kind!=='bike') {
      await tab('Finish');
      for (const name of kind==='bus'?['Engine · I','Luggage · L']:['Hood · I','Boot · L']) {
        await tab(name);
        await preview(kind+'-'+name.split(' ')[0]);
      }
    }
  }
  await page.locator('#edit-player').click();
  await ready();
  await page.locator('#style-build').press('End');
  await tab('Store');
  await page.locator('#workshop-reset').click();
  await tab('Load');
  assert.equal(await page.locator('#style-build').inputValue(),'1');
  await page.locator('#workshop-apply').click();
  await page.screenshot({path:dir+'/character.jpg'});
  await press('Escape');
  assert.ok(await page.evaluate(async()=>{
    window.car=await v.spawn({kind:'bus',x:-57,z:34,ry:Math.PI});
    step(20);
    p.pos.copy(car.root.localToWorld(car.interactionAnchors.entry.clone()));
    return car.wheels.length===6 && car.physicsProfile.mode==='Comfort' && v.enter(car,p);
  }));
  await press('i');await press('l');
  assert.ok(await page.evaluate(()=>['hood','boot'].every(id=>car.joints.some(m=>m.name===id&&Math.abs(m.rotation[m.userData.joint.axis])>1))));
  await press('k');await ready();
  await tab('Lights');
  await page.screenshot({path:dir+'/in-car.jpg'});
  await press('Escape');
  await press('i');await press('l');
  await press('h');await press('h');await press(',');
  assert.ok(await page.evaluate(()=>{
    step(3);
    return car.signal==='Left' && car.lighting.beam==='Low' && car.headlamps.every(l=>l.visible);
  }));
  await press('/');await press('.');
  assert.equal(await page.evaluate(()=>car.signal),'Right');
  await page.evaluate(()=>step(8));
  await capture('coach');
}
