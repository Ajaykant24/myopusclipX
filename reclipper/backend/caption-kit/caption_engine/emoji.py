"""Automatic emoji for the subtitles (R148/R149). Written for this kit: our own keyword list, our own rules.

The pictures are Fluent Emoji 3D (Microsoft, MIT licence; see emoji/LICENSE-fluent-emoji.txt), NOT the Android set. libass cannot draw
colour emoji, so each emoji is a PNG the export overlays above the caption (the editor preview draws the same PNGs).

pick_emoji(words) -> [{file, word, start, end}] : at most MAX_PER_CLIP, never two within MIN_WORD_GAP words or MIN_TIME_GAP seconds, the
same picture not again within REPEAT_WORDS words. Only concrete things (money, a rocket, a light bulb), never faces for sad moments.
"""
from __future__ import annotations

import os
import re

EMOJI_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "emoji")
MAX_PER_CLIP = 8
MIN_WORD_GAP = 3
MIN_TIME_GAP = 1.6
REPEAT_WORDS = 8
SHOW_SECONDS = 1.1

# word -> Fluent emoji folder name (lower case). The words are what is said; plurals are handled by _stem().
GROUPS = {
    "money bag": "money cash paid pay salary rich wealth wealthy millionaire million millions billion billions income",
    "dollar banknote": "dollar dollars bucks price cost costs expensive cheap",
    "money with wings": "spend spent spending wasted waste broke",
    "chart increasing": "growth grow grew profit profits revenue sales increase increased boost viral subscribers followers views",
    "chart decreasing": "crash crashed drop dropped decline recession loss losing",
    "light bulb": "idea ideas tip tips trick tricks hack hacks lesson tip",
    "brain": "brain smart genius mindset think thinking thought intelligent psychology",
    "trophy": "win won winner winning champion championship victory trophy",
    "crown": "king queen boss royal legend legendary",
    "gem stone": "diamond diamonds premium luxury valuable",
    "1st place medal": "first number-one",
    "fire": "fire hot lit burning flames flame",
    "exploding head": "insane crazy mind-blowing mindblowing unbelievable shocking shocked",
    "face with open mouth": "wow omg whoa",
    "face with tears of joy": "funny hilarious lol laugh laughing joke jokes",
    "alarm clock": "time clock deadline late hurry quickly",
    "hourglass not done": "waiting wait years forever patience",
    "warning": "warning careful danger dangerous risk risky beware",
    "police car light": "police cops emergency arrested arrest alert",
    "rocket": "rocket launch launched startup fast speed faster fastest scale",
    "collision": "boom exploded explosion smashed",
    "high voltage": "energy electric electricity power powerful lightning shock",
    "eyes": "look looking watch watching saw seen notice eyes",
    "red heart": "love loved loving heart",
    "mobile phone": "phone phones iphone android smartphone",
    "laptop": "laptop computer computers code coding software website",
    "robot": "ai robot robots chatgpt automation artificial",
    "television": "tv television netflix",
    "clapper board": "movie movies film films cinema",
    "camera": "camera photo photos picture pictures",
    "microphone": "microphone mic podcast voice",
    "megaphone": "announce announcement announced loud",
    "handshake": "deal deals partner partnership agreement agreed",
    "clapping hands": "applause congrats congratulations clap",
    "flexed biceps": "strong strength gym workout muscle muscles fitness",
    "house": "house home homes rent mortgage apartment",
    "bank": "bank banks loan loans debt",
    "airplane": "flight flights flew airplane plane travel",
    "pizza": "pizza",
    "hamburger": "burger burgers hamburger",
    "hot beverage": "coffee",
    "beer mug": "beer beers",
    "birthday cake": "cake birthday",
    "cat face": "cat cats kitten",
    "dog face": "dog dogs puppy",
    "snake": "snake snakes",
    "shark": "shark sharks",
    "basketball": "basketball nba",
    "soccer ball": "soccer football fifa goal",
    "boxing glove": "boxing boxer punch fight fighting",
    "video game": "game games gaming gamer",
    "sun": "sun sunny summer",
    "rainbow": "rainbow",
    "snowflake": "snow winter cold",
    "locked": "lock locked secure security password private",
    "shushing face": "secret secrets confidential",
    "wrapped gift": "free gift gifts giveaway",
    "magnifying glass tilted left": "search research investigate investigation find",
    "bullseye": "target targets goal goals bullseye",
    "hundred points": "perfect hundred",
    "check mark button": "correct done approved verified",
    "cross mark": "wrong incorrect false fake",
    "stop sign": "stop",
    "memo": "write wrote note notes writing",
    "books": "book books read reading study studying",
    "graduation cap": "school college university degree student students",
    "briefcase": "job jobs career business office",
    "credit card": "card credit",
    "balance scale": "law legal court lawyer justice",
    "party popper": "party celebrate celebration celebrating",
    "sparkles": "magic magical amazing sparkle",
    "link": "link links",
    "bell": "notification notifications",
}


def _stem(word: str) -> list[str]:
    w = re.sub(r"[^\w$%-]", "", word.lower())
    out = [w]
    for suf in ("'s", "s", "es", "ing", "ed"):
        if w.endswith(suf) and len(w) - len(suf) >= 3:
            out.append(w[: -len(suf)])
    return out


KEYWORDS: dict[str, str] = {}
for _folder, _words in GROUPS.items():
    for _w in _words.split():
        KEYWORDS.setdefault(_w, _folder)


def slug(folder: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", folder.lower()).strip("_")


def lookup(word: str) -> str | None:
    """The emoji folder for a spoken word, or None. Amounts ($5,000) and 100 get the money bag / hundred points."""
    raw = re.sub(r"[^\w$%.,-]", "", word.lower())
    if "$" in raw and re.search(r"\d", raw):
        return "money bag"
    if raw in {"100", "100%"}:
        return "hundred points"
    for cand in _stem(word):
        if cand in KEYWORDS:
            return KEYWORDS[cand]
    return None


def available(folder: str) -> str | None:
    """The bundled PNG file name for a folder, if the picture is in the kit."""
    name = f"{slug(folder)}.png"
    return name if os.path.exists(os.path.join(EMOJI_DIR, name)) else None


def pick_emoji(words: list[dict], limit: int = MAX_PER_CLIP, check_files: bool = True) -> list[dict]:
    """words: [{text,start,end}] in spoken order. Returns [{file, word, start, end}]."""
    out: list[dict] = []
    last_index, last_time = -999, -999.0
    recent: list[tuple[int, str]] = []
    for i, w in enumerate(words):
        if len(out) >= limit:
            break
        folder = lookup(str(w.get("text", "")))
        if not folder:
            continue
        file = available(folder) if check_files else f"{slug(folder)}.png"
        if not file:
            continue
        start = float(w["start"])
        if i - last_index < MIN_WORD_GAP or start - last_time < MIN_TIME_GAP:
            continue
        if any(f == file and i - j <= REPEAT_WORDS for j, f in recent):
            continue
        out.append({"file": file, "word": str(w["text"]), "start": round(start + 0.05, 3),
                    "end": round(start + 0.05 + max(SHOW_SECONDS, float(w["end"]) - start), 3)})
        last_index, last_time = i, start
        recent.append((i, file))
    return out
