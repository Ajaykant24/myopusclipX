# Caption Kit

Word-synced, animated captions for short-form video: **33 templates**, **5 appearance modes**, any resolution.

Give it word timings (from Whisper, WhisperX, faster-whisper, Deepgram, …) and a template name. It writes an
`.ass` subtitle file in which every word is placed on its own, so the word being spoken can change colour,
grow, bounce, get a box, glow, marker or underline at the exact moment it is said. FFmpeg (libass) then burns
it into the video using the bundled fonts, so captions look identical on Windows, macOS and Linux.

![Templates 1-12](previews/sheet-1.jpg)
![Templates 13-24](previews/sheet-2.jpg)
![Templates 25-33](previews/sheet-3.jpg)

To build this into another app with Claude Code, copy this folder into that repo and give it [PROMPT.md](PROMPT.md).

Moving previews: `previews/reel-all-templates.mp4` (every template) and `previews/reel-modes.mp4` (modes).

## Quick start

Requirements: Python 3.9+, `pip install -r requirements.txt` (just `fonttools`), and FFmpeg built with
libass (`ffmpeg -filters | grep " ass "` must print a line; the gyan.dev "full" build on Windows has it).

```bash
cd caption-kit
python -m caption_engine list                                   # all templates as JSON
python -m caption_engine burn --video clip.mp4 --words words.json --template karaoke-pop --out out.mp4
python -m caption_engine burn --video clip.mp4 --words words.json --template jumping-box --mode two \
    --overrides '{"y": 0.55, "active": {"box": {"color": "FF3B30"}}}' --out out.mp4
python -m caption_engine ass --words words.json --template neon-glow --size 1080x1920 --out captions.ass
```

Python:

```python
from caption_engine import build_ass, burn, catalog, ffmpeg_filter, load_words

words = load_words("words.json")          # [{text, start, end}] in seconds, relative to the clip
ass = build_ass(words, "karaoke-pop", 1080, 1920, mode="three", overrides={"y": 0.7})
open("captions.ass", "w", encoding="utf-8").write(ass)
vf = ffmpeg_filter("captions.ass")        # -> ass='captions.ass':fontsdir='.../caption-kit/fonts'
burn("clip.mp4", "words.json", "karaoke-pop", "out.mp4")   # or let it run ffmpeg for you
```

`words.json` can be a plain list of `{"text"|"word", "start", "end"}`, a `{"words": [...]}` document
(Creato.ai transcripts), Whisper/faster-whisper/WhisperX output (`{"segments": [{"words": [...]}]}`) or a
Deepgram response.

## Templates

| # | id | Name | Default mode | Look | Origin |
|---|---|---|---|---|---|
| 1 | `modern-box` | Modern Box | two | White text on a translucent dark box. Highly readable. | Creato.ai original |
| 2 | `classic-outline` | Classic Outline | two | Bold yellow text with a black outline (CapCut style). | Creato.ai original |
| 3 | `minimal-shadow` | Minimal Shadow | two | Pure white text with a soft drop shadow. | Creato.ai original |
| 4 | `vibrant-cyan` | Vibrant Cyan | two | Tech cyan text with a black drop shadow. | Creato.ai original |
| 5 | `vibrant-yellow-box` | Vibrant Yellow Box | two | Black text inside a solid yellow box. | Creato.ai original |
| 6 | `vibrant-green` | Vibrant Green | two | Neon green text with a black outline and drop shadow. | Creato.ai original |
| 7 | `vibrant-red` | Vibrant Red | two | Dramatic red text with a black outline and drop shadow. | Creato.ai original |
| 8 | `karaoke-pop` | Karaoke Pop | three | White caps; the spoken word turns yellow and grows (Hormozi style). | Creato.ai new |
| 9 | `comic-bounce` | Comic Bounce | two | Comic-book caps; the spoken word turns green, tilts and bounces. | Creato.ai new |
| 10 | `one-word` | One Word Punch | word | One huge word at a time that pops in; every third word is yellow. | Creato.ai new |
| 11 | `highlight-box` | Highlight Box | three | A purple rounded box jumps to the word being spoken. | Creato.ai new |
| 12 | `neon-glow` | Neon Glow | three | Glowing pink caps; the spoken word glows cyan. | Creato.ai new |
| 13 | `word-reveal` | Word Reveal | line | Words appear one by one as they are said. | Creato.ai new |
| 14 | `clean-subtitle` | Clean Subtitle | sentence | Sentence subtitles on a soft box. Good for podcasts and interviews. | Creato.ai new |
| 15 | `emphasis-stack` | Emphasis Stack | three | The key word big and yellow; the words around it small. | Creato.ai new |
| 16 | `jumping-box` | Jumping Box | three | Montserrat caps; a green box jumps word to word with black text. | CaptionsEasy |
| 17 | `beast-bounce` | Beast Bounce | word | Chunky yellow single words, thick outline, hard 3D shadow, tilting. | CaptionsEasy |
| 18 | `karaoke-fill` | Karaoke Fill | line | The whole line is shown; each word fills with yellow as it is sung. | CaptionsEasy |
| 19 | `hollow-fill` | Hollow to Solid | three | Outlined hollow words that fill in solid as they are spoken. | CaptionsEasy |
| 20 | `dim-until-spoken` | Dim Until Spoken | line | The full line is visible but dimmed; words light up as they are read. | pycaps |
| 21 | `gradient-pop` | Gradient Pop | word | One word at a time in a sunset gradient that pops in. | CaptionsEasy |
| 22 | `retro-3d` | Retro 3D | word | Pink Rubik Mono One with a stacked purple 3D extrusion. | CaptionsEasy |
| 23 | `motivational` | Motivational | word | Tall Bebas Neue caps with wide tracking, one word at a time. | CaptionsEasy |
| 24 | `lower-third` | News Lower Third | sentence | Broadcast-style bar with a red accent strip; spoken word in gold. | CaptionsEasy |
| 25 | `terminal` | Terminal Typewriter | sentence | Green monospace typed out letter by letter with a blinking cursor. | CaptionsEasy |
| 26 | `marker-highlight` | Marker Highlight | three | Hand-written marker words; a yellow highlighter swipes the spoken word. | CaptionsEasy |
| 27 | `underline-sweep` | Underline Sweep | line | Very readable Lexend; an underline sweeps under the spoken word. | CaptionsEasy |
| 28 | `chat-bubble` | Chat Bubble | sentence | iMessage-style blue bubbles that stack up as the speaker talks. | CaptionsEasy |
| 29 | `fire-glow` | Fire Glow | three | Yellow words with a fiery orange glow; each word zooms in, the line slides in. | pycaps |
| 30 | `line-focus` | Line Focus | sentence | Two-line cards; a blue bar sits behind the line being spoken. | pycaps |
| 31 | `vhs-glitch` | VHS Glitch | three | Pixel VT323 with a red/cyan colour split; the spoken word in yellow. | CaptionsEasy |
| 32 | `soft-bloom` | Soft Bloom | line | Rounded lowercase words rise out of a blur with a soft white bloom. | CaptionsEasy |
| 33 | `serif-accent` | Serif Accent | three | Clean bold words with the key word in a large gold italic serif. | CaptionsEasy |

"Origin" credits where the idea came from. Looks marked pycaps or CaptionsEasy are re-implementations of
their published style definitions on this engine; no code was copied from either project.

## Appearance modes

![Modes](previews/sheet-modes.jpg)

| Mode | On screen at once |
|---|---|
| `word` | one word |
| `two` | two words |
| `three` | three words |
| `line` | as many words as fit one line (`line_chars`, about 16-24 characters) |
| `sentence` | up to two lines |

Every template has a default mode and accepts any other. Sentences (`. ? !`) and pauses longer than 0.6 s
always start a new card, and each sentence is split into balanced cards, so a lone word is never left
hanging (7 words in `three` mode become 3 + 2 + 2, not 3 + 3 + 1).

## Timing and sync

Captions can only be as accurate as the word timings fed in. The engine then:

- shows each word **40 ms before** it is spoken (on time to the eye; late captions feel laggy),
- keeps the previous card on screen until the next one starts (no flicker in short gaps),
- holds the last card 0.5 s after speech ends, then clears it,
- cleans the timings first: sorts, drops empty words, removes overlaps, gives zero-length words 80 ms and
  caps words that Whisper stretched over a silence at 1.6 s.

Best word-timing sources, most accurate first: **WhisperX** (forced alignment), **faster-whisper** or
openai-whisper with `word_timestamps=True`, **Deepgram** (word level, read directly by `load_words`). Timings must be relative to the start of the clip being rendered.

Render captions **last**, after cropping and scaling, and build the `.ass` at the final output size, because
positions are in output pixels.

## Customising

Any template field can be overridden per render, e.g. `{"y": 0.55}` (vertical position, 0-1),
`{"size": 0.12}` (fraction of the frame width), `{"color": "FFFFFF"}`, `{"active": {"color": "00E5FF"}}`,
`{"case": "none"}`, `{"line_chars": 20}`. All keys are documented at the top of
`caption_engine/templates.py`; a new template is one more entry in that dictionary.

Regenerate thumbnails and reels after changing templates: `python tools/render_previews.py`.
Tests: `python -m unittest discover -s tests`.

## Fonts and licences

`fonts/` holds 19 fonts (Latin + Latin-1 subsets from Fontsource), each free to bundle in an app:
SIL Open Font License (Montserrat, Anton, Bangers, Poppins, Archivo Black, Rubik Mono One, Bebas Neue, Lexend,
Nunito, Playfair Display, VT323, JetBrains Mono, Inter), Apache 2.0 (Luckiest Guy, Permanent Marker) and the
DejaVu licence (DejaVu Sans). The licence texts are in `fonts/licenses/`; ship them with the fonts.

## Known limits

- Colour emoji: libass does not draw colour emoji fonts, so emoji are not part of these templates.
- Other scripts: the bundled fonts cover Latin + Latin-1 (English, Spanish, French, German, …). For Hindi,
  Arabic, Chinese, Polish etc. add a font that covers that script to `fonts/` and set `font` for it, or
  libass falls back to a system font.
- Very long words in `word` mode are shrunk to fit the frame width.
