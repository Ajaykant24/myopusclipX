"""Reading word timings and burning captions with FFmpeg."""
import json
import os
import subprocess
import tempfile

from .engine import FONTS_DIR, build_ass, ffmpeg_filter


def load_words(path_or_data):
    """Accept word timings from common tools and return [{text, start, end}].

    Supported: a plain list of {text|word, start, end}; Whisper / faster-whisper / WhisperX JSON
    ({segments: [{words: [...]}]}); {words: [...]} documents; Deepgram responses (punctuated words).
    """
    data = path_or_data
    if isinstance(path_or_data, (str, os.PathLike)):
        with open(path_or_data, encoding="utf-8") as f:
            data = json.load(f)
    if isinstance(data, dict):
        if "results" in data:  # Deepgram
            data = data["results"]["channels"][0]["alternatives"][0]
        if data.get("words"):
            data = data["words"]
        elif data.get("segments"):
            data = [w for seg in data["segments"] for w in seg.get("words", [])]
        else:
            raise ValueError("no words found: expected a list, {words: [...]} or {segments: [{words: [...]}]}")
    out = []
    for w in data:
        text = w.get("text") or w.get("punctuated_word") or w.get("word") or ""
        if "start" not in w or "end" not in w:
            continue  # WhisperX leaves unalignable tokens (numbers) without times
        item = {"text": text.strip(), "start": float(w["start"]), "end": float(w["end"])}
        if w.get("sentence_end"):  # set by apps that strip punctuation but still want sentence breaks
            item["sentence_end"] = True
        out.append(item)
    return out


def video_size(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                          "stream=width,height:stream_side_data=rotation", "-of", "json", path],
                         capture_output=True, text=True, check=True).stdout
    st = json.loads(out)["streams"][0]
    w, h = st["width"], st["height"]
    rot = next((abs(int(sd.get("rotation", 0))) for sd in st.get("side_data_list", [])), 0)
    return (h, w) if rot in (90, 270) else (w, h)


def burn(video, words, template, out, mode=None, overrides=None, crf=18, preset="medium", keep_ass=None):
    """Render captions onto `video` and write `out`. Returns the path of the .ass file used."""
    w, h = video_size(video)
    ass = build_ass(load_words(words), template, w, h, mode=mode, overrides=overrides)
    ass_path = keep_ass or os.path.join(tempfile.mkdtemp(prefix="captions-"), "captions.ass")
    with open(ass_path, "w", encoding="utf-8") as f:
        f.write(ass)
    cmd = ["ffmpeg", "-y", "-v", "error", "-i", video, "-vf", ffmpeg_filter(ass_path, FONTS_DIR),
           "-c:v", "libx264", "-preset", preset, "-crf", str(crf), "-pix_fmt", "yuv420p", "-c:a", "copy", out]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg failed: {r.stderr.strip()[-1500:]}")
    return ass_path
