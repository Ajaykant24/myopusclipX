"""Transcribe a video to JSON using faster-whisper.

Replaces the `whisper` CLI (openai-whisper). Run on CTranslate2 instead of
PyTorch, which is several times faster on CPU and drops the torch dependency
from the image entirely.

Written as a script we own rather than leaning on a third-party CLI's flag
compatibility: the output shape here is a contract with transcriber.js, which
reads `text` and `segments[].{start,end,text}` and must keep working unchanged.

Usage: python3 transcribe.py <video> <out.json> <threads> [words]
       python3 transcribe.py --prepare      (load/download the model, nothing else)

The optional fourth argument "words" also records per-word timings (for auto
subtitles). It is opt-in because word alignment costs extra decode time that the
hook-generation path does not need.

Model: WHISPER_MODEL (default base.en), kept in WHISPER_MODEL_DIR so the download
survives container restarts. tiny.en (baked into the image) was the model before:
it misheard and skipped words and its word timings were loose, so subtitles were
wrong and out of sync. small.en was tried next and was too heavy for the server's
CPU: 300-400 s per clip, some timing out with no words at all, and it starved the
downloads running beside it. base.en sits between the two. If the chosen model
can't be loaded (no network for the first download, say), tiny.en is used so
subtitles still work.
"""
import json
import os
import sys

from faster_whisper import WhisperModel

MODEL_NAME = os.environ.get("WHISPER_MODEL", "base.en")
MODEL_DIR = os.environ.get("WHISPER_MODEL_DIR") or None
FALLBACK_MODEL = "tiny.en"
# A word longer than this is Whisper stretching its end into the silence after it,
# which kept a subtitle on screen after the speaker had stopped.
MAX_WORD_SECONDS = 0.8
# WHISPER_LANGUAGE: "en" (default, for the English-only model) or "auto" to let a multilingual model (WHISPER_MODEL=base, small) detect it.
LANGUAGE = os.environ.get("WHISPER_LANGUAGE", "en")
LANGUAGE = None if LANGUAGE.lower() in ("auto", "") else LANGUAGE
BEAM_SIZE = max(1, int(os.environ.get("WHISPER_BEAM", "3")))


def load_model(threads):
    # int8 on CPU: the quantisation is what buys most of the speed at a negligible
    # accuracy cost.
    try:
        model = WhisperModel(MODEL_NAME, device="cpu", compute_type="int8", cpu_threads=threads, download_root=MODEL_DIR)
        return model, MODEL_NAME
    except Exception as error:  # noqa: BLE001 - any failure falls back to the baked-in model
        print(f"[transcribe] could not load {MODEL_NAME} ({error}); using {FALLBACK_MODEL}", file=sys.stderr)
        return WhisperModel(FALLBACK_MODEL, device="cpu", compute_type="int8", cpu_threads=threads), FALLBACK_MODEL


def clean_words(raw_words):
    """Caps each word's length and keeps the starts in order."""
    words = []
    previous_start = 0.0
    for word in raw_words:
        text = word.word.strip()
        if not text:
            continue
        start = max(float(word.start), previous_start)
        end = max(start, min(float(word.end), start + MAX_WORD_SECONDS))
        words.append({"word": text, "start": round(start, 3), "end": round(end, 3)})
        previous_start = start
    # a word never runs into the next one
    for index in range(len(words) - 1):
        words[index]["end"] = round(min(words[index]["end"], max(words[index]["start"], words[index + 1]["start"])), 3)
    return words


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "--prepare":
        _model, name = load_model(1)
        print(f"[transcribe] model ready: {name}", file=sys.stderr)
        return

    video_path, out_path, threads = sys.argv[1], sys.argv[2], int(sys.argv[3])
    want_words = len(sys.argv) > 4 and sys.argv[4] == "words"
    model, model_name = load_model(threads)

    segments, _info = model.transcribe(
        video_path,
        language=LANGUAGE,
        # Greedy, and no carrying of previous text (that context is what makes
        # Whisper loop on music and silence).
        beam_size=BEAM_SIZE,
        best_of=1,
        condition_on_previous_text=False,
        # Skip stretches with no voice (music beds, silence). Checked with speech
        # mixed under a music bed up to 6 dB louder than the voice: the detector
        # still kept all of the speech, so its defaults stay.
        vad_filter=True,
        # Whisper also throws away a whole stretch it hears as "probably not
        # speech" (no_speech_prob over 0.6 with low confidence). Over music the
        # small models do that to real speech, so those lines never got a
        # subtitle. The voice detector above already decides what is speech, so
        # this second check only drops a stretch when it is very sure.
        no_speech_threshold=0.9,
        # The default (-1.0) also drops a stretch Whisper is unsure of, which cut real speech out of noisy clips.
        log_prob_threshold=-2.0,
        word_timestamps=want_words,
    )

    # transcribe() returns a generator — nothing actually runs until it is consumed.
    collected = []
    raw_words = []
    for segment in segments:
        collected.append({"start": segment.start, "end": segment.end, "text": segment.text})
        if want_words:
            raw_words.extend(segment.words or [])

    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump(
            {
                "text": "".join(segment["text"] for segment in collected).strip(),
                "segments": collected,
                "words": clean_words(raw_words),
                "model": model_name,
            },
            handle,
        )


if __name__ == "__main__":
    main()
