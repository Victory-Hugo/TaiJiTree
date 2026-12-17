import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { openTreeFile } from "./gui.mjs";
export const root = join(import.meta.dirname, "..");
export const chromeExe = () =>
  process.env.CHROME ||
  ["chromium_headless_shell-1217", "chromium_headless_shell-1208"]
    .map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell"))
    .find(existsSync);

// [label, expected text after export]
export const LABELS = [
  ["Homo sapiens", "Homo sapiens"],
  ["Escherichia coli K-12 (MG1655)", "Escherichia coli K-12 (MG1655)"],
  ["智人 中文标签", "智人 中文标签"],
  ["大肠杆菌 Escherichia coli 菌株12", "大肠杆菌 Escherichia coli 菌株12"],
  ["α-proteobacteria βγδ ΔΩ μm", "α-proteobacteria βγδ ΔΩ μm"],
  ["<A&B> “quotes” ‘s’ – — … ©®™ ±°×÷", "<A&B> “quotes” ‘s’ – — … ©®™ ±°×÷"],
  ["≤ ≥ ≠ ≈ ∞ → ← ↔ √ ∑", "≤ ≥ ≠ ≈ ∞ → ← ↔ √ ∑"],
  ["Müller Škoda Çelik Ñandú ß ø å", "Müller Škoda Çelik Ñandú ß ø å"],
  ["Łódź Nguyễn İstanbul Đorđe ğş ő ı", "Łódź Nguyễn İstanbul Đorđe ğş ő ı"],
  ["Привет мир Cyrillic", "Привет мир Cyrillic"],
  ["日本語ひらがなカタカナ", "日本語ひらがなカタカナ"],
  ["한국어 العربية עברית ไทย", "??? ??????? ????? ???"],
  ["emoji 🌳 end", "emoji ? end"],
  ["e\u0301 combining a\u200bb", "é combining ab"],
];

export const corpusNewick = () => "(" + LABELS.map(([l], i) => `'${l.replace(/'/g, "''")}':${(1 + i * 0.05).toFixed(2)}`).join(",") + ");";

// Loads the corpus into the standalone page with 12 pt tip labels and room on the right for the longest label.
export async function openCorpus(browser) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, locale: "zh-CN", acceptDownloads: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
  await page.waitForFunction(() => window.taijitree?.tree);
  await openTreeFile(page, { name: "text.nwk", mimeType: "text/plain", buffer: Buffer.from(corpusNewick()) });
  await page.waitForFunction(() => window.taijitree.source.name === "text.nwk");
  await page.evaluate(() => {
    const a = window.taijitree;
    a.setLayerParams(a.layers.find((l) => l.type === "tip_labels").id, { fontsize: 12 });
    a.fit();
    a.view.sx *= 0.62;
    a.view.cx = (a.view.w / 2 - 40) / a.view.sx;
    a.renderNow(true);
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return { page, errors };
}

export async function exportAs(page, dir, id) {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(id)]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return file;
}
