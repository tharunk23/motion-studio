import copy
import json
import re
import uuid
from typing import Any, Dict, List, Optional
from config import GEMINI_API_KEY, GEMINI_MODEL
from services.sfx import ensure_sfx_pack
from services.template_loader import list_templates
from services.transcriber import parse_transcript_text

STOP_WORDS = {
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "to", "of",
    "in", "on", "for", "with", "as", "by", "at", "it", "its", "this", "that",
    "and", "or", "but", "like", "than", "more", "very", "just", "from", "into",
    "your", "our", "you", "they", "their", "them", "will", "have", "has", "had",
}


def _pick_emphasis_word(text: str) -> str:
    tokens = [re.sub(r"[^a-zA-Z0-9'-]", "", t) for t in text.split()]
    tokens = [t for t in tokens if t]
    if not tokens:
        return "STORY"
    content = [t for t in tokens if t.lower() not in STOP_WORDS and len(t) > 2]
    if content:
        return max(content, key=len).upper()
    return tokens[-1].upper()


def _split_phrase(text: str) -> tuple[str, str]:
    words = text.strip().split()
    if len(words) <= 1:
        return text.strip(), ""
    if len(words) == 2:
        return words[0], words[1]
    mid = len(words) // 2
    return " ".join(words[:mid]), " ".join(words[mid:])


def _synthesize_words_for_cue(text: str, start: float, end: float) -> List[Dict]:
    tokens = [t for t in text.strip().split() if t]
    if not tokens or end <= start:
        return []
    step = (end - start) / len(tokens)
    return [
        {
            "word": tok,
            "start": round(start + i * step, 3),
            "end": round(start + (i + 1) * step, 3),
        }
        for i, tok in enumerate(tokens)
    ]


def _normalize_cues(
    raw_cues: List[Dict],
    transcript_text: Optional[str],
    audio_duration: Optional[float],
) -> tuple[List[Dict], float]:
    cues = [dict(c) for c in raw_cues if c.get("text", "").strip()]
    if not cues and transcript_text:
        cues, total = parse_transcript_text(transcript_text)
    elif cues:
        total = max(float(c.get("end", 0)) for c in cues)
    else:
        cues, total = parse_transcript_text(
            "Editing is like storytelling. Every cut is a decision. Every frame tells a story. Editing is more than a skill, it's a feeling."
        )

    if audio_duration and audio_duration > 0 and total > 0:
        if abs(total - audio_duration) > 1.0 and not any(c.get("words") for c in cues):
            ratio = audio_duration / total
            for c in cues:
                c["start"] = round(c["start"] * ratio, 3)
                c["end"] = round(c["end"] * ratio, 3)
            total = audio_duration

    paced: List[Dict] = []
    for c in cues:
        c_words = list(c.get("words") or [])
        dur = float(c["end"]) - float(c["start"])
        if dur > 4.6 and len(c["text"].split()) >= 6:
            p1, p2 = _split_phrase(c["text"])
            mid_t = round((c["start"] + c["end"]) / 2.0, 3)
            w1 = [w for w in c_words if float(w.get("start", 0)) < mid_t]
            w2 = [w for w in c_words if float(w.get("start", 0)) >= mid_t]
            if c_words and w1:
                mid_t = round(float(w1[-1].get("end", mid_t)), 3)
            paced.append({"text": p1, "start": c["start"], "end": mid_t, "words": w1})
            paced.append({"text": p2, "start": mid_t, "end": c["end"], "words": w2})
        elif paced and dur < 1.0 and (float(c["end"]) - float(paced[-1]["start"])) < 3.6:
            paced[-1]["text"] = f"{paced[-1]['text']} {c['text']}".strip()
            paced[-1]["end"] = c["end"]
            paced[-1]["words"] = list(paced[-1].get("words") or []) + c_words
        else:
            paced.append({**c, "words": c_words})

    # Ensure every cue has word timestamps for smooth karaoke captions & word reveals
    for c in paced:
        if not c.get("words"):
            c["words"] = _synthesize_words_for_cue(c["text"], float(c["start"]), float(c["end"]))

    if paced:
        total = max(float(paced[-1]["end"]), float(audio_duration or 0.0))
    return paced, round(total, 3)


def _extract_keywords(text: str) -> List[str]:
    clean = re.sub(r"[^a-zA-Z0-9\s]", " ", text.lower())
    return [w for w in clean.split() if len(w) > 2 and w not in STOP_WORDS]


def _classify_beat_role(text: str, idx: int, total: int) -> str:
    low = text.lower().strip()
    if idx == 0:
        return "hook"
    if idx == total - 1 and total >= 3:
        return "outro"
    if re.search(r"\b(19\d\d|20\d\d|timeline|step|first|next|then|finally)\b", low):
        return "timeline"
    if re.search(r"\b(vs|versus|compare|difference|becomes|leads to|causes|instead of)\b", low):
        return "comparison"
    if re.search(r"\b(\d+%|\$\d+|\d+x|million|billion|thousand|years)\b", low):
        return "stat"
    if re.search(r"[,:;]\s+\w+|(\band\b.*\band\b)", low) and len(text.split()) >= 5:
        return "list"
    if "\"" in text or "'" in text[:2] or low.endswith("?"):
        return "quote"
    return "statement"


def _match_media_for_segment(
    seg_text: str,
    seg_start: float,
    seg_end: float,
    items: List[Dict],
) -> Optional[Dict]:
    if not items:
        return None
    # 1. Explicit timestamp match (useAt within segment window)
    for item in items:
        use_at = item.get("useAt")
        if use_at is not None:
            end_at = item.get("endAt")
            if (seg_start - 0.6 <= float(use_at) <= seg_end + 0.3) or (
                end_at is not None and float(use_at) <= seg_end and float(end_at) >= seg_start
            ):
                return item
    # 2. Keyword overlap against asset name/tags
    seg_kw = set(_extract_keywords(seg_text))
    best_item = None
    best_score = 0
    for item in items:
        raw_label = f"{item.get('name', '')} {' '.join(item.get('tags') or [])}"
        item_kw = _extract_keywords(raw_label)
        score = sum(1 for tok in item_kw if tok in seg_kw or tok in seg_text.lower())
        if score > best_score:
            best_score = score
            best_item = item
    return best_item if best_score > 0 else None


def _populate_premium_configs(
    tpl: Dict,
    slots: Dict[str, str],
    img_url: str,
    palette: Dict,
) -> Dict[str, Optional[Dict]]:
    """Inject beat text, matched image/cutout, and palette into all premium engine configs."""
    out: Dict[str, Optional[Dict]] = {
        "posterConfig": copy.deepcopy(tpl.get("posterConfig")) if tpl.get("posterConfig") else None,
        "newsConfig": copy.deepcopy(tpl.get("newsConfig")) if tpl.get("newsConfig") else None,
        "cinemaConfig": copy.deepcopy(tpl.get("cinemaConfig")) if tpl.get("cinemaConfig") else None,
        "scarletConfig": copy.deepcopy(tpl.get("scarletConfig")) if tpl.get("scarletConfig") else None,
        "prismConfig": copy.deepcopy(tpl.get("prismConfig")) if tpl.get("prismConfig") else None,
        "newsReportConfig": copy.deepcopy(tpl.get("newsReportConfig")) if tpl.get("newsReportConfig") else None,
        "monoKitConfig": copy.deepcopy(tpl.get("monoKitConfig")) if tpl.get("monoKitConfig") else None,
    }

    lead = slots.get("leadText", "").strip()
    accent = slots.get("accentText", "").strip()
    full = slots.get("fullText", "").strip()
    bg_word = slots.get("bgWord", "").strip()

    if out["monoKitConfig"]:
        cfg = out["monoKitConfig"]
        text_filled = False
        img_filled = False
        for el in cfg.get("elements") or []:
            kind = el.get("kind")
            if kind == "text" and el.get("text") and not text_filled:
                el["text"]["line1"] = (lead or full).upper()
                el["text"]["line2"] = (accent or bg_word).upper()
                text_filled = True
            elif kind == "bullets" and el.get("bullets"):
                words = [w for w in full.split() if w]
                if len(words) >= 3:
                    mid = max(1, len(words) // 2)
                    el["bullets"]["items"] = "\n".join([
                        " ".join(words[:mid]),
                        " ".join(words[mid:]),
                    ])
            elif kind == "image" and el.get("image") and img_url and not img_filled:
                el["image"]["url"] = img_url
                img_filled = True
        if isinstance(cfg.get("colors"), dict) and palette.get("accent"):
            cfg["colors"]["accent"] = palette["accent"]

    if out["newsReportConfig"]:
        cfg = out["newsReportConfig"]
        if isinstance(cfg.get("heading"), dict):
            cfg["heading"]["text"] = (accent or full).upper()
        if isinstance(cfg.get("subheading"), dict):
            cfg["subheading"]["text"] = lead or full
        if isinstance(cfg.get("mImg"), dict) and img_url:
            cfg["mImg"]["url"] = img_url

    if out["posterConfig"]:
        cfg = out["posterConfig"]
        if isinstance(cfg.get("text"), dict):
            cfg["text"]["heading"] = (accent or bg_word or full).upper()
            cfg["text"]["subheading"] = (lead or full).upper()
        if isinstance(cfg.get("images"), dict) and img_url:
            cfg["images"]["main"] = img_url

    if out["newsConfig"]:
        cfg = out["newsConfig"]
        if isinstance(cfg.get("text"), dict):
            cfg["text"]["heading"] = (accent or full).upper()
            cfg["text"]["subheading"] = lead or full
        if isinstance(cfg.get("images"), dict) and img_url:
            cfg["images"]["main"] = img_url

    if out["cinemaConfig"]:
        cfg = out["cinemaConfig"]
        if isinstance(cfg.get("text"), dict):
            cfg["text"]["heading"] = (full or accent).upper()
        if isinstance(cfg.get("subjects"), dict) and img_url:
            cfg["subjects"]["urlA"] = img_url

    if out["scarletConfig"]:
        cfg = out["scarletConfig"]
        if isinstance(cfg.get("mainHeading"), dict):
            cfg["mainHeading"]["text"] = (accent or bg_word or full).upper()
        if isinstance(cfg.get("subHeading"), dict):
            cfg["subHeading"]["text"] = lead or full
        if isinstance(cfg.get("image"), dict) and img_url:
            cfg["image"]["url"] = img_url

    if out["prismConfig"]:
        cfg = out["prismConfig"]
        if isinstance(cfg.get("heading"), dict):
            cfg["heading"]["text"] = (accent or full).upper()
        if isinstance(cfg.get("subHeading"), dict):
            cfg["subHeading"]["text"] = (lead or full).upper()
        if isinstance(cfg.get("mImg"), dict) and img_url:
            cfg["mImg"]["url"] = img_url

    return out


def _instantiate_template(
    tpl: Dict,
    seg_id: str,
    start: float,
    end: float,
    text: str,
    palette: Dict,
    matched_image: Optional[Dict],
    matched_video: Optional[Dict] = None,
    override_slots: Optional[Dict[str, Any]] = None,
    words: Optional[List[Dict]] = None,
) -> Dict:
    part_a, part_b = _split_phrase(text)
    emphasis = _pick_emphasis_word(text)
    slots = {
        "leadText": part_a,
        "accentText": part_b or emphasis.title(),
        "bgWord": emphasis,
        "kicker": "",
        "microCopy": "",
        "fullText": text,
    }
    if override_slots:
        for k, v in override_slots.items():
            if isinstance(v, str) and v.strip():
                slots[k] = v.strip()

    img_url = ""
    img_asset_id = None
    if matched_image:
        use_cutout = matched_image.get("useCutout", True)
        img_url = matched_image.get("cutoutUrl") if (use_cutout and matched_image.get("cutoutUrl")) else matched_image.get("url", "")
        img_asset_id = matched_image.get("assetId")

    raw_layers = copy.deepcopy(tpl.get("layers", []))
    present_slots = {l.get("slotKey") for l in raw_layers if l.get("type") == "text" and l.get("slotKey")}
    has_lead = "leadText" in present_slots
    has_accent = "accentText" in present_slots
    if has_lead and not has_accent and not override_slots:
        slots["leadText"] = text
    elif has_accent and not has_lead and not override_slots:
        slots["accentText"] = text

    id_map: Dict[str, str] = {}
    for l in raw_layers:
        old_id = l["id"]
        id_map[old_id] = f"{seg_id}_{old_id}"

    def _remap(layer: Dict) -> Dict:
        layer["id"] = id_map.get(layer["id"], f"{seg_id}_{layer['id']}_{uuid.uuid4().hex[:4]}")
        slot = layer.get("slotKey")
        if layer.get("type") == "text" and layer.get("text"):
            if slot == "leadText":
                layer["text"]["content"] = slots["leadText"]
            elif slot == "accentText":
                layer["text"]["content"] = slots["accentText"]
            elif slot == "bgWord":
                layer["text"]["content"] = slots["bgWord"]
            elif slot == "fullText":
                layer["text"]["content"] = slots["fullText"]
            elif slot == "kicker":
                if slots["kicker"]:
                    layer["text"]["content"] = slots["kicker"]
                else:
                    layer["visible"] = False
            elif slot == "microCopy":
                if slots["microCopy"]:
                    layer["text"]["content"] = slots["microCopy"]
                else:
                    layer["visible"] = False
            if layer["text"].get("color") == "$ACCENT":
                layer["text"]["color"] = palette.get("accent", "#FFE100")
            elif layer["text"].get("color") == "$INK":
                layer["text"]["color"] = palette.get("ink", "#111111")
            elif layer["text"].get("color") == "$MUTED":
                layer["text"]["color"] = palette.get("muted", "#7A7A7A")
        elif layer.get("type") == "shape" and layer.get("shape"):
            if layer["shape"].get("fill") == "$ACCENT":
                layer["shape"]["fill"] = palette.get("accent", "#FFE100")
            elif layer["shape"].get("fill") == "$INK":
                layer["shape"]["fill"] = palette.get("ink", "#111111")
            if layer["shape"].get("stroke") == "$ACCENT":
                layer["shape"]["stroke"] = palette.get("accent", "#FFE100")
            elif layer["shape"].get("stroke") == "$INK":
                layer["shape"]["stroke"] = palette.get("ink", "#111111")
        elif layer.get("type") == "image" and layer.get("image"):
            if img_url:
                layer["image"]["url"] = img_url
                layer["image"]["assetId"] = img_asset_id
                layer["visible"] = True
            else:
                layer["image"]["url"] = ""
                layer["visible"] = False
        elif layer.get("type") == "arrow" and layer.get("arrow"):
            arr = layer["arrow"]
            if arr.get("fromLayerId") in id_map:
                arr["fromLayerId"] = id_map[arr["fromLayerId"]]
            if arr.get("toLayerId") in id_map:
                arr["toLayerId"] = id_map[arr["toLayerId"]]
            if arr.get("color") == "$INK":
                arr["color"] = palette.get("ink", "#111111")
            elif arr.get("color") == "$ACCENT":
                arr["color"] = palette.get("accent", "#FFE100")
        if layer.get("children"):
            layer["children"] = [_remap(c) for c in layer["children"]]
        return layer

    built_layers = [_remap(l) for l in raw_layers]

    # Auto-insert matched B-roll video layer behind foreground graphics when provided
    if matched_video and matched_video.get("url"):
        is_bg = bool(matched_video.get("asBackground", True))
        built_layers.append({
            "id": f"{seg_id}_broll_video",
            "name": matched_video.get("name") or "B-Roll Video",
            "type": "video",
            "start": 0.0,
            "end": 1.0,
            "visible": True,
            "locked": False,
            "blur": 0.0,
            "zIndex": -5 if is_bg else 8,
            "transform": {
                "x": 0.5, "y": 0.5, "scaleX": 1.0, "scaleY": 1.0,
                "rotation": 0.0, "opacity": 0.85 if is_bg else 1.0, "anchorX": 0.5, "anchorY": 0.5,
            },
            "shadow": {"enabled": False, "color": "rgba(0,0,0,0.28)", "blur": 12, "offsetX": 0, "offsetY": 6},
            "video": {
                "assetId": matched_video.get("assetId"),
                "url": matched_video["url"],
                "name": matched_video.get("name") or "B-Roll Video",
                "width": 1.0 if is_bg else 0.72,
                "height": 1.0 if is_bg else 0.45,
                "fit": "cover",
                "grayscale": False,
                "contrast": 1.05,
                "brightness": 0.85 if is_bg else 1.0,
                "saturate": 1.0,
                "hueRotate": 0.0,
                "sepia": 0.0,
                "invert": 0.0,
                "vignette": 0.25 if is_bg else 0.0,
                "filterPreset": "none",
                "flipX": False,
                "muted": True,
                "volume": 0.0,
                "playbackRate": 1.0,
                "loop": True,
                "sourceStart": 0.0,
                "sourceEnd": None,
                "sourceDuration": matched_video.get("duration"),
                "isBackground": is_bg,
            },
            "keyframes": {},
            "children": [],
        })

    premium_configs = _populate_premium_configs(tpl, slots, img_url, palette)
    seg_words = list(words or _synthesize_words_for_cue(text, start, end))

    return {
        "id": seg_id,
        "templateId": tpl["id"],
        "templateName": tpl.get("name", tpl["id"]),
        "start": round(start, 3),
        "end": round(end, 3),
        "text": text,
        "words": seg_words,
        "slots": slots,
        "layers": built_layers,
        **premium_configs,
    }


def _select_candidate_pool(templates: List[Dict], style_pack: str) -> List[Dict]:
    pack = (style_pack or "auto").strip().lower()
    if pack == "all":
        return templates
    if pack == "auto":
        # Prefer a cohesive starter/mono_minimal/editorial pack rather than mashing 113 unrelated styles
        preferred_order = ["starter", "mono_minimal", "editorial", "news_report", "clean"]
        for p in preferred_order:
            subset = [t for t in templates if t.get("pack") == p]
            if len(subset) >= 4:
                return subset
        return templates
    subset = [t for t in templates if t.get("pack") == pack]
    return subset if subset else templates


def _score_template_for_beat(
    tpl: Dict,
    role: str,
    has_image: bool,
    has_video: bool,
    last_tpl_id: Optional[str],
    used_counts: Dict[str, int],
) -> float:
    score = 0.0
    t_role = tpl.get("role") or "statement"
    slots = tpl.get("requiredSlots") or {}
    img_count = int(slots.get("imageCount") or 0)

    if t_role == role:
        score += 5.0
    elif role == "hook" and t_role in ("portrait", "statement"):
        score += 2.0
    elif role == "statement" and t_role in ("quote", "broll", "portrait"):
        score += 1.5

    if has_image and img_count > 0:
        score += 3.0
    elif not has_image and img_count > 0:
        score -= 1.5

    if has_video and slots.get("supportsVideo"):
        score += 2.0

    # Discourage immediate repeats & balance usage across the cohesive pack
    if tpl["id"] == last_tpl_id:
        score -= 6.0
    score -= used_counts.get(tpl["id"], 0) * 1.4
    return score


def _plan_with_gemini(
    cues: List[Dict],
    templates: List[Dict],
    images: List[Dict],
    videos: List[Dict],
    api_key: str,
) -> Optional[List[Dict]]:
    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        tpl_summary = [
            {
                "id": t["id"],
                "name": t.get("name"),
                "role": t.get("role"),
                "pack": t.get("pack"),
                "imageSlots": (t.get("requiredSlots") or {}).get("imageCount", 0),
                "bestFor": t.get("description", ""),
            }
            for t in templates[:40]
        ]
        img_summary = [{"name": i.get("name"), "useAt": i.get("useAt"), "assetId": i.get("assetId")} for i in images]
        vid_summary = [{"name": v.get("name"), "useAt": v.get("useAt"), "assetId": v.get("assetId")} for v in videos]
        prompt = (
            "You are a kinetic-typography video editor planner. "
            "Given timed narration beats, available JSON templates (already filtered to a cohesive style pack), "
            "and user media assets, return a JSON array with one entry per beat in exact order. "
            "Each entry MUST have keys: index (int), templateId (string from templates), "
            "leadText (short phrase), accentText (short punchy second phrase), bgWord (1 uppercase word), "
            "addArrow (bool), imageAssetId (string or null), videoAssetId (string or null).\n\n"
            f"Templates: {json.dumps(tpl_summary)}\n"
            f"Images: {json.dumps(img_summary)}\n"
            f"Videos: {json.dumps(vid_summary)}\n"
            f"Beats: {json.dumps([{'text': c['text'], 'start': c['start'], 'end': c['end']} for c in cues])}"
        )
        resp = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(response_mime_type="application/json"),
        )
        parsed = json.loads(resp.text)
        if isinstance(parsed, list):
            return parsed
    except Exception:
        return None
    return None


def generate_shot_list(
    transcript_text: Optional[str],
    raw_cues: List[Dict],
    images: List[Dict],
    videos: List[Dict],
) -> Dict:
    """Analyze script/transcript and return per-beat asset checklist (filled vs missing)."""
    cues, total_duration = _normalize_cues(raw_cues, transcript_text, None)
    items: List[Dict] = []
    missing_count = 0

    for idx, cue in enumerate(cues):
        text = cue["text"].strip()
        start = float(cue["start"])
        end = float(cue["end"])
        role = _classify_beat_role(text, idx, len(cues))
        kw = _extract_keywords(text)[:4]
        matched_img = _match_media_for_segment(text, start, end, images)
        matched_vid = _match_media_for_segment(text, start, end, videos)
        suggested_type = (
            "cutout" if role in ("hook", "portrait")
            else "broll_video" if role in ("broll", "timeline")
            else "photo" if role in ("comparison", "statement")
            else "none"
        )
        suggested_sfx = (
            "boom" if role == "hook"
            else "whoosh" if role in ("comparison", "timeline", "broll")
            else "pop" if role in ("list", "stat")
            else "click" if role == "quote"
            else "none"
        )
        has_media = bool(matched_img or matched_vid)
        if suggested_type != "none" and not has_media:
            missing_count += 1
        items.append({
            "index": idx,
            "start": start,
            "end": end,
            "text": text,
            "role": role,
            "searchQuery": " ".join(kw) if kw else _pick_emphasis_word(text).lower(),
            "suggestedAssetType": suggested_type,
            "suggestedSfx": suggested_sfx,
            "matchedImage": matched_img.get("name") if matched_img else None,
            "matchedVideo": matched_vid.get("name") if matched_vid else None,
            "status": "ready" if (has_media or suggested_type == "none") else "missing",
        })

    return {
        "duration": total_duration,
        "totalBeats": len(items),
        "missingAssets": missing_count,
        "items": items,
    }


def build_project(
    title: str,
    transcript_text: Optional[str],
    raw_cues: List[Dict],
    images: List[Dict],
    audio_url: Optional[str],
    audio_name: Optional[str],
    audio_duration: Optional[float],
    aspect: Dict,
    fps: int,
    palette: Dict,
    use_gemini: bool = False,
    gemini_api_key: Optional[str] = None,
    videos: Optional[List[Dict]] = None,
    style_pack: str = "auto",
    include_captions: bool = True,
    caption_style: str = "highlight",
    auto_sfx: bool = False,
    music_url: Optional[str] = None,
    duck_music: bool = True,
) -> Dict:
    all_templates = list_templates()
    if not all_templates:
        raise RuntimeError("No JSON templates found in backend/templates/.")

    pool = _select_candidate_pool(all_templates, style_pack)
    tpl_by_id = {t["id"]: t for t in all_templates}
    cues, total_duration = _normalize_cues(raw_cues, transcript_text, audio_duration)
    video_list = list(videos or [])

    active_key = (gemini_api_key or GEMINI_API_KEY or "").strip()
    ai_plan: Optional[List[Dict]] = None
    if use_gemini and active_key:
        ai_plan = _plan_with_gemini(cues, pool, images, video_list, active_key)

    images_by_id = {i.get("assetId"): i for i in images if i.get("assetId")}
    videos_by_id = {v.get("assetId"): v for v in video_list if v.get("assetId")}

    segments: List[Dict] = []
    audio_clips: List[Dict] = []

    if audio_url:
        audio_clips.append({
            "id": "aud_voiceover",
            "name": audio_name or "Voiceover",
            "url": audio_url,
            "role": "voiceover",
            "start": 0.0,
            "end": total_duration,
            "sourceStart": 0.0,
            "sourceEnd": audio_duration or total_duration,
            "sourceDuration": audio_duration or total_duration,
            "volume": 1.0,
            "muted": False,
            "fadeIn": 0.0,
            "fadeOut": 0.0,
        })

    if music_url:
        audio_clips.append({
            "id": "aud_music",
            "name": "Background Music",
            "url": music_url,
            "role": "music",
            "start": 0.0,
            "end": total_duration,
            "sourceStart": 0.0,
            "sourceEnd": None,
            "sourceDuration": None,
            "volume": 0.28 if duck_music else 0.45,
            "muted": False,
            "fadeIn": 0.5,
            "fadeOut": 1.2,
        })

    sfx_by_id = {s["id"]: s for s in ensure_sfx_pack()} if auto_sfx else {}

    last_tpl_id: Optional[str] = None
    used_counts: Dict[str, int] = {}

    for idx, cue in enumerate(cues):
        seg_id = f"seg_{idx + 1:02d}"
        s_start = float(cue["start"])
        s_end = float(cue["end"])
        s_text = cue["text"].strip()
        role = _classify_beat_role(s_text, idx, len(cues))

        matched_img = _match_media_for_segment(s_text, s_start, s_end, images)
        matched_vid = _match_media_for_segment(s_text, s_start, s_end, video_list)
        add_arrow = bool(re.search(r"\b(like|tells|leads|becomes|to|into|causes|equals|is a|more than|then|->)\b", s_text.lower()))

        chosen_tpl = max(
            pool,
            key=lambda t: _score_template_for_beat(
                t, role, bool(matched_img), bool(matched_vid), last_tpl_id, used_counts
            ),
        )
        override_slots = None

        if ai_plan and idx < len(ai_plan) and isinstance(ai_plan[idx], dict):
            item = ai_plan[idx]
            tid = item.get("templateId")
            if tid in tpl_by_id:
                chosen_tpl = tpl_by_id[tid]
            override_slots = {
                "leadText": item.get("leadText", ""),
                "accentText": item.get("accentText", ""),
                "bgWord": item.get("bgWord", ""),
            }
            if item.get("imageAssetId") in images_by_id:
                matched_img = images_by_id[item["imageAssetId"]]
            if item.get("videoAssetId") in videos_by_id:
                matched_vid = videos_by_id[item["videoAssetId"]]
            if "addArrow" in item:
                add_arrow = bool(item["addArrow"])

        last_tpl_id = chosen_tpl["id"]
        used_counts[last_tpl_id] = used_counts.get(last_tpl_id, 0) + 1

        seg = _instantiate_template(
            chosen_tpl,
            seg_id,
            s_start,
            s_end,
            s_text,
            palette,
            matched_img,
            matched_video=matched_vid,
            override_slots=override_slots,
            words=cue.get("words") or [],
        )

        # Smart subtle entrance transition between beats (skip first beat)
        if idx > 0:
            seg["transitionIn"] = {"type": "fade" if role != "hook" else "zoomIn", "duration": 0.28, "easing": "easeOutCubic"}

        # Auto-connect leadText -> accentText with arrow on standard layer templates
        if add_arrow and not chosen_tpl.get("monoKitConfig") and not chosen_tpl.get("newsReportConfig"):
            has_arrow = any(l.get("type") == "arrow" for l in seg["layers"])
            lead_layer = next((l for l in seg["layers"] if l.get("slotKey") == "leadText"), None)
            accent_layer = next((l for l in seg["layers"] if l.get("slotKey") == "accentText"), None)
            if not has_arrow and lead_layer and accent_layer:
                seg["layers"].append({
                    "id": f"{seg_id}_auto_arrow",
                    "name": "Auto Text Connector",
                    "type": "arrow",
                    "start": 0.15,
                    "end": 1.0,
                    "visible": True,
                    "locked": False,
                    "blur": 0.0,
                    "zIndex": 25,
                    "transform": {"x": 0.5, "y": 0.5, "scaleX": 1, "scaleY": 1, "rotation": 0, "opacity": 1, "anchorX": 0.5, "anchorY": 0.5},
                    "shadow": {"enabled": False, "color": "rgba(0,0,0,0.2)", "blur": 8, "offsetX": 0, "offsetY": 4},
                    "arrow": {
                        "fromLayerId": lead_layer["id"],
                        "fromAnchor": "bottom",
                        "toLayerId": accent_layer["id"],
                        "toAnchor": "top",
                        "style": "curved",
                        "head": "triangle",
                        "color": palette.get("ink", "#111111"),
                        "strokeWidth": 0.006,
                        "dashed": False,
                        "curveOffset": 0.06,
                        "drawProgress": 1.0,
                    },
                    "keyframes": {
                        "drawProgress": [
                            {"t": 0.18, "value": 0.0, "easing": [0.22, 1, 0.36, 1]},
                            {"t": 0.58, "value": 1.0, "easing": "linear"},
                        ]
                    },
                    "children": [],
                })

        if auto_sfx and sfx_by_id:
            # Restraint-first sound design (skills/sound-designer/SKILL.md):
            # Never slap a whoosh on every move. Give a quiet sound only when something real happens,
            # alternate pop variants, and leave calm statement/quote beats silent.
            sfx_id = None
            if idx == 0:
                sfx_id = "boom"
            elif chosen_tpl.get("pack") == "news_report":
                sfx_id = "paper_rip"
            elif role in ("list", "stat"):
                sfx_id = "pop" if (idx % 2 == 0) else "pop_alt"
            elif role == "comparison":
                sfx_id = "click"
            elif role == "outro":
                sfx_id = "sparkle"
            elif role == "timeline" and idx % 2 == 1:
                sfx_id = "shutter"
            sfx = sfx_by_id.get(sfx_id) if sfx_id else None
            if sfx:
                peak_offset = float(sfx.get("peakSec", 0.0) or 0.0)
                place_start = max(0.0, s_start - peak_offset)
                audio_clips.append({
                    "id": f"sfx_{seg_id}",
                    "name": f"SFX: {sfx['name']}",
                    "url": sfx["url"],
                    "role": "sfx",
                    "start": round(place_start, 3),
                    "end": round(min(total_duration, place_start + float(sfx["duration"])), 3),
                    "sourceStart": 0.0,
                    "sourceEnd": float(sfx["duration"]),
                    "sourceDuration": float(sfx["duration"]),
                    "volume": 0.22 if sfx_id != "boom" else 0.28,
                    "muted": False,
                    "fadeIn": 0.0,
                    "fadeOut": 0.04,
                })

        segments.append(seg)

    captions = {
        "enabled": bool(include_captions),
        "style": caption_style or "highlight",
        "positionY": 0.84,
        "fontFamily": "Inter",
        "fontSize": 0.044,
        "color": "#FFFFFF",
        "highlightColor": palette.get("accent", "#FFE100"),
        "bgColor": "rgba(10,10,12,0.72)",
        "maxWordsPerLine": 4,
    }

    return {
        "id": f"proj_{uuid.uuid4().hex[:8]}",
        "title": title or "Untitled Motion Edit",
        "aspect": aspect,
        "duration": total_duration,
        "fps": fps,
        "audioUrl": audio_url,
        "audioName": audio_name,
        "audioClips": audio_clips,
        "captions": captions,
        "palette": palette,
        "segments": segments,
    }
