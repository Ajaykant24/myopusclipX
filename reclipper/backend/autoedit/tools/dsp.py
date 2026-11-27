"""Small numpy DSP kit for the Auto-Edit assets (no scipy). Everything is seeded, so the files can be rebuilt exactly.
All signals are float64 mono arrays at SR; helpers return arrays, never touch files (see audio_io.py)."""
import numpy as np

SR = 48000
TAU = 2 * np.pi


def rng(seed):
    return np.random.default_rng(seed)


def t_axis(seconds):
    return np.arange(int(round(seconds * SR))) / SR


def noise(seconds, seed=0):
    return rng(seed).standard_normal(int(round(seconds * SR)))


def exp_env(n, decay_s, attack_s=0.002):
    t = np.arange(n) / SR
    env = np.exp(-t / max(decay_s, 1e-4))
    a = max(1, int(attack_s * SR))
    env[:a] *= np.linspace(0, 1, a)
    return env


def bump(n, centre, width):
    """Gaussian amplitude bump over n samples; centre/width are 0..1 of the length."""
    x = np.linspace(0, 1, n)
    return np.exp(-0.5 * ((x - centre) / width) ** 2)


def bandpass(x, lo, hi):
    """Zero-phase FFT band-pass (hard edges softened by a short taper)."""
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    mask = np.clip((f - lo) / max(lo * 0.2, 20), 0, 1) * np.clip((hi - f) / max(hi * 0.2, 20), 0, 1)
    return np.fft.irfft(spec * mask, len(x))


def lowpass(x, cutoff):
    return bandpass(x, 1, cutoff)


def highpass(x, cutoff):
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    mask = np.clip((f - cutoff) / max(cutoff * 0.2, 20), 0, 1)
    return np.fft.irfft(spec * mask, len(x))


def sweep(n, f0, f1, curve="exp"):
    """Sine whose frequency glides f0 -> f1."""
    x = np.linspace(0, 1, n)
    if curve == "exp":
        f = f0 * (f1 / f0) ** x
    else:
        f = f0 + (f1 - f0) * x
    phase = TAU * np.cumsum(f) / SR
    return np.sin(phase)


def swept_noise(seconds, lo_start, lo_end, ratio=3.0, seed=0, bands=14):
    """Band-limited noise whose pass-band glides from lo_start to lo_end (whooshes, risers)."""
    base = noise(seconds, seed)
    n = len(base)
    out = np.zeros(n)
    centres = np.geomspace(min(lo_start, lo_end), max(lo_start, lo_end), bands)
    for k, c in enumerate(centres):
        band = bandpass(base, c / ratio ** 0.5, c * ratio ** 0.5)
        pos = (np.log(c) - np.log(centres[0])) / max(np.log(centres[-1]) - np.log(centres[0]), 1e-9)
        if lo_start > lo_end:
            pos = 1 - pos
        out += band * bump(n, pos, 0.16)
    return out


def modal(freqs, decays, amps, seconds, detune=0.0, seed=0):
    """Bell / mallet style: a sum of decaying sines."""
    n = int(seconds * SR)
    t = np.arange(n) / SR
    r = rng(seed)
    out = np.zeros(n)
    for f, d, a in zip(freqs, decays, amps):
        out += a * np.exp(-t / d) * np.sin(TAU * f * (1 + detune * r.standard_normal()) * t + r.uniform(0, TAU))
    return out


def saw_additive(freq, n, harmonics=12, falloff=1.0, vib=0.0, vib_hz=5.5):
    t = np.arange(n) / SR
    f = freq * (1 + vib * np.sin(TAU * vib_hz * t)) if vib else freq
    phase = TAU * np.cumsum(np.full(n, 1.0) * f) / SR if np.ndim(f) == 0 else TAU * np.cumsum(f) / SR
    out = np.zeros(n)
    for h in range(1, harmonics + 1):
        if freq * h < SR * 0.45:
            out += np.sin(h * phase) / h ** falloff
    return out


def fade_edges(x, fade_in=0.005, fade_out=0.02):
    x = x.copy()
    a = min(len(x), int(fade_in * SR))
    b = min(len(x), int(fade_out * SR))
    if a:
        x[:a] *= np.linspace(0, 1, a)
    if b:
        x[-b:] *= np.linspace(1, 0, b)
    return x


def trim_silence(x, threshold_db=-55.0, keep_tail=0.01):
    peak = np.max(np.abs(x)) or 1.0
    thr = peak * 10 ** (threshold_db / 20)
    idx = np.where(np.abs(x) > thr)[0]
    if not len(idx):
        return x
    return x[idx[0]: min(len(x), idx[-1] + int(keep_tail * SR))]


def soft_limit(x, ceiling=0.89):
    return np.tanh(x / ceiling) * ceiling if np.max(np.abs(x)) > ceiling else x


def mix_at(dst, src, t0, gain=1.0):
    i = int(t0 * SR)
    if i >= len(dst):
        return dst
    j = min(len(dst), i + len(src))
    dst[i:j] += src[: j - i] * gain
    return dst
