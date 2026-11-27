"""Word re-timing: nudges each caption word to where it is really spoken in the audio.

Whisper's own word times are loose: a word's start is often 100-250 ms early or late, and its end can stretch into the silence after it.
Every caption template draws a word exactly at its start, so that drift is what reads as "subtitles out of sync".

This looks at the clip's audio (energy over time) and, per word:
  - start: snaps to the nearest real voice onset (silence -> speech) within +-MAX_MOVE seconds of Whisper's time, when there is one;
  - end:   never later than the next word's start, and pulled back from trailing silence to where the voice stops.
Words in the middle of an unbroken phrase have no onset to find and keep Whisper's times. Nothing moves further than MAX_MOVE, the order is
kept, and any problem (no audio, no numpy, mostly silence, a very flat recording) returns the words exactly as they came.

Plain signal processing (short-time energy and a threshold), written for this project. Needs numpy (faster-whisper brings it) and ffmpeg.

Usage: python3 word_retime.py <media> <words.json> <out.json>
       python3 word_retime.py --report <media> <words.json>     (prints what it would change, per word)
words.json is a list of {"word", "start", "end"}, or an object with a "words" list. out.json is {"words": [...], "stats": {...}}.
Set WORD_RETIME=0 to turn it off.
"""
import json
import os
import subprocess
import sys

SR = 16000
HOP = 160              # 10 ms
WIN = 400              # 25 ms
MAX_MOVE = 0.15        # a word start never moves further than this (seconds)
MIN_WORD = 0.06        # shortest word after re-timing (seconds)
MIN_DYNAMIC_DB = 12.0  # speech must stand this far above the noise floor, or the recording is too flat to trust
RISE_DB = 6.0          # an onset is a rise of at least this much over ~60 ms
TAIL_FRAMES = 4        # this many quiet frames in a row at a word's end count as silence after it


def _numpy():
    import numpy as np  # noqa: PLC0415 - imported late so a missing numpy just disables the step

    return np


def energy_db(audio):
    """Short-time energy in dB, one value per 10 ms hop, lightly smoothed."""
    np = _numpy()
    n = len(audio)
    if n < WIN:
        return np.zeros(0)
    frames = 1 + (n - WIN) // HOP
    sq = np.concatenate(([0.0], np.cumsum(audio.astype(np.float64) ** 2)))
    starts = np.arange(frames) * HOP
    rms = np.sqrt((sq[starts + WIN] - sq[starts]) / WIN)
    db = 20.0 * np.log10(rms + 1e-5)
    kernel = np.ones(3) / 3.0
    return np.convolve(np.pad(db, 1, mode="edge"), kernel, mode="valid")


def _levels(db):
    np = _numpy()
    floor = float(np.percentile(db, 10))
    loud = float(np.percentile(db, 90))
    return floor, loud


def retime(words, audio):
    """Returns (new_words, stats). `words` are dicts with word/start/end; `audio` is float32 mono at 16 kHz."""
    np = _numpy()
    stats = {"applied": False, "reason": "", "moved": 0, "mean_shift_ms": 0.0, "ends_trimmed": 0}
    out = [dict(w) for w in words]
    if not out:
        stats["reason"] = "no words"
        return out, stats
    db = energy_db(audio)
    if len(db) < 20:
        stats["reason"] = "audio too short"
        return out, stats
    floor, loud = _levels(db)
    if loud - floor < MIN_DYNAMIC_DB:
        stats["reason"] = "recording too flat to tell speech from background"
        return out, stats
    thr = floor + max(RISE_DB, 0.3 * (loud - floor))
    frames = len(db)
    radius = int(round(MAX_MOVE / (HOP / SR)))
    frame_s = HOP / SR

    shifts = []
    prev_start = 0.0
    for i, w in enumerate(out):
        s, e = float(w["start"]), float(w["end"])
        nxt = float(out[i + 1]["start"]) if i + 1 < len(out) else None
        f0 = int(round(s / frame_s))
        lo = max(2, f0 - radius, int(round((prev_start + MIN_WORD) / frame_s)))
        hi = min(frames - 4, f0 + radius)
        if nxt is not None:
            hi = min(hi, int(round((nxt - MIN_WORD) / frame_s)))
        best = None
        for j in range(lo, hi + 1):
            # a rising crossing of the voice threshold with a real rise around it (not a wobble near the threshold)
            if db[j - 1] < thr <= db[j] and db[min(frames - 1, j + 3)] - db[max(0, j - 3)] >= RISE_DB:
                if best is None or abs(j - f0) < abs(best - f0):
                    best = j
        if best is not None:
            new_start = max(prev_start, best * frame_s)
            if abs(new_start - s) <= MAX_MOVE + 1e-9:
                if abs(new_start - s) >= 0.005:
                    shifts.append(abs(new_start - s))
                s = new_start
        # end: not past the next word, and not into silence after the voice stops
        new_end = max(s + MIN_WORD, e)
        if nxt is not None:
            new_end = min(new_end, max(s + MIN_WORD, nxt))
        fs, fe = int(s / frame_s), min(frames - 1, int(new_end / frame_s))
        if fe - fs > TAIL_FRAMES:
            seg = db[fs:fe + 1] >= thr
            voiced = np.nonzero(seg)[0]
            if len(voiced) and fe - (fs + int(voiced[-1])) >= TAIL_FRAMES:
                trimmed = (fs + int(voiced[-1])) * frame_s + 0.04
                if trimmed >= s + MIN_WORD and trimmed < new_end:
                    new_end = trimmed
                    stats["ends_trimmed"] += 1
        w["start"], w["end"] = round(s, 3), round(new_end, 3)
        prev_start = s
    # a word never runs into the next one
    for i in range(len(out) - 1):
        out[i]["end"] = round(min(out[i]["end"], max(out[i]["start"], out[i + 1]["start"])), 3)
    stats.update(applied=True, moved=len(shifts), mean_shift_ms=round(1000.0 * (sum(shifts) / len(shifts)), 1) if shifts else 0.0)
    return out, stats


def load_audio(media):
    np = _numpy()
    proc = subprocess.run(["ffmpeg", "-v", "error", "-i", media, "-vn", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                          capture_output=True, timeout=120, check=True)
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def _read_words(path):
    with open(path, "r", encoding="utf-8") as handle:
        data = json.load(handle)
    words = data.get("words", []) if isinstance(data, dict) else data
    return [w for w in words if isinstance(w, dict) and "start" in w and "end" in w and "word" in w]


def main(argv):
    report = len(argv) > 1 and argv[1] == "--report"
    args = argv[2:] if report else argv[1:]
    if len(args) < 2 or (not report and len(args) < 3):
        print(__doc__, file=sys.stderr)
        return 2
    media, words_path = args[0], args[1]
    words = _read_words(words_path)
    result, stats = words, {"applied": False, "reason": "off (WORD_RETIME=0)"}
    if os.environ.get("WORD_RETIME", "1") != "0":
        try:
            result, stats = retime(words, load_audio(media))
        except Exception as error:  # noqa: BLE001 - any failure keeps the original words
            result, stats = words, {"applied": False, "reason": f"{type(error).__name__}: {str(error)[:120]}"}
    if report:
        for before, after in zip(words, result):
            ds = round((after["start"] - before["start"]) * 1000)
            de = round((after["end"] - before["end"]) * 1000)
            print(f"{before['start']:8.3f}  {before['word']:<16} start {ds:+5d} ms   end {de:+5d} ms")
        print(json.dumps(stats))
        return 0
    with open(args[2], "w", encoding="utf-8") as handle:
        json.dump({"words": result, "stats": stats}, handle)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
