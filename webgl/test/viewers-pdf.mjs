// Opens the exported PDF in the PDF viewers available on this machine and checks the text each one sees.
// Always: poppler, Ghostscript. When installed: Chromium (pdfium), Firefox (pdf.js).
// TT_WINDOWS_VIEWERS=1 under WSL also runs Windows Chrome (pdfium) and Acrobat (COM text extraction).
// Viewers that are not available are reported as skipped, never as passed.
import { chromium, firefox } from "playwright-core";
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { LABELS, chromeExe, exportAs, openCorpus } from "./pdf-corpus.mjs";

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
const expected = LABELS.map(([, e]) => e);
const squash = (s) => s.replace(/\s+/g, "");
const results = [];
const note = (viewer, status, detail = "") => results.push(`${status.padEnd(7)} ${viewer}${detail ? ` — ${detail}` : ""}`);

const browser = await chromium.launch({ executablePath: chromeExe(), args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const { page, errors } = await openCorpus(browser);
const dir = mkdtempSync(join(tmpdir(), "tt-viewers-"));
const pdf = await exportAs(page, dir, "#exportPdf");

// Counts dark pixels of a PNG (decoded by the page) to tell a rendered figure from a blank page.
const inkOf = (file) =>
  page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 300) n++;
    return n;
  }, readFileSync(file).toString("base64"));

// poppler and Ghostscript
run("pdftoppm", ["-png", "-singlefile", "-r", "96", pdf, join(dir, "poppler")]);
assert.ok((await inkOf(join(dir, "poppler.png"))) > 5000);
assert.deepEqual(run("pdftotext", ["-raw", pdf, "-"]).replace(/\f/g, "").split("\n").filter(Boolean), expected);
note("poppler pdftotext/pdftoppm", "passed", "文字逐行一致，已渲染");
run("gs", ["-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-sDEVICE=png16m", "-r96", `-sOutputFile=${join(dir, "gs.png")}`, pdf]);
assert.ok((await inkOf(join(dir, "gs.png"))) > 5000);
note("Ghostscript", "passed", "无错误，已渲染");

// Chromium PDF viewer (pdfium)
const full = join(homedir(), ".cache/ms-playwright/chromium-1217/chrome-linux64/chrome");
if (existsSync(full)) {
  const b = await chromium.launch({ executablePath: full, args: ["--no-sandbox", "--headless=new"] });
  const p = await b.newPage({ viewport: { width: 1100, height: 760 } });
  await p.goto(pathToFileURL(pdf).href);
  await p.waitForTimeout(4000);
  await p.screenshot({ path: join(dir, "pdfium.png") });
  const version = b.version();
  await b.close();
  assert.ok((await inkOf(join(dir, "pdfium.png"))) > 5000);
  note(`Chromium ${version} (pdfium)`, "passed", "已渲染（无法读取其文本层）");
} else note("Chromium (pdfium)", "skipped", "未找到完整 Chromium");

// Firefox PDF.js: the text layer is what a reader copies
try {
  const ff = await firefox.launch({ firefoxUserPrefs: { "pdfjs.disabled": false } });
  const p = await ff.newPage({ viewport: { width: 1100, height: 760 } });
  await p.goto(pathToFileURL(pdf).href);
  await p.waitForSelector(".textLayer span", { timeout: 15000 });
  await p.waitForTimeout(1500);
  const text = (await p.locator(".textLayer span").allTextContents()).join("");
  assert.equal(squash(text), squash(expected.join("")), "pdf.js 文本层与标签不一致");
  await p.screenshot({ path: join(dir, "pdfjs.png") });
  assert.ok((await inkOf(join(dir, "pdfjs.png"))) > 5000);
  note(`Firefox ${ff.version()} pdf.js`, "passed", "文本层与标签逐字一致，已渲染");
  await ff.close();
} catch (e) {
  if (/Executable doesn't exist|browserType\.launch/.test(String(e))) note("Firefox (pdf.js)", "skipped", "未安装 Firefox（npx playwright-core install firefox）");
  else throw e;
}

// Windows viewers from WSL
if (process.env.TT_WINDOWS_VIEWERS === "1" && existsSync("/mnt/c/Windows")) {
  const winTemp = run("cmd.exe", ["/c", "echo %TEMP%"]).trim();
  const work = join(run("wslpath", ["-u", winTemp]).trim(), "tt-viewers");
  mkdirSync(work, { recursive: true });
  copyFileSync(pdf, join(work, "figure.pdf"));
  copyFileSync(join(import.meta.dirname, "windows/acrobat-text.ps1"), join(work, "acrobat-text.ps1"));
  const started = Date.now();
  const chromePath = "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe";
  if (existsSync(chromePath)) {
    const child = spawn(chromePath, ["--headless=new", "--disable-gpu", "--remote-debugging-port=9334", `--user-data-dir=${winTemp}\\tt-viewers\\profile`, "--no-first-run", "about:blank"], { stdio: "ignore" });
    let b;
    for (let i = 0; i < 40 && !b; i++) b = await chromium.connectOverCDP("http://127.0.0.1:9334").catch(() => new Promise((r) => setTimeout(r, 500)).then(() => null));
    assert.ok(b, "无法连接 Windows Chrome");
    const p = await b.contexts()[0].newPage();
    await p.setViewportSize({ width: 1100, height: 760 });
    await p.goto(`file:///${winTemp.replace(/\\/g, "/")}/tt-viewers/figure.pdf`);
    await p.waitForTimeout(5000);
    await p.screenshot({ path: join(dir, "winchrome.png") });
    const version = b.version();
    await (await b.newBrowserCDPSession()).send("Browser.close").catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
    child.kill();
    assert.ok((await inkOf(join(dir, "winchrome.png"))) > 5000);
    note(`Windows Chrome ${version} (pdfium, Windows 字体)`, "passed", "已渲染");
  } else note("Windows Chrome", "skipped", "未安装");
  if (existsSync("/mnt/c/Program Files/Adobe/Acrobat DC/Acrobat/Acrobat.exe")) {
    const out = `${winTemp}\\tt-viewers\\acrobat.txt`;
    const log = run("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", `${winTemp}\\tt-viewers\\acrobat-text.ps1`, "-pdf", `${winTemp}\\tt-viewers\\figure.pdf`, "-outTxt", out], { timeout: 120000 });
    const words = readFileSync(join(work, "acrobat.txt"), "utf8").split("\n").join("");
    // Acrobat maps the Symbol-font glyph "summation" to Greek capital sigma.
    assert.equal(squash(words), squash(expected.join("")).replace("∑", "Σ"), "Acrobat 提取的文字不一致");
    note("Acrobat Pro", "passed", `文字提取一致（∑ 被 Acrobat 映射为 Σ），${log.trim()}；未目视渲染`);
  } else note("Acrobat", "skipped", "未安装");
  // Stop only the processes this run started (Acrobat helpers started after `started`).
  execFileSync("powershell.exe", ["-NoProfile", "-Command", `Get-Process Acrobat,AcroCEF -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -gt [DateTime]::Now.AddMilliseconds(-${Date.now() - started + 2000}) } | Stop-Process -Force`]);
  rmSync(work, { recursive: true, force: true });
} else note("Windows Chrome / Acrobat", "skipped", "设置 TT_WINDOWS_VIEWERS=1 并在 WSL 中运行");
note("macOS Preview", "skipped", "需要 macOS，未测试");

assert.deepEqual(errors, []);
await browser.close();
console.log(results.join("\n"));
