export async function openGroups(scope, ...keys) {
  for (const key of keys) {
    const head = scope.locator(`#gh-${key}`);
    if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  }
}

// Adds a layer through the layer manager and returns its id; the new layer is selected, so its parameter section opens.
export async function addLayer(page, type) {
  const before = await page.evaluate(() => window.taijitree.layers.map((l) => l.id));
  await page.selectOption("#layerAdd", type);
  await page.waitForFunction((n) => window.taijitree.layers.length > n, before.length);
  const id = await page.evaluate(() => window.taijitree.activeLayer);
  await openLayerParameters(page);
  return id;
}

export async function selectLayer(page, id) {
  await page.click(`#layerList li[data-id="${id}"] .layer-name`);
  await page.waitForFunction((x) => window.taijitree.activeLayer === x, id);
  await openLayerParameters(page);
}

// Imports a table in the data panel and makes the layer's data-source select (`selector`) pick it; returns the table id.
export async function useData(page, selector, path) {
  const before = await page.evaluate(() => [...window.taijitree.extraData.keys()]);
  await page.setInputFiles("#dvImportFile", path);
  await page.waitForFunction((n) => window.taijitree.extraData.size > n, before.length);
  const id = await page.evaluate((b) => [...window.taijitree.extraData.keys()].find((k) => !b.includes(k)), before);
  await page.selectOption(selector, id);
  return id;
}

// Test scenarios using this helper edit parameters in every group, including multi-column menus.
async function openLayerParameters(page) {
  await page.locator('#layerSections section:not([hidden]) details').evaluateAll(es => es.forEach(e => { e.open = true; }));
}

// Maps the colour of `key` (branch or a layer section) from column `field` of data source `data` (a table id, or
// "__tree" for the tree file's own data) through the colour source, data source and column selects.
export async function mapColor(page, key, data, field) {
  await page.selectOption(`#${key}Mode`, "field");
  if (data != null) await page.selectOption(`#${key}Data`, data);
  if (field != null) await page.selectOption(`#${key}By`, field);
}

// Opens a tree file through the import input; when the active panel already shows a tree, the replace dialog asks first
// and the current tree is discarded.
export async function openTreeFile(page, files) {
  const replaces = await page.evaluate(() => {
    const f = window.taijitreeGui?.figure;
    return !!(f ? f.panels[f.active]?.app : window.taijitree)?.tree;
  });
  await page.setInputFiles("#file", files);
  if (!replaces) return;
  await page.waitForSelector("#projectDlg:not([hidden])");
  await page.click("#projectDlgDiscard");
}

// Chromium commits localStorage to the browser process with a delay, so a reload right after a write can still read the
// old value. Waits until another page of the same context (same file: origin) sees the stored value.
export async function storageCommitted(page, key, value) {
  const probe = await page.context().newPage();
  try {
    await probe.goto(new URL("test/fixtures/storage-probe.txt", page.url()).href);
    await probe.waitForFunction(([k, v]) => localStorage.getItem(k) === v, [key, value]);
  } finally {
    await probe.close();
  }
}
