"""Shortify's Twitch / gaming cut for Reclipper.

Finds the streamer's webcam (bordered, borderless or keyed out), the game's HUD and the cutscenes in a clip and
prints the 9:16 plan as JSON on stdout:

    python twitch_cut.py CLIP.mp4 [--style split|circle|square] [--corner auto|top_left|top_right|bottom_left|bottom_right]

    {"ok": true, "video_filter": "...[0:v]...[vout]", "caption_y": 0.78, "hook_center_y": 0.33, "gaming": {...}}
    {"ok": false, "reason": "..."}     no streamer / gameplay layout for this clip: keep the regular crop

The filter graph reads ``[0:v]`` and ends in ``[vout]`` (1080x1920). The code under media/ is Shortify's own
(backend/src/media/gaming_layout.py), copied unchanged.
"""
import argparse
import json
import logging
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from media import gaming_layout  # noqa: E402


def probe(path: Path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=width,height:stream_side_data=rotation:stream_tags=rotate:format=duration", "-of", "json", str(path)],
        capture_output=True, text=True, timeout=60, check=True,
    )
    data = json.loads(out.stdout)
    stream = (data.get("streams") or [{}])[0]
    w, h = int(stream["width"]), int(stream["height"])
    rotation = int(float((stream.get("tags") or {}).get("rotate", 0) or 0))
    for side in stream.get("side_data_list") or []:
        if side.get("rotation") is not None:
            rotation = int(float(side["rotation"]))
    if abs(rotation) % 180 == 90:
        w, h = h, w
    return w, h, float((data.get("format") or {}).get("duration") or 0)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("clip")
    parser.add_argument("--style", default="split", choices=gaming_layout.GAMING_CAM_STYLES)
    parser.add_argument("--corner", default="auto", choices=gaming_layout.FACECAM_PRESETS)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, stream=sys.stderr, format="[shortify] %(message)s")
    try:
        width, height, duration = probe(Path(args.clip))
        if height > width:
            print(json.dumps({"ok": False, "reason": "portrait_source"}))
            return 0
        plan = gaming_layout.choose_gaming_layout(
            Path(args.clip), width, height, duration, cam_style=args.style, facecam_preset=args.corner,
        )
    except Exception as exc:  # noqa: BLE001 - Reclipper falls back to its regular crop
        print(json.dumps({"ok": False, "reason": f"error: {exc}"}))
        return 0
    if not plan:
        print(json.dumps({"ok": False, "reason": "no_streamer_layout"}))
        return 0
    print(json.dumps({"ok": True, "source_size": [width, height], **plan}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
