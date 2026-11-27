"""Fetches the Fluent Emoji 3D pictures the auto emoji uses (Microsoft, MIT) into emoji/*.png (192 px).

  git clone --depth 1 --filter=blob:none --no-checkout https://github.com/microsoft/fluentui-emoji /tmp/fluent
  python tools/fetch_emoji.py /tmp/fluent

Run once by a developer; the PNGs are committed. Folders that do not exist (the names are matched ignoring case) are listed and skipped.
"""
import os
import subprocess
import sys

KIT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, KIT)
from caption_engine import emoji  # noqa: E402

repo = sys.argv[1]
tree = subprocess.run(["git", "-C", repo, "ls-tree", "-r", "--name-only", "HEAD", "assets"], capture_output=True, text=True, check=True).stdout.splitlines()
png = [p for p in tree if "/3D/" in p and p.endswith(".png")]
by_folder = {}
for p in png:
    parts = p.split("/")
    folder = parts[1]
    # emoji with skin tones have assets/<Name>/<Tone>/3D/...: take the Default one
    if len(parts) > 4 and parts[2].lower() != "default":
        continue
    by_folder[folder.lower()] = p

os.makedirs(emoji.EMOJI_DIR, exist_ok=True)
missing = []
for folder in sorted(set(emoji.GROUPS)):
    path = by_folder.get(folder.lower())
    if not path:
        missing.append(folder)
        continue
    raw = subprocess.run(["git", "-C", repo, "show", f"HEAD:{path}"], capture_output=True, check=True).stdout
    tmp = os.path.join(emoji.EMOJI_DIR, "_tmp.png")
    open(tmp, "wb").write(raw)
    out = os.path.join(emoji.EMOJI_DIR, f"{emoji.slug(folder)}.png")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", tmp, "-vf", "scale=192:192:flags=lanczos", out], check=True)
    os.remove(tmp)
print(f"{len(emoji.GROUPS) - len(missing)} pictures written to {emoji.EMOJI_DIR}")
if missing:
    print("not found in Fluent Emoji (remove or rename in emoji.GROUPS):", ", ".join(missing))
