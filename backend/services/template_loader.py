import json
import re
from pathlib import Path
from typing import Dict, List, Optional
from config import CUSTOM_TEMPLATES_DIR, PREMIUM_TEMPLATES_DIR, TEMPLATES_DIR

_PACK_PREFIXES = [
    ("mono_kit", "mono_minimal"),
    ("mono_", "mono"),
    ("crimson_", "crimson"),
    ("indigo_", "crimson"),
    ("silver_", "silver"),
    ("editorial_", "editorial"),
    ("clean_", "clean"),
    ("strobe_", "strobe"),
    ("scarlet_", "scarlet"),
    ("radial_", "radial"),
    ("amber_", "amber"),
    ("swiss_", "swiss"),
    ("diagram_", "diagram"),
    ("teal_", "teal"),
    ("doc_", "doc"),
    ("doomsday_", "doomsday"),
]


def _infer_pack(tpl: Dict, rel_file: str) -> str:
    explicit = str(tpl.get("pack") or "").strip().lower()
    if explicit:
        return explicit
    if rel_file.startswith("premium/news_report/"):
        return "news_report"
    if rel_file.startswith("custom/") or tpl.get("isCustom"):
        return "custom"
    if rel_file.startswith("premium/"):
        if tpl.get("monoKitConfig"):
            return "mono_minimal"
        if tpl.get("newsReportConfig"):
            return "news_report"
        return "premium_showcase"
    stem = Path(rel_file).stem.lower()
    stem = re.sub(r"^\d+_", "", stem)
    for prefix, pack_name in _PACK_PREFIXES:
        if stem.startswith(prefix):
            return pack_name
    if stem in {
        "accent_card_reveal", "morph_shape_cutout", "split_screen_pan",
        "whip_pan_collage", "centered_emblem_rule", "minimal_signature",
    }:
        return "starter"
    return str(tpl.get("category") or "general").strip().lower().replace(" ", "_")


def _infer_role(tpl: Dict) -> str:
    explicit = str(tpl.get("role") or "").strip().lower()
    if explicit:
        return explicit
    blob = f"{tpl.get('id', '')} {tpl.get('name', '')} {tpl.get('description', '')}".lower()
    if any(k in blob for k in ("outro", "signature", "cta", "contact", "wordmark")):
        return "outro"
    if any(k in blob for k in ("hook", "intro", "headline", "breaking", "alert", "hero")):
        return "hook"
    if any(k in blob for k in ("checklist", "bullet", "triple_stack", "three_box", "three_step", "step")):
        return "list"
    if any(k in blob for k in ("branch", "hierarchy", "diagram", "split", "venn", "compare", "toggle", "flip")):
        return "comparison"
    if any(k in blob for k in ("year", "path_stop", "pathway", "timeline", "dial")):
        return "timeline"
    if any(k in blob for k in ("quote", "chat", "statement", "message", "minimal")):
        return "quote"
    if any(k in blob for k in ("portrait", "cutout", "statue", "poster", "keyart", "key_art", "card")):
        return "portrait"
    if any(k in blob for k in ("pan", "collage", "wide", "parallax", "marquee")):
        return "broll"
    return "statement"


def _infer_required_slots(tpl: Dict) -> Dict:
    if isinstance(tpl.get("requiredSlots"), dict):
        return tpl["requiredSlots"]

    text_count = 0
    image_count = 0
    has_arrow = False
    has_video = False
    needs_cutout = False

    def _walk(layers: List[Dict]) -> None:
        nonlocal text_count, image_count, has_arrow, has_video
        for l in layers:
            lt = l.get("type")
            if lt == "text":
                text_count += 1
            elif lt == "image":
                image_count += 1
            elif lt == "video":
                has_video = True
            elif lt == "arrow":
                has_arrow = True
            if l.get("children"):
                _walk(l["children"])

    _walk(tpl.get("layers") or [])

    if tpl.get("monoKitConfig"):
        els = tpl["monoKitConfig"].get("elements") or []
        text_count = sum(1 for e in els if e.get("kind") in ("text", "bullets"))
        image_count = sum(1 for e in els if e.get("kind") == "image")
        needs_cutout = any(e.get("kind") == "image" and (e.get("image") or {}).get("cuttable") for e in els)
    elif tpl.get("posterConfig"):
        text_count, image_count = max(text_count, 2), max(image_count, 1)
    elif tpl.get("newsConfig") or tpl.get("newsReportConfig"):
        text_count, image_count, needs_cutout = max(text_count, 2), max(image_count, 1), True
    elif tpl.get("cinemaConfig"):
        text_count, image_count, needs_cutout = max(text_count, 1), max(image_count, 2), True
    elif tpl.get("scarletConfig"):
        text_count, image_count = max(text_count, 2), max(image_count, 1)
    elif tpl.get("prismConfig"):
        text_count, image_count = max(text_count, 2), max(image_count, 1)

    blob = f"{tpl.get('id', '')} {tpl.get('name', '')}".lower()
    if image_count > 0 and any(k in blob for k in ("cutout", "portrait", "halo", "statue", "burst", "morph", "hero")):
        needs_cutout = True

    engine = (
        "monoKit" if tpl.get("monoKitConfig")
        else "newsReport" if tpl.get("newsReportConfig")
        else "poster" if tpl.get("posterConfig")
        else "news" if tpl.get("newsConfig")
        else "cinema" if tpl.get("cinemaConfig")
        else "scarlet" if tpl.get("scarletConfig")
        else "prism" if tpl.get("prismConfig")
        else "standard"
    )

    return {
        "textCount": text_count,
        "imageCount": image_count,
        "needsCutout": needs_cutout,
        "supportsVideo": has_video or image_count == 0 or engine in ("standard", "newsReport"),
        "hasArrow": has_arrow,
        "engine": engine,
    }


def _enrich_template(data: Dict, rel_file: str) -> Dict:
    data["_file"] = rel_file
    data["pack"] = _infer_pack(data, rel_file)
    data["role"] = _infer_role(data)
    data["requiredSlots"] = _infer_required_slots(data)
    return data


def list_templates() -> List[Dict]:
    items: List[Dict] = []
    seen_ids = set()
    for path in sorted(PREMIUM_TEMPLATES_DIR.rglob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if "id" in data and "layers" in data:
                if data["id"] in seen_ids:
                    continue
                seen_ids.add(data["id"])
                rel = f"premium/{path.relative_to(PREMIUM_TEMPLATES_DIR).as_posix()}"
                data["isPremium"] = True
                if not data.get("category"):
                    data["category"] = "Premium"
                items.append(_enrich_template(data, rel))
        except Exception:
            continue
    for path in sorted(TEMPLATES_DIR.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if "id" in data and "layers" in data:
                if data["id"] in seen_ids:
                    continue
                seen_ids.add(data["id"])
                data["isCustom"] = bool(data.get("isCustom", False))
                data["isPremium"] = bool(data.get("isPremium", False))
                items.append(_enrich_template(data, path.name))
        except Exception:
            continue
    for path in sorted(CUSTOM_TEMPLATES_DIR.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if "id" in data and "layers" in data:
                if data["id"] in seen_ids:
                    continue
                seen_ids.add(data["id"])
                data["isCustom"] = True
                if not data.get("category"):
                    data["category"] = "Custom"
                items.append(_enrich_template(data, f"custom/{path.name}"))
        except Exception:
            continue
    return items


def list_style_packs(templates: Optional[List[Dict]] = None) -> List[Dict]:
    tpls = templates if templates is not None else list_templates()
    counts: Dict[str, int] = {}
    for t in tpls:
        pk = t.get("pack") or "general"
        counts[pk] = counts.get(pk, 0) + 1
    labels = {
        "starter": "Starter Editorial",
        "mono_minimal": "Mono Minimal (Premium)",
        "news_report": "News Report (Premium)",
        "premium_showcase": "Cinema & Poster (Premium)",
        "mono": "Mono Graphic",
        "crimson": "Crimson Impact",
        "silver": "Silver Serif",
        "editorial": "Editorial Cards",
        "clean": "Clean Grid",
        "strobe": "Strobe Kinetic",
        "scarlet": "Scarlet Dark",
        "radial": "Radial Dial",
        "amber": "Amber Glow",
        "swiss": "Swiss Minimal",
        "diagram": "Diagram & Flow",
        "teal": "Teal Bold",
        "doc": "Documentary",
        "doomsday": "Doomsday Split",
        "custom": "Custom Saved",
    }
    packs = [
        {"id": pk, "label": labels.get(pk, pk.replace("_", " ").title()), "count": cnt}
        for pk, cnt in counts.items()
    ]
    packs.sort(key=lambda x: (-x["count"], x["label"]))
    return packs


def get_template(template_id: str) -> Optional[Dict]:
    for tpl in list_templates():
        if tpl.get("id") == template_id:
            return tpl
    return None


def save_template(data: Dict, custom: bool = False, premium: bool = False) -> Dict:
    if not isinstance(data, dict) or "id" not in data or "layers" not in data:
        raise ValueError("Template JSON must include 'id', 'name', and 'layers' array.")
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "_", str(data["id"]))[:64]
    data["id"] = safe_id
    target_dir = PREMIUM_TEMPLATES_DIR if premium else (CUSTOM_TEMPLATES_DIR if custom else TEMPLATES_DIR)
    target_dir.mkdir(parents=True, exist_ok=True)
    if premium:
        data["isPremium"] = True
        if not data.get("category"):
            data["category"] = "Premium"
    elif custom:
        data["isCustom"] = True
        if not data.get("category"):
            data["category"] = "Custom"
    out_path = target_dir / f"{safe_id}.json"
    out_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    prefix = "premium/" if premium else ("custom/" if custom else "")
    return _enrich_template(data, f"{prefix}{out_path.name}")


def delete_custom_template(template_id: str) -> bool:
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "_", str(template_id))[:64]
    for path in CUSTOM_TEMPLATES_DIR.glob("*.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if data.get("id") == template_id or path.stem == safe_id:
                path.unlink(missing_ok=True)
                return True
        except Exception:
            continue
    return False
