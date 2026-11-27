"""Writes the template catalogue the web app's style picker reads: python tools/export_catalog.py ../../frontend/captionTemplates.json

It is `catalog()` plus what the picker needs to show sensible controls: the thumbnail file name (the kit's
previews/NN-<id>.jpg numbering), the list of font files (the browser preview loads them from /caption-fonts), the template's own y / size / colour / spoken-word colour, and whether the
spoken word gets a box (then the highlight colour control changes the box colour instead)."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "vendor"))

from caption_engine.engine import catalog  # noqa: E402
from caption_engine.engine import FONTS  # noqa: E402
from caption_engine.templates import TEMPLATES  # noqa: E402

out = []
for i, item in enumerate(catalog(), start=1):
    t = TEMPLATES[item["id"]]
    active = t.get("active") or {}
    box = active.get("box") if isinstance(active, dict) else None
    out.append({
        **item,
        "thumb": f"{i:02d}-{item['id']}.jpg",
        "y": t.get("y", 0.68),
        "size": t.get("size", 0.09),
        "color": t.get("color", "FFFFFF"),
        "activeColor": (box or {}).get("color") if box else (active.get("color") if isinstance(active, dict) else None),
        "activeBox": bool(box),
    })
path = sys.argv[1] if len(sys.argv) > 1 else "captionTemplates.json"
with open(path, "w", encoding="utf-8") as f:
    fonts = sorted(n for n in os.listdir(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "fonts")) if n.lower().endswith(".ttf"))
    json.dump({"templates": out, "modes": ["word", "two", "three", "line", "sentence"], "fonts": fonts,
               "fontFamilies": {family: file for (file, family, _b, _i) in FONTS.values()}}, f, indent=1)
print(path, len(out))
