"""Even-size helpers from Shortify's media/ffmpeg.py (H.264 needs even dimensions)."""


def round_to_even(value: int) -> int:
    return value - (value % 2)


def clamp_even(value: int, minimum: int, maximum: int) -> int:
    if maximum < minimum:
        return round_to_even(minimum)
    return round_to_even(max(minimum, min(value, maximum)))
