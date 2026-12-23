import copy
import json
import re
import uuid
from typing import Any, Dict, List, Optional
from config import GEMINI_API_KEY, GEMINI_MODEL
from services.template_loader import list_templates
from services.transcriber import parse_transcript_text

STOP_WORDS = {
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "to", "of",
    "in", "on", "for", "with", "as", "by", "at", "it", "its", "this", "that",
    "and", "or", "but", "like", "than", "more", "very", "just", "from", "into",
}

def _pick_emphasis_word(text: str) -> str:
    tokens = [re.sub(r"[^a-zA-Z0-9'-]", "", t) for t in text.split()]
    tokens = [t for t in tokens if t]
    if not tokens:
        return "STORY"
    content = [t for t in tokens if t.lower() not in STOP_WORDS and len(t) > 2]
    if content:
        # Longest content word reads strongly in kinetic edits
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

def _normalize_cues(raw_cues: List[Dict], transcript_text: Optional[str], audio_duration: Optional[float]) -> tuple[List[Dict], float]:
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
        # Rescale cues smoothly if plain text exceeded or fell short of real audio duration
        if abs(total - audio_duration) > 1.0 and not any(c.get("words") for c in cues):
            ratio = audio_duration / total
            for c in cues:
                c["start"] = round(c["start"] * ratio, 3)
                c["end"] = round(c["end"] * ratio, 3)
            total = audio_duration

    # Merge tiny sub-1.0s cues, split long >4.5s cues for punchy kinetic pacing
    paced: List[Dict] = []
    for c in cues:
        dur = float(c["end"]) - float(c["start"])
        if dur > 4.6 and len(c["text"].split()) >= 6:
            p1, p2 = _split_phrase(c["text"])
            mid_t = round((c["start"] + c["end"]) / 2.0, 3)
            paced.append({"text": p1, "start": c["start"], "end": mid_t, "words": []})
            paced.append({"text": p2, "start": mid_t, "end": c["end"], "words": []})
        elif paced and dur < 1.0 and (float(c["end"]) - float(paced[-1]["start"])) < 3.6:
            paced[-1]["text"] = f"{paced[-1]['text']} {c['text']}".strip()
            paced[-1]["end"] = c["end"]
        else:
            paced.append(c)

    if paced:
        total = max(float(paced[-1]["end"]), float(audio_duration or 0.0))
    return paced, round(total, 3)

def _match_image_for_segment(seg_text: str, seg_start: float, seg_end: float, images: List[Dict]) -> Optional[Dict]:
    if not images:
        return None
    # 1. Explicit timestamp match (useAt within segment window +/- 0.8s)
    for img in images:
        use_at = img.get("useAt")
        if use_at is not None:
            end_at = img.get("endAt")
            if (seg_start - 0.6 <= float(use_at) <= seg_end + 0.3) or (
                end_at is not None and float(use_at) <= seg_end and float(end_at) >= seg_start
            ):
                return img
    # 2. Keyword match against user-assigned image name
    low_text = seg_text.lower()
    for img in images:
        name = re.sub(r"[^a-z0-9 ]", " ", str(img.get("name", "")).lower())
        tokens = [t for t in name.split() if len(t) > 2 and t not in STOP_WORDS]
        if any(t in low_text for t in tokens):
            return img
    return None

def _instantiate_template(
    tpl: Dict,
    seg_id: str,
    start: float,
    end: float,
    text: str,
    palette: Dict,
    matched_image: Optional[Dict],
    override_slots: Optional[Dict[str, Any]] = None,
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
            if isinstance(v, str):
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
    # Never drop half the sentence if a template only exposes one primary text slot!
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
            # Apply palette defaults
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
                # Keep slot placeholder visible=False if no user image supplied for this beat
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
    return {
        "id": seg_id,
        "templateId": tpl["id"],
        "templateName": tpl.get("name", tpl["id"]),
        "start": round(start, 3),
        "end": round(end, 3),
        "text": text,
        "slots": slots,
        "layers": built_layers,
    }

def _plan_with_gemini(
    cues: List[Dict],
    templates: List[Dict],
    images: List[Dict],
    api_key: str,
) -> Optional[List[Dict]]:
    """Optional Gemini API enhancement: chooses templates, split phrases, emphasis words, and arrows."""
    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        tpl_summary = [
            {"id": t["id"], "name": t.get("name"), "bestFor": t.get("description", "")}
            for t in templates
        ]
        img_summary = [
            {"name": i.get("name"), "useAt": i.get("useAt"), "assetId": i.get("assetId")}
            for i in images
        ]
        prompt = (
            "You are a kinetic-typography video editor planner. "
            "Given timed narration beats, available JSON templates, and user-uploaded images, "
            "return a JSON array with one entry per beat in exact order. "
            "Each entry MUST have keys: index (int), templateId (string from templates), "
            "leadText (short phrase), accentText (short punchy second phrase), bgWord (1 uppercase word), "
            "addArrow (bool - true when the line compares/leads from one concept to another), "
            "imageAssetId (string or null matching an uploaded image).\n\n"
            f"Templates: {json.dumps(tpl_summary)}\n"
            f"Images: {json.dumps(img_summary)}\n"
            f"Beats: {json.dumps(cues)}"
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
) -> Dict:
    templates = list_templates()
    if not templates:
        raise RuntimeError("No JSON templates found in backend/templates/.")

    tpl_by_id = {t["id"]: t for t in templates}
    cues, total_duration = _normalize_cues(raw_cues, transcript_text, audio_duration)

    active_key = (gemini_api_key or GEMINI_API_KEY or "").strip()
    ai_plan: Optional[List[Dict]] = None
    if use_gemini and active_key:
        ai_plan = _plan_with_gemini(cues, templates, images, active_key)

    images_by_id = {i.get("assetId"): i for i in images if i.get("assetId")}
    segments: List[Dict] = []

    for idx, cue in enumerate(cues):
        seg_id = f"seg_{idx + 1:02d}"
        s_start = float(cue["start"])
        s_end = float(cue["end"])
        s_text = cue["text"].strip()

        chosen_tpl = templates[idx % len(templates)]
        override_slots = None
        matched_img = _match_image_for_segment(s_text, s_start, s_end, images)
        add_arrow = bool(re.search(r"\b(like|tells|leads|becomes|to|into|causes|equals|is a|more than|then|->)\b", s_text.lower()))

        # Last short segment uses minimal signature template if we have >= 4 beats
        if idx == len(cues) - 1 and len(cues) >= 4 and "minimal_signature" in tpl_by_id:
            chosen_tpl = tpl_by_id["minimal_signature"]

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
            if "addArrow" in item:
                add_arrow = bool(item["addArrow"])

        seg = _instantiate_template(
            chosen_tpl, seg_id, s_start, s_end, s_text, palette, matched_img, override_slots
        )

        # Auto-connect leadText -> accentText with a dynamic arrow when cue expresses relationship
        if add_arrow:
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
        segments.append(seg)

    return {
        "id": f"proj_{uuid.uuid4().hex[:8]}",
        "title": title or "Untitled Motion Edit",
        "aspect": aspect,
        "duration": total_duration,
        "fps": fps,
        "audioUrl": audio_url,
        "audioName": audio_name,
        "palette": palette,
        "segments": segments,
    }
