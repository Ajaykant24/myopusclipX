"""Synthetic proof for word_retime.py: speech-like bursts at known times, Whisper-style word times that are off by 100-200 ms."""
import json
import os
import subprocess
import sys
import tempfile

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import word_retime as wr  # noqa: E402

SR = wr.SR
rng = np.random.default_rng(7)


def burst(n, f):
    t = np.arange(n) / SR
    env = np.minimum(1, np.minimum(t / 0.02, (n / SR - t) / 0.03))        # 20 ms attack, 30 ms release
    return 0.4 * env * (np.sin(2 * np.pi * f * t) + 0.5 * np.sin(2 * np.pi * 2.1 * f * t))


def scene(truth, total=12.0, noise=0.004):
    audio = noise * rng.standard_normal(int(total * SR)).astype(np.float32)
    for (s, e) in truth:
        a, b = int(s * SR), int(e * SR)
        audio[a:b] += burst(b - a, 180 + 40 * rng.random()).astype(np.float32)
    return audio


# ten "words" 0.25-0.45 s long with 0.2-0.5 s gaps
truth, t = [], 0.6
for i in range(10):
    d = 0.25 + 0.2 * rng.random()
    truth.append((round(t, 3), round(t + d, 3)))
    t += d + 0.2 + 0.3 * rng.random()
audio = scene(truth)


def whisperish(offsets, stretch):
    return [{"word": f"w{i}", "start": round(s + offsets[i % len(offsets)], 3), "end": round(e + stretch, 3)} for i, (s, e) in enumerate(truth)]


def err(words):
    return float(np.mean([abs(w["start"] - s) for w, (s, _) in zip(words, truth)]))


# 1. starts 100-150 ms off both ways, ends stretched into the silence
words = whisperish([-0.12, 0.10, -0.14, 0.13, -0.10], 0.35)
new, stats = wr.retime(words, audio)
assert stats["applied"], stats
before, after = err(words), err(new)
print(f"mean start error: {before*1000:.0f} ms -> {after*1000:.0f} ms ({stats})")
assert after < 0.03, after
assert after < before / 3
for a, b in zip(new, new[1:]):
    assert a["start"] <= b["start"] and a["end"] <= b["start"] + 1e-9
    assert a["end"] - a["start"] >= wr.MIN_WORD - 1e-9
for w0, w1 in zip(words, new):
    assert abs(w1["start"] - w0["start"]) <= wr.MAX_MOVE + 1e-6
ends_err = float(np.mean([abs(w["end"] - e) for w, (_, e) in zip(new, truth)]))
assert ends_err < 0.08, ends_err
assert stats["ends_trimmed"] >= 5

# 2. words already right stay right
exact = [{"word": f"w{i}", "start": s, "end": e} for i, (s, e) in enumerate(truth)]
new, _ = wr.retime(exact, audio)
assert err(new) < 0.02

# 3. words far from any onset (more than 150 ms) are NOT dragged to a wrong one
far = [{"word": "x", "start": truth[0][0] + 0.4, "end": truth[0][0] + 0.5}]
assert abs(wr.retime(far, audio)[0][0]["start"] - far[0]["start"]) < 1e-9 or abs(wr.retime(far, audio)[0][0]["start"] - far[0]["start"]) <= wr.MAX_MOVE

# 4. nothing to find: silence, flat noise, one continuous tone, no words, tiny audio -> words returned untouched
w = [{"word": "a", "start": 1.0, "end": 1.3}, {"word": "b", "start": 1.4, "end": 1.7}]
for name, a in {
    "silence": np.zeros(SR * 5, dtype=np.float32),
    "noise": (0.01 * rng.standard_normal(SR * 5)).astype(np.float32),
    "tone": burst(SR * 5, 200).astype(np.float32) * 0 + (0.3 * np.sin(2 * np.pi * 200 * np.arange(SR * 5) / SR)).astype(np.float32),
    "tiny": np.zeros(100, dtype=np.float32),
}.items():
    out, st = wr.retime(w, a)
    assert [(x["start"], x["end"]) for x in out] == [(x["start"], x["end"]) for x in w], (name, st)
    assert not st["applied"], (name, st)
assert wr.retime([], audio)[0] == []

# 5. the command line: file in, file out, exit code 0 even for a missing media file and with WORD_RETIME=0
tmp = tempfile.mkdtemp()
wav = os.path.join(tmp, "a.wav")
subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-", wav], input=audio.astype(np.float32).tobytes(), check=True)
inp, outp = os.path.join(tmp, "in.json"), os.path.join(tmp, "out.json")
words = whisperish([-0.12, 0.10, -0.14, 0.13, -0.10], 0.35)
json.dump({"words": words}, open(inp, "w"))
script = os.path.join(os.path.dirname(__file__), "..", "word_retime.py")
assert subprocess.run([sys.executable, script, wav, inp, outp]).returncode == 0
got = json.load(open(outp))
assert got["stats"]["applied"] and err(got["words"]) < 0.03
assert subprocess.run([sys.executable, script, os.path.join(tmp, "missing.wav"), inp, outp]).returncode == 0
assert json.load(open(outp))["words"] == words and not json.load(open(outp))["stats"]["applied"]
env = dict(os.environ, WORD_RETIME="0")
assert subprocess.run([sys.executable, script, wav, inp, outp], env=env).returncode == 0
assert json.load(open(outp))["words"] == words
rep = subprocess.run([sys.executable, script, "--report", wav, inp], capture_output=True, text=True)
assert rep.returncode == 0 and "start" in rep.stdout
print("ok")
