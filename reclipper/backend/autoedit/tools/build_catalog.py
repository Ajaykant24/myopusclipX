"""Merges the generated / owner-supplied / downloaded catalogs into the three files the app reads, checks every entry
has a licence and an existing file, and writes LICENSES.md.   Run after any of the make_* / import_* / fetch_* scripts."""
import glob
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KINDS = {"sfx": "catalog.sfx.*.json", "music": "catalog.music.*.json", "stickers": "catalog.stickers.*.json"}


def main():
    problems, merged = [], {}
    for kind, pattern in KINDS.items():
        items = []
        for f in sorted(glob.glob(str(ROOT / pattern))):
            if f.endswith(f"catalog.{kind}.json"):
                continue
            items += json.load(open(f))
        seen = set()
        for e in items:
            if e["id"] in seen:
                problems.append(f"duplicate id {e['id']}")
            seen.add(e["id"])
            if not e.get("license"):
                problems.append(f"{e['id']}: no licence")
            if not (ROOT / "assets" / e["file"]).exists():
                problems.append(f"{e['id']}: file missing {e['file']}")
        merged[kind] = items
        (ROOT / f"catalog.{kind}.json").write_text(json.dumps(items, indent=1))
        print(kind, len(items))
    if problems:
        print("\n".join(problems))
        sys.exit(1)
    lines = ["# Auto-Edit asset licences", "",
             "Every file in `assets/` has a recorded licence in its catalog (`catalog.sfx.json`, `catalog.music.json`, `catalog.stickers.json`).",
             "`tools/build_catalog.py` refuses to build if any file has no licence. If a licence is not clear, the file is not included.", ""]
    for kind, items in merged.items():
        groups = {}
        for e in items:
            groups.setdefault(e["license"], []).append(e["id"])
        lines.append(f"## {kind}")
        for lic, ids in groups.items():
            lines.append(f"- **{lic}**: {len(ids)} files ({ids[0]} ... {ids[-1]})")
        lines.append("")
    lines += ["## Credits required",
              "- Noto Animated Emoji (Google) are CC BY 4.0: if you run `tools/fetch_autoedit_assets.js` and keep them, show this line on the About page: "
              "\"Animated emoji by Google (Noto Emoji), CC BY 4.0\".",
              "- Microsoft Fluent Emoji (3D) are MIT: keep the licence text the fetch script saves in `assets/stickers/fluent-LICENSE`.",
              "- Fonts used to draw the text stickers (Anton, Archivo Black) are SIL OFL 1.1 (see `backend/caption-kit/fonts/licenses`).",
              "- The sound effects and music made by `make_sfx.py` / `make_music.py` are ours and CC0.",
              "- `owner_*` sounds and `owner_funny_sneaky_01` were supplied by the owner, who confirmed they are free to use.",
              "- Not used on purpose: Meta MusicGen (non-commercial model licence) and any ripped meme / TikTok sounds."]
    (ROOT / "LICENSES.md").write_text("\n".join(lines) + "\n")


main()
