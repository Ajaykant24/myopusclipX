"""CLI: python -m caption_engine {list|ass|burn|emoji} ..."""
import argparse
import json
import sys

from .engine import MODES, build_ass, catalog, emoji_overlays
from .io import burn, load_words


def main(argv=None):
    p = argparse.ArgumentParser(prog="caption_engine", description="Word-synced animated captions")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list", help="print the template catalogue as JSON")
    for name in ("ass", "burn", "emoji"):
        s = sub.add_parser(name)
        s.add_argument("--words", required=True, help="word timings JSON (Whisper/WhisperX/plain list)")
        s.add_argument("--template", required=True)
        s.add_argument("--mode", choices=list(MODES), help="word | two | three | line | sentence")
        s.add_argument("--overrides", help='JSON, e.g. \'{"y": 0.5, "active": {"color": "FF0000"}}\'')
        s.add_argument("--out", required=True)
        if name == "emoji":
            s.add_argument("--size", default="1080x1920")
        elif name == "ass":
            s.add_argument("--size", default="1080x1920", help="WIDTHxHEIGHT of the video")
        else:
            s.add_argument("--video", required=True)
            s.add_argument("--keep-ass", help="also save the generated .ass here")
    a = p.parse_args(argv)
    if a.cmd == "list":
        json.dump(catalog(), sys.stdout, indent=2)
        print()
        return
    overrides = json.loads(a.overrides) if a.overrides else None
    if a.cmd == "emoji":
        w, h = (int(v) for v in a.size.lower().split("x"))
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump(emoji_overlays(load_words(a.words), a.template, w, h, mode=a.mode, overrides=overrides), f)
        print(a.out)
        return
    if a.cmd == "ass":
        w, h = (int(v) for v in a.size.lower().split("x"))
        with open(a.out, "w", encoding="utf-8") as f:
            f.write(build_ass(load_words(a.words), a.template, w, h, mode=a.mode, overrides=overrides))
    else:
        burn(a.video, a.words, a.template, a.out, mode=a.mode, overrides=overrides, keep_ass=a.keep_ass)
    print(a.out)


if __name__ == "__main__":
    main()
