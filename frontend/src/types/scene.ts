export type EasingValue = string | [number, number, number, number];

export interface Keyframe {
  t: number; // normalized 0..1 within segment
  value: number;
  easing: EasingValue;
}

export interface Transform {
  x: number; // normalized 0..1 of canvas width
  y: number; // normalized 0..1 of canvas height
  scaleX: number;
  scaleY: number;
  rotation: number; // degrees
  opacity: number; // 0..1
  anchorX: number;
  anchorY: number;
}

export interface ShadowStyle {
  enabled: boolean;
  color: string;
  blur: number;
  offsetX: number;
  offsetY: number;
}

export interface TextProps {
  content: string;
  fontFamily: string;
  fontSize: number; // fraction of min(W, H)
  fontWeight: number;
  fontStyle: "normal" | "italic";
  color: string;
  align: "left" | "center" | "right";
  letterSpacing: number;
  lineHeight: number;
  textTransform: "none" | "uppercase" | "lowercase";
  maxWidth: number;
  underline: boolean;
  underlineColor: string;
  underlineThickness: number;
  backgroundColor: string | null;
  paddingX: number;
  paddingY: number;
}

export type ShapeKind = "rect" | "circle" | "triangle" | "line" | "zigzag" | "bracket";

export interface ShapeProps {
  kind: ShapeKind;
  width: number; // fraction of min(W,H) or W depending on shape
  height: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  cornerRadius: number;
  blendMode: string;
}

export interface MediaFilterFields {
  grayscale: boolean;
  contrast: number;
  brightness: number;
  saturate?: number;
  hueRotate?: number;
  sepia?: number;
  invert?: number;
  vignette?: number;
  filterPreset?: string;
}

export interface ImageProps extends MediaFilterFields {
  assetId: string | null;
  url: string;
  width: number;
  height: number;
  fit: "contain" | "cover";
  halftone: boolean;
  flipX: boolean;
}

export interface VideoProps extends MediaFilterFields {
  assetId: string | null;
  url: string;
  name?: string;
  width: number;
  height: number;
  fit: "contain" | "cover";
  flipX: boolean;
  muted: boolean;
  volume: number;
  playbackRate: number;
  loop: boolean;
  sourceStart: number;
  sourceEnd: number | null;
  sourceDuration?: number | null;
  isBackground?: boolean;
}

export type TransitionType =
  | "none"
  | "fade"
  | "dipBlack"
  | "slideLeft"
  | "slideRight"
  | "slideUp"
  | "slideDown"
  | "zoomIn"
  | "zoomOut"
  | "wipeLeft"
  | "wipeRight"
  | "wipeUp"
  | "wipeDown"
  | "blurDissolve"
  | "spinZoom"
  | "flash";

export interface TransitionConfig {
  type: TransitionType;
  duration: number; // 0..5 seconds
  easing?: EasingValue;
}

export interface AudioClip {
  id: string;
  name: string;
  url: string;
  start: number;
  end: number;
  sourceStart: number;
  sourceEnd: number | null;
  sourceDuration?: number | null;
  volume: number;
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
}

export type AnchorSide = "top" | "bottom" | "left" | "right" | "center";

export interface ArrowProps {
  fromLayerId: string;
  fromAnchor: AnchorSide;
  toLayerId: string;
  toAnchor: AnchorSide;
  style: "curved" | "straight" | "elbow";
  head: "triangle" | "open" | "dot" | "none";
  color: string;
  strokeWidth: number;
  dashed: boolean;
  curveOffset: number;
  drawProgress: number;
}

export type LayerType = "text" | "shape" | "image" | "video" | "arrow" | "compound";

export interface Layer {
  id: string;
  name: string;
  type: LayerType;
  slotKey?: string | null;
  start: number;
  end: number;
  visible: boolean;
  locked: boolean;
  blur: number;
  zIndex: number;
  transform: Transform;
  shadow: ShadowStyle;
  text?: TextProps | null;
  shape?: ShapeProps | null;
  image?: ImageProps | null;
  video?: VideoProps | null;
  arrow?: ArrowProps | null;
  keyframes: Record<string, Keyframe[]>;
  children: Layer[];
}

export interface AspectConfig {
  label: string;
  width: number;
  height: number;
}

export interface Palette {
  bgCenter: string;
  bgEdge: string;
  accent: string;
  ink: string;
  muted: string;
}

export interface PosterBox {
  x: number; // center 0..1 of canvas width
  y: number; // center 0..1 of canvas height
  w: number; // fraction of canvas width
  h: number; // fraction of canvas height
  scale: number; // user multiplier (default 1)
}

export type PosterElementKey =
  | "bg"
  | "main"
  | "rectLeft"
  | "rectRightTop"
  | "rectRightBottom"
  | "heading"
  | "subheading"
  | "quote"
  | "icon"
  | "captions"
  | "header";

export interface PosterConfig {
  aspectKey: "16:9" | "9:16" | "1:1" | "4:5" | "21:9";
  visibility?: Partial<Record<PosterElementKey, boolean>>;
  colors: {
    bg: string;
    textAndBorder: string;
    accent: string;
  };
  bgFx: {
    grain: number;     // 0..100
    scratches: number; // 0..100
    dust: number;      // 0..100
    flicker: number;   // 0..100
    vignette: number;  // 0..100
  };
  images: {
    main: string;
    rectLeft: string;
    rectRightTop: string;
    rectRightBottom: string;
  };
  mainImage: {
    contrast: number;     // 0.5..2.2
    brightness: number;   // 0.4..1.8
    grain: number;        // 0..100
    edgeFade: number;     // 0..100
    tintStrength: number; // 0..100
    kenBurns: boolean;
    fit: "contain" | "cover";
  };
  rects: {
    duotoneIntensity: number; // 0..100
    borderWidth: number;      // 0..12 px at 1080 base
    cornerRadius: number;     // 0..48 px at 1080 base
  };
  text: {
    fontFamily: string;
    letterSpacing: number; // em
    heading: string;
    headingSize: number;   // multiplier on preset height fraction
    subheading: string;
    subheadingSize: number;
    showHeaderStrip: boolean;
    headerLeft: string;
    headerRight: string;
    headerSize: number;
    showQuote: boolean;
    quote: string;
    quoteSize: number;
    showIcon: boolean;
    iconStyle: "reactor" | "atom" | "diamond" | "none";
    iconSize: number;
    rectLeftTopCap: string;
    rectLeftBotCap: string;
    rectRightTopTopCap: string;
    rectRightTopBotCap: string;
    rectRightBotTopCap: string;
    rectRightBotBotCap: string;
    showCaptions: boolean;
    captionSize: number;
  };
  animation: {
    stage1FadeDur: number;   // 0..5s (default 1.2)
    stage1ScaleFrom: number; // 1.0..1.2 (default 1.04)
    stage2Delay: number;     // 0..3s (default 0.2)
    rectSlideDur: number;    // 0..5s (default 0.9)
    rectSlideDist: number;   // 0.2..1.6 (fraction of canvas width)
    rectStagger: number;     // 0..0.5s (default 0.14)
    textFadeDur: number;     // 0..5s (default 0.8)
    totalDuration: number;   // seconds
    holdAtEnd: number;       // seconds
    easing: "easeOutCubic" | "easeInOut" | "easeOutExpo" | "spring";
    exitReverse: boolean;
    loop: boolean;
  };
  layout: {
    main: PosterBox;
    rectLeft: PosterBox;
    rectRightTop: PosterBox;
    rectRightBottom: PosterBox;
    heading: { x: number; y: number };
    subheading: { x: number; y: number };
    quote: { x: number; y: number };
    icon: { x: number; y: number };
  };
}

export interface Segment {
  id: string;
  templateId: string;
  templateName: string;
  start: number;
  end: number;
  text: string;
  slots: Record<string, string>;
  layers: Layer[];
  transitionIn?: TransitionConfig | null;
  transitionOut?: TransitionConfig | null;
  posterConfig?: PosterConfig | null;
}

export interface Project {
  id: string;
  title: string;
  aspect: AspectConfig;
  duration: number;
  fps: 24 | 30 | 60;
  audioUrl: string | null;
  audioName: string | null;
  audioClips?: AudioClip[];
  palette: Palette;
  segments: Segment[];
}

export interface TemplateReference {
  videoUrl: string;
  label: string;
  start: number;
  end: number;
}

export interface TemplateDef {
  id: string;
  name: string;
  description?: string;
  category?: string;
  isCustom?: boolean;
  isPremium?: boolean;
  reference?: TemplateReference;
  posterConfig?: PosterConfig | null;
  layers: Layer[];
  _file?: string;
}

export interface LibraryVideoItem {
  name: string;
  folder: string;
  url: string;
  duration: number;
  width: number;
  height: number;
}

export interface LibraryAudioItem {
  name: string;
  filename: string;
  url: string;
  duration: number;
}

export interface UploadedImageAsset {
  assetId: string;
  name: string;
  filename?: string;
  url: string;
  cutoutUrl: string | null;
  useAt: number | null;
  endAt: number | null;
  useCutout: boolean;
}

export interface CustomFontAsset {
  family: string;
  url: string;
  filename?: string;
}

export interface TranscriptCue {
  text: string;
  start: number;
  end: number;
  words: { word: string; start: number; end: number }[];
}
