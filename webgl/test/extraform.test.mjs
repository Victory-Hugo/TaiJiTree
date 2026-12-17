import test from 'node:test';
import assert from 'node:assert/strict';
import { extraFormat, formatPatch, sourcePatch, EXTRA_GROUPS, PIE_GROUPS, pieFieldGroup } from '../src/extraform.js';
import { swatchCss } from '../src/selectmenu.js';
import { PALETTES } from '../src/palettes.js';
const cols = [{name: 'Sample ID', kind:'cat'}, {name:'Value (µ)',kind:'num'}, {name:'Group',kind:'cat'}];
test('empty wide selection keeps intent through JSON restoration', () => {
  for (const type of ['extra_heatmap','extra_tile']) {
    const p = formatPatch(type, {}, 'wide', cols);
    assert.equal(extraFormat(type, JSON.parse(JSON.stringify(p))), 'wide');
    assert.deepEqual(p.columns, []);
  }
});
test('long mode avoids ambiguous identifiers and retains valid choices', () => {
  const p = formatPatch('extra_heatmap', {}, 'long', cols);
  assert.equal(p.variable, null);
  assert.equal(p.value, 'Value (µ)');
  assert.equal(formatPatch('extra_heatmap', {variable:'Group',value:'Value (µ)'}, 'long', cols).variable, 'Group');
  assert.equal(formatPatch('extra_heatmap', {value:'Sample ID'}, 'long', cols).value, 'Value (µ)');
  assert.equal(formatPatch('extra_heatmap', {}, 'long', [...cols,{name:'Second value',kind:'num'}]).value,null);
});
test('source switch removes missing and incompatible fields without changing original names', () => {
  const p = sourcePatch('extra_boxplot', {value:'Sample ID',fillField:'Group',colorField:'Group',sizeField:'Group', columns:['Group','Gone'],stats:{lower:'Group',middle:'Value (µ)'}},cols);
  assert.equal(p.value,null); assert.equal(p.sizeField,null);
  assert.deepEqual(p.columns,['Group']);
  assert.deepEqual(p.stats,{lower:null,middle:'Value (µ)'});
  assert.ok(!('fillField' in p));
});
test('six groups have one stable order', () => assert.deepEqual(EXTRA_GROUPS,['data','mapping','style','scale','track','advanced']));

test('mode switches restore ordered columns but respect intentionally empty selection', () => {
 const initial={columns:['Value (µ)'],variable:null,value:null};
 const long=formatPatch('extra_heatmap',initial,'long',cols);
 assert.deepEqual(formatPatch('extra_heatmap',long,'wide',cols).columns,['Value (µ)']);
 const cleared={...initial,guiFormat:'wide',guiWideColumns:['Value (µ)'],columns:[]};
 assert.deepEqual(formatPatch('extra_heatmap',formatPatch('extra_heatmap',cleared,'long',cols),'wide',cols).columns,[]);
});

import { trackConflict } from '../src/extraform.js';
test('shared numeric tracks reject width, gap, limits and nonnumeric conflicts', () => {
 const layer=(type,params)=>({type,params,visible:true});
 const base=layer('extra_absolute_bar',{track:1,width:0.2,gap:0.05,limits:[0,10]});
 assert.equal(trackConflict([base,layer('extra_point',{track:1})]),null);
 for(const [prop,value,code] of [['width',0.3,'trackWidth'],['gap',0.1,'trackGap'],['limits',[0,20],'trackLimits']])assert.equal(trackConflict([base,layer('extra_point',{track:1,[prop]:value})]).code,code);
 assert.equal(trackConflict([base,layer('extra_tile',{track:1})]).code,'trackShare');
 assert.equal(trackConflict([base,{...layer('extra_tile',{track:1}),visible:false}]),null);
});

test('node pies use the shared groups with layout and size instead of the outer-track groups', () => {
  assert.deepEqual(PIE_GROUPS, ['data', 'mapping', 'style', 'size', 'advanced']);
  assert.equal(pieFieldGroup({ kind: 'pie-data' }), 'data');
  assert.equal(pieFieldGroup({ kind: 'extra-cols', prop: 'columns' }), 'mapping');
  assert.equal(pieFieldGroup({ kind: 'extra-size', prop: 'sizeBy' }), 'size');
  assert.equal(pieFieldGroup({ kind: 'pair', prop: 'sizeRange' }), 'size');
  assert.equal(pieFieldGroup({ kind: 'extra-palette', prop: 'palette' }), 'style');
});

test('palette previews are drawn from the palette colours', () => {
  assert.equal(swatchCss(['#000000', '#FFFFFF'], 'continuous'), 'linear-gradient(90deg, #000000, #FFFFFF)');
  assert.equal(swatchCss(['#111111', '#222222'], 'discrete'), 'linear-gradient(90deg, #111111 0.000% 50.000%, #222222 50.000% 100.000%)');
  assert.equal(swatchCss(PALETTES.continuous.viridis, 'continuous'), `linear-gradient(90deg, ${PALETTES.continuous.viridis.join(', ')})`);
  assert.equal(swatchCss([], 'discrete'), 'transparent');
});
