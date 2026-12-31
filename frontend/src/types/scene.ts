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
  | "flash"
  | "glitch"
  | "datamosh"
  | "cvTracker"
  | "flashBurn"
  | "thermalReceipt"
  | "cyanCrt"
  | "oneBitDither"
  | "magentaPhosphor";

export interface TransitionConfig {
  type: TransitionType;
  duration: number; // 0..5 seconds
  easing?: EasingValue;
}

export interface AudioClip {
  id: string;
  name: string;
  url: string;
  role?: "voiceover" | "music" | "sfx";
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

export interface WordTimestamp {
  word: string;
  start: number;
  end: number;
}

export type CaptionStyleKind =
  | "highlight"
  | "pill"
  | "minimal"
  | "poster_beat"
  | "layered_cutout"
  | "editorial_highlight"
  | "pop_sticker"
  | "letter_type_on"
  | "rolodex_flip"
  | "retro_typer"
  | "gold_chrome";

export interface CaptionConfig {
  enabled: boolean;
  style: CaptionStyleKind;
  positionY: number;
  fontFamily: string;
  fontSize: number;
  color: string;
  highlightColor: string;
  bgColor: string;
  maxWordsPerLine: number;
}

export interface StylePackInfo {
  id: string;
  label: string;
  count: number;
}

export interface ShotListItem {
  index: number;
  start: number;
  end: number;
  text: string;
  role: string;
  searchQuery: string;
  suggestedAssetType: "cutout" | "photo" | "broll_video" | "none";
  suggestedSfx: string;
  matchedImage: string | null;
  matchedVideo: string | null;
  status: "ready" | "missing";
}

export interface SfxItem {
  id: string;
  name: string;
  filename: string;
  url: string;
  duration: number;
  peakSec?: number;
  category?: string;
  license?: string;
  bestFor: string;
}

export interface DirectorBeat {
  index: number;
  start: number;
  end: number;
  words: string;
  wordTimings: WordTimestamp[];
  keyWord: string;
  keyWordStart: number;
  keyWordEnd: number;
  picture: string;
  pictureGroupKey: string;
  expectedFilename: string;
  imageUrl: string;
  imageSource: string;
  motion: "MOVE" | "HOLD";
  showSpeaker: boolean;
  isMostPersonal: boolean;
  phonePhotoOk: boolean;
  sfxId: string;
  bgRole: "paper" | "black" | "accent";
}

export interface DirectorValidationCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface DirectorPromptItem {
  number: number;
  pictureGroupKey: string;
  filename: string;
  keyWord: string;
  beats: number[];
  phonePhotoOk: boolean;
  prompt: string;
  imageUrl: string;
}

export interface DirectorPlan {
  id: string;
  title: string;
  whoWhat: string;
  feeling: string;
  accentColor: string;
  lightBg: string;
  darkBg: string;
  lightRule: string;
  colorRule: string;
  grainRule: string;
  clipPath: string;
  clipUrl: string;
  audioUrl: string;
  audioPath: string;
  duration: number;
  rawTranscript: string;
  words: WordTimestamp[];
  faceTrack?: {
    method: string;
    medianBox: { cx: number; cy: number; w: number; h: number };
    eyebrowY: number;
    chinY: number;
  } | null;
  editorNotes?: {
    fillers: Array<{ word: string; start: number; end: number }>;
    longPauses: Array<{ start: number; end: number; gap: number }>;
    possibleRetakes: Array<{ phrase: string; droppedRange: number[]; keptStart: number; reason: string }>;
    prePadSec: number;
    postPadSec: number;
    sourceDuration: number;
  } | null;
  planApproved: boolean;
  previewApproved: boolean;
  imagesDir: string;
  prompts: DirectorPromptItem[];
  phonePhotoBeats?: Array<{ beat: number; keyWord: string; filename: string; idea: string }>;
  beats: DirectorBeat[];
  validation?: {
    allPassed: boolean;
    speakerRatio: number;
    checks: DirectorValidationCheck[];
  };
}

export interface HopEffectItem {
  id: string;
  name: string;
  moment: string;
  cueExample: string;
  sourceUrl: string;
  summary: string;
  promptTemplate: string;
  captionCompatible: boolean;
  needsMatte: boolean;
  applyAction: Record<string, any>;
}

export interface TasteStyle {
  id: string;
  name: string;
  accentColor: string;
  lightBg: string;
  darkBg: string;
  feeling: string;
  captionStyle: CaptionStyleKind;
  fontFamily: string;
  fontWeight: number;
  captionSizePx: number;
  paceChangesPer10s: number;
  speakerMinRatio: number;
  lightRule: string;
  colorRule: string;
  grainLensRule: string;
  fiveRules: string[];
  beatToVisual: Record<string, string>;
  soundRules: string[];
  neverDo: string[];
  corrections: Array<{ at: string; time: string; rule: string }>;
  markdown?: string;
}

export interface QAReport {
  qaId: string;
  videoName: string;
  meta: { duration: number; width: number; height: number; hasAudio: boolean; fps: number };
  sampledFrames: number;
  intervalSec: number;
  sheetUrls: string[];
  stills: Array<{ t: number; url: string; luma: number }>;
  loudness: {
    ok: boolean;
    integratedLufs?: number;
    truePeakDb?: number;
    lra?: number;
    targetLufs?: number;
    targetPeakMax?: number;
    error?: string;
  };
  muteStory: string;
  summary: { errors: number; warnings: number; total: number; passed: boolean; leastHappyWith: string };
  issues: Array<{ t: number; severity: "error" | "warn" | "info"; category: string; message: string; fixHint: string }>;
  couldNotCheck: string[];
}

export interface StockSearchResult {
  source: "local" | "pexels" | "pixabay";
  kind: "image" | "video";
  title: string;
  url: string;
  thumb: string;
  cutoutUrl?: string | null;
  duration?: number | null;
}

export interface VideoCueAsset {
  assetId: string;
  name: string;
  url: string;
  duration?: number | null;
  useAt: number | null;
  endAt: number | null;
  asBackground: boolean;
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

export type MaskShape =
  | "rect"
  | "roundedRect"
  | "circle"
  | "ellipse"
  | "triangle"
  | "polygon"
  | "star"
  | "heart"
  | "line"
  | "pen";

export interface MaskItem {
  id: string;
  name: string;
  shape: MaskShape;
  mode: "inner" | "outer";
  combine: "add" | "subtract" | "intersect";
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  cornerRadius: number;
  feather: number;
  expansion: number;
  opacity: number;
  sides?: number;
  penPoints?: Array<[number, number]>;
  keyframes?: Record<string, Keyframe[]>;
}

export interface EffectStackItem {
  id: string;
  type: string;
  label: string;
  category: "filter" | "effect" | "transition";
  enabled: boolean;
  intensity: number; // 0..100
  duration: number;  // seconds
  params?: Record<string, number | string | boolean>;
}

export type CameraPreset =
  | "none"
  | "pushIn"
  | "pullOut"
  | "pan"
  | "orbit"
  | "handheld"
  | "shake"
  | "whipPan"
  | "dollyZoom";

export interface CameraConfig {
  enabled: boolean;
  x: number;
  y: number;
  zoom: number;
  rotation: number;
  tilt: number;
  focusDepth: number;
  focusBlur: number;
  preset: CameraPreset;
  keyframes: Record<string, Keyframe[]>;
}

export interface SpeedConfig {
  rate: number;
  reverse?: boolean;
  freezeFrame?: boolean;
  freezeAt?: number;
  rampPoints?: Array<{ t: number; rate: number }>;
}

export interface ChromaKeyConfig {
  enabled: boolean;
  color: string;
  threshold: number;
  softness: number;
}

export interface TimelineMarker {
  id: string;
  t: number;
  label: string;
  color: string;
}

export interface SavedPreset {
  id: string;
  name: string;
  kind: "animation" | "effects" | "group" | "mask";
  data: any;
}

export interface Layer {
  id: string;
  name: string;
  type: LayerType;
  slotKey?: string | null;
  slotRole?: "m_img" | "b_img" | "s_img" | null;
  start: number;
  end: number;
  visible: boolean;
  locked: boolean;
  blur: number;
  zIndex: number;
  depth?: number;
  lockToScreen?: boolean;
  parentId?: string | null;
  blendMode?: string;
  motionBlur?: number;
  isNull?: boolean;
  textAnimPreset?: string;
  transform: Transform;
  shadow: ShadowStyle;
  text?: TextProps | null;
  shape?: ShapeProps | null;
  image?: ImageProps | null;
  video?: VideoProps | null;
  arrow?: ArrowProps | null;
  masks?: MaskItem[];
  effects?: EffectStackItem[];
  speed?: SpeedConfig;
  chromaKey?: ChromaKeyConfig;
  transitionIn?: TransitionConfig | null;
  transitionOut?: TransitionConfig | null;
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

export type NewsElementKey =
  | "bg"
  | "blurryText"
  | "secondary"
  | "main"
  | "heading"
  | "subheading";

export interface NewsConfig {
  aspectKey: "16:9" | "9:16" | "1:1" | "4:5" | "21:9";
  visibility?: Partial<Record<NewsElementKey, boolean>>;
  colors: {
    paper: string;
    accent: string;
    ink: string;
  };
  bgFx: {
    paperTexture: number;      // 0..100
    dotSize: number;           // 0.5..8 px
    dotSpacing: number;        // 8..44 px
    dotOpacity: number;        // 0..100
    tornCorners: boolean;
    tornIntensity: number;     // 0..100
    inkSplatter: boolean;
    splatterIntensity: number; // 0..100
  };
  blurryFx: {
    blurAmount: number; // 0..14 px
    showSocialCards: boolean;
    showParagraph: boolean;
    showMiniSub: boolean;
    showBottomStrip: boolean;
    card1Name: string;
    card1Meta: string;
    card1Text: string;
    card2Name: string;
    card2Meta: string;
    card2Text: string;
    miniSub: string;
    miniSubHighlight: string;
    paragraph: string;
    bottomStrip: string;
  };
  images: {
    main: string;
    secondary: string;
  };
  mainImage: {
    contrast: number;
    brightness: number;
    outlineWidth: number; // 0..24 px
    dropShadow: number;   // 0..80
    kenBurns: boolean;
    cropZoom: number;     // 1..2.5
    panX: number;         // -0.5..0.5
    panY: number;         // -0.5..0.5
  };
  secondaryImage: {
    tintIntensity: number; // 0..100
    outlineColorMode: "white" | "ink" | "none";
    outlineWidth: number;  // 0..12
    cropZoom: number;
    panX: number;
    panY: number;
  };
  text: {
    heading: string;
    headingFont: string;
    bodyFont: string;
    headingSize: number;
    letterSpacing: number;
    barPadX: number;
    barPadY: number;
    barOffsetRand: number;
    barRotRand: number;
    subheading: string;
    subheadingHighlight: string;
    subheadingSize: number;
    showSubheading: boolean;
  };
  animation: {
    fadeDur: number;
    slideDur: number;
    slideDist: number;
    stagger: number;
    stageDelay: number;
    totalDuration: number;
    holdAtEnd: number;
    easing: "easeOutCubic" | "easeInOut" | "easeOutExpo" | "spring";
    exitReverse: boolean;
    loop: boolean;
  };
  layout: {
    main: PosterBox;
    secondary: PosterBox;
    heading: { x: number; y: number };
    subheading: { x: number; y: number };
  };
}

export type CinemaElementKey =
  | "bg"
  | "banner"
  | "title"
  | "subjectA"
  | "subjectB"
  | "filmFx";

export interface CinemaConfig {
  aspectKey: "16:9" | "9:16" | "1:1" | "4:5" | "21:9";
  visibility?: Partial<Record<CinemaElementKey, boolean>>;
  colors: {
    base: string;
    banner: string;
    text: string;
  };
  tintHarmony: number; // 0..100
  background: {
    url: string;
    opacity: number; // 0..100
    blendMode: "normal" | "multiply" | "soft-light" | "overlay" | "screen";
    desaturate: number; // 0..100
    brightness: number;
    contrast: number;
    blur: number; // 0..20
    cropZoom: number;
    panX: number;
    panY: number;
    kenBurns: boolean;
    mistOpacity: number; // 0..100
    mistHeight: number;  // 10..100
    vignetteOpacity: number; // 0..100
    vignetteHeight: number;  // 10..70
    vignetteSoftness: number; // 10..100
  };
  banner: {
    width: number;  // 0.3..1.05
    height: number; // 0.14..0.65
    posY: number;   // 0.1..0.85
    cornerRadius: number;
    opacity: number; // 0..100
    grungeIntensity: number; // 0..100
    innerVignette: number;   // 0..100
    roughEdge: boolean;
    inFront: boolean;
  };
  text: {
    heading: string;
    fontFamily: string;
    fontSize: number;
    lineHeight: number;
    letterSpacing: number;
    align: "left" | "center" | "right";
    vAlign: "top" | "middle" | "bottom";
    distress: number; // 0..100
    shadow: number;   // 0..60
    colorOverride: string;
    showTagline: boolean;
    tagline: string;
    showCredit: boolean;
    credit: string;
    showYear: boolean;
    year: string;
  };
  subjects: {
    urlA: string;
    urlB: string;
    saturation: number; // 0..100
    contrast: number;
    brightness: number;
    warmth: number; // -50..50
    tintStrength: number; // 0..100
    bottomFeather: number; // 0..100
    sepShadow: number; // 0..100
    flipA: boolean;
    flipB: boolean;
    cropZoomA: number;
    panXA: number;
    panYA: number;
    cropZoomB: number;
    panXB: number;
    panYB: number;
    swapOrder: boolean;
    swapPositions: boolean;
  };
  filmFx: {
    grainOn: boolean;
    grain: number;
    dustOn: boolean;
    dust: number;
    scratchesOn: boolean;
    scratches: number;
    vignetteOn: boolean;
    vignette: number;
    flickerOn: boolean;
    flicker: number;
  };
  animation: {
    bgFadeDur: number;
    bannerDelay: number;
    bannerStyle: "wipeLeft" | "wipeCenter" | "slideLeft" | "fade";
    bannerDur: number;
    titleOffset: number;
    titleStyle: "maskSlideUp" | "fadeTrack" | "slideLeft" | "wipeH";
    titleDur: number;
    titleStagger: number;
    subjOffset: number;
    subjDur: number;
    subjStagger: number;
    subjSlideDist: number;
    holdDur: number;
    parallax: boolean;
    easing: "easeOutCubic" | "easeOutExpo" | "easeInOut" | "spring";
    exitOn: boolean;
    exitDur: number;
    loop: boolean;
    manualDuration: number; // 0 = auto
  };
  layout: {
    subjectA: PosterBox;
    subjectB: PosterBox;
    title: { x: number; y: number };
  };
}

export interface Segment {
  id: string;
  templateId: string;
  templateName: string;
  start: number;
  end: number;
  text: string;
  words?: WordTimestamp[];
  slots: Record<string, string>;
  layers: Layer[];
  transitionIn?: TransitionConfig | null;
  transitionOut?: TransitionConfig | null;
  camera?: CameraConfig | null;
  effects?: EffectStackItem[];
  masks?: MaskItem[];
  markers?: TimelineMarker[];
  groups?: Array<{ id: string; name: string; memberIds: string[] }>;
  premiumKeyframes?: Record<string, Record<string, Keyframe[]>>;
  premiumTimingOverrides?: Record<string, { start: number; end: number }>;
  premiumHiddenElements?: Record<string, boolean>;
  posterConfig?: PosterConfig | null;
  newsConfig?: NewsConfig | null;
  cinemaConfig?: CinemaConfig | null;
  scarletConfig?: ScarletConfig | null;
  prismConfig?: PrismConfig | null;
  newsReportConfig?: NewsReportConfig | null;
  monoKitConfig?: MonoKitConfig | null;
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
  captions?: CaptionConfig | null;
  markers?: TimelineMarker[];
  beatMarkers?: number[];
  presets?: SavedPreset[];
  cameraView?: boolean;
  snapping?: boolean;
  palette: Palette;
  segments: Segment[];
}

export interface TemplateReference {
  videoUrl: string;
  label: string;
  start: number;
  end: number;
}

export type MonoKitAspectKey = "16:9" | "9:16" | "1:1" | "4:5";

export type MonoKitElementKind = "image" | "text" | "bullets" | "ribbon" | "shape" | "icon" | "path" | "dot";

export interface MonoKitElementAnim {
  delay: number;        // s
  dur: number;          // s
  fromOpacity: number;  // 0..1
  fromBlur: number;     // px
  fromScale: number;    // 0.2..2.5
  fromOffsetX: number;  // fraction of W
  fromOffsetY: number;  // fraction of H
  fromRotate: number;   // deg
  sweepIn?: boolean;
  floatAmp?: number;    // px
  spinSpeed?: number;   // deg/s continuous
  driftAmp?: number;    // px continuous
  stagger?: number;     // s per bullet/line/word
  overshoot?: number;   // e.g. 1.12 bounce peak for dots
  reveal?: "line" | "word";
  wordStartOpacity?: number; // 0..100
  subDelay?: number;    // s after main delay for line2
  subDur?: number;      // s duration for line2
}

export interface MonoKitElementLayout {
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  rotation?: number;
  layoutMode?: string;
  points?: Array<[number, number]>;
}

export interface MonoKitImageProps {
  url: string;
  slotTag?: string;     // "M-IMG" | "S-IMG" | "ICON" etc.
  opacity: number;      // 0..100
  grayscale: number;    // 0..100
  contrast: number;     // 0.5..2.0
  brightness: number;   // 0.5..1.5
  shadowOpacity: number;// 0..100
  feather: number;      // 0..100
  blur: number;         // 0..24 px
  blendMode: "normal" | "multiply" | "screen" | "soft-light" | "overlay";
  cropZoom: number;
  panX: number;
  panY: number;
  tintKey?: "iconTint" | "accent" | "none";
  tintStrength?: number;// 0..100
  cuttable?: boolean;
}

export interface MonoKitTextProps {
  line1: string;
  line2: string;
  fontFamily: string;
  line1Size: number;    // multiplier
  line2Size: number;    // multiplier
  line1Weight: number;
  line2Weight: number;
  letterSpacing: number;// em
  lineGap: number;      // multiplier
  opacity: number;      // 0..100 block opacity
  line1Opacity: number; // 0..100
  line2Opacity: number; // 0..100
  align: "left" | "center" | "right";
  colorKey: "text" | "accent" | "grid";
  colorOverride?: string;
}

export interface MonoKitBulletsProps {
  items: string;        // newline-separated
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  letterSpacing: number;
  lineGap: number;
  opacity: number;      // 0..100
  align: "left" | "center";
  markerStyle: "sparkle" | "dot" | "dash" | "diamond" | "arrow";
  colorKey: "text" | "accent";
  markerColorOverride?: string;
}

export interface MonoKitRibbonProps {
  opacity: number;      // 0..100
  thickness: number;    // px at 1080p
  curve: number;        // -0.5..0.5
  colorKey: "ribbon" | "accent" | "grid" | "text";
}

export interface MonoKitShapeProps {
  shapeKind: "rect" | "circle" | "pill" | "line" | "ring";
  fillKey: "ribbon" | "accent" | "grid" | "bg" | "text" | "none";
  strokeKey: "grid" | "accent" | "text" | "none";
  strokeWidth: number;
  cornerRadius: number;
  opacity: number;
}

export interface MonoKitPathProps {
  layoutMode?: "horizontalSnake" | "verticalSnake" | "horizontalLine" | "verticalLine" | "arc" | "zigzag" | string;
  points: Array<[number, number]>;
  strokeWidth: number;      // fraction of canvas width (e.g. 0.0035)
  cornerRadius: number;     // 0..1
  colorKey: "text" | "accent" | "ribbon" | "grid";
  opacity: number;          // 0..100
  shadowOpacity?: number;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  drawOn?: boolean;
  startCap?: { start: number; dur: number };
  segments?: Array<{ from: number; to: number; start: number; dur: number }>;
}

export type MonoKitDotStyle = "solid" | "ring" | "glow" | "diamond" | "numbered";

export interface MonoKitDotProps {
  colorKey: "accent" | "text" | "ribbon" | "grid";
  opacity: number;          // 0..100
  style?: MonoKitDotStyle;  // user-selectable dot appearance
  shadowOpacity?: number;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  label?: string;
  imageSlot?: string | null;
}

export interface MonoKitElement {
  id: string;
  label: string;
  kind: MonoKitElementKind;
  stopIndex?: number;
  visible: boolean;
  selectable: boolean;
  zIndex: number;
  ignoreExit?: boolean;
  layout: MonoKitElementLayout;
  anim: MonoKitElementAnim;
  image?: MonoKitImageProps;
  text?: MonoKitTextProps;
  bullets?: MonoKitBulletsProps;
  ribbon?: MonoKitRibbonProps;
  shape?: MonoKitShapeProps;
  path?: MonoKitPathProps;
  dot?: MonoKitDotProps;
}

export type ScarletAspectKey = "9:16" | "16:9" | "1:1" | "4:5" | "21:9";

export type ScarletElementKey = "bg" | "image" | "mainHeading" | "subHeading" | "mask";

export interface ScarletConfig {
  aspectKey: ScarletAspectKey;
  lockAspect?: boolean;
  visibility?: Partial<Record<ScarletElementKey, boolean>>;
  colors: {
    main: string;
    sub: string;
    bg: string;
  };
  background: {
    glowOpacity: number;       // 0..80 (default 18)
    gradAngle: number;         // 0..360 deg
    gradPosX: number;          // 0..100 %
    gradPosY: number;          // 0..100 %
    gradSpread: number;        // 20..160 %
    vertLinesOpacity: number;  // 0..100 %
    grainOpacity: number;      // 0..100 %
  };
  image: {
    url: string;
    cropZoom: number;          // 1..2.5
    panX: number;              // -0.5..0.5
    panY: number;              // -0.5..0.5
    shadow: number;            // 0..100 %
    brightness: number;        // 0.3..1.8
    contrast: number;          // 0.5..2.0
    vignette: number;          // 0..100 %
    driftOn: boolean;
    zoomAmount: number;        // 0..25 %
    driftAmount: number;       // 0..15 %
  };
  subHeading: {
    text: string;
    fontFamily: string;
    fontSize: number;          // multiplier
    fontWeight: number;        // 300..800
    letterSpacing: number;     // em
    lineHeight: number;        // multiplier
    opacity: number;           // 0..100
    glow: number;              // 0..60
    align: "left" | "center" | "right";
  };
  mainHeading: {
    text: string;
    fontFamily: string;
    fontSize: number;          // multiplier
    fontWeight: number;        // 400..900
    letterSpacing: number;     // em
    lineHeight: number;        // multiplier
    opacity: number;           // 0..100
    glow: number;              // 0..60
    align: "left" | "center" | "right";
    behindSubject: boolean;    // default true
  };
  mask: {
    on: boolean;
    heightPct: number;         // 0..30 % per bar (top and bottom always equal)
  };
  animation: {
    bgFadeDur: number;         // default 0.60
    stageDelay: number;        // default 0.12
    subWordDur: number;        // default 0.38
    subStagger: number;        // default 0.15
    mainLetterDur: number;     // default 0.32
    mainStagger: number;       // default 0.045
    maskInDur: number;         // default 0.40
    holdDur: number;           // default 0.85
    exitDur: number;           // default 0.60
    slideDist: number;         // 0.5..1.6 (fraction of W)
    exitReverse: boolean;      // false = slide left, true = slide right
    easing: "easeOutCubic" | "easeInOut" | "easeOutExpo" | "spring";
    loop: boolean;
    manualDuration: number;    // 0 = auto
  };
  layout: {
    image: PosterBox;
    subHeading: { x: number; y: number; scale: number };
    mainHeading: { x: number; y: number; scale: number };
  };
}

export type PrismAspectKey = "9:16" | "16:9" | "1:1" | "4:5" | "21:9";

export type PrismElementKey = "bg" | "bImg" | "lines" | "rects" | "reflection" | "mImg" | "sImg" | "heading" | "subHeading";

export interface PrismRectConfig {
  id: string;
  x: number;          // 0..1 center X
  w: number;          // 0.03..0.6 fraction of W
  h: number;          // 0.15..1.0 fraction of H
  opacity: number;    // 0..100
  shade: "darker" | "same" | "lighter";
}

export interface PrismSlotImg {
  url: string;        // "" = plain placeholder box with icon + label
  cropZoom: number;
  panX: number;
  panY: number;
  brightness: number;
  contrast: number;
  shadow: number;     // 0..100
  vignette: number;   // 0..100
}

export interface PrismConfig {
  aspectKey: PrismAspectKey;
  lockAspect?: boolean;
  visibility?: Partial<Record<PrismElementKey, boolean>>;
  colors: {
    main: string;     // default #DC1424
    second: string;   // default #FFFFFF
  };
  background: {
    angle: number;      // 0..360 deg
    darkness: number;   // 0..100 (controls dark stop)
    brightness: number; // 0..100 (controls bright stop)
    spread: number;     // 20..160
  };
  bImg: PrismSlotImg & {
    on: boolean;
    opacity: number;    // 0..100
    x: number;
    y: number;
    scale: number;
    entrance: "fade" | "zoomOut" | "slideUp";
  };
  sImg: PrismSlotImg & {
    on: boolean;        // hidden by default
    opacity: number;
    x: number;
    y: number;
    w: number;
    h: number;
    scale: number;
    entrance: "fade" | "rise" | "slideRight" | "zoomIn";
  };
  lines: {
    on: boolean;
    count: number;      // 0..24
    angle: number;      // -85..85 deg
    thickness: number;  // 0.5..6 px
    opacity: number;    // 0..100
    circleOn: boolean;
    circleSize: number; // 0.15..1.2
    circleX: number;    // 0..1
    circleY: number;    // 0..1
    driftOn: boolean;
  };
  rects: {
    on: boolean;
    items: PrismRectConfig[];
    slideDir: "top" | "bottom" | "left" | "right";
    slideDist: number;  // 0.3..1.4
  };
  mImg: PrismSlotImg & {
    filterOn: boolean;
    filterIntensity: number; // 0..100
    filterMode: "duotone" | "hueShift";
    driftOn: boolean;
    zoomAmount: number; // 0..20 %
    driftAmount: number;// 0..10 %
  };
  reflection: {
    on: boolean;
    opacity: number;    // 0..100
    blur: number;       // 0..24 px
    fadeLength: number; // 10..100 %
    gap: number;        // -20..40 px
    squash: number;     // 0.25..1.0
  };
  heading: {
    text: string;       // 2-line default "RED\nCAR"
    fontFamily: string;
    fontSize: number;
    fontWeight: number;
    letterSpacing: number;
    lineHeight: number;
    opacity: number;
    glow: number;
    align: "left" | "center" | "right";
    revealStyle: "fade" | "fadeRise" | "fadeBlur";
  };
  subHeading: {
    on: boolean;        // hidden by default
    text: string;
    color: string;
    fontFamily: string;
    fontSize: number;
    fontWeight: number;
    letterSpacing: number;
    lineHeight: number;
    opacity: number;
    glow: number;
    align: "left" | "center" | "right";
  };
  animation: {
    bgFadeDur: number;      // default 0.40
    stageDelay: number;     // default 0.05
    rectSlideDur: number;   // default 0.70
    rectStagger: number;    // default 0.12
    imgInDur: number;       // default 0.60
    letterDur: number;      // default 0.20
    letterStagger: number;  // default 0.08
    lineDelay: number;      // default 0.12
    holdDur: number;        // default 0.47
    exitDur: number;        // default 0.60
    exitStyle: "fade" | "slideLeft" | "slideLeftMask";
    exitReverse: boolean;
    easing: "easeOutCubic" | "easeInOut" | "easeOutExpo" | "spring";
    loop: boolean;
    manualDuration: number; // 0 = auto
  };
  layout: {
    mImg: PosterBox;
    heading: { x: number; y: number; scale: number };
    subHeading: { x: number; y: number; scale: number };
  };
}

export type NewsReportAspectKey = "16:9" | "9:16" | "1:1" | "4:5" | "21:9";

export type NewsReportElementKey =
  | "bg"
  | "bImg"
  | "blurryText"
  | "sImg"
  | "mImg"
  | "heading"
  | "subheading"
  | "annotations";

export type NewsReportStrokeStage = "bg" | "mImg" | "sImg" | "heading" | "annotations" | "blurry";

export type NewsReportAnnotationKind = "circle" | "underline" | "arrow" | "bracket" | "star";

export interface NewsReportAnnotation {
  id: string;
  on: boolean;
  kind: NewsReportAnnotationKind;
  targetWord: string; // empty = auto/heading fallback
  colorKey: "accent" | "ink";
  strokeWidth: number; // px at 1080p
  dur: number;         // draw-on duration (s)
}

export interface NewsReportImgSlot {
  url: string; // "" = plain icon+label placeholder
  cropZoom: number;
  panX: number;
  panY: number;
  brightness: number;
  contrast: number;
}

export interface NewsReportExtras {
  maskBarsOn: boolean;
  maskHeightPct: number;
  verticalRectsOn: boolean;
  reflectionOn: boolean;
  bgLinesOn: boolean;
  scratchesOn: boolean;
  glassBoxOn: boolean;
  dashedRingOn: boolean;
  imageZoomKfOn: boolean;
  cameraStopsPathOn: boolean;
}

export interface NewsReportCollageProps {
  cadenceFps: number;      // 6..24 (default 12)
  posJitter: number;       // 0..16 px
  rotJitter: number;       // 0..10 deg
  shadowOffset: number;    // 0..28 px
  shadowBlur: number;      // 0..36 px
  shadowDarkness: number;  // 0..100 %
  tapeOn: boolean;
  tapeCount: number;       // 1..6
  tapeColor: string;       // default #EDE3C6
  tapeSize: number;        // 0.5..2.0
  tapeRot: number;         // -45..45 deg
  tapeOpacity: number;     // 10..100 %
  cutEdge: number;         // 0..100 (0=straight, 100=scissor zigzag)
  ransomOn: boolean;
  wiggleAmount: number;    // 0..100 %
  wiggleFps: number;       // 4..24 (default 8)
  peelExit: boolean;       // true = peel off in reverse order
}

export interface NewsReportBreakingProps {
  tickerOn: boolean;
  tickerSpeed: number;        // px/s at 1080p (default 180)
  tickerDir: "left" | "right";
  tickerSeparator: string;    // e.g. "  •  "
  tickerFontSize: number;     // multiplier (default 1.0)
  tickerHeadlines: string;    // newline-separated
  tickerPauseAtEnd: boolean;
  liveOn: boolean;
  liveText: string;           // default "LIVE"
  livePos: "tl" | "tr" | "bl" | "br";
  liveBlinkRate: number;      // Hz (default 1.6)
  liveColorKey: "accent" | "ink";
  timerOn: boolean;
  timerFormat: "clock" | "countUp" | "countdown";
  timerStartSec: number;      // start value in seconds
  shakeIntensity: number;     // 0..24 px
  shakeDecay: number;         // 0.08..0.6 s
  shakeOnFlash: boolean;
  shakeOnBars: boolean;
  flashOpacity: number;       // 0..100 %
  flashDur: number;           // 0.05..0.5 s
  whipBlur: number;           // 0..32 px
  whipDir: "left" | "right";
  beatMarkers: number[];      // timeline marker timestamps in seconds
}

export interface NewsReportDollyProps {
  parallaxStrength: number; // 0..100 %
  startScale: number;       // 0.85..1.15 (default 0.94)
  endScale: number;         // 1.0..1.55 (default 1.16)
  swayAmp: number;          // 0..40 px
  swaySpeed: number;        // 0.2..2.5
  orbitOn: boolean;
  focalPlane: number;       // 0..1 (manual focus plane when pull off)
  dofBlur: number;          // 0..18 px
  focusPullOn: boolean;     // auto pull m_img -> heading -> subheading
  bokehOn: boolean;
  sweepOn: boolean;
  sweepAngle: number;       // -60..60 deg
  sweepWidth: number;       // 10..60 %
  sweepOpacity: number;     // 0..80 %
  shadowLength: number;     // 0..40 px
  shadowSoftness: number;   // 0..40 px
  tiltAmount: number;       // -12..12 deg
  depths: {
    bg: number;             // 0..1
    blurry: number;
    sImg: number;
    mImg: number;
    heading: number;
    subheading: number;
  };
}

export interface NewsReportInvestigateProps {
  cps: number;                  // typewriter chars/sec (default 22)
  cursorStyle: "block" | "bar" | "underscore" | "none";
  cursorBlink: number;          // Hz (default 2.2)
  keyJitter: number;            // 0..8 px
  redactOn: boolean;
  redactColor: string;          // default #161616
  redactStyle: "solid" | "scribble" | "pixelate";
  redactDir: "right" | "left" | "up" | "down";
  redactStagger: number;        // s
  redactReturnExit: boolean;
  lensOn: boolean;
  lensSize: number;             // radius px at 1080p (default 118)
  lensRimWidth: number;         // 2..18 px
  lensRimColor: string;
  lensZoom: number;             // 1.0..1.8
  lensGlare: number;            // 0..100 %
  lensStartX: number;           // 0..1
  lensStartY: number;           // 0..1
  lensEndX: number;             // 0..1
  lensEndY: number;             // 0..1
  lensSpeed: number;            // multiplier (default 1.0)
  stampOn: boolean;
  stampText: string;            // default "CLASSIFIED"
  stampRot: number;             // -35..35 deg
  stampColorKey: "accent" | "ink";
  stampScale: number;           // 0.6..1.8
  stampOpacity: number;         // 10..100 %
  stampShake: number;           // 0..18 px
  clipsOn: boolean;             // paperclip & tape accents on cards
}

export interface NewsReportHalftoneProps {
  panelCount: number;         // 2..5 (default 3)
  panelDir: "alternating" | "top" | "bottom" | "left" | "right";
  panelStagger: number;       // 0..0.4 s
  panelGap: number;           // 0..24 px
  panelDividers: boolean;
  dotGridSize: number;        // 10..44 px (default 18)
  dotAngle: number;           // 0..90 deg (default 30)
  dotShape: "round" | "square" | "line";
  revealDir: "radial" | "diagonal" | "leftToRight";
  softness: number;           // 0..100 %
  misregOn: boolean;          // CMYK print misregistration settling to 0
  misregOffset: number;       // 0..22 px
  inkBleed: number;           // 0..100 %
  peelOn: boolean;            // page-peel corner fold exit
  peelCorner: "br" | "bl" | "tr" | "tl";
  peelRadius: number;         // 0.1..0.8
  peelBackShade: number;      // 0..100 %
}

export interface NewsReportConfig {
  badge: string;
  collection: string;
  variant: "marker" | "collage" | "breaking" | "dolly" | "investigate" | "halftone" | string;
  collage?: NewsReportCollageProps;
  breaking?: NewsReportBreakingProps;
  dolly?: NewsReportDollyProps;
  investigate?: NewsReportInvestigateProps;
  halftone?: NewsReportHalftoneProps;
  aspectKey: NewsReportAspectKey;
  lockAspect?: boolean;
  visibility?: Partial<Record<NewsReportElementKey, boolean>>;
  colors: {
    paper: string;
    accent: string;
    ink: string;
  };
  bgFx: {
    paperTexture: number;      // 0..100
    dotSize: number;           // 0.5..8 px
    dotSpacing: number;        // 10..44 px
    dotOpacity: number;        // 0..100
    tornCorners: boolean;
    tornIntensity: number;     // 0..100
    inkSplatter: boolean;
    splatterIntensity: number; // 0..100
  };
  bImg: NewsReportImgSlot & {
    on: boolean;
    opacity: number; // 0..100
  };
  sImg: NewsReportImgSlot & {
    on: boolean;
    tintIntensity: number; // 0..100
    outlineWidth: number;  // 0..12
  };
  mImg: NewsReportImgSlot & {
    grayscale: number;     // 0..100
    outlineWidth: number;  // 0..24
    dropShadow: number;    // 0..80
    slowZoom: boolean;
  };
  blurryFx: {
    blurAmount: number;
    showSocialCards: boolean;
    showParagraph: boolean;
    showMiniSub: boolean;
    showBottomStrip: boolean;
    card1Name: string;
    card1Meta: string;
    card1Text: string;
    card2Name: string;
    card2Meta: string;
    card2Text: string;
    miniSub: string;
    miniSubHighlight: string;
    paragraph: string;
    bottomStrip: string;
  };
  heading: {
    text: string;
    fontFamily: string;
    fontSize: number;
    fontWeight: number;
    letterSpacing: number;
    lineHeight: number;
    opacity: number;
    glow: number;
    align: "left" | "center" | "right";
    barPadX: number;
    barPadY: number;
    barOffsetRand: number;
    barRotRand: number;
  };
  subheading: {
    on: boolean;
    text: string;
    highlightWords: string; // comma-separated
    fontFamily: string;
    bodyFont: string;
    fontSize: number;
    fontWeight: number;
    letterSpacing: number;
    lineHeight: number;
    opacity: number;
    glow: number;
    align: "left" | "center" | "right";
  };
  marker: {
    roughness: number;     // 0..100
    wobble: number;        // 0..100
    feather: number;       // 0..100
    inkTexture: number;    // 0..100
    opacity: number;       // 20..100
    overlapDarken: number; // 0..100
    penCursorOn: boolean;
  };
  annotations: NewsReportAnnotation[];
  boil: {
    on: boolean;
    fps: number;    // 4..24 (default 12)
    amount: number; // 0..100
  };
  strokeOrder: NewsReportStrokeStage[];
  animation: {
    fadeDur: number;
    slideDur: number;
    slideDist: number;
    stagger: number;
    stageDelay: number;
    totalDuration: number;
    holdAtEnd: number;
    easing: "easeOutCubic" | "easeInOut" | "easeOutExpo" | "spring";
    loop: boolean;
    exitStyle: "fade" | "slideLeft" | "slideLeftMask";
    exitReverse: boolean;
    exitDur: number;
  };
  extras: NewsReportExtras;
  layout: {
    mImg: PosterBox;
    sImg: PosterBox;
    heading: { x: number; y: number; scale: number };
    subheading: { x: number; y: number; scale: number };
  };
}

export interface MonoKitPresetOverride {
  gridWidth?: number;
  gridHeight?: number;
  elements: Record<string, Partial<MonoKitElementLayout>>;
}

export interface MonoKitConfig {
  badge: string;
  aspectKey: MonoKitAspectKey;
  singleColorMode?: boolean;
  colors: {
    bg: string;
    grid: string;
    text: string;
    ribbon: string;
    iconTint: string;
    accent: string;
  };
  background: {
    vignetteOpacity: number;
    gradOn?: boolean;
    gradOpacity?: number;
    gradStyle?: "radial" | "bottom" | "topLeft" | "diagonal";
    gradColorKey?: "accent" | "ribbon" | "grid";
    gridOn: boolean;
    gridOpacity: number;
    gridLineWidth: number;
    gridCols: number;
    gridRows: number;
    gridWidth: number;
    gridHeight: number;
    gridFadeOnExit: boolean;
    textureOn?: boolean;
    textureOpacity?: number;
    textureScale?: number;
    bgImgUrl: string;
    bgImgOn: boolean;
    bgImgOpacity: number;
    bgImgGrayscale: number;
    bgImgBlur: number;
  };
  timing: {
    holdDur: number;
    easing: "easeOutCubic" | "easeInOut" | "easeInOutCubic" | "easeOutExpo" | "spring";
    loop: boolean;
    manualDuration: number;
    exit: {
      on: boolean;
      dur: number;
      mode: "fade" | "fadeOut" | "blurOut" | "rotateFade" | "slideDown" | "slideLeft" | "zoomInFade" | "glitchFade";
      rotateDeg: number;
      blur: number;
      affectsGrid: boolean;
      affectsIcons: boolean;
    };
  };
  stops?: {
    count: number;
    textGroups: number;
    assignments: Record<string, number>;
  };
  camera?: {
    followPath: boolean;
    overviewZoom: number;
    closeupZoom: number;
    travelDur: number;
    easing: "easeOutCubic" | "easeInOut" | "easeInOutCubic" | "easeOutExpo" | "spring";
    keyframes: Array<{ t: number; focus: string; zoom: number }>;
  };
  maskBars?: {
    on: boolean;
    mode: "open" | "close";
    startHeight: number;
    dur: number;
  };
  presets: Partial<Record<MonoKitAspectKey, MonoKitPresetOverride>>;
  elements: MonoKitElement[];
}

export interface TemplateRequiredSlots {
  textCount: number;
  imageCount: number;
  needsCutout: boolean;
  supportsVideo: boolean;
  hasArrow: boolean;
  engine: string;
}

export interface TemplateDef {
  id: string;
  name: string;
  description?: string;
  category?: string;
  collection?: string;
  pack?: string;
  role?: string;
  requiredSlots?: TemplateRequiredSlots;
  isCustom?: boolean;
  isPremium?: boolean;
  reference?: TemplateReference;
  posterConfig?: PosterConfig | null;
  newsConfig?: NewsConfig | null;
  cinemaConfig?: CinemaConfig | null;
  scarletConfig?: ScarletConfig | null;
  prismConfig?: PrismConfig | null;
  newsReportConfig?: NewsReportConfig | null;
  monoKitConfig?: MonoKitConfig | null;
  layers: Layer[];
  _file?: string;
}

export interface LibraryVideoItem {
  name: string;
  filename?: string;
  folder: string;
  url: string;
  duration: number;
  width: number;
  height: number;
  tags?: string[];
  platform?: string;
  trimmed?: boolean;
}

export interface LibraryAudioItem {
  name: string;
  filename: string;
  folder?: string;
  url: string;
  duration: number;
  tags?: string[];
  platform?: string;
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
