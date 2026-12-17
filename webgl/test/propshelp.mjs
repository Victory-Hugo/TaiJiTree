// The groups of the node window fold; tests open the ones they use (the state lasts for the page).
// The window may sit in a shadow root (widget), so every root is searched.
export const openProps = (page, ...groups) =>
  page.evaluate((list) => {
    const roots = [document];
    for (const r of roots) for (const el of r.querySelectorAll("*")) if (el.shadowRoot) roots.push(el.shadowRoot);
    for (const g of list.length ? list : ["info", "actions", "colors", "anno"]) {
      for (const r of roots) {
        const b = r.querySelector(`#props .sec-head[data-sec="${g}"]`);
        if (b?.getAttribute("aria-expanded") === "false") b.click();
      }
    }
  }, groups);
