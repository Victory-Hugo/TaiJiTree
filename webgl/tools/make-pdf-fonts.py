#!/usr/bin/env python3
"""Regenerates src/pdffont-data.js and src/pdfmetrics.js for the PDF exporter.

Inputs (all fetched manually from the upstream sources recorded in fonts/README.md):
  --noto DIR   unzipped NotoSans-v2.015 release (contains NotoSans/unhinted/ttf/NotoSans-Regular.ttf)
  --afm  DIR   Adobe Core 14 AFM files (Symbol.afm)
  --cmap FILE  Adobe-GB1 UniGB-UCS2-H CMap

Requires fontTools (pip install fonttools). Output is deterministic for fixed inputs.
"""
import argparse
import base64
import hashlib
import re
import zlib
from pathlib import Path

from fontTools import subset
from fontTools.agl import AGL2UV
from fontTools.ttLib import TTFont

RANGES = (
    "U+0020-007E,U+00A0-024F,U+02B0-02FF,U+0300-036F,U+0370-03FF,U+0400-052F,"
    "U+1E00-1EFF,U+2000-206F,U+2070-209F,U+20A0-20BF,U+2100-214F,U+2150-218F,U+2212"
)


def unicodes(spec):
    out = []
    for part in spec.split(","):
        a, _, b = part.replace("U+", "").partition("-")
        out.extend(range(int(a, 16), int(b or a, 16) + 1))
    return out


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def noto(src_dir, out):
    src = Path(src_dir) / "NotoSans/unhinted/ttf/NotoSans-Regular.ttf"
    opts = subset.Options()
    opts.layout_features = []
    opts.hinting = False
    opts.notdef_outline = True
    opts.name_IDs = []
    opts.drop_tables += ["GDEF", "GPOS", "GSUB", "name", "post"]
    font = TTFont(str(src))
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=unicodes(RANGES))
    sub.subset(font)
    tmp = Path(out).with_suffix(".ttf.tmp")
    font.save(str(tmp))
    data = tmp.read_bytes()
    tmp.unlink()
    packed = base64.b64encode(zlib.compress(data, 9)).decode()
    header = f"""// Subset of Noto Sans Regular v2.015 (https://github.com/notofonts/latin-greek-cyrillic, release NotoSans-v2.015).
// Copyright 2022 The Noto Project Authors. Licensed under the SIL Open Font License 1.1 (see fonts/OFL.txt);
// no Reserved Font Name is declared. Modified: glyph subset ({RANGES}), hinting, layout and name/post tables removed.
// source sha256 {sha256(src)}
// subset sha256 {hashlib.sha256(data).hexdigest()} ({len(data)} bytes, zlib + base64 below). Regenerate with tools/make-pdf-fonts.py.
"""
    Path(out).write_text(header + f'export const NOTO_SANS_SUBSET = "{packed}";\n')
    return len(data), len(packed)


def symbol(afm):
    rows = []
    for line in Path(afm).read_text(encoding="latin1").splitlines():
        m = re.match(r"C (-?\d+) ; WX (\d+) ; N (\S+)", line)
        if not m or int(m[1]) < 0:
            continue
        cp = AGL2UV.get(m[3])
        if cp is None or 0xE000 <= cp <= 0xF8FF:
            continue
        rows.append((cp, int(m[1]), int(m[2])))
    return sorted(rows)


def gb1(cmap):
    cov = set()
    for a, b, _ in re.findall(r"<([0-9a-fA-F]{4})>\s*<([0-9a-fA-F]{4})>\s*(\d+)", Path(cmap).read_text(encoding="latin1")):
        cov.update(range(int(a, 16), int(b, 16) + 1))
    merged = []
    for cp in sorted(cov):
        if merged and cp == merged[-1][1] + 1:
            merged[-1][1] = cp
        else:
            merged.append([cp, cp])
    return merged


def metrics(afm, cmap, out):
    sym = symbol(Path(afm) / "Symbol.afm")
    cov = gb1(cmap)
    flat = lambda xs: ",".join(str(v) for x in xs for v in x)
    text = f"""// Symbol: Unicode, built-in code and advance width (1/1000 em) from the Adobe Core 14 AFM file Symbol.afm
// (Copyright 1985, 1987, 1989, 1990, 1997 Adobe Systems Incorporated. All Rights Reserved.).
// GB1: Unicode ranges (BMP) covered by the Adobe-GB1 collection, from the UniGB-UCS2-H CMap
// (Adobe CMap Resources, BSD-3-Clause, Copyright Adobe). Regenerate with tools/make-pdf-fonts.py.
export const SYMBOL = [{flat(sym)}];
export const GB1 = [{flat(cov)}];
"""
    Path(out).write_text(text)
    return len(sym), len(cov)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--noto", required=True)
    p.add_argument("--afm", required=True)
    p.add_argument("--cmap", required=True)
    p.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "src"))
    a = p.parse_args()
    raw, packed = noto(a.noto, Path(a.out) / "pdffont-data.js")
    print(f"noto subset: {raw} bytes, base64(zlib) {packed} chars")
    n, r = metrics(a.afm, a.cmap, Path(a.out) / "pdfmetrics.js")
    print(f"symbol glyphs: {n}, GB1 ranges: {r}")
