const HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

// "#rrggbb" or "#rrggbbaa" (lowercase, opaque alpha dropped) from "#rgb", "#rrggbb" or "#rrggbbaa", with or without "#" and
// surrounding whitespace, or "transparent" (R's "#FFFFFF00"); null when invalid.
export function normalizeHex(text) {
  const str = String(text).trim();
  if (str.toLowerCase() === "transparent") return "#ffffff00";
  const m = HEX_RE.exec(str);
  if (!m) return null;
  const h = (m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1]).toLowerCase();
  return `#${h.endsWith("ff") && h.length === 8 ? h.slice(0, 6) : h}`;
}

// Colour inputs only hold "#rrggbb"; an alpha other than opaque is kept in data-alpha, so a transparent colour keeps its RGB
// and becomes the same colour again once made opaque.
export function colorValue(el) {
  return `${el.value}${el.dataset.alpha ?? ""}`.toUpperCase();
}

export function setColorValue(el, color) {
  const hex = normalizeHex(color ?? "");
  if (!hex) return;
  if (el.value !== hex.slice(0, 7)) el.value = hex.slice(0, 7);
  if (hex.length > 7) el.dataset.alpha = hex.slice(7);
  else delete el.dataset.alpha;
}

export function hexToHsv(hex) {
  const n = parseInt(hex.slice(1, 7), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: max ? d / max : 0, v: max };
}

export function hsvToHex({ h, s, v }) {
  const f = (k) => {
    const x = (k + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(x, 4 - x, 1));
  };
  return `#${[f(5), f(3), f(1)].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}`;
}

const clamp01 = (x) => Math.min(1, Math.max(0, x));

// One shared popover for every <input type="color"> under `root`: the native picker's display format (RGB / HSL / HEX)
// is chosen by the browser and it has no alpha, so the inputs are edited here instead. The inputs keep their `input` /
// `change` events; their colour, transparency included, is read with colorValue() and written with setColorValue().
// Inputs marked data-opaque (interface colours) get no transparent option.
export function installColorPicker(root, body, { t = (k) => k } = {}) {
  let target = null;
  let hsv = { h: 0, s: 0, v: 0 };
  let alpha = "";
  let dirty = false;

  const pop = document.createElement("div");
  pop.className = "color-pop";
  pop.hidden = true;
  pop.setAttribute("role", "dialog");
  pop.innerHTML = '<div class="cp-sv"><div class="cp-handle"></div></div><div class="cp-hue"><div class="cp-handle"></div></div><div class="cp-row"><span class="cp-preview"></span><input class="cp-hex" type="text" spellcheck="false" autocomplete="off" aria-label="HEX"><button class="cp-clear" type="button" aria-pressed="false"></button></div>';
  body.append(pop);
  const sv = pop.querySelector(".cp-sv");
  const hue = pop.querySelector(".cp-hue");
  const preview = pop.querySelector(".cp-preview");
  const hexInput = pop.querySelector(".cp-hex");
  const clear = pop.querySelector(".cp-clear");

  const current = () => `${hsvToHex(hsv)}${alpha}`;
  function paint() {
    const hex = current();
    sv.style.setProperty("--cp-hue", hsvToHex({ h: hsv.h, s: 1, v: 1 }));
    sv.firstChild.style.left = `${hsv.s * 100}%`;
    sv.firstChild.style.top = `${(1 - hsv.v) * 100}%`;
    hue.firstChild.style.left = `${(hsv.h / 360) * 100}%`;
    preview.style.setProperty("--cp-color", hex);
    const none = alpha === "00";
    clear.classList.toggle("on", none);
    clear.setAttribute("aria-pressed", String(none));
    return hex;
  }
  function emit(type) {
    if (!target) return;
    if (type === "input") {
      setColorValue(target, current());
      dirty = true;
    }
    target.dispatchEvent(new Event(type, { bubbles: true }));
  }
  // Picking a colour makes a transparent colour visible again; a partial alpha (from R code) is kept.
  function apply(next) {
    hsv = { ...hsv, ...next };
    if (alpha === "00") alpha = "";
    hexInput.value = paint().toUpperCase();
    emit("input");
  }
  clear.addEventListener("click", () => {
    alpha = alpha === "00" ? "" : "00";
    hexInput.value = paint().toUpperCase();
    hexInput.classList.remove("invalid");
    emit("input");
  });

  function drag(el, fn) {
    el.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const r = el.getBoundingClientRect();
        fn(clamp01((ev.clientX - r.left) / r.width), clamp01((ev.clientY - r.top) / r.height));
      };
      move(e);
      el.addEventListener("pointermove", move);
      const stop = () => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", stop);
        el.removeEventListener("pointercancel", stop);
      };
      el.addEventListener("pointerup", stop);
      el.addEventListener("pointercancel", stop);
    });
  }
  drag(sv, (x, y) => apply({ s: x, v: 1 - y }));
  drag(hue, (x) => apply({ h: x * 360 }));

  hexInput.addEventListener("input", () => {
    const hex = normalizeHex(hexInput.value);
    hexInput.classList.toggle("invalid", !hex);
    if (!hex || (hex.length > 7 && target?.dataset.opaque != null)) return hexInput.classList.add("invalid");
    const next = hexToHsv(hex);
    hsv = { h: next.s && next.v ? next.h : hsv.h, s: next.s, v: next.v };
    alpha = hex.slice(7);
    paint();
    emit("input");
  });
  hexInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      close(true);
    }
  });
  hexInput.addEventListener("blur", () => {
    hexInput.classList.remove("invalid");
    hexInput.value = current().toUpperCase();
  });

  function place() {
    const r = target.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    const top = r.bottom + 6 + h > window.innerHeight - 8 ? Math.max(8, r.top - 6 - h) : r.bottom + 6;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }
  function open(el) {
    if (target === el) return close(true);
    close(false);
    target = el;
    dirty = false;
    const hex = normalizeHex(colorValue(el)) ?? "#000000";
    hsv = hexToHsv(hex);
    alpha = hex.slice(7);
    clear.hidden = el.dataset.opaque != null;
    clear.textContent = t("color.transparent");
    clear.title = t("color.transparentTip");
    pop.hidden = false;
    hexInput.value = hex.toUpperCase();
    paint();
    place();
    hexInput.focus();
    hexInput.select();
  }
  function close(refocus) {
    if (!target) return;
    const el = target;
    target = null;
    pop.hidden = true;
    if (dirty) el.dispatchEvent(new Event("change", { bubbles: true }));
    if (refocus) el.focus();
  }

  const colorInput = (e) => e.target instanceof Element && e.target.closest('input[type="color"]');
  root.addEventListener(
    "click",
    (e) => {
      const el = colorInput(e);
      if (!el || el.disabled) return;
      e.preventDefault();
      open(el);
    },
    true
  );
  root.addEventListener(
    "keydown",
    (e) => {
      const el = colorInput(e);
      if (!el || el.disabled || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      open(el);
    },
    true
  );
  const outside = (e) => {
    if (target && !pop.contains(e.target) && e.target !== target) close(false);
  };
  const escape = (e) => {
    if (target && e.key === "Escape") {
      e.stopPropagation();
      close(true);
    }
  };
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", escape, true);
  const resize = () => close(false);
  window.addEventListener("resize", resize);

  return () => {
    close(false);
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", escape, true);
    window.removeEventListener("resize", resize);
    pop.remove();
  };
}
