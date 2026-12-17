import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import assert from 'node:assert/strict';
const exe = ['1217','1208'].map(v=>`${homedir()}/.cache/ms-playwright/chromium_headless_shell-${v}/chrome-headless-shell-linux64/chrome-headless-shell`).find(existsSync);
const browser = await chromium.launch({executablePath:process.env.CHROME || exe,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
const page = await browser.newPage({viewport:{width:1360,height:900}});
const errors=[]; page.on('pageerror',e=>errors.push(String(e)));
await page.goto((new URL('../index.html',import.meta.url).href + '?legacyFixture'));
await page.waitForFunction(()=>window.taijitree?.layers.some(l=>l.type==='extra_point'));
for (const [key,type] of [['extraHeatmap','extra_heatmap'],['extraTile','extra_tile'],['extraAbsoluteBar','extra_absolute_bar'],['extraPoint','extra_point'],['extraLine','extra_line'],['extraBoxplot','extra_boxplot']]) {
 await page.evaluate(type=>{const a=window.taijitree;const l=a.layers.find(l=>l.type===type)??a.addLayer(type,{value:'host'});a.selectLayer(l.id);},type);
 const groups=page.locator(`#grp-${key} .param-group`);
 assert.deepEqual(await groups.evaluateAll(es=>es.map(e=>e.dataset.group)),['data','mapping','style','scale','track','advanced']);
 assert.deepEqual(await groups.evaluateAll(es=>es.map(e=>e.open)),[true,true,false,false,false,false]);
 // Only the line (gaps, closing) and the raw-value boxplot (whisker length) have advanced settings; elsewhere the group is not drawn.
 assert.equal(await page.locator(`#grp-${key} .param-group[data-group="advanced"]`).isVisible(),['extra_line','extra_boxplot'].includes(type));
 assert.ok(await page.locator(`#${key}-data`).isVisible());
 assert.equal(await page.locator(`#${key}-keys`).isVisible(),await page.evaluate(()=>window.taijitree.layers.find(l=>l.id===window.taijitree.activeLayer).params.data!=null));
}
const select=async(type)=>page.evaluate(type=>{const a=window.taijitree;a.selectLayer(a.layers.find(l=>l.type===type).id);},type);
await select('extra_heatmap');
await page.locator('#extraHeatmap-columns').click();
await page.locator('#extraHeatmap-columns-pop [data-act="clear"]').click();
assert.equal(await page.locator('#extraHeatmap-format').inputValue(),'wide');
assert.ok(await page.locator('#extraHeatmap-columns').isVisible());
assert.match(await page.locator('#extraHeatmap-columns').textContent(),/None selected/);
await page.locator('#extraHeatmap-columns-pop input[type="search"]').fill('dS');
await page.locator('#extraHeatmap-columns-pop [role="option"][data-value="dS"]').click();
await page.locator('#extraHeatmap-columns-pop input[type="search"]').fill('dN');
await page.locator('#extraHeatmap-columns-pop [role="option"][data-value="dN"]').click();
await page.keyboard.press('Escape');
assert.deepEqual(await page.evaluate(()=>window.taijitree.layers.find(l=>l.type==='extra_heatmap').params.columns),['dS','dN']);
assert.match(await page.locator('#extraHeatmap-columns').textContent(),/2 selected · dS, dN/);
await page.selectOption('#extraHeatmap-format','long');
assert.equal(await page.locator('#extraHeatmap-format').inputValue(),'long');
assert.ok(await page.locator('#extraHeatmap-variable').isVisible());
await page.selectOption('#extraHeatmap-format','wide');
await select('extra_point');
await page.selectOption('#extraPoint-colorField-mode','fixed');
assert.ok(!await page.locator('#extraPoint-colorField').isVisible());
assert.equal(await page.evaluate(()=>window.taijitree.layers.find(l=>l.type==='extra_point').params.colorField),null);
await page.selectOption('#extraPoint-colorField-mode','field');
assert.ok(await page.locator('#extraPoint-colorField').isVisible());
await page.selectOption('#extraPoint-colorField','host');
await page.selectOption('#extraPoint-sizeMode','fixed');
assert.equal(await page.evaluate(()=>window.taijitree.layers.find(l=>l.type==='extra_point').params.sizeField),null);
await page.selectOption('#extraPoint-sizeMode','field');
assert.ok(await page.locator('#extraPoint-sizeField').isVisible());
// Source changes must clear stale field mappings, preserving exact field names.
await page.evaluate(() => {
 const a=window.taijitree, t=a.tree;
 const labels=Array.from({length:t.n},(_,i)=>t.labelText.slice(t.labelOff[i],t.labelOff[i+1]));
 a.extraData.set('form-test',{id:'form-test',name:'form-test.csv',table:{nrow:t.n,columns:[
  {name:'Sample ID',type:'chr',values:labels},
  {name:'Value (µ)',type:'num',values:labels.map((_,i)=>i===1?null:i)},
  {name:'Group / A',type:'chr',values:labels.map((_,i)=>i%2?'a':'b')} ]}});
 a.emitChange();
});
await page.selectOption('#extraPoint-data','form-test');
const params=()=>page.evaluate(()=>window.taijitree.layers.find(l=>l.type==='extra_point').params);
assert.equal((await params()).value,null);
assert.equal((await params()).colorField,null);
assert.equal((await params()).sizeField,null);
await page.selectOption('#extraPoint-value','Value (µ)');
await page.selectOption('#extraPoint-colorField','Group / A');
await page.selectOption('#extraPoint-sizeField','Value (µ)');
await page.locator('#grp-extraPoint details[data-group="scale"] summary').click();
await page.selectOption('#extraPoint-limits-mode','manual');
await page.fill('#extraPoint-limits-lo','0');
await page.fill('#extraPoint-limits-hi','200');
await page.locator('#extraPoint-limits-hi').press('Tab');
assert.deepEqual((await params()).limits,[0,200]);
await page.check('#extraPoint-axis');
await page.selectOption('#extraPoint-limits-mode','auto');
assert.equal((await params()).limits,null);
const saved=await page.evaluate(()=>window.taijitree.exportConfig());
await page.evaluate(cfg=>window.taijitree.importConfig(cfg),saved);
assert.deepEqual((await params()).gui_sizeField,'field');
assert.equal((await params()).value,'Value (µ)');
await page.locator('[data-lang="zh-CN"]').first().click();
await select('extra_point');
assert.equal(await page.locator('#grp-extraPoint details[data-group="mapping"] > summary').textContent(),'数据映射');
await page.setViewportSize({width:720,height:900});
assert.ok(await page.locator('#extraPoint-data').isVisible());
await page.setViewportSize({width:1360,height:900});
await page.locator('[data-lang="en"]').first().click();
const head=page.locator('#gh-layers'); if(await head.getAttribute('aria-expanded')!=='true')await head.click();
const before=await page.evaluate(()=>window.taijitree.layers.map(l=>l.id));
const tracksBefore=await page.evaluate(()=>Object.fromEntries(window.taijitree.layers.filter(l=>l.type.startsWith('extra_')).map(l=>[l.id,window.taijitree.built.get(l.id)?.track])));
const id=before.at(-1);const li=page.locator(`#layerList li[data-id="${id}"]`);

const down=li.locator('button').filter({has:page.locator('use[href="#i-chevron"]')}).last();await down.click();
assert.equal(await page.evaluate(()=>window.taijitree.layers.at(-2).id),id);
const up=li.locator('button').filter({has:page.locator('use[href="#i-chevron"]')}).first();await up.click();
assert.deepEqual(await page.evaluate(()=>window.taijitree.layers.map(l=>l.id)),before);
assert.deepEqual(await page.evaluate(()=>Object.fromEntries(window.taijitree.layers.filter(l=>l.type.startsWith('extra_')).map(l=>[l.id,window.taijitree.built.get(l.id)?.track]))),tracksBefore);
assert.ok(await up.isDisabled());
assert.ok(await down.isEnabled());
// Hidden layers still move in the visible list; the tree stays fixed.
await li.locator('button[aria-pressed]').click();
await down.click(); await up.click();
assert.equal(await page.evaluate(id=>window.taijitree.layers.find(l=>l.id===id).visible,id),false);
await li.locator('button[aria-pressed]').click();
const bottom=before[1];
const bottomRow=page.locator(`#layerList li[data-id="${bottom}"]`);
const bottomArrows=bottomRow.locator('button').filter({has:page.locator('use[href="#i-chevron"]')});
assert.ok(await bottomArrows.last().isDisabled());
await bottomArrows.first().click();await bottomArrows.last().click();
assert.deepEqual(await page.evaluate(()=>window.taijitree.layers.map(l=>l.id)),before);
await li.locator('button').last().click();
assert.ok(!await page.locator(`#layerList li[data-id="${id}"]`).count());
await bottomArrows.first().click();await bottomArrows.last().click();
const ordered=await page.evaluate(()=>window.taijitree.exportConfig());
await page.evaluate(cfg=>window.taijitree.importConfig(cfg),ordered);
assert.deepEqual(await page.evaluate(()=>window.taijitree.layers.map(l=>l.id)),before.filter(x=>x!==id));
assert.deepEqual(errors,[]);
console.log('Six forms, empty selection, search, ordered selection, format, explicit mapping modes and real reorder buttons passed.');
} finally { await browser.close(); }
