import gc
from pathlib import Path
from typing import Dict, Optional
from config import REMBG_MODEL

_sessions: Dict[str, object] = {}

def unload_cutout_models() -> None:
    """Release ONNX Runtime cutout sessions to keep RAM lean on 16GB systems."""
    if _sessions:
        _sessions.clear()
        gc.collect()

def _get_session(model_name: str):
    if model_name not in _sessions:
        # Keep only one active cutout model loaded at once
        unload_cutout_models()
        from rembg import new_session
        _sessions[model_name] = new_session(model_name)
    return _sessions[model_name]

def remove_background(
    input_path: Path,
    output_path: Path,
    model_name: Optional[str] = None,
    alpha_matting: bool = False,
) -> Path:
    """Run local CPU rembg cutout, returning transparent PNG path."""
    if input_path.suffix.lower() == ".svg":
        # SVGs are already vector/transparent
        output_path.write_bytes(input_path.read_bytes())
        return output_path

    chosen = model_name or REMBG_MODEL
    session = _get_session(chosen)
    from rembg import remove

    raw_bytes = input_path.read_bytes()
    out_bytes = remove(
        raw_bytes,
        session=session,
        alpha_matting=alpha_matting,
        post_process_mask=True,
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(out_bytes)
    return output_path
