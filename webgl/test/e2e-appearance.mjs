import { chromium } from "playwright-core";
import { build } from "esbuild";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, cpus, platform, release } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "test/reports/appearance"); mkdirSync(out, { recursive: true });
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"].map(p => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-precise-memory-info"] });
const context = await browser.newContext({ viewport: { width: 1350, height: 950 }, colorScheme: "dark" });
const page = await context.newPage(); const errors = []; page.on("pageerror", e => errors.push(e.stack));
const url = (pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
try {
  await page.goto(url); await page.waitForFunction(() => window.taijitree?.tree);
  const bundled = await build({ stdin: { contents: 'import {collectVector,toSVG,toPDF} from "./src/vector.js"; import {generateScript} from "./src/rcode.js"; import {loadFont} from "./src/pdffont.js"; loadFont().then(font => { window.themeExports={collectVector:a=>collectVector(a,font),toSVG,toPDF,generateScript}; });', resolveDir: root }, bundle: true, write: false, format: "iife" });
  await page.addScriptTag({ content: bundled.outputFiles[0].text }); await page.waitForFunction(()=>window.themeExports);
  assert.equal(await page.evaluate(() => window.taijitree.appearance), "dark");
  assert.equal(await page.locator('html').getAttribute('data-appearance'), "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForFunction(() => window.taijitree.appearance === "light");
  assert.equal(await page.evaluate(() => {
    const a=window.taijitree, branch=a.branchColor, meta=a.meta, legends=JSON.stringify(a.legends);
    const mapped=a.layers.filter(l=>l.params.mapped).map(l=>l.params.rgba);
    a.setAppearance("dark");a.setAppearance("light");
    return a.branchColor===branch && a.meta===meta && JSON.stringify(a.legends)===legends && a.layers.filter(l=>l.params.mapped).every((l,i)=>l.params.rgba===mapped[i]);
  }),true);
  await page.locator("#appearanceButton").click();
  await page.locator('[data-appearance-mode="dark"]').click();
  await page.reload(); await page.waitForFunction(() => window.taijitree?.tree);
  assert.equal(await page.evaluate(() => window.taijitree.appearance), "dark");
  await page.addScriptTag({ content: bundled.outputFiles[0].text }); await page.waitForFunction(()=>window.themeExports);
  await page.locator("#appearanceButton").click();
  await page.keyboard.press("Home"); await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => window.taijitree.appearance), "light");
  await page.evaluate(t => window.taijitree.load(t), generate("balanced", 32, 9));
  const layouts = ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape"];
  const details = [];
  for (const layout of layouts) {
    const result = await page.evaluate(layout => {
      const a = window.taijitree; a.setLayout(layout); a.cancelMotion();
      const label = a.addLayer("node_labels", { box: true, vjust: 0.8, boxBorderColor: "#FF0000", boxBorderRgba: [255,0,0,255], alpha: 0.6 });
      const id = typeof label === "string" ? label : a.layers.at(-1).id;
      const textLayer=a.addLayer("annotation_text", {scope:"internal",source:"node"});
      const cladeLayer=a.addLayer("clade_label", {nodes:[a.tree.n+1],label:"Clade"});
      a.select(a.tree.n + 1); a.toggleCollapse(a.tree.n + 2); a.cancelMotion(); a.view.sx *= 1.2; a.view.cx += 0.01;
      const scene=a.scene, lay=a.lay, tree=a.tree, built=a.built.get(id), view=JSON.stringify(a.view), selected=a.selected, collapsed=Array.from(a.collapsed);
      const targets=a.built.get(textLayer.id).targets;
      const refresh=a.refreshLayers;a.refreshLayers=()=>{throw Error("Theme rebuilt annotation data");};
      let layouts=0; const rebuild=a.rebuild; a.rebuild=()=>{layouts++; throw Error("Theme recalculated layout");};
      a.setAppearance("dark"); a.renderNow(true);
      const dark = a.theme.bgcolor;
      const ir = window.themeExports.collectVector(a);
      a.refreshLayers=refresh;
      const cached=targets===a.built.get(textLayer.id).targets;
      a.setLayerParams(id, { color: "#000000", colorRgba:[0,0,0,255], boxFill:"#FFFFFF", boxRgba:[255,255,255,255], boxBorder:false });
      a.setAppearance("light"); a.setAppearance("dark"); a.renderNow(true);
      const p = a.layers.find(l=>l.id===id).params;
      const good=scene===a.scene && lay===a.lay && tree===a.tree && view===JSON.stringify(a.view) && selected===a.selected && JSON.stringify(collapsed)===JSON.stringify(Array.from(a.collapsed));
      const custom=p.color === "#000000" && p.boxFill === "#FFFFFF" && !p.boxBorder;
      a.rebuild=rebuild;
      a.removeLayer(id);a.removeLayer(textLayer.id);a.removeLayer(cladeLayer.id);
      return {layout,good,cached,custom,layouts,dark,background:ir.background,gl:a.renderer.glError(),texts:ir.items.filter(x=>x.t==='text').length};
    }, layout);
    assert.equal(result.good,true);assert.equal(result.cached,true);assert.equal(result.custom,true);assert.equal(result.layouts,0);assert.equal(result.gl,0);assert.deepEqual(result.background,[36,38,43]);details.push(result);
  }
  await page.evaluate(() => { const a=window.taijitree; a.setLayout("rectangular"); a.cancelMotion(); a.expandAll(); a.cancelMotion(); a.setAppearance("dark"); a.addLayer("node_labels", {box:true, boxBorder:false, vjust:0.8, alpha:0.65}); a.renderNow(true); });
  await page.locator("#nodeTextStyle-boxFillEnabled").uncheck();
  assert.equal(await page.evaluate(()=>window.taijitree.layers.at(-1).params.boxFillEnabled),false);
  await page.locator("#nodeTextStyle-boxFillEnabled").check();
  const exports = await page.evaluate(async () => {
    const a=window.taijitree, e=window.themeExports;
    const ir=e.collectVector(a), svg=e.toSVG(ir), pdf=await e.toPDF(ir);
    const png=a.snapshot(2), pixel=Array.from(png.getContext("2d").getImageData(0,0,1,1).data);
    const script=e.generateScript(a.exportConfig());
    return { pixel, svg, pdfBytes:pdf.bytes.byteLength, script:typeof script==='string'?script:script.code, bg:a.theme.bgcolor, count:ir.items.length };
  });
  assert.deepEqual(exports.pixel,[36,38,43,255]);
  assert.match(exports.svg, /#24262[bB]/); assert.ok(exports.pdfBytes>100);
  assert.match(exports.script, /bgcolor = "#24262B"/); assert.match(exports.script, /label_box = TRUE/);
  writeFileSync(join(out,"dark.svg"),exports.svg); writeFileSync(join(out,"reproduce.R"),exports.script);
  const uiColors = [];
  for (const lang of ["zh-CN","en"]) {
    await page.locator(`[data-lang="${lang}"]`).click();
    for(const mode of ["dark","light"]) {
      await page.locator("#appearanceButton").click(); await page.locator(`[data-appearance-mode="${mode}"]`).click();
      const colors=await page.evaluate(()=>({
        html:document.documentElement.dataset.appearance,body:document.body.dataset.appearance,
        foreground:getComputedStyle(document.getElementById("topbar")).color,
        panel:getComputedStyle(document.getElementById("settings")).backgroundColor,
        control:getComputedStyle(document.getElementById("appearanceButton")).color,
        css:getComputedStyle(document.body).getPropertyValue("--bg").trim(),
        canvas:window.taijitree.theme.bgcolor,
      }));
      assert.equal(colors.html,mode);assert.equal(colors.body,mode);
      assert.equal(colors.foreground,mode==="dark"?"rgb(242, 243, 245)":"rgb(29, 29, 31)");
      assert.equal(colors.css,mode==="dark"?"#202227":"#eef1f6");
      assert.equal(colors.canvas,mode==="dark"?"#24262B":"#FFFFFF");
      uiColors.push({lang,mode,...colors});
      await page.screenshot({path:join(out,`${lang}-${mode}.png`)});
      await page.locator("#layerAdd").click();
      assert.equal(await page.locator(".select-menu-group").count(),5);
      await page.screenshot({path:join(out,`${lang}-${mode}-menu.png`)}); await page.keyboard.press("Escape");
    }
  }
  const background = await page.evaluate(() => {const a=window.taijitree; a.setTheme({bgcolor:"#FFFFFF"});a.setAppearance("dark"); return {...a.theme};});
  assert.equal(background.bgcolor,"#FFFFFF");assert.equal(background.fgcolor,"#000000");
  const transparent=await page.evaluate(()=>{
    const a=window.taijitree;a.setTheme({bgcolor:"transparent"});a.setAppearance("dark");a.renderNow(true);
    const ir=window.themeExports.collectVector(a), svg=window.themeExports.toSVG(ir);
    const png=a.snapshot(2);const pixel=Array.from(png.getContext("2d").getImageData(0,0,1,1).data);
    return {pixel,bg:ir.background,solidBackground:/<rect width="[^"]+" height="[^"]+" fill=/.test(svg)};
  });
  assert.deepEqual(transparent.pixel,[0,0,0,0]);assert.deepEqual(transparent.bg,[0,0,0,0]);assert.equal(transparent.solidBackground,false);
  const roundtrip=await page.evaluate(()=>{
    const a=window.taijitree;a.themeExplicit={};a.applyTheme({},{});a.setAppearance("dark");
    const cfg=a.exportConfig();a.importConfig(cfg);a.cancelMotion();a.setAppearance("light");
    return a.theme.bgcolor === "#FFFFFF" && a.layers.filter(l=>l.params.autoColor&&!l.params.mapped).every(l=>l.params.color==="#000000");
  });assert.equal(roundtrip,true);
  const samples=[];
  const cdp=await context.newCDPSession(page);
  for(const tips of [1000,10000,100000]) {
    await page.evaluate(t=>{const a=window.taijitree;a.layers=a.layers.filter(l=>l.type==="tree"||l.type==="tip_labels");a.load(t);a.themeExplicit={};a.applyTheme({},{});a.cancelMotion();},generate("balanced",tips,17));
    await cdp.send("HeapProfiler.collectGarbage");
    const heapBefore=(await cdp.send("Runtime.getHeapUsage")).usedSize;
    const sample=await page.evaluate(async tips=>{
      const a=window.taijitree;const tree=a.tree, scene=a.scene, lay=a.lay;
      const measurements=[];const timed=a.renderer.setTimed(true);
      for(let i=0;i<6;i++) {
        const t=performance.now();a.setAppearance(i%2 ? "light":"dark");const cpu=performance.now()-t;
        const r=performance.now();a.renderNow(true);const renderFinish=performance.now()-r;
        const frames=await new Promise(resolve=>requestAnimationFrame(t1=>requestAnimationFrame(t2=>resolve(t2-t1))));
        measurements.push({cpuMs:cpu,renderFinishMs:renderFinish,rafIntervalMs:frames,switchToRafMs:performance.now()-t});
      }
      const gpu=timed?await a.renderer.collectGpuMs():[];a.renderer.setTimed(false);
      return {tips,structure:"balanced; seed 17",layout:a.layout,layers:a.layers.map(l=>l.type),measurements,gpuMs:gpu,renderer:a.renderer.info(),browser:navigator.userAgent,treeIdentity:tree===a.tree&&scene===a.scene&&lay===a.lay,gl:a.renderer.glError(),heapBytes:performance.memory?.usedJSHeapSize??null};
    },tips);
    await page.evaluate(()=>{const a=window.taijitree;for(let i=0;i<50;i++)a.setAppearance(i%2?"light":"dark");a.renderNow(true);});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    await cdp.send("HeapProfiler.collectGarbage");
    sample.heapBeforeBytes=heapBefore;sample.heapAfterBytes=(await cdp.send("Runtime.getHeapUsage")).usedSize;sample.stressSwitches=50;
    assert.equal(sample.treeIdentity,true);assert.equal(sample.gl,0);samples.push(sample);
  }
  const blocked=await browser.newContext({colorScheme:"dark"});
  const p=await blocked.newPage();await p.addInitScript(()=>{Object.defineProperty(window,"localStorage",{get(){throw Error("blocked");}});});
  await p.goto(url);await p.waitForFunction(()=>window.taijitree?.tree);assert.equal(await p.evaluate(()=>window.taijitree.appearance),"dark");await blocked.close();
  assert.deepEqual(errors,[]);
  writeFileSync(join(out,"report.json"),JSON.stringify({hardware:{cpu:cpus()[0]?.model,platform:`${platform()} ${release()}`,viewport:[1350,950]},method:{samples_per_scale:6,stress_switches_per_scale:50,timeout_seconds:600,render:"renderNow(true), synchronous readPixels",gpu:"frame queries; software rasterization",raf:"headless callbacks, not physical presentation",heap:"Runtime.getHeapUsage after explicit test-only GC"},environment:"Chromium headless SwiftShader (software rendering)",uiColors,layouts:details,exports:{...exports,svg:undefined,script:undefined},samples,errors},null,2));
  console.log("Appearance passed: system, persistence, keyboard, blocked storage, 8 layouts, explicit colors, SVG/PDF/R and 1k/10k/100k tips.");
} finally { await browser.close(); }
