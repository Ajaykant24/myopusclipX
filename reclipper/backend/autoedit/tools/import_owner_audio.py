"""Imports the two files the owner supplied (confirmed free to use):
  - preview_all_sfx.mp3  : a sampler of sound effects separated by silence -> cut into single sounds, auto-tagged, -16 LUFS
  - funny_sneaky_1.mp3   : a 40 s music loop -> copied into the music library (-18 LUFS)
Usage: python3 import_owner_audio.py <sfx_sampler.mp3> <music.mp3>"""
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

from dsp import SR, trim_silence, fade_edges
from audio_io import normalise_flac, loudness, peak_ms, duration, ffmpeg

ROOT = Path(__file__).resolve().parent.parent
LICENSE = "owner-supplied (the owner confirmed these files are free to use)"


def decode(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype="<f4").astype(np.float64)


def segments(path, noise_db=-45, min_gap=0.25):
    text = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-af", f"silencedetect=noise={noise_db}dB:d={min_gap}", "-f", "null", "-"], capture_output=True, text=True).stderr
    starts = [float(v) for v in re.findall(r"silence_start: ([\d.]+)", text)]
    ends = [float(v) for v in re.findall(r"silence_end: ([\d.]+)", text)]
    total = duration(path)
    segs, cursor = [], 0.0
    for s, e in zip(starts, ends):
        if s - cursor > 0.04:
            segs.append((cursor, s))
        cursor = e
    if total - cursor > 0.04:
        segs.append((cursor, total))
    return segs


def classify(x):
    n = len(x)
    dur = n / SR
    k = max(1, int(0.01 * SR))
    env = np.convolve(np.abs(x), np.ones(k) / k, mode="same")
    pk = float(np.argmax(env)) / n
    spec = np.abs(np.fft.rfft(x * np.hanning(n))) + 1e-12
    f = np.fft.rfftfreq(n, 1 / SR)
    centroid = float((spec * f).sum() / spec.sum())
    flat = float(np.exp(np.mean(np.log(spec))) / np.mean(spec))
    tonal = flat < 0.06
    if pk < 0.18:
        if tonal and centroid > 700:
            return ["ding", "win"], "peak", "tonal hit"
        if centroid < 260:
            return ["boom", "impact"], "peak", "low hit"
        if dur < 0.22:
            return ["pop", "ui"], "peak", "short click"
        return ["impact", "comedic"], "peak", "hit"
    if pk > 0.7:
        return ["riser", "tension"], "end", "rising"
    if not tonal:
        return ["whoosh", "transition"], "end", "sweep"
    return ["comedic"], "peak", "tonal"


def main(sfx_path, music_path):
    out_dir = ROOT / "assets" / "sfx"
    x = decode(sfx_path)
    entries = []
    for i, (a, b) in enumerate(segments(sfx_path), 1):
        clip = trim_silence(x[int(a * SR): int(b * SR)], -50, 0.03)
        if len(clip) < 0.04 * SR:
            continue
        clip = fade_edges(clip, 0.005, 0.02)
        clip = clip / (np.max(np.abs(clip)) or 1)
        tags, anchor, note = classify(clip)
        sid = f"owner_{i:03d}"
        path = out_dir / f"{sid}.flac"
        lufs, peak = normalise_flac(clip, path, -16.0)
        entries.append({"id": sid, "file": f"sfx/{sid}.flac", "type": "owner_" + tags[0], "tags": tags + ["owner"], "anchor": anchor,
                        "duration": round(duration(path), 3), "lufs": round(lufs, 1), "peak_db": round(peak, 1),
                        "onset_offset_ms": peak_ms(clip) if anchor == "peak" else 0, "license": LICENSE,
                        "source": f"preview_all_sfx.mp3 {a:.2f}-{b:.2f}s", "auto_tagged": note})
    (ROOT / "catalog.sfx.owner.json").write_text(json.dumps(entries, indent=1))
    print(len(entries), "owner sounds")
    # music: copy as is (already -18 LUFS, 48 kHz stereo)
    dst = ROOT / "assets" / "music" / "owner_funny_sneaky_01.mp3"
    ffmpeg("-i", str(music_path), "-c:a", "copy", str(dst))
    lufs, peak = loudness(dst, 0)
    meta = [{"id": "owner_funny_sneaky_01", "file": "music/owner_funny_sneaky_01.mp3", "mood": "funny", "moods": ["funny", "sneaky"], "energy": 2,
             "bpm": None, "loopable": False, "duration": round(duration(dst), 2), "lufs": round(lufs, 1), "peak_db": round(peak, 1),
             "license": LICENSE, "source": "funny_sneaky_1.mp3"}]
    (ROOT / "catalog.music.owner.json").write_text(json.dumps(meta, indent=1))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
