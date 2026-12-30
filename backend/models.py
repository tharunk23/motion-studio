from typing import Any, Dict, List, Literal, Optional, Union
from pydantic import BaseModel, Field

EasingValue = Union[str, List[float]]

class Keyframe(BaseModel):
    t: float = Field(..., ge=0.0, le=1.0)
    value: float
    easing: EasingValue = "easeInOut"

class Transform(BaseModel):
    x: float = 0.5
    y: float = 0.5
    scaleX: float = 1.0
    scaleY: float = 1.0
    rotation: float = 0.0
    opacity: float = 1.0
    anchorX: float = 0.5
    anchorY: float = 0.5

class ShadowStyle(BaseModel):
    enabled: bool = False
    color: str = "rgba(0,0,0,0.28)"
    blur: float = 24.0
    offsetX: float = 0.0
    offsetY: float = 14.0

class TextProps(BaseModel):
    content: str = "Text"
    fontFamily: str = "Inter"
    fontSize: float = 0.068  # fraction of min(canvasW, canvasH)
    fontWeight: int = 700
    fontStyle: Literal["normal", "italic"] = "normal"
    color: str = "#111111"
    align: Literal["left", "center", "right"] = "center"
    letterSpacing: float = -0.02
    lineHeight: float = 1.08
    textTransform: Literal["none", "uppercase", "lowercase"] = "none"
    maxWidth: float = 0.84
    underline: bool = False
    underlineColor: str = "#111111"
    underlineThickness: float = 0.006
    backgroundColor: Optional[str] = None
    paddingX: float = 0.02
    paddingY: float = 0.01

class ShapeProps(BaseModel):
    kind: Literal["rect", "circle", "triangle", "line", "zigzag", "bracket"] = "rect"
    width: float = 0.42
    height: float = 0.42
    fill: str = "#FFE100"
    stroke: str = "none"
    strokeWidth: float = 0.0
    cornerRadius: float = 0.0
    blendMode: str = "normal"

class ImageProps(BaseModel):
    assetId: Optional[str] = None
    url: str = ""
    width: float = 0.55
    height: float = 0.55
    fit: Literal["contain", "cover"] = "contain"
    grayscale: bool = False
    contrast: float = 1.0
    brightness: float = 1.0
    saturate: float = 1.0
    hueRotate: float = 0.0
    sepia: float = 0.0
    invert: float = 0.0
    vignette: float = 0.0
    filterPreset: str = "none"
    halftone: bool = False
    flipX: bool = False

class VideoProps(BaseModel):
    assetId: Optional[str] = None
    url: str = ""
    name: str = "Video"
    width: float = 0.65
    height: float = 0.55
    fit: Literal["contain", "cover"] = "cover"
    grayscale: bool = False
    contrast: float = 1.0
    brightness: float = 1.0
    saturate: float = 1.0
    hueRotate: float = 0.0
    sepia: float = 0.0
    invert: float = 0.0
    vignette: float = 0.0
    filterPreset: str = "none"
    flipX: bool = False
    muted: bool = True
    volume: float = 1.0
    playbackRate: float = 1.0
    loop: bool = False
    sourceStart: float = 0.0
    sourceEnd: Optional[float] = None
    sourceDuration: Optional[float] = None
    isBackground: bool = False

class TransitionConfig(BaseModel):
    type: str = "none"
    duration: float = Field(default=0.6, ge=0.0, le=5.0)
    easing: EasingValue = "easeInOut"

class AudioClip(BaseModel):
    id: str
    name: str = "Audio"
    url: str
    start: float = 0.0
    end: float = 10.0
    sourceStart: float = 0.0
    sourceEnd: Optional[float] = None
    sourceDuration: Optional[float] = None
    volume: float = 1.0
    muted: bool = False
    fadeIn: float = 0.0
    fadeOut: float = 0.0

class ArrowProps(BaseModel):
    fromLayerId: str = ""
    fromAnchor: Literal["top", "bottom", "left", "right", "center"] = "right"
    toLayerId: str = ""
    toAnchor: Literal["top", "bottom", "left", "right", "center"] = "left"
    style: Literal["curved", "straight", "elbow"] = "curved"
    head: Literal["triangle", "open", "dot", "none"] = "triangle"
    color: str = "#111111"
    strokeWidth: float = 0.006
    dashed: bool = False
    curveOffset: float = 0.08
    drawProgress: float = 1.0

class Layer(BaseModel):
    id: str
    name: str
    type: Literal["text", "shape", "image", "video", "arrow", "compound"]
    slotKey: Optional[str] = None
    start: float = 0.0
    end: float = 1.0
    visible: bool = True
    locked: bool = False
    blur: float = 0.0
    zIndex: int = 0
    transform: Transform = Field(default_factory=Transform)
    shadow: ShadowStyle = Field(default_factory=ShadowStyle)
    text: Optional[TextProps] = None
    shape: Optional[ShapeProps] = None
    image: Optional[ImageProps] = None
    video: Optional[VideoProps] = None
    arrow: Optional[ArrowProps] = None
    keyframes: Dict[str, List[Keyframe]] = Field(default_factory=dict)
    children: List["Layer"] = Field(default_factory=list)

Layer.model_rebuild()

class AspectConfig(BaseModel):
    label: str = "9:16 Vertical"
    width: int = 1080
    height: int = 1920

class Palette(BaseModel):
    bgCenter: str = "#F3F3F3"
    bgEdge: str = "#C9C9C9"
    accent: str = "#FFE100"
    ink: str = "#111111"
    muted: str = "#7A7A7A"

class Segment(BaseModel):
    id: str
    templateId: str
    templateName: str
    start: float
    end: float
    text: str
    slots: Dict[str, Any] = Field(default_factory=dict)
    layers: List[Layer] = Field(default_factory=list)
    transitionIn: Optional[TransitionConfig] = None
    transitionOut: Optional[TransitionConfig] = None
    posterConfig: Optional[Dict[str, Any]] = None
    newsConfig: Optional[Dict[str, Any]] = None
    cinemaConfig: Optional[Dict[str, Any]] = None
    scarletConfig: Optional[Dict[str, Any]] = None
    prismConfig: Optional[Dict[str, Any]] = None
    newsReportConfig: Optional[Dict[str, Any]] = None
    monoKitConfig: Optional[Dict[str, Any]] = None

class Project(BaseModel):
    id: str
    title: str = "Untitled Motion Edit"
    aspect: AspectConfig = Field(default_factory=AspectConfig)
    duration: float = 12.0
    fps: int = 30
    audioUrl: Optional[str] = None
    audioName: Optional[str] = None
    audioClips: List[AudioClip] = Field(default_factory=list)
    palette: Palette = Field(default_factory=Palette)
    segments: List[Segment] = Field(default_factory=list)

class WordTimestamp(BaseModel):
    word: str
    start: float
    end: float

class TranscriptCue(BaseModel):
    text: str
    start: float
    end: float
    words: List[WordTimestamp] = Field(default_factory=list)

class ImageCue(BaseModel):
    assetId: str
    name: str
    url: str
    cutoutUrl: Optional[str] = None
    useAt: Optional[float] = None
    endAt: Optional[float] = None
    useCutout: bool = True

class GenerateRequest(BaseModel):
    title: str = "Auto Motion Edit"
    transcriptText: Optional[str] = None
    cues: List[TranscriptCue] = Field(default_factory=list)
    images: List[ImageCue] = Field(default_factory=list)
    audioUrl: Optional[str] = None
    audioName: Optional[str] = None
    audioDuration: Optional[float] = None
    aspect: AspectConfig = Field(default_factory=AspectConfig)
    fps: int = 30
    useGemini: bool = False
    geminiApiKey: Optional[str] = None
    palette: Palette = Field(default_factory=Palette)
