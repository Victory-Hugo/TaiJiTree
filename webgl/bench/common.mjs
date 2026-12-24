import { buildSync } from "esbuild";
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, createReadStream } from "node:fs";
import { execSync } from "node:child_process";
import { cpus } from "node:os";
import { homedir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function stats(a) {
  a = a.filter(Number.isFinite);
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  const mean = s.reduce((x, y) => x + y, 0) / s.length;
  return { n: s.length, mean, median: q(0.5), p95: q(0.95), p99: q(0.99), min: s[0], max: s[s.length - 1] };
}

export function fpsOf(intervals) {
  const st = stats(intervals);
  return st ? { ...st, fps: 1000 / st.mean, fpsMedian: 1000 / st.median } : null;
}

const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".nwk": "text/plain", ".json": "application/json" };

export function serve(dirs) {
  const server = createServer((req, res) => {
    const url = decodeURIComponent(req.url.split("?")[0]);
    for (const dir of dirs) {
      const file = normalize(join(dir, url === "/" ? "index.html" : url));
      if (file.startsWith(dir) && existsSync(file) && statSync(file).isFile()) {
        res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
        createReadStream(file).pipe(res);
        return;
      }
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port })));
}

const shell = () =>
  [
    "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
    "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
  ]
    .map((p) => join(homedir(), ".cache/ms-playwright", p))
    .find(existsSync);

export const MODES = {
  gpu: {
    args: ["--use-gl=angle", "--use-angle=gl-egl", "--ignore-gpu-blocklist"],
    env: {},
    expect: /^(?!.*(?:swiftshader|llvmpipe|software|basic render|lavapipe)).*(?:NVIDIA|GeForce|Radeon|AMD|Intel|Apple|Adreno|Mali)/i,
  },
  swiftshader: {
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
    env: {},
    expect: /SwiftShader/,
  },
};

export async function launch(mode) {
  const marker = `tt-bench-${process.pid}-${Date.now()}`;
  const m = MODES[mode];
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || shell(),
    args: [...m.args, `--tt-bench=${marker}`, "--enable-precise-memory-info"],
    env: { ...process.env, ...m.env },
  });
  return { browser, marker };
}

export function pssByRole(marker) {
  let table;
  let rootPid;
  try {
    rootPid = execSync(`pgrep -f -- "--tt-bench=${marker}"`, { encoding: "utf8" }).trim().split("\n")[0];
    table = execSync("ps -eo pid=,ppid=", { encoding: "utf8" })
      .trim()
      .split("\n")
      .map((l) => l.trim().split(/\s+/));
  } catch (e) {
    return null;
  }
  const kids = new Map();
  for (const [pid, ppid] of table) kids.set(ppid, [...(kids.get(ppid) || []), pid]);
  const pids = [rootPid];
  for (let i = 0; i < pids.length; i++) pids.push(...(kids.get(pids[i]) || []));

  const out = { total: 0, renderer: 0, gpu: 0, browser: 0, other: 0 };
  for (const pid of pids) {
    try {
      const cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8");
      const kb = Number(/Pss:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))[1]);
      const type = /--type=([a-z-]+)/.exec(cmd);
      const role = !type ? "browser" : type[1] === "renderer" ? "renderer" : type[1] === "gpu-process" ? "gpu" : "other";
      out[role] += kb / 1024;
      out.total += kb / 1024;
    } catch (e) {
      continue;
    }
  }
  return out;
}

export function startSampler(marker, everyMs = 100) {
  const samples = [];
  const id = setInterval(() => {
    const s = pssByRole(marker);
    if (s) samples.push(s);
  }, everyMs);
  return {
    stop() {
      clearInterval(id);
      if (!samples.length) return null;
      const peak = { total: 0, renderer: 0, gpu: 0, browser: 0, other: 0 };
      for (const s of samples) for (const k of Object.keys(peak)) peak[k] = Math.max(peak[k], s[k]);
      return peak;
    },
  };
}

export function environment(mode, renderer, version) {
  let gpu = "";
  try {
    gpu = execSync("nvidia-smi --query-gpu=name,driver_version --format=csv,noheader", { encoding: "utf8" }).trim();
  } catch (e) {
    gpu = "unavailable";
  }
  return {
    date: new Date().toISOString(),
    mode,
    renderer,
    chrome: version,
    node: process.version,
    cpu: cpus()[0].model,
    cores: cpus().length,
    nvidia: gpu,
    hardwareAccelerated: mode === "gpu" && MODES.gpu.expect.test(renderer),
  };
}

let benchCode;
export async function attachBench(page) {
  benchCode ??= buildSync({
    stdin: { contents: 'import { installBench } from "./src/bench.js"; installBench(window.taijitree);', resolveDir: root },
    bundle: true, write: false, format: "iife",
  }).outputFiles[0].text;
  await page.addScriptTag({ content: benchCode });
}

export async function newPage(browser, url, { recorder = true, viewport = { width: 1400, height: 900 } } = {}) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(900000);
  if (recorder) await page.addInitScript({ content: readFileSync(join(root, "bench", "recorder.js"), "utf8") });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url);
  await attachBench(page);
  return { page, errors };
}

export async function inputDriven(page, { x, y, events = 80, delta = 30, gapMs = 16, ctrl = false }) {
  await page.mouse.move(x, y);
  if (ctrl) await page.keyboard.down("Control");
  await page.evaluate(() => window.__rec.start());
  for (let i = 0; i < events; i++) {
    await page.mouse.wheel(0, i < events / 2 ? -delta : delta);
    await new Promise((r) => setTimeout(r, gapMs));
  }
  if (ctrl) await page.keyboard.up("Control");
  await page.waitForTimeout(300);
  return page.evaluate(() => window.__rec.stop());
}

export async function dragDriven(page, { x, y, steps = 80, dx = 6, dy = 3, gapMs = 16 }) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.evaluate(() => window.__rec.start());
  for (let i = 0; i < steps; i++) {
    const s = i < steps / 2 ? 1 : -1;
    await page.mouse.move(x + s * dx * (i < steps / 2 ? i : steps - i), y + s * dy * (i < steps / 2 ? i : steps - i));
    await new Promise((r) => setTimeout(r, gapMs));
  }
  await page.mouse.up();
  await page.waitForTimeout(300);
  return page.evaluate(() => window.__rec.stop());
}

// Page-side counters of live WebGL objects (create minus delete) and of window-level event listeners, for leak checks.
export const LEAK_PROBE = `(() => {
  const live = Object.fromEntries(["Buffer","Texture","VertexArray","Program","Framebuffer","Renderbuffer","Shader","Query"].map((k) => [k, 0]));
  const proto = WebGL2RenderingContext.prototype;
  for (const k of ["Buffer","Texture","VertexArray","Program","Framebuffer","Renderbuffer","Shader","Query"]) {
    const c = proto["create" + k], d = proto["delete" + k];
    proto["create" + k] = function (...a) { const o = c.apply(this, a); if (o) live[k]++; return o; };
    proto["delete" + k] = function (o, ...a) { if (o) live[k]--; return d.call(this, o, ...a); };
  }
  // Listeners of every target that is still alive (window, document, or an element in the page), counted per target.
  const per = new WeakMap();
  const targets = [];
  const keyOf = (type, opt) => type + "|" + (typeof opt === "object" ? !!opt?.capture : !!opt);
  const add = EventTarget.prototype.addEventListener, rem = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opt) {
    if (fn) {
      let m = per.get(this);
      if (!m) { per.set(this, (m = new Map())); targets.push(new WeakRef(this)); }
      const k = keyOf(type, opt);
      let s = m.get(k); if (!s) m.set(k, (s = new Set()));
      s.add(fn);
    }
    return add.call(this, type, fn, opt);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, opt) {
    per.get(this)?.get(keyOf(type, opt))?.delete(fn);
    return rem.call(this, type, fn, opt);
  };
  const listeners = () => {
    let n = 0;
    for (const w of targets) {
      const t = w.deref();
      if (!t || (t instanceof Node && !t.isConnected)) continue;
      for (const s of per.get(t).values()) n += s.size;
    }
    return n;
  };
  window.__leak = () => ({ gl: { ...live }, listeners: listeners() });
})()`;

