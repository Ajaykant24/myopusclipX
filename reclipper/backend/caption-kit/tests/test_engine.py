"""python -m unittest discover -s tests   (run from caption-kit/)"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from caption_engine import build_ass, catalog, ffmpeg_filter, load_words, sanitize  # noqa: E402
from caption_engine.engine import MODES, group  # noqa: E402

KIT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORDS = load_words(os.path.join(KIT, "examples", "sample-words.json"))


class EngineTest(unittest.TestCase):
    def test_every_template_and_mode_builds(self):
        for t in catalog():
            for mode in MODES:
                for w, h in ((1080, 1920), (1920, 1080)):
                    ass = build_ass(WORDS, t["id"], w, h, mode=mode)
                    self.assertIn("[Events]", ass)
                    self.assertGreater(ass.count("Dialogue:"), 5, (t["id"], mode))

    def test_subtitles_are_the_same_pixel_size_in_every_output_size(self):
        """R164: sizes are fractions of the frame's short side, and every output size has a 1080 px short side, so the text is not smaller on 1:1 / 16:9."""
        import re
        sizes = ((1080, 1920), (1080, 1350), (1080, 1440), (1080, 1080), (1920, 1080))
        fs = lambda ass: sorted(set(float(m) for m in re.findall(r"\\fs(\d+(?:\.\d+)?)", ass.split("[Events]")[1])))
        for t in catalog():
            for mode in ("three", "word"):
                made = {size: fs(build_ass(WORDS, t["id"], size[0], size[1], mode=mode)) for size in sizes}
                base = made[(1080, 1920)]
                self.assertTrue(base, (t["id"], mode))
                for size, values in made.items():
                    self.assertEqual(values, base, (t["id"], mode, size))

    def test_the_9_16_size_is_what_it_always_was(self):
        """The unit on a 9:16 frame is its width (1080): Classic Outline's 0.075 has always come out as \\fs76 there (the font's own scale)."""
        import re
        ass = build_ass(WORDS, "classic-outline", 1080, 1920, mode="two")
        self.assertIn(76.0, [float(m) for m in re.findall(r"\\fs(\d+(?:\.\d+)?)", ass)])

    def test_slam_and_emoji_follow_the_same_unit(self):
        slam = lambda w, h: build_ass(self._words(), "keyword-flash", w, h, overrides={"slam": {"on": True}})
        import re
        sizes = lambda ass: sorted(set(re.findall(r"\\fs(\d+)", ass)))
        self.assertEqual(sizes(slam(1080, 1920)), sizes(slam(1080, 1080)))
        self.assertEqual(sizes(slam(1080, 1920)), sizes(slam(1920, 1080)))

    def test_x_override_moves_every_layout_sideways(self):
        import re
        for t in catalog():
            mid = build_ass(WORDS, t["id"], 1080, 1920)
            left = build_ass(WORDS, t["id"], 1080, 1920, overrides={"x": 0.25})
            xs = lambda ass: [float(m) for m in re.findall(r"\\pos\((-?\d+)", ass.split("[Events]")[1])]
            a, b = xs(mid), xs(left)
            self.assertEqual(len(a), len(b), t["id"])
            if a:
                self.assertTrue(all(abs((q - p_) + 270) <= 1 for p_, q in zip(a, b)), t["id"])

    def test_default_sizes_are_small(self):
        from caption_engine.templates import TEMPLATES
        for name, template in TEMPLATES.items():
            self.assertLessEqual(template["size"], 0.07, name)

    def test_awkward_input(self):
        odd = [{"text": "{hack}\\N", "start": 0.0, "end": 0.0}, {"text": " ", "start": 0.5, "end": 0.6},
               {"text": "café", "start": 0.4, "end": 9.0}, {"text": "naïve!", "start": 0.9, "end": 1.0}]
        for t in catalog():
            ass = build_ass(odd, t["id"], 720, 1280)
            body = ass.split("[Events]")[1]
            self.assertNotIn("{hack}", body)
        self.assertNotIn("Dialogue", build_ass([], "karaoke-pop", 720, 1280))
        self.assertIn("Dialogue", build_ass([{"text": "Hi", "start": 0, "end": 0.3}], "one-word", 720, 1280))

    def test_sanitize(self):
        w = sanitize([{"text": "b", "start": 1.0, "end": 5.0}, {"text": "a", "start": 0.0, "end": 2.0},
                      {"text": "c", "start": 1.5, "end": 1.5}])
        self.assertEqual([x.text for x in w], ["a", "b", "c"])
        for x, y in zip(w, w[1:]):
            self.assertLessEqual(x.end, y.start)

    def test_no_lonely_words_in_three_mode(self):
        cards = group(sanitize(WORDS), "three", 16)
        sizes = [len(c) for c in cards]
        self.assertTrue(all(1 < s <= 3 for s in sizes), sizes)

    def test_whisper_formats(self):
        seg = {"segments": [{"words": [{"word": " Hello", "start": 0, "end": 0.4},
                                       {"word": "42", "score": 0.1}]}]}
        self.assertEqual(load_words(seg), [{"text": "Hello", "start": 0.0, "end": 0.4}])

    def test_deepgram_format(self):
        dg = {"results": {"channels": [{"alternatives": [{"words": [
            {"word": "hello", "punctuated_word": "Hello,", "start": 0.1, "end": 0.4}]}]}]}}
        self.assertEqual(load_words(dg), [{"text": "Hello,", "start": 0.1, "end": 0.4}])

    def test_sentence_end_flag_breaks_cards_without_punctuation(self):
        words = [{"text": "one", "start": 0.0, "end": 0.3}, {"text": "two", "start": 0.32, "end": 0.6, "sentence_end": True},
                 {"text": "three", "start": 0.62, "end": 0.9}, {"text": "four", "start": 0.92, "end": 1.2}]
        cards = group(sanitize(words), "sentence", 16)
        self.assertEqual(cards, [[0, 1], [2, 3]])
        plain = [dict(w) for w in words]
        for w in plain:
            w.pop("sentence_end", None)
        self.assertEqual(group(sanitize(plain), "sentence", 16), [[0, 1, 2, 3]])
        self.assertTrue(load_words(words)[1].get("sentence_end"))

    def test_windows_paths_are_escaped(self):
        f = ffmpeg_filter(r"C:\Users\me\clip.ass", r"C:\kit\fonts")
        self.assertEqual(f, r"ass='C\:/Users/me/clip.ass':fontsdir='C\:/kit/fonts'")

    def test_emphasis_words_colour_numbers_and_power_words(self):
        from caption_engine.engine import is_emphasis
        self.assertTrue(all(is_emphasis(w) for w in ["10x", "NEVER,", "$5,000", "million", "90%"]))
        self.assertFalse(any(is_emphasis(w) for w in ["cat", "the", "and", ""]))
        words = [{"text": "I", "start": 0.0, "end": 0.2}, {"text": "made", "start": 0.2, "end": 0.5},
                 {"text": "5000", "start": 0.5, "end": 1.0}, {"text": "dollars", "start": 1.0, "end": 1.4}]
        ass = build_ass(words, "keyword-flash", 1080, 1920, mode="line")
        self.assertIn("&H00E6FF&", ass.upper().replace("\\1C", "\\1c"))      # FFE600 as BGR: the number takes the emphasis colour
        plain = build_ass(words, "classic-outline", 1080, 1920, mode="line")
        self.assertNotIn("&H00E6FF&", plain.upper())

    def test_new_templates_are_in_the_catalog(self):
        ids = [item["id"] for item in catalog()]
        for tid in ["keyword-flash", "lemon-box", "retro-pop", "ember-caps", "whisper-subtle", "hot-pink-pulse", "dark-pill-keywords"]:
            self.assertIn(tid, ids)

    def _words(self):
        return [{"text": t, "start": a, "end": b} for t, a, b in [
            ("I", 0.0, 0.2), ("made", 0.2, 0.5), ("5000", 0.5, 1.0), ("dollars", 1.0, 1.5), ("with", 1.5, 1.7), ("this", 1.7, 2.0),
            ("rocket", 2.0, 2.5), ("and", 2.5, 2.7), ("never", 2.7, 3.2), ("looked", 3.4, 3.8), ("back", 3.8, 4.2)]]

    def test_slam_word_fills_the_screen_and_captions_step_aside_then_resume(self):
        ass = build_ass(self._words(), "keyword-flash", 1080, 1920, overrides={"slam": {"on": True}})
        slam = [l for l in ass.splitlines() if "fscx160" in l]
        self.assertTrue(slam and slam[0].endswith("5000"))
        self.assertIn("\\pos(540,806)", slam[0])                                   # centred, 42% from the top
        plain = build_ass(self._words(), "keyword-flash", 1080, 1920)
        self.assertNotIn("fscx160", plain)
        # no normal caption event overlaps the slam (0.50-1.05 s), and captions carry on right after it
        times = [(l.split(",")[1], l.split(",")[2]) for l in ass.splitlines() if l.startswith("Dialogue: 2") or l.startswith("Dialogue: 3")]
        self.assertFalse(any("0:00:00.50" < a < "0:00:01.05" for a, _ in times))
        self.assertTrue(any(a == "0:00:01.05" for a, _ in times))

    def test_slam_is_rate_limited(self):
        words = [{"text": "million", "start": i * 1.0, "end": i * 1.0 + 0.4} for i in range(10)]
        ass = build_ass(words, "keyword-flash", 1080, 1920, overrides={"slam": {"on": True}})
        self.assertLessEqual(sum(1 for l in ass.splitlines() if "fscx160" in l), 3)         # one every 4 s at most

    def test_auto_emoji_rules_and_files(self):
        from caption_engine import emoji_overlays
        from caption_engine.emoji import MAX_PER_CLIP, available, pick_emoji
        self.assertEqual(emoji_overlays(self._words(), "keyword-flash", 1080, 1920), [])            # off unless switched on
        on = emoji_overlays(self._words(), "keyword-flash", 1080, 1920, overrides={"emoji": {"on": True}})
        self.assertTrue(on and all(os.path.exists(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "emoji", o["file"])) for o in on))
        self.assertEqual(on[0]["file"], "dollar_banknote.png")
        self.assertTrue(all(o["y"] < 1920 * 0.68 for o in on))                                     # above the caption
        many = [{"text": "money", "start": i * 2.0, "end": i * 2.0 + 0.4} for i in range(30)]
        picked = pick_emoji(many)
        self.assertLessEqual(len(picked), MAX_PER_CLIP)
        self.assertTrue(all(b["start"] - a["start"] >= 1.6 for a, b in zip(picked, picked[1:])))
        self.assertEqual(pick_emoji(many[:1])[0]["file"], "money_bag.png")
        self.assertIsNone(available("not an emoji"))

    def test_every_emoji_in_the_keyword_list_is_bundled_and_licensed(self):
        from caption_engine.emoji import EMOJI_DIR, GROUPS, slug
        for folder in GROUPS:
            self.assertTrue(os.path.exists(os.path.join(EMOJI_DIR, slug(folder) + ".png")), folder)
        self.assertTrue(os.path.exists(os.path.join(EMOJI_DIR, "LICENSE-fluent-emoji.txt")))


if __name__ == "__main__":
    unittest.main()
