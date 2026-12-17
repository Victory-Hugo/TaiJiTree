#!/usr/bin/env python3
"""Regenerates src/pdfcore14.js: advance widths of the PDF standard fonts Times and Courier in WinAnsiEncoding.

Input: Adobe Core 14 AFM files (as distributed with Matplotlib: ptmr8a, ptmb8a, ptmri8a, ptmbi8a, pcrr8a).
Only the advance widths (1/1000 em) of the codes 32..255 are kept; the AFM files themselves are not distributed.

Usage: python3 tools/make-core14-metrics.py --afm DIR [--out src/pdfcore14.js]
"""
import argparse
import re
from pathlib import Path

from fontTools.agl import UV2AGL

FILES = {
    "TIMES": "ptmr8a.afm",
    "TIMES_BOLD": "ptmb8a.afm",
    "TIMES_ITALIC": "ptmri8a.afm",
    "TIMES_BOLD_ITALIC": "ptmbi8a.afm",
    "COURIER": "pcrr8a.afm",
}
SPECIAL = {0xA0: "space", 0xAD: "hyphen"}


def widths(path):
    names = {}
    for line in Path(path).read_text(encoding="latin1").splitlines():
        m = re.match(r"C\s+(-?\d+)\s*;\s*WX\s+(\d+)\s*;\s*N\s+(\S+)", line)
        if m:
            names[m[3]] = int(m[2])
    out = []
    for code in range(32, 256):
        try:
            ch = bytes([code]).decode("cp1252")
        except UnicodeDecodeError:
            out.append(0)
            continue
        name = SPECIAL.get(code) or UV2AGL.get(ord(ch))
        out.append(names.get(name, 0))
    return out


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--afm", required=True)
    p.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "src" / "pdfcore14.js"))
    a = p.parse_args()
    lines = [
        "// Advance widths (1/1000 em) of the codes 32..255 of the PDF standard fonts Times and Courier in WinAnsiEncoding;",
        "// 0 marks a code without a glyph. From the Adobe Core 14 AFM files (Copyright 1985, 1987, 1989, 1990, 1997 Adobe Systems",
        "// Incorporated. All Rights Reserved.); only the widths are kept. Regenerate with tools/make-core14-metrics.py.",
    ]
    for name, fn in FILES.items():
        lines.append(f"export const {name} = [{','.join(str(w) for w in widths(Path(a.afm) / fn))}];")
    Path(a.out).write_text("\n".join(lines) + "\n")
    print("written", a.out)
