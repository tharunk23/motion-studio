import json
import math
import re
import shutil
import subprocess
import uuid
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps
from config import (
    AUDIO_DIR, DIRECTOR_DIR, EXPORTS_DIR, GEMINI_API_KEY, GEMINI_MODEL,
    TEMP_DIR, VIDEOS_DIR,
)
from services.sfx import ensure_sfx_pack
from services.speaker_track import (
    build_speaker_matte_video, detect_face_track, extract_speaker_cutout_still,
)
from services.transcriber import transcribe_audio, unload_whisper

STOP_WORDS = {
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "being", "to", "of",
    "in", "on", "for", "with", "as", "by", "at", "it", "its", "this", "that", "these",
    "those", "and", "or", "but", "if", "so", "than", "very", "just", "from", "into",
    "your", "our", "you", "they", "their", "them", "will", "would", "can", "could",
    "have", "has", "had", "do", "does", "did", "not", "no", "my", "me", "we", "us",
    "he", "him", "his", "she", "her", "i", "am", "what", "when", "where", "who",
    "how", "why", "about", "there", "here", "then", "also", "more", "some", "all",
    "up", "out", "over", "like", "really", "actually", "literally", "going", "got",
}

ACTION_WORDS = {
    "cut", "launch", "fall", "drop", "run", "build", "break", "push", "pull", "jump",
    "move", "spin", "throw", "catch", "open", "close", "flip", "snap", "slam", "hit",
    "grow", "climb", "chase", "walk", "drive", "write", "type", "shoot", "record",
    "burn", "tear", "rip", "pour", "start", "stop", "crash", "rise", "reach", "grab",
    "switch", "turn", "lift", "fold", "lock", "unlock", "press", "click", "scroll",
    "delete", "ship", "send", "fly", "fall", "fade", "explode", "shake", "race",
}

HOLD_CUES = {
    "never", "always", "alone", "truth", "quiet", "silence", "honest", "hurt", "lost",
    "matter", "real", "feel", "feeling", "remember", "still", "scared", "afraid",
    "enough", "everything", "nothing", "promise", "believe", "love", "life", "sorry",
    "mistake", "regret", "secret", "hard", "heavy", "wait", "listen", "stay", "moment",
    "finally", "changed", "myself", "heart", "soul", "important", "truth", "why",
}

PERSONAL_CUES = {
    "i", "me", "my", "myself", "mine", "personally", "honestly", "realized",
    "felt", "scared", "afraid", "mistake", "learned", "promise", "truth", "stopped",
}

# Concrete photographable object suggestions (NEVER icons or symbols!)
CONCRETE_PICTURES: Dict[str, Tuple[str, bool, str]] = {
    # keyword: (photographable description, phonePhotoFriendly, sfxId)
    "time": ("an old analog wristwatch resting on textured wood with one hand highlighted", True, "click"),
    "clock": ("a round metal wall clock hanging straight on a plaster wall", True, "click"),
    "hour": ("an analog desk clock casting a sharp overhead shadow", True, "click"),
    "hours": ("an analog desk clock casting a sharp overhead shadow", True, "click"),
    "wait": ("an empty wooden chair beside a sunlit window wall", True, ""),
    "work": ("an open paper notebook and black pen on a bare desk", True, "paper_rip"),
    "desk": ("a tidy wooden desk corner with a ceramic mug and closed notebook", True, ""),
    "phone": ("a matte black smartphone lying face-down on stone", True, "click"),
    "screen": ("a closed laptop seen from straight above on dark cloth", True, ""),
    "cut": ("steel tailor scissors resting open beside a cut strip of thick paper", True, "shutter"),
    "glass": ("a clear drinking glass sitting on a dark slate table with sharp shadows", True, "glass_tick"),
    "break": ("a cracked ceramic cup placed neatly at the center of a matte surface", False, "stamp_thud"),
    "broken": ("a cracked ceramic cup placed neatly at the center of a matte surface", False, "stamp_thud"),
    "start": ("a matte brass car key resting beside an open leather fob", True, "click"),
    "engine": ("a mechanical metal ignition key inserted vertically in dark steel", False, "boom"),
    "launch": ("a heavy metal toggle switch flipped up on a matte control plate", False, "stamp_thud"),
    "fall": ("a single domino tile mid-lean on a smooth concrete table", False, "stamp_thud"),
    "drop": ("a single smooth stone resting beside a shallow water ripple in a bowl", False, "pop"),
    "build": ("stacked matte concrete blocks aligned in a clean vertical column", False, "pop"),
    "book": ("a thick hardcover book lying flat with a single cloth bookmark ribbon", True, "paper_rip"),
    "story": ("an open hardcover book held flat by a brass paperweight", True, "paper_rip"),
    "write": ("a sharpened wooden pencil beside a crumpled draft sheet", True, "key_tap"),
    "mirror": ("a small round unframed glass mirror lying flat reflecting overhead light", True, ""),
    "door": ("a heavy painted wooden door slightly ajar showing a slice of shadow", True, "stamp_thud"),
    "key": ("a single vintage brass house key centered on dark linen", True, "click"),
    "road": ("an empty straight asphalt road disappearing into low morning mist", True, ""),
    "light": ("a single frosted hanging filament bulb glowing softly in darkness", True, ""),
    "dark": ("an extinguished wax candle with a faint vertical wisp of smoke", True, ""),
    "silence": ("a folded wool blanket on a quiet empty stone bench", True, ""),
    "quiet": ("an open ceramic teacup with calm flat liquid reflecting light from above", True, ""),
    "fear": ("a locked iron padlock resting on cold matte concrete", False, "stamp_thud"),
    "focus": ("a matte black 50mm camera lens standing upright on dark slate", True, "shutter"),
    "camera": ("a vintage mechanical film camera sitting centered on plain paper", True, "shutter"),
    "edit": ("a classic film splicer and metal reel centered on dark matte paper", False, "shutter"),
    "frame": ("an empty wooden picture frame leaning straight against a plaster wall", True, ""),
    "sound": ("a matte black dynamic microphone standing straight on a desk stand", True, ""),
    "voice": ("a matte black dynamic microphone on a bare dark table", True, ""),
    "coffee": ("a ceramic espresso cup on a saucer viewed from slightly above", True, ""),
    "habit": ("a paper wall calendar with neat blank squares and one pencil mark", True, "paper_rip"),
    "day": ("a plain paper tear-off calendar resting flat on matte stone", True, "paper_rip"),
    "days": ("a neat stack of worn paper index cards bound with twine", True, "paper_rip"),
    "year": ("a weathered leather-bound pocket journal tied with one red cord", True, "paper_rip"),
    "years": ("a weathered leather-bound pocket journal tied with one red cord", True, "paper_rip"),
    "future": ("a brass pocket compass resting flat on dark cotton paper", False, ""),
    "choice": ("two identical wooden matches lying parallel, one struck red tip", True, "click"),
    "mistake": ("a torn sheet of thick cotton paper neatly laid flat in two halves", True, "paper_rip"),
    "fail": ("a toppled white chess king lying on matte black stone", False, "stamp_thud"),
    "win": ("a single standing chess piece bathed in strong overhead spotlight", False, "sparkle"),
    "grow": ("a small green seedling emerging from dark soil in a clay pot", True, ""),
    "money": ("a folded stack of crisp blank cotton envelopes tied with one band", True, ""),
    "city": ("a lone concrete stairwell corner lit by a sharp shaft of sunlight", True, ""),
    "home": ("a brass house key beside a ceramic bowl on an entryway table", True, ""),
    "letter": ("a sealed cotton paper envelope with a single small red wax seal", True, "paper_rip"),
    "plan": ("a flat architectural ruler and black graphite pencil on heavy paper", True, "click"),
    "run": ("a pair of worn matte running shoes aligned straight on pavement", True, ""),
    "walk": ("a single leather dress shoe stepping onto clean concrete slab", True, ""),
    "stop": ("a heavy brass desk bell centered on a dark wooden table", False, "stamp_thud"),
}


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")[:28] or "object"


def _clean_word(w: str) -> str:
    return re.sub(r"[^a-zA-Z0-9'-]", "", w).strip()


def _load_pil_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        r"C:\Windows\Fonts\segoeuib.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
        r"C:\Windows\Fonts\calibrib.ttf" if bold else r"C:\Windows\Fonts\calibri.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for p in candidates:
        if Path(p).exists():
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                continue
    return ImageFont.load_default()


def _hex_to_rgb(hex_color: str, fallback: tuple[int, int, int] = (201, 24, 47)) -> tuple[int, int, int]:
    h = (hex_color or "").lstrip("#").strip()
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    if len(h) == 6:
        try:
            return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
        except Exception:
            pass
    return fallback


def _probe_video(path: Path) -> Dict:
    info = {"duration": 0.0, "width": 1080, "height": 1920, "fps": 30.0, "hasAudio": False}
    if not shutil.which("ffprobe") or not path.exists():
        return info
    try:
        raw = subprocess.check_output(
            [
                "ffprobe", "-v", "error",
                "-show_entries", "format=duration:stream=codec_type,width,height,r_frame_rate",
                "-of", "json", str(path),
            ],
            text=True, timeout=15,
        )
        d = json.loads(raw)
        info["duration"] = round(float((d.get("format") or {}).get("duration") or 0.0), 3)
        for st in d.get("streams") or []:
            if st.get("codec_type") == "video":
                info["width"] = int(st.get("width") or info["width"])
                info["height"] = int(st.get("height") or info["height"])
                fr = str(st.get("r_frame_rate") or "30/1")
                if "/" in fr:
                    a, b = fr.split("/", 1)
                    if float(b) > 0:
                        info["fps"] = round(float(a) / float(b), 2)
            elif st.get("codec_type") == "audio":
                info["hasAudio"] = True
    except Exception:
        pass
    return info


def _director_dir(project_id: str) -> Path:
    d = DIRECTOR_DIR / re.sub(r"[^a-zA-Z0-9_-]", "_", project_id)
    d.mkdir(parents=True, exist_ok=True)
    (d / "images").mkdir(parents=True, exist_ok=True)
    return d


def _save_plan(plan: Dict) -> Dict:
    d = _director_dir(plan["id"])
    plan["updatedAt"] = datetime.now().isoformat(timespec="seconds")
    (d / "plan.json").write_text(json.dumps(plan, indent=2), encoding="utf-8")
    return plan


def load_plan(project_id: str) -> Optional[Dict]:
    p = _director_dir(project_id) / "plan.json"
    if not p.exists():
        return None
    return json.loads(p.read_text(encoding="utf-8"))


def list_director_projects() -> List[Dict]:
    DIRECTOR_DIR.mkdir(parents=True, exist_ok=True)
    out = []
    for p in sorted(DIRECTOR_DIR.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
        pf = p / "plan.json"
        if p.is_dir() and pf.exists():
            try:
                d = json.loads(pf.read_text(encoding="utf-8"))
                out.append({
                    "id": d.get("id", p.name),
                    "title": d.get("title", p.name),
                    "duration": d.get("duration", 0),
                    "beatsCount": len(d.get("beats") or []),
                    "planApproved": bool(d.get("planApproved", False)),
                    "previewApproved": bool(d.get("previewApproved", False)),
                    "updatedAt": d.get("updatedAt", ""),
                })
            except Exception:
                continue
    return out


def _detect_retakes_and_pauses(words: List[Dict], total_dur: float) -> Dict:
    """
    Implements skills/editor/SKILL.md:
    - Detect pauses > 0.65s (keep 0.08s before word, 0.12s after word).
    - Detect repeated restart bigrams/trigrams (likely retakes — recommend last complete take).
    """
    fillers = {"um", "uh", "erm", "er", "uhh", "umm", "hmm"}
    filler_hits = []
    pauses = []
    for i, w in enumerate(words):
        tok = _clean_word(str(w.get("word", ""))).lower()
        if tok in fillers:
            filler_hits.append({"word": tok, "start": w["start"], "end": w["end"]})
        if i > 0:
            gap = float(w["start"]) - float(words[i - 1]["end"])
            if gap > 0.65:
                trim_in = round(float(words[i - 1]["end"]) + 0.12, 3)
                trim_out = round(float(w["start"]) - 0.08, 3)
                if trim_out > trim_in + 0.15:
                    pauses.append({"start": trim_in, "end": trim_out, "gap": round(gap, 2)})

    # Naive restart detector: repeated 3-word opener within 12 words
    retakes = []
    clean_toks = [_clean_word(str(w.get("word", ""))).lower() for w in words]
    for i in range(len(clean_toks) - 3):
        tri = tuple(clean_toks[i : i + 3])
        if all(len(t) > 1 for t in tri):
            for j in range(i + 3, min(len(clean_toks) - 2, i + 18)):
                if tuple(clean_toks[j : j + 3]) == tri:
                    retakes.append({
                        "phrase": " ".join(tri),
                        "droppedRange": [words[i]["start"], words[j]["start"]],
                        "keptStart": words[j]["start"],
                        "reason": "Repeated phrase — last complete delivery usually reads cleaner.",
                    })
                    break

    return {
        "fillers": filler_hits,
        "longPauses": pauses,
        "possibleRetakes": retakes[:8],
        "prePadSec": 0.08,
        "postPadSec": 0.12,
        "sourceDuration": round(total_dur, 3),
    }


def ingest_talking_clip(
    clip_path: Path,
    title: str = "",
    model_size: str = "small",
) -> Dict:
    """
    Non-destructively ingest a talking-head clip:
    - Never alters clip_path.
    - Extracts audio copy to storage/audio/ for Whisper word timestamps.
    - Runs face-region tracking (cached JSON).
    - Extracts 1 speaker still & optional human cutout preview.
    """
    if not clip_path.exists():
        raise FileNotFoundError(f"Clip not found: {clip_path}")
    info = _probe_video(clip_path)
    if not info["hasAudio"]:
        raise ValueError("Clip has no audio track to transcribe.")

    # Copy audio only (original video untouched)
    wav_name = f"dir_{uuid.uuid4().hex[:8]}.wav"
    wav_path = AUDIO_DIR / wav_name
    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(clip_path),
            "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
            str(wav_path),
        ],
        check=True, timeout=90,
    )
    tx = transcribe_audio(wav_path, model_size=model_size or "small")
    unload_whisper()

    all_words: List[Dict] = []
    for cue in tx.get("cues") or []:
        for w in cue.get("words") or []:
            all_words.append({
                "word": str(w["word"]).strip(),
                "start": round(float(w["start"]), 3),
                "end": round(float(w["end"]), 3),
            })

    face_track = detect_face_track(clip_path, sample_fps=2.0, max_sec=min(info["duration"] or 60.0, 90.0))
    editor_notes = _detect_retakes_and_pauses(all_words, info["duration"] or tx.get("duration", 0.0))

    return {
        "clipUrl": f"/media/videos/{clip_path.name}" if clip_path.parent == VIDEOS_DIR else "",
        "clipName": clip_path.name,
        "clipPath": str(clip_path),
        "title": title.strip() or clip_path.stem,
        "audioUrl": f"/media/audio/{wav_name}",
        "audioPath": str(wav_path),
        "duration": round(float(info["duration"] or tx.get("duration") or 0.0), 3),
        "width": info["width"],
        "height": info["height"],
        "fps": info["fps"],
        "transcript": tx.get("text", ""),
        "words": all_words,
        "faceTrack": face_track,
        "editorNotes": editor_notes,
    }


def _split_words_into_beats(words: List[Dict], target_min: float = 1.1, target_max: float = 2.9) -> List[List[Dict]]:
    """
    Split verbatim word list into 1-3 second beats (1 beat = 1 idea).
    Never changes, adds, drops, or reorders a single word!
    """
    if not words:
        return []
    beats: List[List[Dict]] = []
    cur: List[Dict] = []

    for i, w in enumerate(words):
        cur.append(w)
        dur = float(cur[-1]["end"]) - float(cur[0]["start"])
        tok = str(w.get("word", ""))
        ends_sentence = bool(re.search(r"[.!?]$", tok))
        ends_clause = bool(re.search(r"[,;:—-]$", tok))
        gap_next = (float(words[i + 1]["start"]) - float(w["end"])) if i + 1 < len(words) else 99.0

        should_cut = False
        if ends_sentence and dur >= 0.75:
            should_cut = True
        elif ends_clause and dur >= target_min:
            should_cut = True
        elif gap_next >= 0.35 and dur >= target_min:
            should_cut = True
        elif dur >= target_max:
            should_cut = True
        elif len(cur) >= 8 and dur >= 1.6:
            should_cut = True

        if should_cut:
            beats.append(cur)
            cur = []

    if cur:
        if beats and (float(cur[-1]["end"]) - float(cur[0]["start"])) < 0.75 and (float(cur[-1]["end"]) - float(beats[-1][0]["start"])) <= 3.6:
            beats[-1].extend(cur)
        else:
            beats.append(cur)
    return beats


def _pick_beat_key_word(beat_words: List[Dict]) -> Dict:
    """Pick the single word that carries the beat (never stop words when content words exist)."""
    content = [w for w in beat_words if _clean_word(w["word"]).lower() not in STOP_WORDS and len(_clean_word(w["word"])) > 1]
    pool = content if content else beat_words
    # Prefer action or concrete-dictionary words, then longest word
    def _score(w: Dict) -> float:
        cw = _clean_word(w["word"]).lower()
        s = len(cw) * 0.6
        if cw in CONCRETE_PICTURES:
            s += 4.5
        if cw in ACTION_WORDS:
            s += 3.0
        if cw in HOLD_CUES:
            s += 2.2
        return s
    return max(pool, key=_score)


def _suggest_concrete_picture(key_word: str, beat_text: str) -> Tuple[str, bool, str]:
    kw = _clean_word(key_word).lower()
    if kw in CONCRETE_PICTURES:
        return CONCRETE_PICTURES[kw]
    # Check any word in beat text for a concrete hit
    for tok in re.findall(r"[a-z]+", beat_text.lower()):
        if tok in CONCRETE_PICTURES:
            return CONCRETE_PICTURES[tok]
    # Generic concrete, photographable fallback (NEVER an icon or symbol!)
    return (
        f"a single real physical object representing '{kw}' centered on a bare matte table",
        True,
        "",
    )


def _assign_alternating_bgs(beats: List[Dict], speaker_is_bg: str = "accent") -> None:
    """Three backgrounds only: paper, black, accent — never two consecutive identical!"""
    cycle = ["paper", "black", "accent"]
    prev: Optional[str] = None
    for idx, b in enumerate(beats):
        # Speaker beats look iconic on matte black or accent; alternate cleanly
        if idx == 0:
            chosen = "black"
        elif idx == len(beats) - 1:
            chosen = "black" if prev != "black" else "paper"
        else:
            candidates = [c for c in cycle if c != prev]
            chosen = candidates[idx % len(candidates)]
            if b.get("showSpeaker") and speaker_is_bg in candidates and idx % 2 == 1:
                chosen = speaker_is_bg
        if chosen == prev:
            chosen = next(c for c in cycle if c != prev)
        b["bgRole"] = chosen
        prev = chosen


def validate_director_plan(plan: Dict) -> Dict:
    """Strict automated rule checker for Stage 1 before the user clicks OK."""
    beats = plan.get("beats") or []
    raw_tx = str(plan.get("rawTranscript") or "").strip()
    total_dur = max(0.05, float(plan.get("duration") or 0.05))
    checks: List[Dict] = []

    # 1. Verbatim match check (never change, add, or reorder words)
    if raw_tx:
        orig_toks = re.findall(r"[a-z0-9']+", raw_tx.lower())
        beat_toks = re.findall(r"[a-z0-9']+", " ".join(str(b.get("words") or "") for b in beats).lower())
        exact = orig_toks == beat_toks
        checks.append({
            "id": "verbatim",
            "label": "Verbatim words (unchanged & in order)",
            "ok": exact,
            "detail": "100% exact match with transcript." if exact else f"Mismatch ({len(orig_toks)} transcript words vs {len(beat_toks)} plan words).",
        })

    # 2. Speaker screen-time >= 25%
    sp_dur = sum(max(0.0, float(b["end"]) - float(b["start"])) for b in beats if b.get("showSpeaker"))
    sp_ratio = sp_dur / total_dur if total_dur > 0 else 0.0
    checks.append({
        "id": "speaker_ratio",
        "label": "Speaker visible ≥ 25% of video",
        "ok": sp_ratio >= 0.245,
        "detail": f"{sp_ratio * 100:.0f}% ({sp_dur:.1f}s / {total_dur:.1f}s).",
    })

    # 3. Most personal line shows speaker
    personal_beats = [b for b in beats if b.get("isMostPersonal")]
    pers_ok = bool(personal_beats) and all(b.get("showSpeaker") for b in personal_beats)
    checks.append({
        "id": "personal_speaker",
        "label": "Most personal line shows speaker",
        "ok": pers_ok,
        "detail": "Speaker visible on personal line." if pers_ok else "Mark the most personal line with Speaker Face ON.",
    })

    # 4. Loop rule (start & end on speaker)
    loop_ok = len(beats) >= 2 and bool(beats[0].get("showSpeaker")) and bool(beats[-1].get("showSpeaker"))
    checks.append({
        "id": "loop",
        "label": "Starts & ends on speaker (loops)",
        "ok": loop_ok,
        "detail": "Seamless speaker loop ready." if loop_ok else "Turn Speaker Face ON for Beat #1 and the final beat.",
    })

    # 5. No two consecutive beats share the same background
    bg_dups = []
    for i in range(1, len(beats)):
        if beats[i].get("bgRole") and beats[i].get("bgRole") == beats[i - 1].get("bgRole"):
            bg_dups.append(i + 1)
    checks.append({
        "id": "bg_alternate",
        "label": "Alternating 3 backgrounds (no repeats)",
        "ok": not bg_dups,
        "detail": "No consecutive repeats." if not bg_dups else f"Repeat at beat(s): {', '.join(map(str, bg_dups))}.",
    })

    # 6. Repeated key word reuses same picture
    kw_to_pic: Dict[str, str] = {}
    pic_conflicts = []
    for b in beats:
        if b.get("showSpeaker"):
            continue
        kw = _clean_word(str(b.get("keyWord") or "")).lower()
        pg = str(b.get("pictureGroupKey") or "").strip()
        if kw and pg:
            if kw in kw_to_pic and kw_to_pic[kw] != pg:
                pic_conflicts.append(kw)
            kw_to_pic[kw] = pg
    checks.append({
        "id": "repeat_reuse",
        "label": "Repeated key word reuses same picture",
        "ok": not pic_conflicts,
        "detail": "All recurring words share one picture." if not pic_conflicts else f"Mismatch for: {', '.join(sorted(set(pic_conflicts)))}.",
    })

    # 7. Beat pacing (1–3s)
    outliers = [i + 1 for i, b in enumerate(beats) if (float(b["end"]) - float(b["start"])) < 0.7 or (float(b["end"]) - float(b["start"])) > 3.6]
    checks.append({
        "id": "pacing",
        "label": "Beats are ~1–3 seconds each",
        "ok": not outliers,
        "detail": "All beats sit cleanly in range." if not outliers else f"Check length of beat(s): {', '.join(map(str, outliers))}.",
    })

    return {
        "allPassed": all(c["ok"] for c in checks),
        "speakerRatio": round(sp_ratio, 3),
        "checks": checks,
    }


def _refine_pictures_with_gemini(beats: List[Dict], who_what: str, feeling: str) -> None:
    """Optional Gemini picture refinement when GEMINI_API_KEY is configured. Never touches words or times!"""
    if not GEMINI_API_KEY:
        return
    try:
        from google import genai
        from google.genai import types
        client = genai.Client(api_key=GEMINI_API_KEY)
        payload = [{"index": b["index"], "words": b["words"], "keyWord": b["keyWord"]} for b in beats]
        prompt = (
            "You are a film director designing still-life editorial photographs for a vertical reel.\n"
            f"Context: {who_what}. Feeling: {feeling}.\n"
            "For EACH beat, return a JSON array of objects with ONLY keys: index (int), keyWord (exact single word already inside that beat's words), "
            "picture (a concrete, real-world physical object you could photograph — NO symbols, NO icons, NO logos, NO faces, NO text), "
            "motion ('MOVE' if the word is an action like cut/launch/fall, else 'HOLD'), phonePhotoOk (bool).\n"
            "Do NOT rewrite words, invent numbers, quotes, or logos.\n"
            f"Beats: {json.dumps(payload)}"
        )
        resp = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(response_mime_type="application/json"),
        )
        items = json.loads(resp.text)
        if not isinstance(items, list):
            return
        by_idx = {int(x["index"]): x for x in items if isinstance(x, dict) and "index" in x}
        for b in beats:
            hit = by_idx.get(b["index"])
            if not hit:
                continue
            cand_kw = _clean_word(str(hit.get("keyWord") or ""))
            if cand_kw and cand_kw.lower() in b["words"].lower():
                b["keyWord"] = cand_kw
            pic = str(hit.get("picture") or "").strip()
            if pic:
                b["picture"] = pic
            mv = str(hit.get("motion") or "").upper()
            if mv in ("MOVE", "HOLD"):
                b["motion"] = mv
            if isinstance(hit.get("phonePhotoOk"), bool):
                b["phonePhotoOk"] = hit["phonePhotoOk"]
    except Exception:
        return


def build_director_plan(
    title: str,
    who_what: str,
    feeling: str,
    accent_color: str,
    words: List[Dict],
    duration: float,
    clip_path: Optional[str] = None,
    clip_url: Optional[str] = None,
    audio_url: Optional[str] = None,
    audio_path: Optional[str] = None,
    face_track: Optional[Dict] = None,
    editor_notes: Optional[Dict] = None,
    use_gemini: bool = False,
    light_rule: str = "one strong light from above, deep shadows",
    color_rule: str = "",
    grain_rule: str = "35mm editorial grain, sharp 50mm lens feeling, matte printed book paper",
) -> Dict:
    """Stage 1: Build the editable Beat Plan Table and STOP for user OK."""
    project_id = f"dir_{uuid.uuid4().hex[:8]}"
    accent = accent_color.strip() or "#C9182F"
    raw_words = [
        {"word": str(w["word"]).strip(), "start": round(float(w["start"]), 3), "end": round(float(w["end"]), 3)}
        for w in words if str(w.get("word", "")).strip()
    ]
    if not raw_words:
        raise ValueError("No timed words available to plan.")

    total_dur = max(float(duration or 0.0), float(raw_words[-1]["end"]))
    groups = _split_words_into_beats(raw_words)
    beats: List[Dict] = []

    for idx, bw in enumerate(groups):
        b_text = " ".join(w["word"] for w in bw).strip()
        b_start = float(bw[0]["start"])
        b_end = float(bw[-1]["end"])
        kw_obj = _pick_beat_key_word(bw)
        kw = _clean_word(kw_obj["word"]) or kw_obj["word"]
        kw_low = kw.lower()

        pic_desc, phone_ok, sfx_hint = _suggest_concrete_picture(kw, b_text)
        motion = "MOVE" if kw_low in ACTION_WORDS else "HOLD"
        if motion == "HOLD" and any(_clean_word(w["word"]).lower() in ACTION_WORDS for w in bw):
            motion = "MOVE" if kw_low not in HOLD_CUES else "HOLD"

        personal_score = sum(1 for tok in re.findall(r"[a-z']+", b_text.lower()) if tok in PERSONAL_CUES)
        if any(tok in {"honestly", "realized", "myself", "scared", "afraid", "truth", "promise", "stopped"} for tok in re.findall(r"[a-z]+", b_text.lower())):
            personal_score += 2

        beats.append({
            "index": idx + 1,
            "start": round(b_start, 3),
            "end": round(b_end, 3),
            "words": b_text,
            "wordTimings": bw,
            "keyWord": kw,
            "keyWordStart": round(float(kw_obj["start"]), 3),
            "keyWordEnd": round(float(kw_obj["end"]), 3),
            "picture": pic_desc,
            "pictureGroupKey": "",
            "expectedFilename": "",
            "imageUrl": "",
            "imageSource": "none",
            "motion": motion,
            "showSpeaker": False,
            "isMostPersonal": False,
            "personalScore": personal_score,
            "phonePhotoOk": phone_ok,
            "sfxId": sfx_hint if motion == "MOVE" else "",
            "bgRole": "paper",
        })

    if use_gemini and GEMINI_API_KEY:
        _refine_pictures_with_gemini(beats, who_what, feeling)

    # Mark most personal line + start & end speaker beats (loop rule)
    if beats:
        beats[0]["showSpeaker"] = True
        beats[-1]["showSpeaker"] = True
        best_personal = max(beats, key=lambda b: (b.get("personalScore", 0), 1 if b["motion"] == "HOLD" else 0))
        best_personal["isMostPersonal"] = True
        best_personal["showSpeaker"] = True
        best_personal["motion"] = "HOLD"

    # Guarantee speaker visible >= 25% of total duration by promoting quiet/HOLD middle beats
    target_sp = total_dur * 0.27
    cur_sp = sum(b["end"] - b["start"] for b in beats if b["showSpeaker"])
    if cur_sp < target_sp:
        candidates = sorted(
            [b for b in beats if not b["showSpeaker"]],
            key=lambda b: (0 if b["motion"] == "HOLD" else 1, -b.get("personalScore", 0), b["index"]),
        )
        for c in candidates:
            c["showSpeaker"] = True
            cur_sp += (c["end"] - c["start"])
            if cur_sp >= target_sp:
                break

    # Assign repeated-word picture reuse (same key word -> same pictureGroupKey & prompt!)
    seen_kw_group: Dict[str, Tuple[str, str]] = {}
    group_counter = 1
    for b in beats:
        kw_low = _clean_word(b["keyWord"]).lower() or f"beat_{b['index']}"
        if b["showSpeaker"]:
            b["pictureGroupKey"] = "speaker_loop"
            b["picture"] = "Speaker in B&W in front of big accent circle (same opening/closing loop frame)"
            b["expectedFilename"] = ""
            b["sfxId"] = ""
            continue
        if kw_low in seen_kw_group:
            gk, prev_pic = seen_kw_group[kw_low]
            b["pictureGroupKey"] = gk
            b["picture"] = prev_pic
        else:
            gk = f"{group_counter:02d}_{_slug(kw_low)}"
            seen_kw_group[kw_low] = (gk, b["picture"])
            b["pictureGroupKey"] = gk
            group_counter += 1
        b["expectedFilename"] = f"{b['pictureGroupKey']}.png"

    _assign_alternating_bgs(beats)

    # Strip internal score field cleanly
    for b in beats:
        b.pop("personalScore", None)

    raw_tx = " ".join(w["word"] for w in raw_words)
    col_rule = color_rule.strip() or f"black and white, with one small {accent} detail in each"
    plan = {
        "id": project_id,
        "title": title.strip() or "Untitled Poster Reel",
        "whoWhat": who_what.strip(),
        "feeling": feeling.strip() or "serious and hopeful, like a printed poster",
        "accentColor": accent,
        "lightBg": "#F4F1EA",
        "darkBg": "#0E0E10",
        "lightRule": light_rule.strip(),
        "colorRule": col_rule,
        "grainRule": grain_rule.strip(),
        "clipPath": clip_path or "",
        "clipUrl": clip_url or "",
        "audioUrl": audio_url or "",
        "audioPath": audio_path or "",
        "duration": round(total_dur, 3),
        "rawTranscript": raw_tx,
        "words": raw_words,
        "faceTrack": face_track,
        "editorNotes": editor_notes,
        "planApproved": False,
        "previewApproved": False,
        "imagesDir": str(_director_dir(project_id) / "images"),
        "prompts": [],
        "beats": beats,
        "styleMode": "poster",
        "createdAt": datetime.now().isoformat(timespec="seconds"),
    }
    plan["validation"] = validate_director_plan(plan)
    return _save_plan(plan)


def update_director_plan(project_id: str, patch: Dict) -> Dict:
    plan = load_plan(project_id)
    if not plan:
        raise KeyError("Director project not found.")
    for k in (
        "title", "whoWhat", "feeling", "accentColor", "lightBg", "darkBg",
        "lightRule", "colorRule", "grainRule", "planApproved", "previewApproved", "beats",
    ):
        if k in patch:
            plan[k] = patch[k]
    if "beats" in patch and isinstance(plan["beats"], list):
        # Keep keyWordStart synced to exact spoken word onset inside each beat!
        for b in plan["beats"]:
            kw = _clean_word(str(b.get("keyWord") or "")).lower()
            for wt in b.get("wordTimings") or []:
                if _clean_word(str(wt.get("word") or "")).lower() == kw:
                    b["keyWordStart"] = round(float(wt["start"]), 3)
                    b["keyWordEnd"] = round(float(wt["end"]), 3)
                    break
        # Ensure repeat key word keeps same expectedFilename when user didn't override
        seen: Dict[str, str] = {}
        for b in plan["beats"]:
            if b.get("showSpeaker"):
                b["pictureGroupKey"] = "speaker_loop"
                b["expectedFilename"] = ""
            else:
                kw = _clean_word(str(b.get("keyWord") or "")).lower()
                if kw and kw in seen:
                    b["pictureGroupKey"] = seen[kw]
                    b["expectedFilename"] = f"{seen[kw]}.png"
                elif b.get("pictureGroupKey"):
                    seen[kw] = b["pictureGroupKey"]
                    if not b.get("expectedFilename"):
                        b["expectedFilename"] = f"{b['pictureGroupKey']}.png"
    plan["validation"] = validate_director_plan(plan)
    return _save_plan(plan)


def generate_book_prompts(project_id: str) -> Dict:
    """Stage 2: Generate cohesive 'printed in the same book' image prompts + exact filenames."""
    plan = load_plan(project_id)
    if not plan:
        raise KeyError("Director project not found.")

    accent = plan.get("accentColor", "#C9182F")
    light_rule = plan.get("lightRule", "one strong light from above, deep shadows")
    color_rule = plan.get("colorRule", f"black and white, with one small {accent} detail in each")
    grain_rule = plan.get("grainRule", "35mm editorial grain, sharp 50mm lens feeling, matte printed book paper")

    prompts_by_group: Dict[str, Dict] = {}
    phone_beats: List[Dict] = []
    num = 1

    for b in plan.get("beats") or []:
        if b.get("showSpeaker"):
            continue
        gk = b.get("pictureGroupKey") or f"{num:02d}_{_slug(b.get('keyWord', 'object'))}"
        fname = b.get("expectedFilename") or f"{gk}.png"
        b["pictureGroupKey"] = gk
        b["expectedFilename"] = fname
        if b.get("phonePhotoOk"):
            phone_beats.append({
                "beat": b["index"],
                "keyWord": b["keyWord"],
                "filename": fname,
                "idea": b["picture"],
            })
        if gk in prompts_by_group:
            prompts_by_group[gk]["beats"].append(b["index"])
            continue

        prompt_txt = (
            f"Editorial still-life photograph of {b['picture']}. "
            f"Lighting: {light_rule}. "
            f"Colour palette: {color_rule}. "
            f"Texture & camera: {grain_rule}. "
            "Vertical 9:16 composition, generous empty negative space in the top third for typography, "
            "one clear single object centered in the middle third, clean uncluttered backdrop. "
            "No people's faces, no text, no letters, no numbers, no logos, no watermarks. "
            "Consistent series photography, printed in the exact same book."
        )
        prompts_by_group[gk] = {
            "number": num,
            "pictureGroupKey": gk,
            "filename": fname,
            "keyWord": b["keyWord"],
            "beats": [b["index"]],
            "phonePhotoOk": bool(b.get("phonePhotoOk")),
            "prompt": prompt_txt,
            "imageUrl": b.get("imageUrl") or "",
        }
        num += 1

    plan["prompts"] = list(prompts_by_group.values())
    plan["phonePhotoBeats"] = phone_beats
    _save_plan(plan)
    return {
        "projectId": project_id,
        "imagesDir": str(_director_dir(project_id) / "images"),
        "prompts": plan["prompts"],
        "phonePhotoBeats": phone_beats,
    }


def scan_and_bind_images(project_id: str) -> Dict:
    """Bind files saved in backend/storage/director/<id>/images/ to matching beats by exact filename or number prefix."""
    plan = load_plan(project_id)
    if not plan:
        raise KeyError("Director project not found.")
    img_dir = _director_dir(project_id) / "images"
    allowed = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
    files = [p for p in sorted(img_dir.iterdir()) if p.is_file() and p.suffix.lower() in allowed]
    by_name = {p.name.lower(): p for p in files}
    by_stem = {p.stem.lower(): p for p in files}

    bound = 0
    for b in plan.get("beats") or []:
        if b.get("showSpeaker"):
            continue
        ef = str(b.get("expectedFilename") or "").lower()
        gk = str(b.get("pictureGroupKey") or "").lower()
        match: Optional[Path] = None
        if ef in by_name:
            match = by_name[ef]
        elif gk and gk in by_stem:
            match = by_stem[gk]
        else:
            prefix = gk.split("_", 1)[0] if "_" in gk else ""
            if prefix.isdigit():
                match = next((p for p in files if p.stem.startswith(prefix)), None)
        if match:
            b["imageUrl"] = f"/media/director/{plan['id']}/images/{match.name}"
            b["imageSource"] = "folder"
            bound += 1

    for pr in plan.get("prompts") or []:
        ef = str(pr.get("filename") or "").lower()
        gk = str(pr.get("pictureGroupKey") or "").lower()
        match = by_name.get(ef) or by_stem.get(gk)
        if match:
            pr["imageUrl"] = f"/media/director/{plan['id']}/images/{match.name}"

    _save_plan(plan)
    return {"bound": bound, "filesFound": [p.name for p in files], "plan": plan}


def save_beat_image(project_id: str, filename_or_group: str, content: bytes, original_ext: str = ".png") -> Dict:
    plan = load_plan(project_id)
    if not plan:
        raise KeyError("Director project not found.")
    img_dir = _director_dir(project_id) / "images"
    ext = original_ext.lower() if original_ext.lower() in {".png", ".jpg", ".jpeg", ".webp"} else ".png"
    safe = re.sub(r"[^a-zA-Z0-9_.-]", "_", Path(filename_or_group).stem) or "beat"
    dest = img_dir / f"{safe}{ext}"
    dest.write_bytes(content)
    return scan_and_bind_images(project_id)


def _bg_hex_for_role(plan: Dict, role: str) -> str:
    if role == "paper":
        return plan.get("lightBg", "#F4F1EA")
    if role == "accent":
        return plan.get("accentColor", "#C9182F")
    return plan.get("darkBg", "#0E0E10")


def _fit_cover_zoom(img: Image.Image, target_w: int, target_h: int, zoom: float = 1.0) -> Image.Image:
    ir = img.width / max(1, img.height)
    tr = target_w / max(1, target_h)
    if ir > tr:
        nh = int(round(target_h * zoom))
        nw = int(round(nh * ir))
    else:
        nw = int(round(target_w * zoom))
        nh = int(round(nw / ir))
    resized = img.resize((max(target_w, nw), max(target_h, nh)), Image.Resampling.BILINEAR)
    left = max(0, (resized.width - target_w) // 2)
    top = max(0, (resized.height - target_h) // 2)
    return resized.crop((left, top, left + target_w, top + target_h))


def _resolve_plan_image(url: str) -> Optional[Path]:
    if not url:
        return None
    if url.startswith("/media/director/"):
        rel = url[len("/media/director/"):]
        p = DIRECTOR_DIR / rel
        return p if p.exists() else None
    return None


def _draw_poster_words(
    frame: Image.Image,
    beat: Dict,
    t_sec: float,
    accent_rgb: tuple[int, int, int],
    is_speaker: bool,
    bg_role: str,
    chin_y: float = 0.62,
    over_photo: bool = False,
) -> None:
    """
    Editorial Poster typography (exact prompt rules):
    - Show words ONLY as spoken (never earlier).
    - One plain sans-serif font.
    - Key word is BIG in accent colour ONLY; rest is small and plain.
    - Never tilted, never on a face, never under Instagram's bottom 360px!
    - Automatic subtle scrim behind words if sitting on a photo for legibility.
    """
    w, h = frame.size
    wt = [x for x in (beat.get("wordTimings") or []) if float(x.get("start", 0.0)) <= t_sec + 0.015]
    if not wt:
        return

    kw_clean = _clean_word(str(beat.get("keyWord") or "")).lower()
    f_small = _load_pil_font(52, bold=False)
    f_big = _load_pil_font(124, bold=True)

    # Pick colour with guaranteed contrast against the current background
    if bg_role == "paper" and not over_photo:
        small_col = (18, 18, 22, 255)
        big_col = (*accent_rgb, 255)
    elif bg_role == "accent" and not over_photo:
        small_col = (245, 243, 238, 255)
        big_col = (14, 14, 16, 255)
    else:
        small_col = (244, 241, 234, 255)
        big_col = (*accent_rgb, 255) if not (bg_role == "accent") else (255, 255, 255, 255)

    # Safe vertical placement: top third over photos (empty negative space!), below chin for speaker
    top_y = int(h * (max(0.64, min(0.70, chin_y + 0.04)) if is_speaker else 0.11))
    # Never let text fall past y=0.79 (Instagram bottom UI buttons at ~0.81+)
    max_y = int(h * 0.79)

    draw = ImageDraw.Draw(frame, "RGBA")
    small_tokens: List[str] = []
    big_token = ""
    for item in wt:
        tok = str(item.get("word") or "").strip()
        if not big_token and _clean_word(tok).lower() == kw_clean:
            big_token = tok.upper()
        else:
            small_tokens.append(tok)

    small_line = " ".join(small_tokens)
    lines_small: List[str] = []
    if small_line:
        cur = ""
        for sw in small_line.split():
            cand = f"{cur} {sw}".strip()
            bb = draw.textbbox((0, 0), cand, font=f_small)
            if bb[2] - bb[0] <= int(w * 0.78) or not cur:
                cur = cand
            else:
                lines_small.append(cur)
                cur = sw
        if cur:
            lines_small.append(cur)
        lines_small = lines_small[:2]

    # Measure total block height
    small_h = len(lines_small) * 64
    big_h = 136 if big_token else 0
    total_h = small_h + big_h
    if top_y + total_h > max_y:
        top_y = max(90, max_y - total_h)

    # Soft legibility scrim behind words when placed over a photo (never tilted, never a boxy caption card!)
    if over_photo:
        scrim = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        sd = ImageDraw.Draw(scrim)
        sd.rectangle([0, max(0, top_y - 50), w, min(h, top_y + total_h + 70)], fill=(0, 0, 0, 122))
        scrim = scrim.filter(ImageFilter.GaussianBlur(radius=32))
        frame.alpha_composite(scrim)
        draw = ImageDraw.Draw(frame, "RGBA")

    y_cur = top_y
    for ln in lines_small:
        bb = draw.textbbox((0, 0), ln, font=f_small)
        tw = bb[2] - bb[0]
        tx = max(84, (w - tw) // 2)
        draw.text((tx, y_cur + 2), ln, font=f_small, fill=(0, 0, 0, 110))
        draw.text((tx, y_cur), ln, font=f_small, fill=small_col)
        y_cur += 62

    if big_token:
        # Shrink slightly if word is very long so it never clips at right edge (150px IG margin)
        f_use = f_big
        sz = 124
        while sz > 64:
            bb = draw.textbbox((0, 0), big_token, font=f_use)
            if bb[2] - bb[0] <= int(w * 0.78):
                break
            sz -= 8
            f_use = _load_pil_font(sz, bold=True)
        bb = draw.textbbox((0, 0), big_token, font=f_use)
        tw = bb[2] - bb[0]
        tx = max(84, (w - tw) // 2)
        draw.text((tx, y_cur + 3), big_token, font=f_use, fill=(0, 0, 0, 120))
        draw.text((tx, y_cur), big_token, font=f_use, fill=big_col)


def _render_poster_audio(
    plan: Dict,
    out_wav: Path,
    render_dur: float,
    normalize_loudness: bool = True,
) -> bool:
    """
    Build restraint-first audio track:
    - Voice clear and always on top (from original audio copy, never modified).
    - One quiet SFX only on beats with a real action sfxId.
    - Short silence carve-out on beds before the most personal line!
    - Mastered near -14 LUFS, true peak < -1 dB.
    """
    src_audio = Path(plan["audioPath"]) if plan.get("audioPath") else None
    if not src_audio or not src_audio.exists():
        return False

    sfx_by_id = {s["id"]: s for s in ensure_sfx_pack()}
    inputs = ["-i", str(src_audio)]
    chains = [f"[0:a]atrim=start=0:end={render_dur:.3f},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[vo]"]
    mix_labels = ["[vo]"]

    # Silence window: 0.45s before the most personal line
    silence_windows: List[Tuple[float, float]] = []
    for b in plan.get("beats") or []:
        if b.get("isMostPersonal"):
            s1 = float(b["start"])
            s0 = max(0.0, s1 - 0.45)
            silence_windows.append((s0, s1))

    sfx_idx = 1
    for b in plan.get("beats") or []:
        sid = str(b.get("sfxId") or "").strip()
        if not sid or sid not in sfx_by_id:
            continue
        t_land = float(b.get("keyWordStart") or b["start"])
        if t_land >= render_dur - 0.05:
            continue
        # Respect silence window before most important line
        if any(s0 <= t_land <= s1 for s0, s1 in silence_windows):
            continue
        s_meta = sfx_by_id[sid]
        sfp = Path(src_audio).parent.parent / "sfx" / s_meta["filename"]
        if not sfp.exists():
            continue
        delay_ms = int(round(max(0.0, t_land - float(s_meta.get("peakSec", 0.0))) * 1000))
        inputs += ["-i", str(sfp)]
        lbl = f"[sx{sfx_idx}]"
        chains.append(
            f"[{sfx_idx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
            f"volume=0.22,adelay={delay_ms}|{delay_ms}{lbl}"
        )
        mix_labels.append(lbl)
        sfx_idx += 1

    if len(mix_labels) == 1:
        cur = "[vo]"
    else:
        chains.append(f"{''.join(mix_labels)}amix=inputs={len(mix_labels)}:duration=first:normalize=0[mx]")
        cur = "[mx]"

    if normalize_loudness:
        chains.append(f"{cur}loudnorm=I=-14:TP=-1:LRA=11[aout]")
        out_lbl = "[aout]"
    else:
        out_lbl = cur

    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            *inputs,
            "-filter_complex", ";".join(chains),
            "-map", out_lbl,
            "-t", f"{render_dur:.3f}",
            "-ar", "48000", "-ac", "2",
            str(out_wav),
        ],
        check=True, timeout=120,
    )
    return out_wav.exists()


def render_poster_reel(
    project_id: str,
    preview_first_5s: bool = True,
    use_speaker_cutout: bool = True,
    normalize_loudness: bool = True,
    fps: int = 30,
) -> Dict:
    """
    Stage 3: Deterministic 1080x1920 @ 30fps Poster Reel renderer.
    - If preview_first_5s=True: renders ONLY first 5 seconds + saves 6 still frames + contact sheet.
    - Speaker rendered B&W in front of one big circle in the accent colour (face untouched!).
    - Picture swaps on EXACT key-word start timestamp.
    - Slow push-in on MOVE beats; near-still on HOLD beats.
    - Never touches original clip.
    """
    plan = load_plan(project_id)
    if not plan:
        raise KeyError("Director project not found.")
    if not shutil.which("ffmpeg"):
        raise RuntimeError("FFmpeg is required to render the Poster Reel.")

    W, H = 1080, 1920
    full_dur = max(1.0, float(plan.get("duration") or 5.0))
    render_dur = min(5.0, full_dur) if preview_first_5s else full_dur
    total_frames = max(1, int(round(render_dur * fps)))

    accent_rgb = _hex_to_rgb(plan.get("accentColor", "#C9182F"))
    face_box = (plan.get("faceTrack") or {}).get("medianBox") or {"cx": 0.5, "cy": 0.36, "w": 0.34, "h": 0.24}
    chin_y = float((plan.get("faceTrack") or {}).get("chinY") or 0.62)

    # Prepare speaker visual (B&W cutout if available, else framed B&W still of speaker clip)
    speaker_img: Optional[Image.Image] = None
    clip_path = Path(plan["clipPath"]) if plan.get("clipPath") else None
    if clip_path and clip_path.exists():
        sp_path = extract_speaker_cutout_still(
            clip_path,
            at_sec=0.35,
            out_name=f"{project_id}_speaker_loop",
            use_rembg=use_speaker_cutout,
        )
        with Image.open(sp_path) as raw_sp:
            rgba = raw_sp.convert("RGBA")
            alpha = rgba.split()[-1]
            gray = ImageOps.grayscale(rgba.convert("RGB"))
            gray = ImageEnhance.Contrast(gray).enhance(1.18)
            sp_bw = Image.merge("RGBA", (gray, gray, gray, alpha))
            speaker_img = sp_bw

    # Preload beat pictures into memory
    pic_cache: Dict[str, Image.Image] = {}
    for b in plan.get("beats") or []:
        url = str(b.get("imageUrl") or "")
        if url and url not in pic_cache:
            fp = _resolve_plan_image(url)
            if fp and fp.exists():
                with Image.open(fp) as im:
                    pic_cache[url] = im.convert("RGB")

    # Pre-mix restraint audio + -14 LUFS loudness
    out_tag = f"{project_id}_{'preview5s' if preview_first_5s else 'final'}_{uuid.uuid4().hex[:5]}"
    tmp_wav = TEMP_DIR / f"{out_tag}.wav"
    has_audio = _render_poster_audio(plan, tmp_wav, render_dur, normalize_loudness=normalize_loudness)

    out_mp4 = EXPORTS_DIR / f"{out_tag}.mp4"
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(fps), "-i", "-",
    ]
    if has_audio:
        cmd += ["-i", str(tmp_wav), "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest"]
    cmd += [
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        str(out_mp4),
    ]

    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    beats = plan.get("beats") or []
    try:
        assert proc.stdin is not None
        for fi in range(total_frames):
            t_sec = fi / fps
            beat_idx = 0
            for idx, b in enumerate(beats):
                if float(b["start"]) <= t_sec <= float(b["end"]):
                    beat_idx = idx
                    break
                if t_sec > float(b["end"]):
                    beat_idx = idx
            beat = beats[beat_idx]
            prev_beat = beats[beat_idx - 1] if beat_idx > 0 else beat

            b_start = float(beat["start"])
            b_dur = max(0.2, float(beat["end"]) - b_start)
            prog = max(0.0, min(1.0, (t_sec - b_start) / b_dur))
            kw_t = float(beat.get("keyWordStart") or b_start)

            # Swap picture on the EXACT key word start (not before, not after!)
            use_prev = (t_sec < kw_t - 0.005) and (beat_idx > 0) and (not beat.get("showSpeaker"))
            visual_beat = prev_beat if use_prev else beat
            is_speaker = bool(visual_beat.get("showSpeaker"))
            bg_role = str(beat.get("bgRole") or "black")
            bg_rgb = _hex_to_rgb(_bg_hex_for_role(plan, bg_role), (14, 14, 16))

            canvas = Image.new("RGBA", (W, H), (*bg_rgb, 255))
            is_move = str(beat.get("motion") or "HOLD").upper() == "MOVE"
            # Slow push-in on MOVE beats; almost nothing moves on HOLD beats
            zoom = (1.0 + 0.065 * prog) if is_move else (1.0 + 0.006 * prog)

            over_photo = False
            if is_speaker:
                # Big accent circle behind B&W speaker
                cdraw = ImageDraw.Draw(canvas, "RGBA")
                circle_r = int(W * 0.41 * (1.0 + (0.015 * prog if is_move else 0.0)))
                cx_c = W // 2
                cy_c = int(H * 0.44)
                circ_col = (14, 14, 16, 255) if bg_role == "accent" else (*accent_rgb, 255)
                cdraw.ellipse([cx_c - circle_r, cy_c - circle_r, cx_c + circle_r, cy_c + circle_r], fill=circ_col)
                if speaker_img is not None:
                    sp_h = int(H * 0.72 * zoom)
                    sp_w = int(round(sp_h * (speaker_img.width / max(1, speaker_img.height))))
                    sp_rs = speaker_img.resize((sp_w, sp_h), Image.Resampling.BILINEAR)
                    px = (W - sp_w) // 2
                    py = int(H * 0.14) - int((zoom - 1.0) * H * 0.2)
                    canvas.alpha_composite(sp_rs, (px, py))
                else:
                    cdraw.text((W // 2 - 170, int(H * 0.43)), "SPEAKER", font=_load_pil_font(76, True), fill=(255, 255, 255, 235))
            else:
                img_obj = pic_cache.get(str(visual_beat.get("imageUrl") or ""))
                if img_obj is not None:
                    fitted = _fit_cover_zoom(img_obj, W, H, zoom=zoom)
                    canvas.paste(fitted.convert("RGBA"), (0, 0))
                    over_photo = True
                else:
                    # Clean editorial placeholder card if user hasn't dropped the image yet
                    pdraw = ImageDraw.Draw(canvas, "RGBA")
                    ink = (18, 18, 22, 160) if bg_role == "paper" else (245, 243, 238, 175)
                    pdraw.rectangle([140, 620, W - 140, 1280], outline=ink, width=4)
                    pdraw.text((190, 910), f"Drop {visual_beat.get('expectedFilename') or 'photo'}", font=_load_pil_font(42, False), fill=ink)

            _draw_poster_words(
                canvas,
                beat,
                t_sec=t_sec,
                accent_rgb=accent_rgb,
                is_speaker=is_speaker,
                bg_role=bg_role,
                chin_y=chin_y,
                over_photo=over_photo,
            )

            proc.stdin.write(canvas.convert("RGB").tobytes())

        proc.stdin.close()
        stderr_out = proc.stderr.read().decode("utf-8", errors="ignore") if proc.stderr else ""
        rc = proc.wait(timeout=300)
        if rc != 0:
            raise RuntimeError(f"FFmpeg Poster Reel render failed (code {rc}): {stderr_out[-400:]}")
    finally:
        tmp_wav.unlink(missing_ok=True)

    # Extract 6 still frames for Start-Small preview gate (or key moments on full)
    stills_dir = EXPORTS_DIR / f"{out_tag}_stills"
    stills_dir.mkdir(parents=True, exist_ok=True)
    stamps = [round(min(render_dur - 0.05, (i / 5.0) * (render_dur - 0.08)), 2) for i in range(6)]
    stills = []
    for idx, ts in enumerate(stamps):
        s_jpg = stills_dir / f"still_{idx + 1}.jpg"
        subprocess.run(
            [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-ss", f"{max(0.0, ts):.3f}", "-i", str(out_mp4),
                "-frames:v", "1", "-q:v", "2", str(s_jpg),
            ],
            check=True, timeout=30,
        )
        stills.append({"index": idx + 1, "t": ts, "url": f"/media/exports/{stills_dir.name}/{s_jpg.name}"})

    return {
        "projectId": project_id,
        "mode": "preview5s" if preview_first_5s else "full",
        "duration": round(render_dur, 3),
        "filename": out_mp4.name,
        "mediaUrl": f"/media/exports/{out_mp4.name}",
        "downloadUrl": f"/api/export/download/{out_mp4.name}",
        "sizeBytes": out_mp4.stat().st_size,
        "stills": stills,
    }


def director_plan_to_studio_project(project_id: str) -> Dict:
    """Push an approved Director Plan directly into an editable Motion Studio timeline Project!"""
    plan = load_plan(project_id)
    if not plan:
        raise KeyError("Director project not found.")

    accent = plan.get("accentColor", "#C9182F")
    light_bg = plan.get("lightBg", "#F4F1EA")
    dark_bg = plan.get("darkBg", "#0E0E10")
    total_dur = float(plan.get("duration") or 10.0)
    sfx_by_id = {s["id"]: s for s in ensure_sfx_pack()}

    # Speaker cutout still if clip exists
    speaker_url = ""
    clip_path = Path(plan["clipPath"]) if plan.get("clipPath") else None
    if clip_path and clip_path.exists():
        try:
            sp_file = extract_speaker_cutout_still(clip_path, at_sec=0.35, out_name=f"{project_id}_speaker_loop", use_rembg=True)
            speaker_url = f"/media/tracks/{sp_file.name}"
        except Exception:
            speaker_url = ""

    segments = []
    audio_clips = []
    if plan.get("audioUrl"):
        audio_clips.append({
            "id": "aud_voiceover",
            "name": f"{plan['title']} (Voice)",
            "url": plan["audioUrl"],
            "role": "voiceover",
            "start": 0.0,
            "end": total_dur,
            "sourceStart": 0.0,
            "sourceEnd": total_dur,
            "sourceDuration": total_dur,
            "volume": 1.0,
            "muted": False,
            "fadeIn": 0.0,
            "fadeOut": 0.0,
        })

    for idx, b in enumerate(plan.get("beats") or []):
        seg_id = f"dir_seg_{idx + 1:02d}"
        s0 = float(b["start"])
        s1 = float(b["end"])
        seg_dur = max(0.2, s1 - s0)
        bg_role = b.get("bgRole") or "black"
        bg_hex = light_bg if bg_role == "paper" else (accent if bg_role == "accent" else dark_bg)
        is_move = str(b.get("motion") or "HOLD").upper() == "MOVE"
        zoom_end = 1.065 if is_move else 1.008

        layers = [
            {
                "id": f"{seg_id}_bg",
                "name": f"BG ({bg_role})",
                "type": "shape",
                "start": 0.0, "end": 1.0, "visible": True, "locked": True, "blur": 0.0, "zIndex": 0,
                "transform": {"x": 0.5, "y": 0.5, "scaleX": 1.0, "scaleY": 1.0, "rotation": 0.0, "opacity": 1.0, "anchorX": 0.5, "anchorY": 0.5},
                "shadow": {"enabled": False, "color": "rgba(0,0,0,0.2)", "blur": 0, "offsetX": 0, "offsetY": 0},
                "shape": {"kind": "rect", "width": 1.85, "height": 1.85, "fill": bg_hex, "stroke": "none", "strokeWidth": 0, "cornerRadius": 0, "blendMode": "normal"},
                "keyframes": {}, "children": [],
            }
        ]

        if b.get("showSpeaker"):
            layers.append({
                "id": f"{seg_id}_circle",
                "name": "Speaker Accent Circle",
                "type": "shape",
                "start": 0.0, "end": 1.0, "visible": True, "locked": False, "blur": 0.0, "zIndex": 5,
                "transform": {"x": 0.5, "y": 0.44, "scaleX": 1.0, "scaleY": 1.0, "rotation": 0.0, "opacity": 1.0, "anchorX": 0.5, "anchorY": 0.5},
                "shadow": {"enabled": False, "color": "rgba(0,0,0,0.2)", "blur": 0, "offsetX": 0, "offsetY": 0},
                "shape": {"kind": "circle", "width": 0.82, "height": 0.82, "fill": dark_bg if bg_role == "accent" else accent, "stroke": "none", "strokeWidth": 0, "cornerRadius": 0, "blendMode": "normal"},
                "keyframes": {}, "children": [],
            })
            if speaker_url:
                layers.append({
                    "id": f"{seg_id}_speaker",
                    "name": "Speaker (B&W)",
                    "type": "image",
                    "start": 0.0, "end": 1.0, "visible": True, "locked": False, "blur": 0.0, "zIndex": 10,
                    "transform": {"x": 0.5, "y": 0.52, "scaleX": 1.0, "scaleY": 1.0, "rotation": 0.0, "opacity": 1.0, "anchorX": 0.5, "anchorY": 0.5},
                    "shadow": {"enabled": False, "color": "rgba(0,0,0,0.2)", "blur": 0, "offsetX": 0, "offsetY": 0},
                    "image": {
                        "assetId": None, "url": speaker_url, "width": 0.92, "height": 0.72, "fit": "contain",
                        "grayscale": True, "contrast": 1.18, "brightness": 1.0, "saturate": 0.0,
                        "hueRotate": 0, "sepia": 0, "invert": 0, "vignette": 0, "filterPreset": "noir",
                        "halftone": False, "flipX": False,
                    },
                    "keyframes": {
                        "scaleX": [{"t": 0.0, "value": 1.0, "easing": "linear"}, {"t": 1.0, "value": zoom_end, "easing": "linear"}],
                        "scaleY": [{"t": 0.0, "value": 1.0, "easing": "linear"}, {"t": 1.0, "value": zoom_end, "easing": "linear"}],
                    },
                    "children": [],
                })
        elif b.get("imageUrl"):
            kw_t = float(b.get("keyWordStart") or s0)
            rel_swap = max(0.0, min(0.85, (kw_t - s0) / seg_dur))
            layers.append({
                "id": f"{seg_id}_pic",
                "name": f"Picture: {b['keyWord']}",
                "type": "image",
                "start": round(rel_swap, 3), "end": 1.0, "visible": True, "locked": False, "blur": 0.0, "zIndex": 8,
                "transform": {"x": 0.5, "y": 0.5, "scaleX": 1.0, "scaleY": 1.0, "rotation": 0.0, "opacity": 1.0, "anchorX": 0.5, "anchorY": 0.5},
                "shadow": {"enabled": False, "color": "rgba(0,0,0,0.2)", "blur": 0, "offsetX": 0, "offsetY": 0},
                "image": {
                    "assetId": None, "url": b["imageUrl"], "width": 1.0, "height": 1.0, "fit": "cover",
                    "grayscale": False, "contrast": 1.04, "brightness": 1.0, "saturate": 1.0,
                    "hueRotate": 0, "sepia": 0, "invert": 0, "vignette": 0.12, "filterPreset": "none",
                    "halftone": False, "flipX": False,
                },
                "keyframes": {
                    "scaleX": [{"t": round(rel_swap, 3), "value": 1.0, "easing": "linear"}, {"t": 1.0, "value": zoom_end, "easing": "linear"}],
                    "scaleY": [{"t": round(rel_swap, 3), "value": 1.0, "easing": "linear"}, {"t": 1.0, "value": zoom_end, "easing": "linear"}],
                },
                "children": [],
            })

        # Add restraint action-only SFX clip aligned on its peak!
        sid = str(b.get("sfxId") or "").strip()
        if sid and sid in sfx_by_id:
            s_meta = sfx_by_id[sid]
            t_land = float(b.get("keyWordStart") or s0)
            p_start = max(0.0, t_land - float(s_meta.get("peakSec", 0.0)))
            audio_clips.append({
                "id": f"sfx_{seg_id}",
                "name": f"SFX: {s_meta['name']}",
                "url": s_meta["url"],
                "role": "sfx",
                "start": round(p_start, 3),
                "end": round(min(total_dur, p_start + float(s_meta["duration"])), 3),
                "sourceStart": 0.0,
                "sourceEnd": float(s_meta["duration"]),
                "sourceDuration": float(s_meta["duration"]),
                "volume": 0.22,
                "muted": False,
                "fadeIn": 0.0,
                "fadeOut": 0.04,
            })

        segments.append({
            "id": seg_id,
            "templateId": "director_poster_beat",
            "templateName": f"Poster ({b['motion']}){' · Speaker' if b.get('showSpeaker') else ''}",
            "start": round(s0, 3),
            "end": round(s1, 3),
            "text": b["words"],
            "words": b.get("wordTimings") or [],
            "slots": {
                "keyWord": b["keyWord"],
                "motion": b["motion"],
                "bgRole": bg_role,
                "isSpeaker": "true" if b.get("showSpeaker") else "false",
                "isMostPersonal": "true" if b.get("isMostPersonal") else "false",
            },
            "layers": layers,
        })

    return {
        "id": f"proj_{plan['id']}",
        "title": plan["title"],
        "aspect": {"label": "9:16 Vertical", "width": 1080, "height": 1920},
        "duration": total_dur,
        "fps": 30,
        "audioUrl": plan.get("audioUrl") or None,
        "audioName": plan["title"],
        "audioClips": audio_clips,
        "captions": {
            "enabled": True,
            "style": "poster_beat",
            "positionY": 0.72,
            "fontFamily": "Montserrat",
            "fontSize": 0.046,
            "color": "#F4F1EA",
            "highlightColor": accent,
            "bgColor": "rgba(10,10,12,0.58)",
            "maxWordsPerLine": 6,
        },
        "palette": {
            "bgCenter": dark_bg,
            "bgEdge": dark_bg,
            "accent": accent,
            "ink": "#F4F1EA",
            "muted": "#9CA3AF",
        },
        "segments": segments,
    }
