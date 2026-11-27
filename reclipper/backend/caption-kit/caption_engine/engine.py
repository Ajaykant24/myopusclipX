"""Word-synced animated captions: word timings -> ASS subtitles -> burned in with FFmpeg (libass).

Every caption is positioned per word, so any word can change colour, scale, get a box, glow,
underline or marker behind it at the exact moment it is spoken. All sizes are relative to the
video, so one template works for 9:16, 1:1 and 16:9 at any resolution.
"""
from __future__ import annotations

import math
import os
import re
from dataclasses import dataclass

from fontTools.ttLib import TTFont

from .templates import TEMPLATES

FONTS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "fonts")

# key -> (file, family name libass matches, bold flag, italic flag)
FONTS = {
    "montserrat-black": ("Montserrat-Black.ttf", "Montserrat Black", 0, 0),
    "montserrat-extrabold": ("Montserrat-ExtraBold.ttf", "Montserrat ExtraBold", 0, 0),
    "anton": ("Anton-Regular.ttf", "Anton", 0, 0),
    "bangers": ("Bangers-Regular.ttf", "Bangers", 0, 0),
    "poppins-semibold": ("Poppins-SemiBold.ttf", "Poppins SemiBold", 0, 0),
    "poppins-extrabold": ("Poppins-ExtraBold.ttf", "Poppins ExtraBold", 0, 0),
    "luckiest-guy": ("LuckiestGuy-Regular.ttf", "Luckiest Guy", 0, 0),
    "archivo-black": ("ArchivoBlack-Regular.ttf", "Archivo Black", 0, 0),
    "rubik-mono-one": ("RubikMonoOne-Regular.ttf", "Rubik Mono One", 0, 0),
    "bebas-neue": ("BebasNeue-Regular.ttf", "Bebas Neue", 0, 0),
    "permanent-marker": ("PermanentMarker-Regular.ttf", "Permanent Marker", 0, 0),
    "lexend-bold": ("Lexend-Bold.ttf", "Lexend", 1, 0),
    "nunito-extrabold": ("Nunito-ExtraBold.ttf", "Nunito ExtraBold", 0, 0),
    "playfair-italic": ("PlayfairDisplay-ExtraBoldItalic.ttf", "Playfair Display ExtraBold", 0, 1),
    "vt323": ("VT323-Regular.ttf", "VT323", 0, 0),
    "jetbrains-mono-bold": ("JetBrainsMono-Bold.ttf", "JetBrains Mono", 1, 0),
    "inter-bold": ("Inter-Bold.ttf", "Inter", 1, 0),
    "inter-extrabold": ("Inter-ExtraBold.ttf", "Inter ExtraBold", 0, 0),
    "dejavu-bold": ("DejaVuSans-Bold.ttf", "DejaVu Sans", 1, 0),
}

LEAD = 0.04  # show each word this much before it is spoken (reads as "in sync" to viewers)
HOLD = 0.3  # keep the last card up this long after its last word when nothing follows
PAUSE_BREAK = 0.6  # a silence longer than this always starts a new card
MIN_WORD = 0.08
MAX_WORD = 0.9  # Whisper sometimes stretches a word across a silence

_metrics: dict[str, tuple] = {}


# ---------------------------------------------------------------- words, grouping, timing

@dataclass
class Word:
    text: str
    start: float
    end: float
    # True when the word ended a sentence in the source. Lets an app that shows words WITHOUT
    # punctuation keep the sentence breaks; a trailing . ? ! in `text` still counts as before.
    sentence_end: bool = False


def sanitize(words) -> list[Word]:
    """Clean raw ASR word timings: sort, trim, drop empties, clamp durations, remove overlaps."""
    out = []
    for w in words:
        text = str(w["text"] if isinstance(w, dict) else w.text).strip()
        start = float(w["start"] if isinstance(w, dict) else w.start)
        end = float(w["end"] if isinstance(w, dict) else w.end)
        if text:
            flag = bool(w.get("sentence_end")) if isinstance(w, dict) else bool(getattr(w, "sentence_end", False))
            out.append(Word(text, start, max(end, start + MIN_WORD), flag))
    out.sort(key=lambda w: w.start)
    for i, w in enumerate(out):
        w.end = min(w.end, w.start + MAX_WORD)
        if i + 1 < len(out):
            w.end = max(min(w.end, out[i + 1].start), w.start + 0.01)
    return out


MODES = {"word": 1, "two": 2, "three": 3, "line": None, "sentence": None}


def group(words: list[Word], mode: str, line_chars: int) -> list[list[int]]:
    """Split words into cards (what is on screen at once).

    Sentences and long pauses always break. Inside a sentence the words are split into the
    fewest cards the mode allows, balanced by length, so no card is left with a lonely word.
    """
    if mode not in MODES:
        raise ValueError(f"unknown mode {mode!r}; use one of {', '.join(MODES)}")
    max_words = MODES[mode] or 10_000
    max_chars = line_chars if mode == "line" else line_chars * 2 if mode == "sentence" else 10_000
    segments, cur = [], []
    for i, w in enumerate(words):
        if cur:
            prev = words[cur[-1]]
            if w.start - prev.end > PAUSE_BREAK or prev.text[-1:] in ".?!" or prev.sentence_end:
                segments.append(cur)
                cur = []
        cur.append(i)
    if cur:
        segments.append(cur)

    cards = []
    for seg in segments:
        lens = [len(words[i].text) for i in seg]
        total = sum(lens) + len(seg) - 1
        n = min(max(math.ceil(len(seg) / max_words), math.ceil(total / max_chars), 1), len(seg))
        if MODES[mode]:  # near-equal word counts: 4 words in "three" mode -> 2 + 2, never 3 + 1
            pos = 0
            for k in range(n):
                size = len(seg) // n + (1 if k < len(seg) % n else 0)
                cards.append(seg[pos:pos + size])
                pos += size
        else:  # near-equal character counts
            target = total / n
            chunk, acc, made = [], 0, 0
            for k, i in enumerate(seg):
                add = lens[k] + (1 if chunk else 0)
                if chunk and made < n - 1 and acc + add / 2 > target:
                    cards.append(chunk)
                    made += 1
                    chunk, acc, add = [], 0, lens[k]
                chunk.append(i)
                acc += add
            cards.append(chunk)
    return cards


@dataclass
class Card:
    idx: list[int]
    start: float
    end: float
    slices: list[tuple[int, float, float]]  # (position in card, start, end) of the active word


def time_cards(words: list[Word], groups: list[list[int]]) -> list[Card]:
    cards = []
    for gi, g in enumerate(groups):
        start = max(words[g[0]].start - LEAD, cards[-1].end if cards else 0.0)
        last_end = words[g[-1]].end + HOLD
        if gi + 1 < len(groups):
            last_end = min(last_end, words[groups[gi + 1][0]].start - LEAD)
        end = max(last_end, words[g[-1]].end, start + 0.1)
        slices = []
        for k, wi in enumerate(g):
            s = start if k == 0 else max(words[wi].start - LEAD, slices[-1][1] + 0.01)
            e = end if k == len(g) - 1 else max(words[g[k + 1]].start - LEAD, s + 0.01)
            slices.append((k, s, e))
        cards.append(Card(g, start, end, slices))
    return cards


# ---------------------------------------------------------------- ASS helpers

def ts(t: float) -> str:
    cs = max(int(round(t * 100)), 0)
    return f"{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"


def bgr(hex_rgb: str) -> str:
    h = hex_rgb.lstrip("#")
    return f"&H{h[4:6]}{h[2:4]}{h[0:2]}&".upper()


def alpha(a: int) -> str:
    return f"&H{max(0, min(255, a)):02X}&"


def esc(text: str) -> str:
    return text.replace("\\", "").replace("{", "(").replace("}", ")")


def casing(text: str, mode: str) -> str:
    return text.upper() if mode == "upper" else text.lower() if mode == "lower" else text


def rounded_rect(w: float, h: float, r: float) -> str:
    r = max(0.0, min(r, w / 2, h / 2))
    k = r * 0.45
    f = lambda v: f"{v:.0f}"
    return (f"m {f(r)} 0 l {f(w - r)} 0 b {f(w - k)} 0 {f(w)} {f(k)} {f(w)} {f(r)} l {f(w)} {f(h - r)} "
            f"b {f(w)} {f(h - k)} {f(w - k)} {f(h)} {f(w - r)} {f(h)} l {f(r)} {f(h)} "
            f"b {f(k)} {f(h)} 0 {f(h - k)} 0 {f(h - r)} l 0 {f(r)} b 0 {f(k)} {f(k)} 0 {f(r)} 0")


def text_width(text: str, font: str, size: float, spacing: float = 0.0) -> float:
    """Width as libass lays it out: advance * size / (winAscent + winDescent)."""
    if font not in _metrics:
        tt = TTFont(os.path.join(FONTS_DIR, FONTS[font][0]))
        os2 = tt["OS/2"]
        _metrics[font] = (tt.getBestCmap(), tt["hmtx"], os2.usWinAscent + os2.usWinDescent,
                          tt["head"].unitsPerEm)
    cmap, hmtx, cell, upm = _metrics[font]
    fallback = upm * 0.55
    adv = sum(hmtx[cmap[ord(c)]][0] if ord(c) in cmap else fallback for c in text)
    return adv * size / cell + spacing * len(text)


# Words worth a colour of their own: any number or amount, and a short list of strong words (R148, written for this engine).
SLAM_GAP = 4.0              # seconds between two slam words
SLAM_MIN_SECONDS = 0.55     # a slam stays at least this long, so it can be read
POWER_WORDS = frozenset("""never always best worst secret secrets free million millions billion thousand percent insane crazy
stop must only first last biggest huge massive hack mistake truth lie lies rich broke dead killed won lost win lose fail""".split())
_NUMBERISH = re.compile(r"\d")


def is_emphasis(text: str) -> bool:
    word = re.sub(r"[^\w$%]", "", str(text).lower())
    return bool(word) and (bool(_NUMBERISH.search(word)) or word in POWER_WORDS)


def merge(base: dict, extra: dict | None) -> dict:
    out = dict(base)
    for k, v in (extra or {}).items():
        out[k] = merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


# ---------------------------------------------------------------- renderer

class Renderer:
    def __init__(self, template: dict, width: int, height: int):
        self.t = template
        self.W, self.H = width, height
        # The unit every size is a fraction of: the frame's SHORT side. Every output size (canvas.js) has a 1080 px short side, so subtitles are
        # the same pixel size on 9:16, 4:5, 3:4, 1:1 and 16:9 (it used to be the width of a 9:16 frame fitted inside the canvas, which made them
        # 56% as big on 1:1 and 16:9). On 9:16 it is the width, exactly as before.
        self.u = min(width, height)
        self.size = template.get("size", 0.09) * self.u
        self.events: list[str] = []

    # --- primitives
    def px(self, frac: float) -> float:
        return frac * self.size

    def ev(self, start, end, text, layer=2, force=False):
        segments = [(start, end)]
        if not force:
            # The normal captions step aside while a slam word is on screen and carry on after it (R149): the part of an event that falls
            # inside a slam is cut out, so a card that started before or during the slam still shows the rest of its time.
            for a, b in getattr(self, "slams", ()):
                cut = []
                for s0, e0 in segments:
                    if e0 <= a or s0 >= b:
                        cut.append((s0, e0))
                        continue
                    if s0 < a:
                        cut.append((s0, a))
                    if e0 > b:
                        cut.append((b, e0))
                segments = cut
        for s0, e0 in segments:
            if e0 - s0 >= 0.01:
                self.events.append(f"Dialogue: {layer},{ts(s0)},{ts(e0)},S,,0,0,0,,{text}")

    def font_tags(self, font_key: str) -> str:
        fam, bold, italic = FONTS[font_key][1:]
        return f"\\fn{fam}\\b{bold}\\i{italic}"

    def word_font(self, is_key: bool) -> tuple[str, float]:
        key = self.t.get("key") if is_key else None
        font = (key or {}).get("font", self.t["font"])
        return font, self.size * (key or {}).get("scale", 1.0)

    # --- layout
    def layout(self, texts, keys, center_y=None, align="center", x0=None, max_w=None):
        """Greedy wrap into lines. Returns list of dicts with cx, cy, w, line, font, size."""
        t = self.t
        spacing = self.px(t.get("letter_spacing", 0.0))
        gap = self.px(t.get("gap", 0.22))
        max_w = max_w or self.W * t.get("max_width", 0.86)
        items = []
        for txt, is_key in zip(texts, keys):
            font, size = self.word_font(is_key)
            items.append(dict(text=txt, font=font, size=size, w=text_width(txt, font, size, spacing), key=is_key))
        lines, cur, cur_w = [], [], 0.0
        for it in items:
            space = text_width(" ", it["font"], it["size"]) + gap
            add = it["w"] if not cur else cur_w + space + it["w"]
            if cur and add > max_w:
                lines.append((cur, cur_w))
                cur, cur_w = [it], it["w"]
            else:
                cur.append(it)
                cur_w = add
        lines.append((cur, cur_w))
        lh = [max(i["size"] for i in ln) * t.get("line_height", 1.12) for ln, _ in lines]
        cy0 = (center_y if center_y is not None else self.H * t.get("y", 0.68)) - (sum(lh) - lh[0]) / 2
        y = cy0
        for li, (ln, lw) in enumerate(lines):
            x = (self.W - lw) / 2 if align == "center" else x0
            for it in ln:
                it.update(cx=x + it["w"] / 2, cy=y, line=li, x0=x)
                x += it["w"] + text_width(" ", it["font"], it["size"]) + gap
            y += lh[li + 1] if li + 1 < len(lines) else 0
        return items, [(lw, ln) for ln, lw in lines]

    # --- word drawing
    def key_index(self, texts):
        letters = [len(re.sub(r"[^A-Za-z0-9]", "", w)) for w in texts]
        return max(range(len(texts)), key=lambda i: (letters[i], i))

    def entrance(self, kind: str, sc: float):
        """Override tags that animate a word as it becomes active (relative to event start)."""
        s = f"\\fscx{sc:.0f}\\fscy{sc:.0f}"
        if kind == "pop":
            return f"\\fscx{sc * 1.3:.0f}\\fscy{sc * 1.3:.0f}\\t(0,110,{s})", None
        if kind == "zoom":
            return (f"\\fscx{sc * 0.5:.0f}\\fscy{sc * 0.5:.0f}\\t(0,140,\\fscx{sc * 1.1:.0f}\\fscy{sc * 1.1:.0f})"
                    f"\\t(140,200,{s})"), None
        if kind == "bounce":
            return (f"\\fscx{sc * 1.4:.0f}\\fscy{sc * 1.4:.0f}\\t(0,90,\\fscx{sc * 0.94:.0f}\\fscy{sc * 0.94:.0f})"
                    f"\\t(90,170,\\fscx{sc * 1.04:.0f}\\fscy{sc * 1.04:.0f})\\t(170,230,{s})"), None
        if kind == "settle":
            return f"\\fscx{sc * 1.08:.0f}\\fscy{sc * 1.08:.0f}\\t(0,260,{s})", "fade"
        if kind == "rise":
            return s, "rise"
        if kind == "blur":
            return s + "\\blur10\\t(0,200,\\blur0)", "fade"
        if kind == "fade":
            return s, "fade"
        if kind == "grow":
            return f"\\fscx{sc * 0.8:.0f}\\fscy{sc * 0.8:.0f}\\t(0,100,{s})", "fade"
        return s, None

    def draw_word(self, it, start, end, state, wi, card_first, card_last, word_index):
        """state: 'upcoming' | 'active' | 'spoken'."""
        t = self.t
        act = t.get("active", {})
        up = t.get("upcoming", "visible")
        if state == "upcoming" and up == "hidden":
            return
        is_active = state == "active"
        text = esc(it["text"])
        color = t.get("color", "FFFFFF")
        if state == "spoken" and t.get("spoken_color"):
            color = t["spoken_color"]
        if state == "upcoming" and t.get("upcoming_color"):
            color = t["upcoming_color"]
        if it["key"] and t.get("key", {}).get("color"):
            color = t["key"]["color"]
        emph = t.get("emphasis_words")
        if emph and is_emphasis(it["text"]):                      # numbers, amounts and power words (R148)
            color = emph["color"]
        alt = t.get("alt_color")
        if alt and word_index % alt["every"] == alt["every"] - 1:
            color = alt["color"]
        if is_active and act.get("color"):
            color = act["color"]
        sc = 100 * (act.get("scale", 1.0) if is_active else 1.0)
        outline = self.px(t.get("outline", 0.0))
        shadow = self.px(t.get("shadow", 0.0))
        main_alpha = 0
        fill_alpha = 0
        if state == "upcoming" and up == "dim":
            main_alpha = t.get("dim_alpha", 0x99)
        if state == "upcoming" and up == "hollow":
            fill_alpha = 0xFF
        tilt = ""
        if t.get("tilt"):
            tilt = f"\\frz{t['tilt'] if word_index % 2 == 0 else -t['tilt']}"

        # movement: card entrance / exit beats word entrance
        x, y = it["cx"], it["cy"]
        move = None
        anim, extra = ("", None)
        if is_active and t.get("enter"):
            anim, extra = self.entrance(t["enter"], sc)
        elif sc != 100:
            anim = f"\\fscx{sc:.0f}\\fscy{sc:.0f}"
        if is_active and act.get("pulse") and not t.get("enter"):
            anim = f"\\fscx{sc * 0.92:.0f}\\fscy{sc * 0.92:.0f}\\t(0,90,\\fscx{sc:.0f}\\fscy{sc:.0f})"
        if extra == "rise":
            move = (x, y + self.size * 0.35, x, y, 0, 180)
        ci, co = t.get("card_in"), t.get("card_out")
        if card_first and ci in ("slide-left", "slide-up"):
            dx, dy = (-self.W * 0.12, 0) if ci == "slide-left" else (0, self.size * 0.8)
            move = (x + dx, y + dy, x, y, 0, 240)
        pos = f"\\move({move[0]:.0f},{move[1]:.0f},{move[2]:.0f},{move[3]:.0f},{move[4]},{move[5]})" if move else \
            f"\\pos({x:.0f},{y:.0f})"
        fade_in = 120 if (card_first and ci in ("fade", "slide-left", "slide-up")) or extra == "fade" or \
            (extra == "rise") else 0
        fade_out = 120 if card_last and co == "fade" else 0
        fad = f"\\fad({fade_in},{fade_out})" if fade_in or fade_out else ""
        base = f"\\an5{pos}{tilt}{fad}{self.font_tags(it['font'])}\\fs{it['size']:.0f}"
        if t.get("letter_spacing"):
            base += f"\\fsp{self.px(t['letter_spacing']):.1f}"
        ma = f"\\alpha{alpha(main_alpha)}" if main_alpha else ""

        # glow layers
        glow = t.get("glow")
        if glow:
            gcol = act.get("glow", glow["color"]) if is_active else glow["color"]
            gsize = self.px(glow.get("size", 0.18))
            self.ev(start, end, "{" + base + anim + ma + f"\\1a&HFF&\\3c{bgr(gcol)}\\3a{alpha(glow.get('alpha', 0x30))}"
                    f"\\bord{gsize:.1f}\\shad0\\blur{gsize:.1f}" + "}" + text, layer=1)
        # 3D extrusion
        ex = t.get("extrude")
        if ex:
            depth = ex.get("depth", 6)
            step = self.px(ex.get("step", 0.025))
            for d in range(depth, 0, -1):
                p = f"\\pos({x + step * d:.0f},{y + step * d:.0f})" if not move else \
                    f"\\move({move[0] + step * d:.0f},{move[1] + step * d:.0f},{move[2] + step * d:.0f},{move[3] + step * d:.0f},{move[4]},{move[5]})"
                self.ev(start, end, "{" + base.replace(pos, p) + anim + ma + f"\\1c{bgr(ex['color'])}\\3c{bgr(ex['color'])}"
                        f"\\bord{outline:.1f}\\shad0" + "}" + text, layer=1)
        # chromatic split (VHS)
        sp = t.get("split")
        if sp:
            off = self.px(sp.get("offset", 0.05)) * (1.6 if is_active else 1.0)
            for col, sign in ((sp["left"], -1), (sp["right"], 1)):
                p = f"\\pos({x + sign * off:.0f},{y:.0f})"
                self.ev(start, end, "{" + base.replace(pos, p) + anim + f"\\1c{bgr(col)}\\1a{alpha(0x40 + main_alpha // 2)}"
                        f"\\bord0\\shad0" + "}" + text, layer=1)

        # active-word background: box / marker / underline
        if is_active:
            self.word_background(it, start, end, sc)

        oc = t.get("outline_color", "000000")
        if is_active and "outline" in act:
            outline = self.px(act["outline"])
        if state == "upcoming" and up == "hollow":
            oc = t.get("hollow_outline", "FFFFFF")
        main = (base + anim + ma + f"\\1c{bgr(color)}\\3c{bgr(oc)}\\4c{bgr(t.get('shadow_color', '000000'))}"
                f"\\4a{alpha(t.get('shadow_alpha', 0x60))}\\bord{outline:.1f}\\shad{shadow:.1f}")
        if t.get("blur_edges"):
            main += f"\\blur{t['blur_edges']}"
        if fill_alpha:
            main += f"\\1a{alpha(fill_alpha)}"
        if is_active and up == "hollow":
            main += "\\1a&HFF&\\t(0,160,\\1a&H00&)"
        if t.get("gradient"):
            self.gradient_word(main, text, it, start, end)
        else:
            self.ev(start, end, "{" + main + "}" + text, layer=2)

        # karaoke sweep overlay
        sweep = act.get("sweep")
        if is_active and sweep:
            x0 = x - it["w"] / 2 - outline
            x1 = x + it["w"] / 2 + outline
            dur = int(max(80, (end - start) * 1000 * 0.9))
            self.ev(start, end, "{" + base + f"\\1c{bgr(sweep)}\\bord{outline:.1f}\\3c{bgr(oc)}\\shad0"
                    f"\\clip({x0:.0f},0,{x0:.0f},{self.H})\\t(0,{dur},\\clip({x0:.0f},0,{x1:.0f},{self.H}))" + "}"
                    + text, layer=3)

    def gradient_word(self, main_tags, text, it, start, end):
        """Fake a vertical gradient fill with clipped horizontal bands."""
        cols = self.t["gradient"]
        bands = 10
        top, bot = it["cy"] - it["size"] * 0.45, it["cy"] + it["size"] * 0.45
        self.ev(start, end, "{" + main_tags + "\\1a&HFF&}" + text, layer=2)
        no_outline = re.sub(r"\\bord[0-9.]+|\\shad[0-9.]+", "", main_tags) + "\\bord0\\shad0"
        for b in range(bands):
            f = b / (bands - 1)
            seg = f * (len(cols) - 1)
            i = min(int(seg), len(cols) - 2)
            c = lerp_hex(cols[i], cols[i + 1], seg - i)
            y0 = 0 if b == 0 else top + (bot - top) * b / bands
            y1 = self.H if b == bands - 1 else top + (bot - top) * (b + 1) / bands
            self.ev(start, end, "{" + no_outline + f"\\1c{bgr(c)}\\clip(0,{y0:.0f},{self.W},{y1:.0f})" + "}" + text, layer=3)

    def word_background(self, it, start, end, sc):
        act = self.t.get("active", {})
        x, y = it["cx"], it["cy"]
        w = it["w"] * sc / 100
        h = it["size"] * 0.98
        box = act.get("box")
        if box:
            pad = self.px(box.get("pad", 0.24))
            bw, bh = w + pad * 2, h + self.px(box.get("pad_y", 0.12)) * 2 - self.px(0.2)
            r = self.px(box.get("radius", 0.22))
            self.ev(start, end, "{" + f"\\an7\\pos({x - bw / 2:.0f},{y - bh / 2 - self.px(0.03):.0f})\\bord0\\shad0"
                    f"\\1c{bgr(box['color'])}\\1a{alpha(box.get('alpha', 0))}\\fscx92\\fscy92\\t(0,90,\\fscx100\\fscy100)\\p1"
                    + "}" + rounded_rect(bw, bh, r), layer=0)
        marker = act.get("marker")
        if marker:
            pad = self.px(0.12)
            bw, bh = w + pad * 2, h * 0.62
            x0 = x - bw / 2
            y0 = y - bh / 2 + self.px(0.06)
            self.ev(start, end, "{" + f"\\an7\\pos({x0:.0f},{y0:.0f})\\bord0\\shad0\\frz1.5\\1c{bgr(marker)}"
                    f"\\1a{alpha(act.get('marker_alpha', 0x20))}\\clip({x0:.0f},0,{x0:.0f},{self.H})"
                    f"\\t(0,160,\\clip({x0:.0f},0,{x0 + bw + 4:.0f},{self.H}))\\p1" + "}" + rounded_rect(bw, bh, self.px(0.08)),
                    layer=0)
        ul = act.get("underline")
        if ul:
            bw, bh = w, self.px(0.1)
            x0 = x - bw / 2
            y0 = y + h * 0.42
            self.ev(start, end, "{" + f"\\an7\\pos({x0:.0f},{y0:.0f})\\bord0\\shad1\\1c{bgr(ul)}"
                    f"\\clip({x0:.0f},0,{x0:.0f},{self.H})\\t(0,180,\\clip({x0:.0f},0,{x0 + bw + 2:.0f},{self.H}))\\p1"
                    + "}" + rounded_rect(bw, bh, bh / 2), layer=0)

    def card_box(self, items, start, end):
        cb = self.t.get("card_box")
        if not cb or not items:
            return
        pad_x, pad_y = self.px(cb.get("pad", 0.3)), self.px(cb.get("pad_y", 0.18))
        x0 = min(i["cx"] - i["w"] / 2 for i in items) - pad_x
        x1 = max(i["cx"] + i["w"] / 2 for i in items) + pad_x
        y0 = min(i["cy"] - i["size"] * 0.5 for i in items) - pad_y
        y1 = max(i["cy"] + i["size"] * 0.5 for i in items) + pad_y
        fade = "\\fad(100,100)" if self.t.get("card_in") == "fade" else ""
        self.ev(start, end, "{" + f"\\an7\\pos({x0:.0f},{y0:.0f}){fade}\\bord0\\shad0\\1c{bgr(cb['color'])}"
                f"\\1a{alpha(cb.get('alpha', 0x40))}\\p1" + "}" + rounded_rect(x1 - x0, y1 - y0, self.px(cb.get("radius", 0.2))),
                layer=0)

    def line_bar(self, items, lines, active_line, start, end):
        lb = self.t.get("line_bar")
        if not lb:
            return
        ln = [i for i in items if i["line"] == active_line]
        pad = self.px(0.22)
        x0 = min(i["cx"] - i["w"] / 2 for i in ln) - pad
        x1 = max(i["cx"] + i["w"] / 2 for i in ln) + pad
        h = max(i["size"] for i in ln) * 1.08
        y0 = ln[0]["cy"] - h / 2
        self.ev(start, end, "{" + f"\\an7\\pos({x0:.0f},{y0:.0f})\\bord0\\shad0\\1c{bgr(lb['color'])}"
                f"\\1a{alpha(lb.get('alpha', 0))}\\p1" + "}" + rounded_rect(x1 - x0, h, self.px(0.15)), layer=0)

    # --- generic card renderer
    def render_card(self, words, card, word_offset):
        t = self.t
        texts = [casing(words[i].text, t.get("case", "none")) for i in card.idx]
        keys = [False] * len(texts)
        if t.get("key"):
            keys[self.key_index(texts)] = True
        items, lines = self.layout(texts, keys)
        self.card_box(items, card.start, card.end)
        for k, (ai, s, e) in enumerate(card.slices):
            first, last = k == 0, k == len(card.slices) - 1
            active_line = items[ai]["line"]
            if t.get("line_bar"):
                self.line_bar(items, lines, active_line, s, e)
            for wi, it in enumerate(items):
                state = "active" if wi == ai else "spoken" if wi < ai else "upcoming"
                if t.get("line_bar") and it["line"] != active_line:
                    self.draw_dim(it, s, e, first, last)
                else:
                    self.draw_word(it, s, e, state, wi, first, last, word_offset + wi)

    def draw_dim(self, it, s, e, first, last):
        """Words outside the focused line (line-focus template)."""
        t = self.t
        fad = "\\fad(100,0)" if first and t.get("card_in") == "fade" else ""
        tags = (f"\\an5\\pos({it['cx']:.0f},{it['cy']:.0f}){fad}{self.font_tags(it['font'])}\\fs{it['size']:.0f}"
                f"\\1c{bgr(t.get('color', 'FFFFFF'))}\\3c{bgr(t.get('outline_color', '000000'))}"
                f"\\bord{self.px(t.get('outline', 0)):.1f}\\shad0\\alpha{alpha(t.get('dim_alpha', 0x90))}")
        self.ev(s, e, "{" + tags + "}" + esc(it["text"]))

    # --- special layouts
    def render_emphasis(self, words, card):
        t = self.t
        texts = [casing(words[i].text, t.get("case", "none")) for i in card.idx]
        k = self.key_index(texts)
        rows = [(" ".join(texts[:k]), False), (texts[k], True), (" ".join(texts[k + 1:]), False)]
        rows = [r for r in rows if r[0]]
        kfont, kscale = t["key"]["font"], t["key"].get("scale", 2.0)
        big = min(self.size * kscale, self.size * kscale * self.W * 0.86 / max(text_width(texts[k], kfont, self.size * kscale), 1))
        heights = [big if is_key else self.size * 1.15 for _, is_key in rows]
        y = self.H * t.get("y", 0.68) - sum(heights) / 2
        key_word_start = words[card.idx[k]].start - LEAD
        for txt, is_key in rows:
            h = big if is_key else self.size * 1.15
            cy = y + h / 2
            fad = "\\fad(100,100)" if not is_key else "\\fad(0,100)"
            if is_key:
                s = max(card.start, key_word_start)
                tags = (f"\\an5\\pos({self.W / 2:.0f},{cy:.0f}){fad}{self.font_tags(kfont)}\\fs{big:.0f}"
                        f"\\1c{bgr(t['key']['color'])}\\3c&H000000&\\bord{self.px(t.get('outline', 0.08)) * 1.3:.1f}"
                        f"\\shad{self.px(t.get('shadow', 0.04)):.1f}\\4a&H60&\\fscx70\\fscy70\\t(0,130,\\fscx100\\fscy100)")
                self.ev(s, card.end, "{" + tags + "}" + esc(txt))
            else:
                tags = (f"\\an5\\pos({self.W / 2:.0f},{cy:.0f}){fad}{self.font_tags(t['font'])}\\fs{self.size:.0f}"
                        f"\\1c{bgr(t.get('color', 'FFFFFF'))}\\3c&H000000&\\bord{self.px(t.get('outline', 0.08)):.1f}"
                        f"\\shad{self.px(t.get('shadow', 0.04)):.1f}\\4a&H60&")
                self.ev(card.start, card.end, "{" + tags + "}" + esc(txt))
            y += h

    def render_typewriter(self, words, card):
        t = self.t
        texts = [casing(words[i].text, t.get("case", "none")) for i in card.idx]
        x_left = self.W * (1 - t.get("max_width", 0.86)) / 2 + self.px(0.4)
        items, _ = self.layout(texts, [False] * len(texts), align="left", x0=x_left,
                               max_w=self.W * t.get("max_width", 0.86) - self.px(0.8))
        self.card_box(items, card.start, card.end)
        col = bgr(t.get("color", "33FF66"))
        common = f"\\an4{self.font_tags(t['font'])}\\fs{self.size:.0f}\\1c{col}\\bord0\\shad{self.px(0.05):.1f}\\4a&H40&"
        for k, (ai, s, e) in enumerate(card.slices):
            it = items[ai]
            for wi in range(ai):  # finished words
                self.ev(s, e, "{" + common + f"\\pos({items[wi]['x0']:.0f},{items[wi]['cy']:.0f})" + "}" + esc(items[wi]["text"]))
            txt = it["text"]
            n = len(txt)
            type_time = min(max((e - s) * 0.6, 0.03 * n), e - s)
            for c in range(1, n + 1):
                cs = s + type_time * (c - 1) / n
                ce = e if c == n else s + type_time * c / n
                part = txt[:c]
                self.ev(cs, ce, "{" + common + f"\\pos({it['x0']:.0f},{it['cy']:.0f})" + "}" + esc(part))
                cx = it["x0"] + text_width(part, t["font"], self.size) + self.px(0.08)
                blink = ""
                if c == n and ce - cs > 0.5:
                    period = 450
                    steps = int((ce - cs) * 1000 // period)
                    blink = "".join(f"\\t({i * period},{i * period + 1},\\alpha{'&HFF&' if i % 2 == 0 else '&H00&'})"
                                    for i in range(1, steps + 1))
                self.ev(cs, ce, "{" + common + f"\\pos({cx:.0f},{it['cy']:.0f}){blink}" + "}" + "_", layer=3)

    def render_chat(self, words, cards, ci):
        """iMessage-style bubbles: the newest at the bottom, older ones pushed up."""
        t = self.t
        card = cards[ci]
        size = self.size
        pad_x, pad_y = self.px(0.55), self.px(0.38)
        max_text = self.W * 0.62
        right = self.W * 0.93
        bottom = self.H * t.get("y", 0.72)
        gap = self.px(0.35)

        def bubble(c):
            text = " ".join(words[i].text for i in cards[c].idx)
            lines, cur = [], ""
            for w in text.split():
                cand = (cur + " " + w).strip()
                if cur and text_width(cand, t["font"], size) > max_text:
                    lines.append(cur)
                    cur = w
                else:
                    cur = cand
            lines.append(cur)
            tw = max(text_width(l, t["font"], size) for l in lines)
            return lines, tw + pad_x * 2, len(lines) * size * 1.05 + pad_y * 2

        visible = [c for c in range(max(0, ci - 2), ci + 1) if card.start - cards[c].end < 6 or c == ci]
        shapes = {c: bubble(c) for c in visible}
        y = bottom
        target = {}
        for c in reversed(visible):
            target[c] = y - shapes[c][2]
            y = target[c] - gap
        prev_target = {}
        if ci > 0:
            y = bottom
            for c in reversed([c for c in visible if c < ci]):
                prev_target[c] = y - shapes[c][2]
                y = prev_target[c] - gap
        for c in visible:
            lines, bw, bh = shapes[c]
            x0 = right - bw
            ty = target[c]
            fy = prev_target.get(c, ty + (self.px(0.8) if c == ci else 0))
            mv = lambda dx, dy: f"\\move({x0 + dx:.0f},{fy + dy:.0f},{x0 + dx:.0f},{ty + dy:.0f},0,200)"
            fad = "\\fad(150,0)" if c == ci else ""
            fill = t["bubble"] if c == ci else t.get("bubble_old", t["bubble"])
            self.ev(card.start, card.end, "{" + f"\\an7{mv(0, 0)}{fad}\\bord0\\shad0\\1c{bgr(fill)}\\p1" + "}"
                    + rounded_rect(bw, bh, min(bh / 2, self.px(0.9))), layer=0)
            self.ev(card.start, card.end, "{" + f"\\an7{mv(pad_x, pad_y)}{fad}{self.font_tags(t['font'])}\\fs{size:.0f}"
                    f"\\1c{bgr(t.get('color', 'FFFFFF'))}\\bord0\\shad0\\q2" + "}" + "\\N".join(esc(l) for l in lines), layer=2)

    def render_lower_third(self, words, card):
        t = self.t
        texts = [casing(words[i].text, t.get("case", "none")) for i in card.idx]
        x_left = self.W * 0.1
        items, _ = self.layout(texts, [False] * len(texts), align="left", x0=x_left, max_w=self.W * 0.76)
        pad = self.px(0.35)
        x1 = max(i["cx"] + i["w"] / 2 for i in items) + pad
        y0 = min(i["cy"] for i in items) - self.size * 0.5 - pad * 0.6
        y1 = max(i["cy"] for i in items) + self.size * 0.5 + pad * 0.6
        bx = x_left - pad
        bar_w = self.px(0.16)
        slide = lambda x, y: f"\\move({x - self.W * 0.5:.0f},{y:.0f},{x:.0f},{y:.0f},0,260)"
        self.ev(card.start, card.end, "{" + f"\\an7{slide(bx, y0)}\\fad(0,120)\\bord0\\shad{self.px(0.06):.1f}\\4a&H70&"
                f"\\1c{bgr(t['bar'])}\\1a&H10&\\p1" + "}" + rounded_rect(x1 - bx, y1 - y0, self.px(0.08)), layer=0)
        self.ev(card.start, card.end, "{" + f"\\an7{slide(bx - bar_w, y0)}\\fad(0,120)\\bord0\\shad0\\1c{bgr(t['accent'])}\\p1"
                + "}" + rounded_rect(bar_w, y1 - y0, 0), layer=1)
        for k, (ai, s, e) in enumerate(card.slices):
            for wi, it in enumerate(items):
                col = t["accent_text"] if wi == ai else t.get("color", "FFFFFF")
                fin, fout = (180 if k == 0 else 0), (120 if k == len(card.slices) - 1 else 0)
                fad = f"\\fad({fin},{fout})" if fin or fout else ""
                self.ev(s, e, "{" + f"\\an5\\pos({it['cx']:.0f},{it['cy']:.0f}){fad}{self.font_tags(t['font'])}"
                        f"\\fs{self.size:.0f}\\1c{bgr(col)}\\bord0\\shad0" + "}" + esc(it["text"]))

    # --- entry point
    def slam_moments(self, words: list[Word]) -> list[tuple[int, float, float]]:
        """Which spoken words get the slam: numbers and strong words, at most one every SLAM_GAP seconds. (index, start, end)."""
        gap = float(self.t.get("slam", {}).get("gap", SLAM_GAP))
        out, last = [], -1e9
        for i, w in enumerate(words):
            if is_emphasis(w.text) and w.start - last >= gap:
                out.append((i, w.start, w.start + max(SLAM_MIN_SECONDS, w.end - w.start)))
                last = w.start
        return out

    def render_slam(self, words: list[Word], moments) -> None:
        """The key word alone, huge (about 60% of the frame width), landing 1.6x -> 0.95x -> 1.0x with a small tilt, white with a black
        outline and a hard drop shadow (R149; the look is described, the code is ours)."""
        cfg = self.t.get("slam", {})
        font = cfg.get("font") or self.t["font"]
        color = cfg.get("color", "FFFFFF")
        for n, (i, a, b) in enumerate(moments):
            text = casing(words[i].text, "upper")
            text = re.sub(r"[^\w$%.,'-]", "", text) or text
            base = 100.0
            width = max(1.0, text_width(text, font, base, 0.0))
            size = min(self.u * 0.6 / width * base, self.u * 0.3)
            tilt = 3 if n % 2 == 0 else -3
            cx, cy = self.W / 2, self.H * float(cfg.get("y", 0.42))
            tags = (f"\\an5\\pos({cx:.0f},{cy:.0f}){self.font_tags(font)}\\fs{size:.0f}\\frz{tilt}\\1c{bgr(color)}\\3c&H000000&"
                    f"\\bord{size * 0.1:.1f}\\4c&H000000&\\shad{size * 0.07:.1f}\\fscx160\\fscy160"
                    "\\t(0,110,\\fscx95\\fscy95)\\t(110,180,\\fscx100\\fscy100)\\fad(0,120)")
            self.ev(a, b, "{" + tags + "}" + esc(text), layer=5, force=True)

    def render(self, words: list[Word], mode: str) -> str:
        t = self.t
        self.slams = []
        if t.get("slam"):
            moments = self.slam_moments(words)
            self.slams = [(a, b) for _, a, b in moments]
        cards = time_cards(words, group(words, mode, t.get("line_chars", 16)))
        offset = 0
        for ci, card in enumerate(cards):
            special = t.get("special")
            if special == "emphasis":
                self.render_emphasis(words, card)
            elif special == "typewriter":
                self.render_typewriter(words, card)
            elif special == "chat":
                self.render_chat(words, cards, ci)
            elif special == "lower_third":
                self.render_lower_third(words, card)
            else:
                self.render_card(words, card, offset)
            offset += len(card.idx)
        if self.slams:
            self.render_slam(words, moments)
        return self.document()

    def shifted_events(self) -> list[str]:
        """The events moved sideways so the text is centred on template["x"] (a fraction of the width, 0.5 = middle).
        Every horizontal coordinate (\\pos, \\move, \\clip) moves by the same amount, so every layout kind follows."""
        dx = (float(self.t.get("x", 0.5)) - 0.5) * self.W
        if abs(dx) < 0.5:
            return self.events
        num = r"(-?\d+(?:\.\d+)?)"
        f = lambda v: f"{float(v) + dx:.0f}"
        out = []
        for line in self.events:
            line = re.sub(r"\\pos\(" + num + ",", lambda m: "\\pos(" + f(m.group(1)) + ",", line)
            line = re.sub(r"\\move\(" + num + "," + num + "," + num + ",", lambda m: "\\move(" + f(m.group(1)) + "," + m.group(2) + "," + f(m.group(3)) + ",", line)
            line = re.sub(r"\\clip\(" + num + "," + num + "," + num + ",", lambda m: "\\clip(" + f(m.group(1)) + "," + m.group(2) + "," + f(m.group(3)) + ",", line)
            out.append(line)
        return out

    def document(self) -> str:
        return (f"[Script Info]\nScriptType: v4.00+\nPlayResX: {self.W}\nPlayResY: {self.H}\nWrapStyle: 2\n"
                "ScaledBorderAndShadow: yes\nYCbCr Matrix: TV.709\n\n[V4+ Styles]\n"
                "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, "
                "Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, "
                "MarginL, MarginR, MarginV, Encoding\n"
                f"Style: S,Inter,{self.size:.0f},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1\n\n"
                "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
                + "\n".join(self.shifted_events()) + "\n")


def lerp_hex(a: str, b: str, f: float) -> str:
    a, b = a.lstrip("#"), b.lstrip("#")
    c = [round(int(a[i:i + 2], 16) * (1 - f) + int(b[i:i + 2], 16) * f) for i in (0, 2, 4)]
    return "".join(f"{v:02X}" for v in c)


# ---------------------------------------------------------------- public API

def build_ass(words, template: str, width: int, height: int, mode: str | None = None,
              overrides: dict | None = None) -> str:
    """Return the full .ass document for `words` (list of {text,start,end}) in `template`."""
    if template not in TEMPLATES:
        raise ValueError(f"unknown template {template!r}")
    t = merge(TEMPLATES[template], overrides)
    clean = sanitize(words)
    if not clean:
        return Renderer(t, width, height).document()
    return Renderer(t, width, height).render(clean, mode or t.get("mode", "three"))


def emoji_overlays(words, template: str, width: int, height: int, mode: str | None = None, overrides: dict | None = None) -> list[dict]:
    """The auto emoji pictures to lay over the video: [{file, x, y, size, start, end}] (x, y = centre in pixels, size = edge in pixels).
    Empty unless the template or the overrides switch `emoji` on. They sit above the caption and never during a slam word."""
    from . import emoji as emoji_mod

    if template not in TEMPLATES:
        raise ValueError(f"unknown template {template!r}")
    t = merge(TEMPLATES[template], overrides)
    if not t.get("emoji"):
        return []
    clean = sanitize(words)
    renderer = Renderer(t, width, height)
    slams = [(a, b) for _, a, b in renderer.slam_moments(clean)] if t.get("slam") else []
    out = []
    u = min(width, height * 9 / 16)
    size = u * 0.2
    cx = width * float(t.get("x", 0.5))
    cy = height * (float(t.get("y", 0.68)) - 0.10)
    for item in emoji_mod.pick_emoji([dict(text=w.text, start=w.start, end=w.end) for w in clean]):
        if any(a - 0.2 <= item["start"] < b for a, b in slams):
            continue
        out.append({"file": item["file"], "x": round(cx), "y": round(cy), "size": round(size), "start": item["start"], "end": item["end"], "word": item["word"]})
    return out


def ffmpeg_filter(ass_path: str, fonts_dir: str = FONTS_DIR) -> str:
    """The -vf value that burns `ass_path` in, using the bundled fonts."""
    def q(p: str) -> str:  # escape for an ffmpeg filter argument (Windows drive colons too)
        return p.replace("\\", "/").replace(":", "\\:").replace("'", "\\'")
    return f"ass='{q(ass_path)}':fontsdir='{q(fonts_dir)}'"


def catalog() -> list[dict]:
    """Template list for a UI: id, name, description, default mode, tags."""
    return [dict(id=k, name=v["name"], description=v["description"], mode=v.get("mode", "three"),
                 tags=v.get("tags", []), source=v.get("source", "")) for k, v in TEMPLATES.items()]
