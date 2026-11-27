"""Caption templates. Sizes are fractions of the frame's short side (the width of a 9:16 frame; the height of a 16:9 one), y is a fraction of height.

Common keys
  font, size, case (upper|lower|none), color, outline, outline_color, shadow, shadow_color, shadow_alpha
  y, max_width, line_chars, gap, line_height, letter_spacing
  mode: default grouping -> word | two | three | line | sentence
  upcoming: visible | dim | hidden | hollow  (words not spoken yet)
  spoken_color, upcoming_color, dim_alpha
  active: {color, scale, box{color,radius,pad,alpha}, glow, marker, underline, sweep, pulse}
  enter: entrance of the active word -> pop | zoom | bounce | settle | rise | blur | fade | grow
  card_in / card_out: fade | slide-left | slide-up   (card_out: fade)
  glow{color,size,alpha}, extrude{color,depth,step}, split{left,right,offset}, gradient[colors]
  tilt (alternating degrees), alt_color{every,color}, key{font,scale,color} (longest word of the card)
  card_box{color,alpha,radius,pad}, line_bar{color,alpha}
  emphasis_words{color}: numbers, amounts and strong words (never, secret, million...) take this colour (R148)
  special: emphasis | typewriter | chat | lower_third
"""

CURRENT = "Creato.ai original style (re-built on the new engine)"
PYCAPS = "Inspired by pycaps (MIT) - github.com/francozanardi/pycaps"
CAPTIONSEASY = "Inspired by CaptionsEasy (MIT) - npmjs.com/package/captionseasy"
NEW = "Creato.ai new template"

TEMPLATES = {
    # ------------------------------------------------------------ 1-7: the app's original styles
    "modern-box": dict(
        name="Modern Box", description="White text on a translucent dark box. Highly readable.",
        font="dejavu-bold", size=0.075, case="upper", mode="two", y=0.74, gap=0.12,
        card_box=dict(color="000000", alpha=0x4F, radius=0.12, pad=0.3, pad_y=0.22),
        tags=["Readable", "Box"], source=CURRENT),
    "classic-outline": dict(
        name="Classic Outline", description="Bold yellow text with a black outline (CapCut style).",
        font="dejavu-bold", size=0.075, case="upper", mode="two", y=0.67, gap=0.12, color="FFFF00",
        outline=0.1, tags=["Outline"], source=CURRENT),
    "minimal-shadow": dict(
        name="Minimal Shadow", description="Pure white text with a soft drop shadow.",
        font="dejavu-bold", size=0.075, case="upper", mode="two", y=0.72, gap=0.12, shadow=0.05,
        shadow_alpha=0x80, tags=["Minimal"], source=CURRENT),
    "vibrant-cyan": dict(
        name="Vibrant Cyan", description="Tech cyan text with a black drop shadow.",
        font="dejavu-bold", size=0.075, case="upper", mode="two", y=0.72, gap=0.12, color="00FFFF",
        shadow=0.05, shadow_alpha=0x66, tags=["Colour"], source=CURRENT),
    "vibrant-yellow-box": dict(
        name="Vibrant Yellow Box", description="Black text inside a solid yellow box.",
        font="dejavu-bold", size=0.075, case="upper", mode="two", y=0.74, gap=0.12, color="000000",
        card_box=dict(color="FFFF00", alpha=0x1F, radius=0.1, pad=0.3, pad_y=0.22), tags=["Box"], source=CURRENT),
    "vibrant-green": dict(
        name="Vibrant Green", description="Neon green text with a black outline and drop shadow.",
        font="dejavu-bold", size=0.075, case="upper", mode="two", y=0.72, gap=0.12, color="39FF14",
        outline=0.08, shadow=0.05, shadow_alpha=0x66, tags=["Colour", "Outline"], source=CURRENT),
    "vibrant-red": dict(
        name="Vibrant Red", description="Dramatic red text with a black outline and drop shadow.",
        font="dejavu-bold", size=0.075, case="upper", mode="two", y=0.72, gap=0.12, color="FF3B30",
        outline=0.08, shadow=0.05, shadow_alpha=0x66, tags=["Colour", "Outline"], source=CURRENT),

    # ------------------------------------------------------------ 8-15: first new set
    "karaoke-pop": dict(
        name="Karaoke Pop", description="White caps; the spoken word turns yellow and grows (Hormozi style).",
        font="montserrat-black", size=0.1, case="upper", mode="three", outline=0.08, shadow=0.04,
        active=dict(color="FFE600", scale=1.14, pulse=True), gap=0.24, tags=["Viral", "Word highlight"], source=NEW),
    "comic-bounce": dict(
        name="Comic Bounce", description="Comic-book caps; the spoken word turns green, tilts and bounces.",
        font="bangers", size=0.148, case="upper", mode="two", outline=0.07, shadow=0.05,
        active=dict(color="3BFF3B", scale=1.12), enter="bounce", tilt=4, gap=0.3, tags=["Fun", "Bounce"], source=NEW),
    "one-word": dict(
        name="One Word Punch", description="One huge word at a time that pops in; every third word is yellow.",
        font="anton", size=0.22, case="upper", mode="word", outline=0.045, shadow=0.03, enter="pop",
        alt_color=dict(every=3, color="FFE600"), y=0.66, tags=["One word", "Pop"], source=NEW),
    "highlight-box": dict(
        name="Highlight Box", description="A purple rounded box jumps to the word being spoken.",
        font="poppins-extrabold", size=0.089, mode="three", shadow=0.04, gap=0.32, line_height=1.35,
        active=dict(box=dict(color="7B2FF7", radius=0.25, pad=0.24)), tags=["Box highlight"], source=NEW),
    "neon-glow": dict(
        name="Neon Glow", description="Glowing pink caps; the spoken word glows cyan.",
        font="montserrat-extrabold", size=0.093, case="upper", mode="three", outline=0.04, outline_color="FF2E9A",
        glow=dict(color="FF2E9A", size=0.2, alpha=0x10), active=dict(glow="00E5FF", scale=1.1), gap=0.25,
        tags=["Glow", "Neon"], source=NEW),
    "word-reveal": dict(
        name="Word Reveal", description="Words appear one by one as they are said.",
        font="montserrat-extrabold", size=0.093, mode="line", line_chars=18, shadow=0.06, upcoming="hidden",
        enter="grow", tags=["Reveal"], source=NEW),
    "clean-subtitle": dict(
        name="Clean Subtitle", description="Sentence subtitles on a soft box. Good for podcasts and interviews.",
        font="poppins-semibold", size=0.063, mode="sentence", line_chars=26, y=0.8, gap=0.0,
        card_box=dict(color="000000", alpha=0x60, radius=0.25, pad=0.35, pad_y=0.25), card_in="fade", card_out="fade",
        tags=["Subtitle", "Readable"], source=NEW),
    "emphasis-stack": dict(
        name="Emphasis Stack", description="The key word big and yellow; the words around it small.",
        font="montserrat-extrabold", size=0.078, case="upper", mode="three", special="emphasis", outline=0.08,
        shadow=0.04, key=dict(font="montserrat-black", scale=2.3, color="FFD400"), tags=["Big word"], source=NEW),

    # ------------------------------------------------------------ 16-33: from the open-source research
    "jumping-box": dict(
        name="Jumping Box", description="Montserrat caps; a green box jumps word to word with black text.",
        font="montserrat-black", size=0.1, case="upper", mode="three", outline=0.06, gap=0.34, line_height=1.3,
        active=dict(color="000000", outline=0, scale=1.06, box=dict(color="22C55E", radius=0.22, pad=0.2)),
        tags=["Viral", "Box highlight"], source=CAPTIONSEASY),
    "beast-bounce": dict(
        name="Beast Bounce", description="Chunky yellow single words, thick outline, hard 3D shadow, tilting.",
        font="luckiest-guy", size=0.17, case="upper", mode="word", color="FFF200", outline=0.09,
        extrude=dict(color="000000", depth=5, step=0.022), enter="bounce", tilt=4, y=0.66,
        tags=["One word", "3D shadow"], source=CAPTIONSEASY),
    "karaoke-fill": dict(
        name="Karaoke Fill", description="The whole line is shown; each word fills with yellow as it is sung.",
        font="poppins-extrabold", size=0.088, mode="line", line_chars=22, outline=0.07, gap=0.18,
        spoken_color="FFD400", active=dict(sweep="FFD400"), tags=["Full line", "Colour sweep"], source=CAPTIONSEASY),
    "hollow-fill": dict(
        name="Hollow to Solid", description="Outlined hollow words that fill in solid as they are spoken.",
        font="archivo-black", size=0.095, case="upper", mode="three", outline=0.045, outline_color="000000",
        upcoming="hollow", hollow_outline="FFFFFF", active=dict(scale=1.06), gap=0.24, shadow=0.03,
        tags=["Outline", "Fill in"], source=CAPTIONSEASY),
    "dim-until-spoken": dict(
        name="Dim Until Spoken", description="The full line is visible but dimmed; words light up as they are read.",
        font="inter-extrabold", size=0.08, mode="line", line_chars=24, upcoming="dim", dim_alpha=0xA8,
        shadow=0.05, active=dict(scale=1.08), card_in="fade", card_out="fade", gap=0.15,
        tags=["Read along", "Minimal"], source=PYCAPS),
    "gradient-pop": dict(
        name="Gradient Pop", description="One word at a time in a sunset gradient that pops in.",
        font="poppins-extrabold", size=0.17, mode="word", gradient=["FFD000", "FF3D7F", "8A2BE2"], outline=0.045,
        outline_color="1A0533", enter="pop", y=0.66, tags=["One word", "Gradient"], source=CAPTIONSEASY),
    "retro-3d": dict(
        name="Retro 3D", description="Pink Rubik Mono One with a stacked purple 3D extrusion.",
        font="rubik-mono-one", size=0.13, case="upper", mode="word", color="FF4FD8", outline=0.03,
        outline_color="2A0A3D", extrude=dict(color="5B1A8C", depth=7, step=0.03), enter="pop", y=0.66,
        tags=["One word", "3D", "Retro"], source=CAPTIONSEASY),
    "motivational": dict(
        name="Motivational", description="Tall Bebas Neue caps with wide tracking, one word at a time.",
        font="bebas-neue", size=0.2, case="upper", mode="word", letter_spacing=0.08, shadow=0.04,
        shadow_alpha=0x40, enter="settle", y=0.62, tags=["One word", "Cinematic"], source=CAPTIONSEASY),
    "lower-third": dict(
        name="News Lower Third", description="Broadcast-style bar with a red accent strip; spoken word in gold.",
        font="inter-bold", size=0.062, mode="sentence", line_chars=26, special="lower_third", y=0.8,
        bar="10141F", accent="E11D2E", accent_text="FFC83D", gap=0.0, tags=["Bar", "News"], source=CAPTIONSEASY),
    "terminal": dict(
        name="Terminal Typewriter", description="Green monospace typed out letter by letter with a blinking cursor.",
        font="jetbrains-mono-bold", size=0.066, mode="sentence", line_chars=24, special="typewriter",
        color="33FF66", gap=0.05, card_box=dict(color="000000", alpha=0x50, radius=0.15, pad=0.4, pad_y=0.3),
        tags=["Mono", "Typewriter"], source=CAPTIONSEASY),
    "marker-highlight": dict(
        name="Marker Highlight", description="Hand-written marker words; a yellow highlighter swipes the spoken word.",
        font="permanent-marker", size=0.1, mode="three", outline=0.05, shadow=0.03, gap=0.3,
        active=dict(color="111111", outline=0, marker="FFE14D", marker_alpha=0x10), tags=["Handwritten", "Marker"],
        source=CAPTIONSEASY),
    "underline-sweep": dict(
        name="Underline Sweep", description="Very readable Lexend; an underline sweeps under the spoken word.",
        font="lexend-bold", size=0.082, mode="line", line_chars=22, shadow=0.05, gap=0.15,
        active=dict(underline="FFC400"), card_in="fade", tags=["Readable", "Underline"], source=CAPTIONSEASY),
    "chat-bubble": dict(
        name="Chat Bubble", description="iMessage-style blue bubbles that stack up as the speaker talks.",
        font="inter-bold", size=0.06, mode="sentence", line_chars=40, special="chat", bubble="0A84FF",
        bubble_old="3A3A3C", y=0.74, tags=["Bubble", "Fun"], source=CAPTIONSEASY),
    "fire-glow": dict(
        name="Fire Glow", description="Yellow words with a fiery orange glow; each word zooms in, the line slides in.",
        font="montserrat-black", size=0.1, case="upper", mode="three", color="FFDD00", upcoming="dim",
        dim_alpha=0x70, outline=0.02, outline_color="FF8800", glow=dict(color="FF6A00", size=0.22, alpha=0x10),
        active=dict(color="FFFFFF", glow="FF1E00", scale=1.08), enter="zoom", card_in="slide-left",
        card_out="fade", gap=0.25, tags=["Glow", "Explosive"], source=PYCAPS),
    "line-focus": dict(
        name="Line Focus", description="Two-line cards; a blue bar sits behind the line being spoken.",
        font="montserrat-black", size=0.085, case="upper", mode="sentence", line_chars=16, outline=0.05,
        line_bar=dict(color="1D4ED8", alpha=0), dim_alpha=0x80, line_height=1.3, gap=0.15,
        tags=["Two lines", "Bar"], source=PYCAPS),
    "vhs-glitch": dict(
        name="VHS Glitch", description="Pixel VT323 with a red/cyan colour split; the spoken word in yellow.",
        font="vt323", size=0.13, case="upper", mode="three", split=dict(left="FF0040", right="00E5FF", offset=0.045),
        active=dict(color="FFE600"), shadow=0.03, gap=0.2, tags=["Retro", "Pixel"], source=CAPTIONSEASY),
    "soft-bloom": dict(
        name="Soft Bloom", description="Rounded lowercase words rise out of a blur with a soft white bloom.",
        font="nunito-extrabold", size=0.095, case="lower", mode="line", line_chars=18, upcoming="hidden",
        enter="blur", glow=dict(color="FFFFFF", size=0.25, alpha=0x90), shadow=0.03, shadow_alpha=0x90,
        tags=["Aesthetic", "Glow"], source=CAPTIONSEASY),
    "serif-accent": dict(
        name="Serif Accent", description="Clean bold words with the key word in a large gold italic serif.",
        font="inter-extrabold", size=0.085, mode="three", upcoming="hidden", enter="rise", shadow=0.05,
        key=dict(font="playfair-italic", scale=1.35, color="FFD08A"), gap=0.2, tags=["Aesthetic", "Serif"],
        source=CAPTIONSEASY),

    # ------------------------------------------------------------ 34-40: R148, looks seen in other open-source clippers (re-made here)
    "keyword-flash": dict(
        name="Keyword Flash", description="White caps; numbers and strong words (never, secret, million...) flash yellow by themselves.",
        font="montserrat-black", size=0.1, case="upper", mode="three", outline=0.08, shadow=0.04, gap=0.24,
        emphasis_words=dict(color="FFE600"), active=dict(scale=1.1), tags=["Viral", "Auto emphasis"], source=NEW),
    "lemon-box": dict(
        name="Lemon Box", description="White caps; the spoken word turns black inside a yellow box.",
        font="anton", size=0.1, case="upper", mode="three", outline=0.06, gap=0.3, line_height=1.3,
        active=dict(color="111111", outline=0, scale=1.04, box=dict(color="FACC15", radius=0.2, pad=0.2)),
        tags=["Box highlight", "Yellow"], source=NEW),
    "retro-pop": dict(
        name="Retro Pop", description="Cream caps with a deep purple outline; the spoken word turns pink.",
        font="anton", size=0.1, case="upper", mode="three", color="FDE68A", outline=0.07, outline_color="3B0764",
        shadow=0.03, gap=0.24, active=dict(color="F472B6", scale=1.1), tags=["Retro", "Colour"], source=NEW),
    "ember-caps": dict(
        name="Ember Caps", description="Cream caps with a brown outline; the spoken word glows ember orange.",
        font="anton", size=0.1, case="upper", mode="three", color="FFF7ED", outline=0.07, outline_color="431407",
        shadow=0.03, gap=0.24, active=dict(color="FB923C", scale=1.1), tags=["Warm", "Colour"], source=NEW),
    "whisper-subtle": dict(
        name="Whisper Subtle", description="Small soft grey sentence subtitles low on the screen; the spoken word turns ice blue.",
        font="poppins-semibold", size=0.05, mode="line", line_chars=30, y=0.82, color="E4E4E7", outline=0.04,
        shadow=0.03, gap=0.0, active=dict(color="A5F3FC"), card_in="fade", card_out="fade",
        tags=["Subtle", "Readable"], source=NEW),
    "hot-pink-pulse": dict(
        name="Hot Pink Pulse", description="White bold words; the spoken word pulses hot pink.",
        font="poppins-extrabold", size=0.09, case="upper", mode="three", outline=0.07, shadow=0.04, gap=0.26,
        active=dict(color="FE2C55", scale=1.12, pulse=True), tags=["Social", "Colour"], source=NEW),
    "dark-pill-keywords": dict(
        name="Dark Pill Keywords", description="White text on a dark pill; numbers and strong words are coloured gold.",
        font="poppins-extrabold", size=0.07, mode="two", y=0.7, gap=0.12,
        card_box=dict(color="170904", alpha=0x26, radius=0.5, pad=0.35, pad_y=0.22),
        emphasis_words=dict(color="FFD54A"), tags=["Readable", "Auto emphasis"], source=NEW),
}


# Every template starts small (R141: the owner found the subtitles too big): at most 7% of the 9:16 frame's width, a little
# larger only when the clipper moves the Size slider. Templates already below keep their own size.
DEFAULT_MAX_SIZE = 0.07
for _template in TEMPLATES.values():
    _template["size"] = min(_template.get("size", 0.09), DEFAULT_MAX_SIZE)
