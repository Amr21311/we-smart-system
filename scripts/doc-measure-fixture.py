#!/usr/bin/env python3
"""Phase 3 measurement fixture: dump PDF text geometry (spans) as JSON.

Usage:
  venv/bin/python scripts/doc-measure-fixture.py <pdf> <out.json> [pages csv]

Each page: {page, width, height, imageCount, items:[{text,x,y,w,h,fontSize}]}
Coordinates are top-left origin (y down), matching js/doccore.js.
PyMuPDF is used ONLY as a measurement harness for the JS engine; the
shipped engine reads the same geometry shape from pdf.js in the browser.
"""
import json
import sys

import pymupdf


def page_items(page):
    items = []
    d = page.get_text("dict")
    for block in d.get("blocks", []):
        for line in block.get("lines", []):
            for span in line.get("spans", []):
                text = span.get("text", "")
                if not text.strip():
                    continue
                x0, y0, x1, y1 = span["bbox"]
                items.append({
                    "text": text,
                    "x": round(x0, 2), "y": round(y0, 2),
                    "w": round(x1 - x0, 2), "h": round(y1 - y0, 2),
                    "fontSize": round(span.get("size", y1 - y0), 2),
                })
    return items


def main():
    pdf_path, out_path = sys.argv[1], sys.argv[2]
    wanted = None
    if len(sys.argv) > 3 and sys.argv[3]:
        wanted = {int(x) for x in sys.argv[3].split(",")}
    doc = pymupdf.open(pdf_path)
    pages = []
    for i, page in enumerate(doc, start=1):
        if wanted and i not in wanted:
            continue
        pages.append({
            "page": i,
            "width": round(page.rect.width, 2),
            "height": round(page.rect.height, 2),
            "imageCount": len(page.get_images(full=True)),
            "items": page_items(page),
        })
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump({"source": pdf_path, "pages": pages}, f, ensure_ascii=False)
    print(f"wrote {len(pages)} pages -> {out_path}")


if __name__ == "__main__":
    main()
