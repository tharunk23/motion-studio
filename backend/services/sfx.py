from pathlib import Path
import wave
import numpy as np
from config import SFX_DIR

SAMPLE_RATE = 44100

# Restraint-first SFX catalog grounded in skills/sound-designer/SKILL.md:
# every sound belongs to a visible event on screen, with exact peak offset (peakSec)
# so editors align the PEAK (not file start) to the frame where the action lands.
SFX_CATALOG = [
    {"id": "whoosh", "name": "Soft Whoosh", "duration": 0.42, "peakSec": 0.21, "category": "transition", "bestFor": "screen change (use rarely)", "license": "CC0 / Synthesized locally"},
    {"id": "pop", "name": "Light Pop", "duration": 0.14, "peakSec": 0.008, "category": "land", "bestFor": "word or card lands", "license": "CC0 / Synthesized locally"},
    {"id": "pop_alt", "name": "Light Pop (Warm)", "duration": 0.15, "peakSec": 0.009, "category": "land", "bestFor": "word or card lands (variant)", "license": "CC0 / Synthesized locally"},
    {"id": "click", "name": "Small Click", "duration": 0.06, "peakSec": 0.003, "category": "ui", "bestFor": "cursor click / toggle / stat tick", "license": "CC0 / Synthesized locally"},
    {"id": "key_tap", "name": "Quiet Key Tap", "duration": 0.055, "peakSec": 0.004, "category": "typing", "bestFor": "typing letters", "license": "CC0 / Synthesized locally"},
    {"id": "boom", "name": "Impact Thud", "duration": 0.72, "peakSec": 0.018, "category": "impact", "bestFor": "something heavy drops / hook slam", "license": "CC0 / Synthesized locally"},
    {"id": "sparkle", "name": "Result Sparkle", "duration": 0.58, "peakSec": 0.04, "category": "payoff", "bestFor": "win, reveal, or proof payoff", "license": "CC0 / Synthesized locally"},
    {"id": "riser", "name": "Subtle Riser", "duration": 0.95, "peakSec": 0.88, "category": "build", "bestFor": "build-up into big reveal (rare)", "license": "CC0 / Synthesized locally"},
    {"id": "paper_rip", "name": "Page Flip / Paper", "duration": 0.30, "peakSec": 0.11, "category": "paper", "bestFor": "poster / collage / print reveal", "license": "CC0 / Synthesized locally"},
    {"id": "stamp_thud", "name": "Stamp / Reject Thud", "duration": 0.22, "peakSec": 0.009, "category": "impact", "bestFor": "stamp, strike, or hard cut", "license": "CC0 / Synthesized locally"},
    {"id": "glass_tick", "name": "Glass Ping", "duration": 0.32, "peakSec": 0.006, "category": "ui", "bestFor": "glass card or graph point", "license": "CC0 / Synthesized locally"},
    {"id": "shutter", "name": "Camera Shutter", "duration": 0.16, "peakSec": 0.025, "category": "photo", "bestFor": "photograph reveal / freeze frame", "license": "CC0 / Synthesized locally"},
]


def _write_wav(path: Path, samples: np.ndarray) -> None:
    clipped = np.clip(samples, -0.95, 0.95)
    pcm = (clipped * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(pcm.tobytes())


def _gen_whoosh(rng: np.random.Generator) -> np.ndarray:
    dur = 0.42
    t = np.linspace(0, dur, int(SAMPLE_RATE * dur), endpoint=False)
    noise = rng.standard_normal(t.size)
    env = np.sin(np.pi * (t / dur)) ** 2.0
    low = np.convolve(noise, np.ones(24) / 24.0, mode="same")
    high = noise - np.convolve(noise, np.ones(7) / 7.0, mode="same")
    sweep = np.sin(np.pi * (t / dur))
    return ((1.0 - sweep) * low + sweep * high) * env * 0.9


def _gen_pop(base_hz: float = 620.0, end_hz: float = 185.0, dur: float = 0.14) -> np.ndarray:
    t = np.linspace(0, dur, int(SAMPLE_RATE * dur), endpoint=False)
    freq = base_hz * np.exp(-t * 17.0) + end_hz
    phase = 2.0 * np.pi * np.cumsum(freq) / SAMPLE_RATE
    env = np.exp(-t * 30.0) * np.minimum(1.0, t / 0.004)
    return np.sin(phase) * env * 0.72


def _gen_click(rng: np.random.Generator) -> np.ndarray:
    dur = 0.06
    t = np.linspace(0, dur, int(SAMPLE_RATE * dur), endpoint=False)
    noise = rng.standard_normal(t.size)
    tone = np.sin(2.0 * np.pi * 2300.0 * t)
    env = np.exp(-t * 135.0)
    return (0.62 * noise + 0.38 * tone) * env * 0.55


def _gen_key_tap(rng: np.random.Generator) -> np.ndarray:
    dur = 0.055
    t = np.linspace(0, dur, int(SAMPLE_RATE * dur), endpoint=False)
    noise = rng.standard_normal(t.size)
    lp = np.convolve(noise, np.ones(6) / 6.0, mode="same")
    thump = np.sin(2.0 * np.pi * 340.0 * t) * np.exp(-t * 110.0)
    env = np.exp(-t * 95.0) * np.minimum(1.0, t / 0.002)
    return (0.55 * lp + 0.45 * thump) * env * 0.48


def _gen_boom() -> np.ndarray:
    dur = 0.72
    t = np.linspace(0, dur, int(SAMPLE_RATE * dur), endpoint=False)
    freq = 115.0 * np.exp(-t * 6.0) + 36.0
    phase = 2.0 * np.pi * np.cumsum(freq) / SAMPLE_RATE
    sub = np.sin(phase) + 0.2 * np.sin(2.0 * phase)
    env = np.exp(-t * 5.0) * np.minimum(1.0, t / 0.008)
    return sub * env * 0.76


def _gen_sparkle(rng: np.random.Generator) -> np.ndarray:
    dur = 0.58
    t = np.linspace(0, dur, int(SAMPLE_RATE * dur), endpoint=False)
    freqs = [1046.5, 1318.5, 1568.0, 2093.0, 2637.0]
    sig = np.zeros_like(t)
    for i, f in enumerate(freqs):
        start = i * 0.042
        local = np.maximum(0.0, t - start)
        active = (t >= start).astype(float)
        sig += np.sin(2.0 * np.pi * f * local) * np.exp(-local * 7.5) * active * 0.22
    shimmer = (rng.standard_normal(t.size) - np.convolve(rng.standard_normal(t.size), np.ones(4) / 4.0, mode="same")) * np.exp(-t * 9.0) * 0.04
    return (sig + shimmer) * np.minimum(1.0, t / 0.006)


def _gen_riser(rng: np.random.Generator) -> np.ndarray:
    dur = 0.95
    t = np.linspace(0, dur, int(SAMPLE_RATE * dur), endpoint=False)
    prog = t / dur
    freq = 150.0 + 680.0 * (prog ** 2.2)
    phase = 2.0 * np.pi * np.cumsum(freq) / SAMPLE_RATE
    noise = rng.standard_normal(t.size)
    noise_smooth = noise - np.convolve(noise, np.ones(10) / 10.0, mode="same")
    env = (prog ** 2.2) * np.minimum(1.0, (dur - t) / 0.06)
    return (0.40 * np.sin(phase) + 0.30 * noise_smooth) * env * 0.52


def _gen_paper_rip(rng: np.random.Generator) -> np.ndarray:
    dur = 0.30
    t = np.linspace(0, dur, int(SAMPLE_RATE * dur), endpoint=False)
    noise = rng.standard_normal(t.size)
    hp = noise - np.convolve(noise, np.ones(5) / 5.0, mode="same")
    crackle = (np.abs(rng.standard_normal(t.size)) > 2.3).astype(float)
    mod = 0.65 + 0.35 * np.sin(2.0 * np.pi * 22.0 * t)
    env = np.sin(np.pi * (t / dur)) ** 0.85 * mod
    return (hp * 0.65 + crackle * hp * 0.65) * env * 0.52


def _gen_stamp_thud(rng: np.random.Generator) -> np.ndarray:
    dur = 0.22
    t = np.linspace(0, dur, int(SAMPLE_RATE * dur), endpoint=False)
    freq = 165.0 * np.exp(-t * 22.0) + 48.0
    phase = 2.0 * np.pi * np.cumsum(freq) / SAMPLE_RATE
    slap = np.convolve(rng.standard_normal(t.size), np.ones(5) / 5.0, mode="same") * np.exp(-t * 58.0) * 0.6
    env = np.exp(-t * 16.0) * np.minimum(1.0, t / 0.003)
    return (np.sin(phase) * env * 0.78) + slap


def _gen_glass_tick() -> np.ndarray:
    dur = 0.32
    t = np.linspace(0, dur, int(SAMPLE_RATE * dur), endpoint=False)
    sig = (
        np.sin(2.0 * np.pi * 1760.0 * t) * 0.55
        + np.sin(2.0 * np.pi * 3520.0 * t) * 0.25
        + np.sin(2.0 * np.pi * 5274.0 * t) * 0.10
    )
    return sig * np.exp(-t * 14.0) * np.minimum(1.0, t / 0.003) * 0.52


def _gen_shutter(rng: np.random.Generator) -> np.ndarray:
    dur = 0.16
    t = np.linspace(0, dur, int(SAMPLE_RATE * dur), endpoint=False)
    n1 = rng.standard_normal(t.size)
    n2 = rng.standard_normal(t.size)
    c1 = np.exp(-((t - 0.022) ** 2) / (2 * 0.004 ** 2)) * n1
    c2 = np.exp(-((t - 0.068) ** 2) / (2 * 0.005 ** 2)) * n2 * 0.72
    body = np.sin(2.0 * np.pi * 240.0 * t) * np.exp(-t * 48.0) * 0.25
    return (c1 + c2 + body) * 0.72


def ensure_sfx_pack() -> list[dict]:
    """Generate the built-in royalty-free WAV SFX pack on demand inside storage/sfx/."""
    SFX_DIR.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(42)
    builders = {
        "whoosh": lambda: _gen_whoosh(rng),
        "pop": lambda: _gen_pop(620.0, 185.0, 0.14),
        "pop_alt": lambda: _gen_pop(510.0, 155.0, 0.15),
        "click": lambda: _gen_click(rng),
        "key_tap": lambda: _gen_key_tap(rng),
        "boom": _gen_boom,
        "sparkle": lambda: _gen_sparkle(rng),
        "riser": lambda: _gen_riser(rng),
        "paper_rip": lambda: _gen_paper_rip(rng),
        "stamp_thud": lambda: _gen_stamp_thud(rng),
        "glass_tick": _gen_glass_tick,
        "shutter": lambda: _gen_shutter(rng),
    }
    items: list[dict] = []
    for meta in SFX_CATALOG:
        fname = f"{meta['id']}.wav"
        dest = SFX_DIR / fname
        if not dest.exists():
            _write_wav(dest, builders[meta["id"]]())
        items.append({
            **meta,
            "filename": fname,
            "url": f"/media/sfx/{fname}",
        })
    return items


def sfx_license_csv(items: list[dict] | None = None) -> str:
    """Export edit/sounds.csv manifest per skills/sound-designer/SKILL.md."""
    rows = items if items is not None else ensure_sfx_pack()
    lines = ["file,source,licence,credit_needed,peak_sec,best_for"]
    for it in rows:
        lines.append(
            f"{it['filename']},Motion Studio local synth,{it.get('license', 'CC0')},no,{it.get('peakSec', 0.0)},\"{it.get('bestFor', '')}\""
        )
    return "\n".join(lines) + "\n"
