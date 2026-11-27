"""Render a preview clip + thumbnail for every template, a contact sheet, a reel and a modes demo.

python tools/render_previews.py [--out previews] [--size 720x1280] [--templates a,b,c]
"""
import argparse
import os
import subprocess
import sys

KIT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, KIT)

from caption_engine import build_ass, catalog, ffmpeg_filter, load_words  # noqa: E402

WORDS = load_words(os.path.join(KIT, "examples", "sample-words.json"))
DUR = WORDS[-1]["end"] + 0.8
SNAP = {"chat-bubble": 10.3, "terminal": 3.6, "lower-third": 2.4}  # moments that show each style best


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"command failed: {' '.join(cmd[:6])}...\n{r.stderr[-1500:]}")


def background(path, w, h):
    run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i",
         f"gradients=s={w}x{h}:c0=0x1d2b64:c1=0x6a1b9a:c2=0x0f766e:c3=0x111827:n=4:speed=0.012:duration={DUR}:rate=30",
         "-vf", "vignette=PI/4", "-c:v", "libx264", "-preset", "fast", "-crf", "24", "-pix_fmt", "yuv420p", path])


def label(n, name, sub, w):
    s = w / 540
    esc = lambda x: x.replace(":", "\\:").replace("'", "")
    font = os.path.join(KIT, "fonts", "Inter-Bold.ttf").replace(":", "\\:")
    return (f"drawbox=x=0:y=0:w=iw:h={int(74 * s)}:color=black@0.55:t=fill,"
            f"drawtext=fontfile='{font}':text='{n:02d}  {esc(name)}':x={int(24 * s)}:y={int(16 * s)}:fontsize={int(26 * s)}:fontcolor=white,"
            f"drawtext=fontfile='{font}':text='{esc(sub)}':x={int(24 * s)}:y={int(49 * s)}:fontsize={int(15 * s)}:fontcolor=0x9BE7C4")


def render(bg, out, ass_text, w, h, lab):
    ass = out[:-4] + ".ass"
    open(ass, "w", encoding="utf-8").write(ass_text)
    run(["ffmpeg", "-y", "-v", "error", "-i", bg, "-vf", ffmpeg_filter(ass) + "," + lab,
         "-c:v", "libx264", "-preset", "fast", "-crf", "26", "-pix_fmt", "yuv420p", out])


def sheet(frames, out, cols, tile_w):
    tile_h = int(tile_w * 16 / 9) // 2 * 2
    inputs = sum((["-i", f] for f in frames), [])
    scaled = "".join(f"[{i}:v]scale={tile_w}:{tile_h}[s{i}];" for i in range(len(frames)))
    lay = "|".join(f"{(i % cols) * tile_w}_{(i // cols) * tile_h}" for i in range(len(frames)))
    pads = "".join(f"[s{i}]" for i in range(len(frames)))
    run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex",
         f"{scaled}{pads}xstack=inputs={len(frames)}:layout={lay}:fill=black", out])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(KIT, "previews"))
    ap.add_argument("--size", default="720x1280")
    ap.add_argument("--templates")
    ap.add_argument("--keep-clips", action="store_true", help="keep one .mp4/.ass per template")
    a = ap.parse_args()
    w, h = (int(v) for v in a.size.split("x"))
    a.out = os.path.abspath(a.out)
    os.makedirs(a.out, exist_ok=True)
    bg = os.path.join(a.out, "_background.mp4")
    background(bg, w, h)
    cat = catalog()
    if a.templates:
        cat = [c for c in cat if c["id"] in a.templates.split(",")]
    clips, frames = [], []
    for n, c in enumerate(cat, 1):
        clip = os.path.join(a.out, f"{n:02d}-{c['id']}.mp4")
        sub = f"{c['mode']} mode  ·  {', '.join(c['tags'])}"
        render(bg, clip, build_ass(WORDS, c["id"], w, h), w, h, label(n, c["name"], sub, w))
        png = clip[:-4] + ".jpg"
        run(["ffmpeg", "-y", "-v", "error", "-ss", str(SNAP.get(c["id"], 2.25)), "-i", clip, "-frames:v", "1", "-q:v", "3", png])
        clips.append(clip)
        frames.append(png)
        print(f"{n:02d} {c['id']}")
    for i in range(0, len(frames), 12):
        sheet(frames[i:i + 12], os.path.join(a.out, f"sheet-{i // 12 + 1}.jpg"), 6, 300)
    lst = os.path.join(a.out, "_list.txt")
    open(lst, "w").write("".join(f"file '{c}'\noutpoint 6.5\n" for c in clips))
    run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", lst, "-c:v", "libx264", "-preset", "fast",
         "-crf", "28", "-pix_fmt", "yuv420p", os.path.join(a.out, "reel-all-templates.mp4")])

    # Appearance modes, shown with one template.
    mode_frames = []
    for n, mode in enumerate(["word", "two", "three", "line", "sentence"], 1):
        clip = os.path.join(a.out, f"mode-{mode}.mp4")
        render(bg, clip, build_ass(WORDS, "karaoke-pop", w, h, mode=mode), w, h,
               label(n, f"Mode: {mode}", "same template, different grouping", w))
        png = clip[:-4] + ".jpg"
        run(["ffmpeg", "-y", "-v", "error", "-ss", "2.25", "-i", clip, "-frames:v", "1", "-q:v", "3", png])
        mode_frames.append(png)
    sheet(mode_frames, os.path.join(a.out, "sheet-modes.jpg"), 5, 300)
    run(["ffmpeg", "-y", "-v", "error", *sum((["-i", os.path.join(a.out, f"mode-{m}.mp4")] for m in
                                                ["word", "two", "three", "line", "sentence"]), []),
         "-filter_complex", "".join(f"[{i}:v]scale=288:512[m{i}];" for i in range(5)) +
         "[m0][m1][m2][m3][m4]hstack=inputs=5", "-c:v", "libx264", "-crf", "26", "-pix_fmt", "yuv420p",
         os.path.join(a.out, "reel-modes.mp4")])
    scratch = [bg, lst] + [p for p in mode_frames]
    if not a.keep_clips:
        for c in clips + [os.path.join(a.out, f"mode-{m}.mp4") for m in ["word", "two", "three", "line", "sentence"]]:
            scratch += [c, c[:-4] + ".ass"]
    for f in scratch:
        os.remove(f)


if __name__ == "__main__":
    main()
