// Runs the browser end-to-end tests (test/e2e-*.mjs) in parallel, each with a 10-minute limit and no retry.
// node tools/run-e2e.mjs [--jobs N] [--out DIR] [--gpu] [name ...]   (names without "e2e-" / ".mjs" select a subset)
// SwiftShader renders with as many threads as there are cores in every browser, so parallel tests would starve each
// other; each job is pinned to its own set of cores (taskset) and runs as on a machine of that size.
// --gpu renders with the GPU through ANGLE on OpenGL (on WSL: Mesa's d3d12 driver, NVIDIA adapter unless
// MESA_D3D12_DEFAULT_ADAPTER_NAME says otherwise): the tests start the browser named by $CHROME, here a wrapper that
// appends --use-angle=gl, which overrides the tests' --use-angle=swiftshader.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { cpus, homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i < 0 ? fallback : args.splice(i, 2)[1];
};
const jobs = Number(opt("--jobs", Math.max(1, Math.min(6, Math.floor(cpus().length / 4)))));
const gpuAt = args.indexOf("--gpu");
const gpu = gpuAt >= 0 && Boolean(args.splice(gpuAt, 1));
const out = opt("--out", join(tmpdir(), `tt-e2e-${Date.now()}`));
const LIMIT_MS = 600_000;
const cores = cpus().length;
const pin = jobs > 1 && cores >= 2 * jobs && spawnSync("taskset", ["-V"]).status === 0;
const coresOf = (slot) => {
  const per = Math.floor(cores / jobs);
  return `${slot * per}-${slot * per + per - 1}`;
};
mkdirSync(out, { recursive: true });
const env = { ...process.env };
if (gpu) {
  const chrome = process.env.CHROME || ["chromium_headless_shell-1217", "chromium_headless_shell-1208"]
    .map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell"))
    .find(existsSync);
  if (!chrome) throw new Error("no Chromium headless shell; set CHROME");
  env.CHROME = join(out, "chrome-gpu.sh");
  writeFileSync(env.CHROME, `#!/bin/sh\nexport GALLIUM_DRIVER="\${GALLIUM_DRIVER:-d3d12}" MESA_D3D12_DEFAULT_ADAPTER_NAME="\${MESA_D3D12_DEFAULT_ADAPTER_NAME:-NVIDIA}"\nexec "${chrome}" "$@" --use-angle=gl --ignore-gpu-blocklist\n`);
  chmodSync(env.CHROME, 0o755);
}

const all = readdirSync(join(root, "test")).filter((f) => /^e2e-.*\.mjs$/.test(f)).sort();
const wanted = args.length ? all.filter((f) => args.some((a) => f === `e2e-${a}.mjs` || f === a || f === `${a}.mjs`)) : all;
if (!Number.isInteger(jobs) || jobs < 1) throw Error("Invalid --jobs");
const unmatched = args.filter(a => !wanted.some(f => f === `e2e-${a}.mjs` || f === a || f === `${a}.mjs`));
if (!wanted.length || unmatched.length) throw Error("Unmatched tests: " + unmatched.join(", "));
const queue = [...wanted];
const results = [];

function run(file, slot) {
  return new Promise((resolve) => {
    const start = performance.now();
    const log = [];
    const [bin, argv] = pin ? ["taskset", ["-c", coresOf(slot), process.execPath, join("test", file)]] : [process.execPath, [join("test", file)]];
    const child = spawn(bin, argv, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (d) => log.push(d));
    child.stderr.on("data", (d) => log.push(d));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, LIMIT_MS);
    child.on("close", (code) => {
      clearTimeout(timer);
      writeFileSync(join(out, file.replace(/\.mjs$/, ".log")), Buffer.concat(log));
      const r = { file, status: timedOut ? "timeout" : code === 77 ? "skip" : code === 0 ? "pass" : "fail", seconds: Math.round((performance.now() - start) / 1000) };
      results.push(r);
      console.log(`${r.status.padEnd(7)} ${String(r.seconds).padStart(4)}s  ${file}`);
      resolve();
    });
  });
}

const started = performance.now();
await Promise.all(Array.from({ length: jobs }, async (_, slot) => {
  while (queue.length) await run(queue.shift(), slot);
}));
const bad = results.filter((r) => r.status !== "pass");
const summary = { jobs, requestedRenderer: gpu ? "gpu" : "swiftshader", coresPerJob: pin ? Math.floor(cores / jobs) : null, total: results.length, passed: results.length - bad.length, failed: bad.filter(r => r.status === "fail").map(r => r.file), skipped: bad.filter(r => r.status === "skip").map(r => r.file), timeouts: bad.filter(r => r.status === "timeout").map(r => r.file), minutes: Math.round((performance.now() - started) / 600) / 100, logs: out };
writeFileSync(join(out, "summary.json"), JSON.stringify({ ...summary, results }, null, 2));
console.log(JSON.stringify(summary, null, 2));
process.exit(bad.some(r => r.status !== "skip") ? 1 : bad.length ? 77 : 0);
