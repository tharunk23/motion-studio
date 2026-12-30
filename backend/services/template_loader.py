import json
import re
from pathlib import Path
from typing import Dict, List, Optional
from config import CUSTOM_TEMPLATES_DIR, PREMIUM_TEMPLATES_DIR, TEMPLATES_DIR

def list_templates() -> List[Dict]:
    items: List[Dict] = []
    for path in sorted(PREMIUM_TEMPLATES_DIR.rglob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if "id" in data and "layers" in data:
                data["_file"] = f"premium/{path.relative_to(PREMIUM_TEMPLATES_DIR).as_posix()}"
                data["isPremium"] = True
                if not data.get("category"):
                    data["category"] = "Premium"
                items.append(data)
        except Exception:
            continue
    for path in sorted(TEMPLATES_DIR.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if "id" in data and "layers" in data:
                data["_file"] = path.name
                data["isCustom"] = bool(data.get("isCustom", False))
                data["isPremium"] = bool(data.get("isPremium", False))
                items.append(data)
        except Exception:
            continue
    for path in sorted(CUSTOM_TEMPLATES_DIR.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if "id" in data and "layers" in data:
                data["_file"] = f"custom/{path.name}"
                data["isCustom"] = True
                if not data.get("category"):
                    data["category"] = "Custom"
                items.append(data)
        except Exception:
            continue
    return items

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
    data["_file"] = f"{prefix}{out_path.name}"
    return data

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
