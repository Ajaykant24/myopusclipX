"""File helpers: write wav, measure loudness with ffmpeg (EBU R128), normalise, encode, peak position."""
import json
import re
import subprocess
import wave
from pathlib import Path

import numpy as np

from dsp import SR


def write_wav(path, x, stereo=True):
    x = np.clip(x, -1, 1)
    data = (x * 32767).astype("<i2")
    if stereo:
        data = np.repeat(data[:, None], 2, axis=1).reshape(-1)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2 if stereo else 1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(data.tobytes())


def ffmpeg(*args):
    return subprocess.run(["ffmpeg", "-v", "error", "-y", *args], check=True, capture_output=True)


def loudness(path, pad_to=3.0):
    """Integrated loudness (LUFS) and true peak (dBTP). Short files are padded with silence so the 400 ms
    measurement window exists; silence is gated out, so the number is the sound's own loudness."""
    proc = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-af", f"apad=whole_dur={pad_to},ebur128=peak=true", "-f", "null", "-"],
        capture_output=True, text=True)
    text = proc.stderr
    i = re.findall(r"I:\s+(-?[\d.]+) LUFS", text)
    p = re.findall(r"Peak:\s+(-?[\d.]+) dBFS", text)
    return (float(i[-1]) if i else -70.0), (float(p[-1]) if p else 0.0)


def peak_ms(x):
    """Where the loudest part is (ms from the start), smoothed over 3 ms."""
    k = max(1, int(0.003 * SR))
    env = np.convolve(np.abs(x), np.ones(k) / k, mode="same")
    return int(round(float(np.argmax(env)) / SR * 1000))


def normalise_flac(x, out_path, target_lufs=-16.0, tmp_dir=Path("/tmp")):
    """Write x as stereo flac at target loudness (peak-limited to -1 dBFS). Returns (lufs, peak_db)."""
    tmp = Path(tmp_dir) / "ae_tmp.wav"
    write_wav(tmp, x)
    lufs, _ = loudness(tmp)
    gain = target_lufs - lufs
    filt = f"volume={gain:.2f}dB,alimiter=limit=0.8:attack=1:release=20:level=disabled"
    ffmpeg("-i", str(tmp), "-af", filt, "-c:a", "flac", "-compression_level", "8", str(out_path))
    return loudness(out_path)


def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", str(path)], capture_output=True, text=True).stdout
    return float(json.loads(out)["format"]["duration"])
