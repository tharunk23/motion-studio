import { create } from "zustand";
import { STARTER_TEMPLATES } from "../data/starterTemplates";
import { computeCinemaTimeline, getCinemaPresetDefaults } from "../engine/cinemaDefaults";
import { applyMonoKitPreset, computeMonoKitTimeline, detectMonoKitAspectKey } from "../engine/monoKitDefaults";
import { computeScarletTimeline, detectScarletAspectKey, getScarletAspectDimensions, getScarletLayoutForKey } from "../engine/scarletDefaults";
import { computePrismTimeline, detectPrismAspectKey, getPrismAspectDimensions, getPrismLayoutForKey, getPrismRectsForKey } from "../engine/prismDefaults";
import { computeNewsReportTimeline, detectNewsReportAspectKey, getNewsReportAspectDimensions, getNewsReportLayoutForKey } from "../engine/newsReportDefaults";
import { FILTER_PRESETS } from "../engine/effects";
import { findLayerById } from "../engine/evaluator";
import { getNewsLayoutForKey } from "../engine/newsDefaults";
import { detectPosterAspectKey, getPosterLayoutForKey } from "../engine/posterDefaults";
import { autoAdaptSegmentToAspect } from "../engine/responsive";
import { buildLocalDraftSegments, instantiateTemplate } from "../engine/templateEngine";
import { buildCameraPresetKeyframes, createDefaultCamera } from "../engine/camera";
import { createDefaultMask } from "../engine/masks";
import { STARTER_SAVED_PRESETS } from "../engine/presets";
import type {
  AspectConfig, AudioClip, CameraConfig, CameraPreset, CaptionConfig, CinemaConfig, CinemaElementKey, CustomFontAsset, EasingValue, EffectStackItem, Keyframe, Layer, MaskItem, MaskShape, MonoKitAspectKey, MonoKitConfig, NewsConfig, NewsElementKey, NewsReportAspectKey, NewsReportConfig, NewsReportElementKey, Palette, PosterConfig, PosterElementKey, PrismAspectKey, PrismConfig, PrismElementKey, Project, SavedPreset, ScarletAspectKey, ScarletConfig, ScarletElementKey, Segment, ShapeKind, TemplateDef, TimelineMarker, Transform, TransitionConfig, UploadedImageAsset,
} from "../types/scene";

const DEFAULT_PALETTE: Palette = {
  bgCenter: "#F3F3F3",
  bgEdge: "#C9C9C9",
  accent: "#FFE100",
  ink: "#111111",
  muted: "#7A7A7A",
};

const initialDraft = buildLocalDraftSegments(
  "Editing is like storytelling. Every cut is a decision. Every frame tells a story. Editing is more than a skill. It's a feeling. edit by Studio Cut",
  STARTER_TEMPLATES,
  DEFAULT_PALETTE,
  []
);

const INITIAL_PROJECT: Project = {
  id: "proj_starter",
  title: "Kinetic Editorial Starter",
  aspect: { label: "9:16 Vertical", width: 1080, height: 1920 },
  duration: initialDraft.duration,
  fps: 30,
  audioUrl: null,
  audioName: null,
  palette: DEFAULT_PALETTE,
  segments: initialDraft.segments,
};

function updateLayerRecursive(layers: Layer[], targetId: string, fn: (l: Layer) => Layer): Layer[] {
  return layers.map((l) => {
    if (l.id === targetId) return fn(l);
    if (l.children?.length) {
      return { ...l, children: updateLayerRecursive(l.children, targetId, fn) };
    }
    return l;
  });
}

function removeLayerRecursive(layers: Layer[], idsToRemove: Set<string>): { remaining: Layer[]; extracted: Layer[] } {
  const remaining: Layer[] = [];
  const extracted: Layer[] = [];
  for (const l of layers) {
    if (idsToRemove.has(l.id)) {
      extracted.push(l);
    } else {
      if (l.children?.length) {
        const res = removeLayerRecursive(l.children, idsToRemove);
        extracted.push(...res.extracted);
        remaining.push({ ...l, children: res.remaining });
      } else {
        remaining.push(l);
      }
    }
  }
  return { remaining, extracted };
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

function isFullBleedLayer(l: Layer): boolean {
  if (l.type === "shape" && l.shape) {
    return l.shape.kind === "rect" && l.shape.width >= 0.98 && l.shape.height >= 0.98 && Math.abs(l.transform.rotation) < 1;
  }
  if (l.type === "image" && l.image) {
    return l.image.fit === "cover" && l.image.width >= 0.98 && l.image.height >= 0.98 && Math.abs(l.transform.rotation) < 1;
  }
  if (l.type === "video" && l.video) {
    return Boolean(l.video.isBackground) || (l.video.fit === "cover" && l.video.width >= 0.98 && l.video.height >= 0.98 && Math.abs(l.transform.rotation) < 1);
  }
  return false;
}

function normalizeAudioClips(p: Project): AudioClip[] {
  if (p.audioClips && p.audioClips.length > 0) return p.audioClips;
  if (p.audioUrl) {
    return [{
      id: "aud_main",
      name: p.audioName || p.audioUrl.split("/").pop() || "Main Audio",
      url: p.audioUrl,
      start: 0,
      end: p.duration,
      sourceStart: 0,
      sourceEnd: p.duration,
      sourceDuration: p.duration,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    }];
  }
  return [];
}

function recalcProjectDuration(p: Project): void {
  const segMax = p.segments.reduce((m, s) => Math.max(m, s.end), 0);
  const audMax = (p.audioClips || []).reduce((m, c) => Math.max(m, c.end), 0);
  p.duration = Number(Math.max(1, segMax, audMax).toFixed(3));
}

interface EditorState {
  project: Project;
  history: Project[];
  future: Project[];
  templates: TemplateDef[];
  assets: UploadedImageAsset[];
  fonts: CustomFontAsset[];
  currentTime: number;
  seekVersion: number;
  isPlaying: boolean;
  selectedLayerIds: string[];
  selectedPremiumIds: string[];
  autoKeyframe: boolean;
  setAutoKeyframe: (enabled: boolean) => void;
  selectedPosterEl: PosterElementKey | null;
  selectedNewsEl: NewsElementKey | null;
  selectedCinemaEl: CinemaElementKey | null;
  selectedScarletEl: ScarletElementKey | null;
  selectedPrismEl: PrismElementKey | null;
  selectedNewsReportEl: NewsReportElementKey | null;
  selectedMonoKitElId: string | null;
  selectedAudioClipId: string | null;
  activeSegmentId: string | null;
  backendOnline: boolean;
  geminiConfigured: boolean;
  statusMessage: string;
  autoSave: boolean;
  saveVersion: number;
  lastSavedLabel: string;

  setBackendInfo: (online: boolean, geminiConfigured: boolean) => void;
  setStatus: (msg: string) => void;
  setAutoSave: (enabled: boolean) => void;
  setLastSavedLabel: (label: string) => void;
  setTemplates: (t: TemplateDef[]) => void;
  addTemplate: (t: TemplateDef) => void;
  removeTemplate: (id: string) => void;
  addAsset: (a: UploadedImageAsset) => void;
  updateAsset: (id: string, patch: Partial<UploadedImageAsset>) => void;
  addFont: (f: CustomFontAsset) => void;
  setFonts: (f: CustomFontAsset[]) => void;

  setProject: (p: Project, pushHistory?: boolean) => void;
  setAspect: (aspect: AspectConfig) => void;
  setPalette: (patch: Partial<Palette>) => void;
  setTitle: (title: string) => void;
  setFps: (fps: 24 | 30 | 60) => void;
  setCurrentTime: (t: number) => void;
  seekTo: (t: number) => void;
  setIsPlaying: (p: boolean) => void;
  selectSegment: (segId: string) => void;
  selectLayer: (layerId: string | null, additive?: boolean) => void;
  selectPosterEl: (key: PosterElementKey | null) => void;
  selectNewsEl: (key: NewsElementKey | null) => void;
  selectCinemaEl: (key: CinemaElementKey | null) => void;
  selectScarletEl: (key: ScarletElementKey | null) => void;
  selectPrismEl: (key: PrismElementKey | null) => void;
  selectNewsReportEl: (key: NewsReportElementKey | null) => void;
  selectMonoKitEl: (elId: string | null) => void;
  selectAudioClip: (clipId: string | null) => void;

  undo: () => void;
  redo: () => void;

  updateLayer: (segId: string, layerId: string, updater: (l: Layer) => Layer, pushUndo?: boolean) => void;
  transformSegmentAllLayers: (segId: string, opts: { scaleFactor?: number; spreadX?: number; offsetX?: number; offsetY?: number }) => void;
  adaptSegmentToAspect: (segId: string) => void;
  adaptAllSegmentsToAspect: () => void;
  deleteSelectedLayers: () => void;
  reorderLayerZ: (segId: string, layerId: string, delta: number) => void;
  reorderLayersByDrag: (segId: string, sourceLayerId: string, targetLayerId: string) => void;
  duplicateLayer: (segId: string, layerId: string) => string | null;
  alignSelectedLayers: (segId: string, mode: "left" | "centerX" | "right" | "top" | "centerY" | "bottom") => void;
  copiedStyle: Record<string, unknown> | null;
  copyLayerStyle: (segId: string, layerId: string) => void;
  pasteLayerStyle: (segId: string, layerIds: string[]) => void;

  addTextLayer: (segId: string) => void;
  addShapeLayer: (segId: string, kind: ShapeKind) => void;
  addArrowLayer: (segId: string, fromId: string, toId: string) => void;
  addImageLayerFromAsset: (segId: string, asset: UploadedImageAsset) => void;
  addVideoLayer: (segId: string, opts: { url: string; name?: string; duration?: number; isBackground?: boolean }) => string | null;
  replaceLayerWithVideo: (segId: string, layerId: string, opts: { url: string; name?: string; duration?: number }) => void;
  replaceVideoWithImage: (segId: string, layerId: string, url: string) => void;
  splitVideoLayerAt: (segId: string, layerId: string, time: number) => void;
  toggleVideoBackground: (segId: string, layerId: string) => void;
  setSegmentImage: (segId: string, asset: UploadedImageAsset, preferredLayerId?: string) => string | null;
  clearSegmentImage: (segId: string, layerId: string) => void;

  compoundSelectedLayers: (segId: string) => void;
  ungroupLayer: (segId: string, compoundId: string, applyGroupMotion?: boolean) => void;
  togglePremiumLayerSelect: (elId: string, multi?: boolean) => void;
  groupSelectedPremiumLayers: (segId: string) => void;
  ungroupPremiumGroup: (segId: string, groupId: string) => void;
  renamePremiumGroup: (segId: string, groupId: string, name: string) => void;
  addPremiumKeyframe: (segId: string, elKey: string, t: number, prop?: string, value?: number, easing?: EasingValue) => void;
  removePremiumKeyframeAt: (segId: string, elKey: string, t: number, fallbackKfs?: Record<string, Keyframe[]>) => void;
  movePremiumKeyframe: (segId: string, elKey: string, oldT: number, newT: number, fallbackKfs?: Record<string, Keyframe[]>) => void;
  updatePremiumKeyframeEasing: (segId: string, elKey: string, t: number, easing: EasingValue, fallbackKfs?: Record<string, Keyframe[]>) => void;
  setPremiumElementTiming: (segId: string, elKey: string, start: number, end: number, pushUndo?: boolean) => void;
  togglePremiumElementVisible: (segId: string, elKey: string) => void;
  updateSegmentTransitionDuration: (segId: string, which: "in" | "out", duration: number, pushUndo?: boolean) => void;
  updateLayerTrim: (segId: string, layerId: string, start: number, end: number, pushUndo?: boolean) => void;
  copiedEasing: EasingValue | null;
  copiedKeyframes: Record<string, Keyframe[]> | null;
  selectedMaskId: string | null;
  selectMask: (maskId: string | null) => void;
  copyEasing: (e: EasingValue) => void;
  copyKeyframesFromLayer: (segId: string, layerId: string) => void;
  pasteKeyframesToLayer: (segId: string, layerId: string) => void;
  rippleDeleteLayerSection: (segId: string, layerId: string, cutTime: number) => void;
  splitLayerClipAt: (segId: string, layerId: string, time: number) => void;
  addNullLayer: (segId: string) => string | null;
  addLayerMask: (segId: string, layerId: string, shape: MaskShape) => string | null;
  updateLayerMask: (segId: string, layerId: string, maskId: string, patch: Partial<MaskItem>, pushUndo?: boolean) => void;
  removeLayerMask: (segId: string, layerId: string, maskId: string) => void;
  addLayerEffect: (segId: string, layerId: string, fx: Omit<EffectStackItem, "id">) => void;
  updateLayerEffect: (segId: string, layerId: string, fxId: string, patch: Partial<EffectStackItem>) => void;
  removeLayerEffect: (segId: string, layerId: string, fxId: string) => void;
  reorderLayerEffect: (segId: string, layerId: string, fxId: string, dir: -1 | 1) => void;
  addSceneEffect: (segId: string, fx: Omit<EffectStackItem, "id">) => void;
  updateSceneEffect: (segId: string, fxId: string, patch: Partial<EffectStackItem>) => void;
  removeSceneEffect: (segId: string, fxId: string) => void;
  reorderSceneEffect: (segId: string, fxId: string, dir: -1 | 1) => void;
  addSceneMask: (segId: string, shape: MaskShape) => string | null;
  updateSceneMask: (segId: string, maskId: string, patch: Partial<MaskItem>, pushUndo?: boolean) => void;
  removeSceneMask: (segId: string, maskId: string) => void;
  updateSegmentCamera: (segId: string, patch: Partial<CameraConfig>, pushUndo?: boolean) => void;
  applyCameraPreset: (segId: string, preset: CameraPreset) => void;
  toggleCameraView: () => void;
  addTimelineMarker: (label?: string, color?: string) => void;
  removeTimelineMarker: (markerId: string) => void;
  setSnapping: (enabled: boolean) => void;
  savePreset: (name: string, kind: SavedPreset["kind"], data: any) => void;
  deletePreset: (id: string) => void;
  applyPresetToLayer: (segId: string, layerId: string, preset: SavedPreset) => void;

  swapSegmentTemplate: (segId: string, templateId: string) => void;
  updateSegmentText: (segId: string, text: string) => void;
  setSegmentTransition: (segId: string, which: "in" | "out", config: TransitionConfig | null) => void;
  applyTransitionToAllSegments: (which: "in" | "out", config: TransitionConfig) => void;
  applyFilterPresetToAllMedia: (presetId: string) => void;
  updatePosterConfig: (segId: string, updater: (cfg: PosterConfig) => PosterConfig, pushUndo?: boolean) => void;
  reflowPosterForAspect: (segId: string, key: PosterConfig["aspectKey"]) => void;
  updateNewsConfig: (segId: string, updater: (cfg: NewsConfig) => NewsConfig, pushUndo?: boolean) => void;
  reflowNewsForAspect: (segId: string, key: NewsConfig["aspectKey"]) => void;
  updateCinemaConfig: (segId: string, updater: (cfg: CinemaConfig) => CinemaConfig, pushUndo?: boolean) => void;
  reflowCinemaForAspect: (segId: string, key: CinemaConfig["aspectKey"]) => void;
  updateScarletConfig: (segId: string, updater: (cfg: ScarletConfig) => ScarletConfig, pushUndo?: boolean) => void;
  reflowScarletForAspect: (segId: string, key: ScarletAspectKey) => void;
  updatePrismConfig: (segId: string, updater: (cfg: PrismConfig) => PrismConfig, pushUndo?: boolean) => void;
  reflowPrismForAspect: (segId: string, key: PrismAspectKey) => void;
  updateNewsReportConfig: (segId: string, updater: (cfg: NewsReportConfig) => NewsReportConfig, pushUndo?: boolean) => void;
  reflowNewsReportForAspect: (segId: string, key: NewsReportAspectKey) => void;
  updateMonoKitConfig: (segId: string, updater: (cfg: MonoKitConfig) => MonoKitConfig, pushUndo?: boolean) => void;
  reflowMonoKitForAspect: (segId: string, key: MonoKitAspectKey) => void;
  resizeSegment: (segId: string, edge: "left" | "right", newTime: number, ripple?: boolean, pushUndo?: boolean) => void;
  setSegmentDuration: (segId: string, newDuration: number, ripple?: boolean) => void;
  splitSegmentAt: (segId: string, time: number) => void;
  duplicateSegment: (segId: string) => void;
  deleteSegment: (segId: string) => void;

  addAudioClip: (clip: Omit<AudioClip, "id">) => string;
  setAudioClips: (clips: AudioClip[]) => void;
  setCaptions: (patch: Partial<CaptionConfig>) => void;
  applyBrandKit: (opts: { fontFamily?: string; accent?: string; ink?: string; bgCenter?: string; bgEdge?: string }) => void;
  snapSegmentsToBeats: (beats: number[]) => void;
  updateAudioClip: (clipId: string, patch: Partial<AudioClip>, pushUndo?: boolean) => void;
  removeAudioClip: (clipId: string) => void;
  splitAudioClipAt: (clipId: string, time: number) => void;
  duplicateAudioClip: (clipId: string) => void;

  setKeyframeAtCurrent: (segId: string, layerId: string, prop: string, value: number, easing?: EasingValue) => void;
  toggleKeyframeAtCurrent: (segId: string, layerId: string, prop: string, value: number, easing?: EasingValue) => "added" | "removed";
  addAllTransformKeyframesAtCurrent: (segId: string, layerId: string, evalT: Transform, blur: number) => void;
  moveKeyframe: (segId: string, layerId: string, prop: string, oldT: number, newT: number, pushUndo?: boolean) => void;
  updateKeyframeValue: (segId: string, layerId: string, prop: string, kfT: number, value: number) => void;
  updateKeyframeEasing: (segId: string, layerId: string, prop: string, kfT: number, easing: EasingValue) => void;
  deleteKeyframe: (segId: string, layerId: string, prop: string, kfT: number) => void;
  removeAllKeyframesForProp: (segId: string, layerId: string, prop: string) => void;
}

export const useProjectStore = create<EditorState>((set, get) => {
  const commitProject = (next: Project) => {
    const prev = get().project;
    set((s) => ({
      project: next,
      history: [...s.history.slice(-29), clone(prev)],
      future: [],
      saveVersion: s.saveVersion + 1,
    }));
  };

  return {
    project: INITIAL_PROJECT,
    history: [],
    future: [],
    templates: STARTER_TEMPLATES,
    assets: [],
    fonts: [
      { family: "Inter", url: "" },
      { family: "Playfair Display", url: "" },
      { family: "Caveat", url: "" },
      { family: "JetBrains Mono", url: "" },
    ],
    currentTime: 0.6,
    seekVersion: 0,
    isPlaying: false,
    selectedLayerIds: [],
    selectedPremiumIds: [],
    autoKeyframe: true,
    setAutoKeyframe: (enabled) => set({ autoKeyframe: enabled }),
    selectedPosterEl: null,
    selectedNewsEl: null,
    selectedCinemaEl: null,
    selectedScarletEl: null,
    selectedPrismEl: null,
    selectedNewsReportEl: null,
    selectedMonoKitElId: null,
    selectedAudioClipId: null,
    activeSegmentId: INITIAL_PROJECT.segments[0]?.id || null,
    copiedEasing: null,
    copiedKeyframes: null,
    selectedMaskId: null,
    selectMask: (maskId) => set({ selectedMaskId: maskId }),
    copyEasing: (e) => set({ copiedEasing: e, statusMessage: "Copied easing curve" }),
    copiedStyle: null,
    backendOnline: false,
    geminiConfigured: false,
    statusMessage: "Ready (starter draft loaded)",
    autoSave: typeof window !== "undefined" ? window.localStorage.getItem("motion_studio_autosave_enabled") !== "0" : true,
    saveVersion: 0,
    lastSavedLabel: "",

    setBackendInfo: (online, geminiConfigured) => set({ backendOnline: online, geminiConfigured }),
    setStatus: (msg) => set({ statusMessage: msg }),
    setAutoSave: (autoSave) => {
      try {
        window.localStorage.setItem("motion_studio_autosave_enabled", autoSave ? "1" : "0");
      } catch {
        /* ignore storage restrictions */
      }
      set({ autoSave });
    },
    setLastSavedLabel: (lastSavedLabel) => set({ lastSavedLabel }),
    setTemplates: (templates) => set({ templates }),
    addTemplate: (tpl) =>
      set((s) => ({
        templates: [...s.templates.filter((x) => x.id !== tpl.id), tpl],
      })),
    removeTemplate: (id) =>
      set((s) => ({
        templates: s.templates.filter((x) => x.id !== id),
      })),
    addAsset: (a) => set((s) => ({ assets: [a, ...s.assets] })),
    updateAsset: (id, patch) =>
      set((s) => ({
        assets: s.assets.map((a) => (a.assetId === id ? { ...a, ...patch } : a)),
      })),
    addFont: (f) =>
      set((s) => ({
        fonts: [...s.fonts.filter((x) => x.family.toLowerCase() !== f.family.toLowerCase()), f],
      })),
    setFonts: (customFonts) =>
      set((s) => {
        const builtin = s.fonts.filter((x) => !x.url);
        const map = new Map<string, CustomFontAsset>();
        for (const b of builtin) map.set(b.family.toLowerCase(), b);
        for (const c of customFonts) map.set(c.family.toLowerCase(), c);
        return { fonts: Array.from(map.values()) };
      }),

    setProject: (p, pushHistory = true) => {
      const hydrated: Project = { ...p, audioClips: normalizeAudioClips(p) };
      if (pushHistory) commitProject(hydrated);
      else set({ project: hydrated });
      set({
        currentTime: 0,
        isPlaying: false,
        selectedLayerIds: [],
        selectedAudioClipId: null,
        activeSegmentId: hydrated.segments[0]?.id || null,
      });
    },
    setAspect: (aspect) => {
      const next = clone(get().project);
      next.aspect = aspect;
      const key = detectPosterAspectKey(aspect.width, aspect.height);
      next.segments = next.segments.map((s) => {
        let updated = s;
        if (updated.posterConfig) {
          updated = { ...updated, posterConfig: { ...updated.posterConfig, aspectKey: key, layout: getPosterLayoutForKey(key) } };
        }
        if (updated.newsConfig) {
          updated = { ...updated, newsConfig: { ...updated.newsConfig, aspectKey: key, layout: getNewsLayoutForKey(key) } };
        }
        if (updated.cinemaConfig) {
          const cp = getCinemaPresetDefaults(key);
          updated = {
            ...updated,
            cinemaConfig: {
              ...updated.cinemaConfig,
              aspectKey: key,
              banner: { ...updated.cinemaConfig.banner, ...cp.banner },
              text: { ...updated.cinemaConfig.text, align: cp.align },
              layout: cp.layout,
            },
          };
        }
        if (updated.scarletConfig && !updated.scarletConfig.lockAspect) {
          const sk = detectScarletAspectKey(aspect.width, aspect.height);
          updated = { ...updated, scarletConfig: { ...updated.scarletConfig, aspectKey: sk, layout: getScarletLayoutForKey(sk) } };
        }
        if (updated.prismConfig && !updated.prismConfig.lockAspect) {
          const pk = detectPrismAspectKey(aspect.width, aspect.height);
          updated = {
            ...updated,
            prismConfig: {
              ...updated.prismConfig,
              aspectKey: pk,
              layout: getPrismLayoutForKey(pk),
              rects: { ...updated.prismConfig.rects, items: getPrismRectsForKey(pk) },
            },
          };
        }
        if (updated.newsReportConfig && !updated.newsReportConfig.lockAspect) {
          const nk = detectNewsReportAspectKey(aspect.width, aspect.height);
          updated = { ...updated, newsReportConfig: { ...updated.newsReportConfig, aspectKey: nk, layout: getNewsReportLayoutForKey(nk) } };
        }
        if (updated.monoKitConfig) {
          const mkKey = detectMonoKitAspectKey(aspect.width, aspect.height);
          updated = { ...updated, monoKitConfig: applyMonoKitPreset(updated.monoKitConfig, mkKey) };
        }
        return updated;
      });
      commitProject(next);
    },
    setPalette: (patch) => {
      const p = clone(get().project);
      p.palette = { ...p.palette, ...patch };
      commitProject(p);
    },
    setTitle: (title) => set((s) => ({ project: { ...s.project, title }, saveVersion: s.saveVersion + 1 })),
    setFps: (fps) => set((s) => ({ project: { ...s.project, fps }, saveVersion: s.saveVersion + 1 })),
    setCurrentTime: (t) => {
      const dur = get().project.duration;
      const clamped = Math.max(0, Math.min(dur, t));
      const active =
        get().project.segments.find((sg) => clamped >= sg.start && clamped <= sg.end) ||
        get().project.segments[get().project.segments.length - 1];
      set({ currentTime: clamped, activeSegmentId: active ? active.id : null });
    },
    seekTo: (t) => {
      const dur = get().project.duration;
      const clamped = Math.max(0, Math.min(dur, t));
      const active =
        get().project.segments.find((sg) => clamped >= sg.start && clamped <= sg.end) ||
        get().project.segments[get().project.segments.length - 1];
      set((s) => ({
        currentTime: clamped,
        activeSegmentId: active ? active.id : null,
        seekVersion: s.seekVersion + 1,
      }));
    },
    setIsPlaying: (isPlaying) => set({ isPlaying }),
    selectSegment: (segId) => {
      const seg = get().project.segments.find((s) => s.id === segId);
      if (seg) {
        const target = Math.max(0, Math.min(get().project.duration, seg.start + 0.02));
        set((s) => ({
          activeSegmentId: seg.id,
          currentTime: target,
          seekVersion: s.seekVersion + 1,
        }));
      }
    },
    selectLayer: (layerId, additive = false) => {
      if (!layerId) return set({ selectedLayerIds: [] });
      if (additive) {
        const cur = get().selectedLayerIds;
        set({
          selectedLayerIds: cur.includes(layerId) ? cur.filter((x) => x !== layerId) : [...cur, layerId],
          selectedAudioClipId: null,
          selectedPosterEl: null,
        });
      } else {
        set({ selectedLayerIds: [layerId], selectedAudioClipId: null, selectedPosterEl: null });
      }
    },
    selectPosterEl: (key) => {
      set({ selectedPosterEl: key, selectedNewsEl: null, selectedCinemaEl: null, selectedScarletEl: null, selectedPrismEl: null, selectedNewsReportEl: null, selectedMonoKitElId: null, selectedLayerIds: key ? [] : get().selectedLayerIds, selectedAudioClipId: null });
    },
    selectNewsEl: (key) => {
      set({ selectedNewsEl: key, selectedPosterEl: null, selectedCinemaEl: null, selectedScarletEl: null, selectedPrismEl: null, selectedNewsReportEl: null, selectedMonoKitElId: null, selectedLayerIds: key ? [] : get().selectedLayerIds, selectedAudioClipId: null });
    },
    selectCinemaEl: (key) => {
      set({ selectedCinemaEl: key, selectedPosterEl: null, selectedNewsEl: null, selectedScarletEl: null, selectedPrismEl: null, selectedNewsReportEl: null, selectedMonoKitElId: null, selectedLayerIds: key ? [] : get().selectedLayerIds, selectedAudioClipId: null });
    },
    selectScarletEl: (key) => {
      set({ selectedScarletEl: key, selectedPosterEl: null, selectedNewsEl: null, selectedCinemaEl: null, selectedPrismEl: null, selectedNewsReportEl: null, selectedMonoKitElId: null, selectedLayerIds: key ? [] : get().selectedLayerIds, selectedAudioClipId: null });
    },
    selectPrismEl: (key) => {
      set({ selectedPrismEl: key, selectedPosterEl: null, selectedNewsEl: null, selectedCinemaEl: null, selectedScarletEl: null, selectedNewsReportEl: null, selectedMonoKitElId: null, selectedLayerIds: key ? [] : get().selectedLayerIds, selectedAudioClipId: null });
    },
    selectNewsReportEl: (key) => {
      set({ selectedNewsReportEl: key, selectedPosterEl: null, selectedNewsEl: null, selectedCinemaEl: null, selectedScarletEl: null, selectedPrismEl: null, selectedMonoKitElId: null, selectedLayerIds: key ? [] : get().selectedLayerIds, selectedAudioClipId: null });
    },
    selectMonoKitEl: (elId) => {
      set({ selectedMonoKitElId: elId, selectedPosterEl: null, selectedNewsEl: null, selectedCinemaEl: null, selectedScarletEl: null, selectedPrismEl: null, selectedNewsReportEl: null, selectedLayerIds: elId ? [] : get().selectedLayerIds, selectedAudioClipId: null });
    },
    selectAudioClip: (clipId) => {
      set({ selectedAudioClipId: clipId, selectedLayerIds: clipId ? [] : get().selectedLayerIds });
    },

    undo: () => {
      const { history, project, future } = get();
      if (!history.length) return;
      const prev = history[history.length - 1];
      set({ project: prev, history: history.slice(0, -1), future: [clone(project), ...future.slice(0, 29)] });
    },
    redo: () => {
      const { history, project, future } = get();
      if (!future.length) return;
      const next = future[0];
      set({ project: next, future: future.slice(1), history: [...history, clone(project)] });
    },

    updateLayer: (segId, layerId, updater, pushUndo = false) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, updater);
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    transformSegmentAllLayers: (segId, { scaleFactor = 1, spreadX = 1, offsetX = 0, offsetY = 0 }) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const mapPosX = (x: number) => Number((0.5 + (x - 0.5) * scaleFactor * spreadX + offsetX).toFixed(4));
      const mapPosY = (y: number) => Number((0.5 + (y - 0.5) * scaleFactor + offsetY).toFixed(4));
      const applyToLayer = (l: Layer, inCompound = false): Layer => {
        if (!inCompound && (isFullBleedLayer(l) || l.type === "arrow")) return l;
        const kf = clone(l.keyframes || {});
        if (inCompound) {
          l.transform.x = Number((l.transform.x * scaleFactor).toFixed(4));
          l.transform.y = Number((l.transform.y * scaleFactor).toFixed(4));
          if (kf.x) kf.x = kf.x.map((k: Keyframe) => ({ ...k, value: Number((k.value * scaleFactor).toFixed(4)) }));
          if (kf.y) kf.y = kf.y.map((k: Keyframe) => ({ ...k, value: Number((k.value * scaleFactor).toFixed(4)) }));
        } else {
          l.transform.x = mapPosX(l.transform.x);
          l.transform.y = mapPosY(l.transform.y);
          if (kf.x) kf.x = kf.x.map((k: Keyframe) => ({ ...k, value: mapPosX(k.value) }));
          if (kf.y) kf.y = kf.y.map((k: Keyframe) => ({ ...k, value: mapPosY(k.value) }));
        }
        l.transform.scaleX = Number(Math.max(0.05, l.transform.scaleX * scaleFactor).toFixed(4));
        l.transform.scaleY = Number(Math.max(0.05, l.transform.scaleY * scaleFactor).toFixed(4));
        if (kf.scaleX) kf.scaleX = kf.scaleX.map((k: Keyframe) => ({ ...k, value: Number(Math.max(0.05, k.value * scaleFactor).toFixed(4)) }));
        if (kf.scaleY) kf.scaleY = kf.scaleY.map((k: Keyframe) => ({ ...k, value: Number(Math.max(0.05, k.value * scaleFactor).toFixed(4)) }));
        return { ...l, keyframes: kf };
      };
      seg.layers = seg.layers.map((l) => applyToLayer(l, false));
      commitProject(next);
    },

    adaptSegmentToAspect: (segId) => {
      const next = clone(get().project);
      const idx = next.segments.findIndex((s) => s.id === segId);
      if (idx === -1) return;
      next.segments[idx] = autoAdaptSegmentToAspect(next.segments[idx], next.aspect);
      commitProject(next);
      set({ statusMessage: `Adapted segment to ${next.aspect.label}` });
    },

    adaptAllSegmentsToAspect: () => {
      const next = clone(get().project);
      next.segments = next.segments.map((s) => autoAdaptSegmentToAspect(s, next.aspect));
      commitProject(next);
      set({ statusMessage: `Adapted all ${next.segments.length} segments to ${next.aspect.label}` });
    },

    deleteSelectedLayers: () => {
      const { activeSegmentId, selectedLayerIds, project } = get();
      if (!activeSegmentId || !selectedLayerIds.length) return;
      const next = clone(project);
      const seg = next.segments.find((s) => s.id === activeSegmentId);
      if (!seg) return;
      const res = removeLayerRecursive(seg.layers, new Set(selectedLayerIds));
      seg.layers = res.remaining;
      commitProject(next);
      set({ selectedLayerIds: [] });
    },

    reorderLayerZ: (segId, layerId, delta) => {
      if (delta === 0) return;
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      // Visual order is descending zIndex (index 0 = front/top, last = back/bottom)
      const sorted = [...seg.layers].sort((a, b) => b.zIndex - a.zIndex);
      const idx = sorted.findIndex((l) => l.id === layerId);
      if (idx === -1) return;
      const targetIdx = delta > 0 ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= sorted.length) return;
      const [moved] = sorted.splice(idx, 1);
      sorted.splice(targetIdx, 0, moved);
      const topZ = sorted.length * 10;
      sorted.forEach((l, i) => { l.zIndex = topZ - i * 10; });
      seg.layers = sorted;
      commitProject(next);
    },

    reorderLayersByDrag: (segId, sourceLayerId, targetLayerId) => {
      if (sourceLayerId === targetLayerId) return;
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      // Display order is descending zIndex (top row = highest zIndex)
      const sorted = [...seg.layers].sort((a, b) => b.zIndex - a.zIndex);
      const fromIdx = sorted.findIndex((l) => l.id === sourceLayerId);
      const toIdx = sorted.findIndex((l) => l.id === targetLayerId);
      if (fromIdx === -1 || toIdx === -1) return;
      const [moved] = sorted.splice(fromIdx, 1);
      sorted.splice(toIdx, 0, moved);
      const topZ = sorted.length * 10;
      sorted.forEach((l, i) => { l.zIndex = topZ - i * 10; });
      seg.layers = sorted;
      commitProject(next);
    },

    duplicateLayer: (segId, layerId) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return null;
      const src = seg.layers.find((l) => l.id === layerId);
      if (!src) return null;
      const copy: Layer = clone(src);
      const newId = `${segId}_dup_${Date.now().toString(36).slice(-5)}`;
      copy.id = newId;
      copy.name = `${src.name} copy`;
      copy.zIndex = src.zIndex + 2;
      copy.transform.x = Number(Math.min(0.96, src.transform.x + 0.03).toFixed(4));
      copy.transform.y = Number(Math.min(0.96, src.transform.y + 0.03).toFixed(4));
      seg.layers.push(copy);
      commitProject(next);
      set({ selectedLayerIds: [newId], statusMessage: `Duplicated "${src.name}"` });
      return newId;
    },

    alignSelectedLayers: (segId, mode) => {
      const { selectedLayerIds, project } = get();
      if (!selectedLayerIds.length) return;
      const next = clone(project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const targets = seg.layers.filter((l) => selectedLayerIds.includes(l.id));
      if (!targets.length) return;
      let val = 0.5;
      if (mode === "left") val = targets.length > 1 ? Math.min(...targets.map((l) => l.transform.x)) : 0.14;
      if (mode === "right") val = targets.length > 1 ? Math.max(...targets.map((l) => l.transform.x)) : 0.86;
      if (mode === "centerX") val = targets.length > 1 ? targets.reduce((a, l) => a + l.transform.x, 0) / targets.length : 0.5;
      if (mode === "top") val = targets.length > 1 ? Math.min(...targets.map((l) => l.transform.y)) : 0.14;
      if (mode === "bottom") val = targets.length > 1 ? Math.max(...targets.map((l) => l.transform.y)) : 0.86;
      if (mode === "centerY") val = targets.length > 1 ? targets.reduce((a, l) => a + l.transform.y, 0) / targets.length : 0.5;

      const isX = mode === "left" || mode === "centerX" || mode === "right";
      targets.forEach((l) => {
        const key = isX ? "x" : "y";
        const delta = val - l.transform[key];
        l.transform[key] = Number(val.toFixed(4));
        if (l.keyframes?.[key]?.length) {
          l.keyframes[key] = l.keyframes[key].map((k) => ({ ...k, value: Number((k.value + delta).toFixed(4)) }));
        }
      });
      commitProject(next);
      set({ statusMessage: `Aligned ${targets.length} layer(s) (${mode})` });
    },

    copyLayerStyle: (segId, layerId) => {
      const seg = get().project.segments.find((s) => s.id === segId);
      if (!seg) return;
      const findRec = (arr: Layer[]): Layer | null => {
        for (const l of arr) {
          if (l.id === layerId) return l;
          if (l.children?.length) { const f = findRec(l.children); if (f) return f; }
        }
        return null;
      };
      const l = findRec(seg.layers);
      if (!l) return;
      const firstEasing = Object.values(l.keyframes || {})[0]?.[0]?.easing;
      const stylePack: Record<string, unknown> = {
        opacity: l.transform.opacity,
        blur: l.blur,
        shadow: clone(l.shadow),
        easing: firstEasing,
      };
      if (l.type === "text" && l.text) {
        stylePack.textStyle = {
          fontFamily: l.text.fontFamily,
          fontWeight: l.text.fontWeight,
          fontStyle: l.text.fontStyle,
          color: l.text.color,
          letterSpacing: l.text.letterSpacing,
          textTransform: l.text.textTransform,
          underline: l.text.underline,
          underlineColor: l.text.underlineColor,
          backgroundColor: l.text.backgroundColor,
        };
      }
      if (l.type === "shape" && l.shape) {
        stylePack.shapeStyle = {
          fill: l.shape.fill, stroke: l.shape.stroke, strokeWidth: l.shape.strokeWidth, cornerRadius: l.shape.cornerRadius,
        };
      }
      if ((l.type === "image" && l.image) || (l.type === "video" && l.video)) {
        const m = l.image || l.video!;
        stylePack.mediaFilter = {
          grayscale: m.grayscale, contrast: m.contrast, brightness: m.brightness,
          saturate: m.saturate ?? 1, hueRotate: m.hueRotate ?? 0, sepia: m.sepia ?? 0,
          invert: m.invert ?? 0, vignette: m.vignette ?? 0, filterPreset: m.filterPreset || "none",
        };
      }
      set({ copiedStyle: stylePack, statusMessage: `Copied style from "${l.name}"` });
    },

    pasteLayerStyle: (segId, layerIds) => {
      const style = get().copiedStyle;
      if (!style || !layerIds.length) return;
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const idSet = new Set(layerIds);
      const applyRec = (arr: Layer[]): Layer[] =>
        arr.map((l) => {
          let u = l;
          if (idSet.has(l.id)) {
            u = {
              ...l,
              blur: typeof style.blur === "number" ? style.blur : l.blur,
              transform: { ...l.transform, opacity: typeof style.opacity === "number" ? style.opacity : l.transform.opacity },
              shadow: style.shadow ? clone(style.shadow as Layer["shadow"]) : l.shadow,
            };
            if (style.easing && u.keyframes) {
              const nk: Layer["keyframes"] = {};
              for (const [p, list] of Object.entries(u.keyframes)) {
                nk[p] = list.map((k, i) => (i === 0 ? { ...k, easing: style.easing as EasingValue } : k));
              }
              u.keyframes = nk;
            }
            if (u.type === "text" && u.text && style.textStyle) {
              u.text = { ...u.text, ...(style.textStyle as Partial<NonNullable<Layer["text"]>>) };
            }
            if (u.type === "shape" && u.shape && style.shapeStyle) {
              u.shape = { ...u.shape, ...(style.shapeStyle as Partial<NonNullable<Layer["shape"]>>) };
            }
            if (u.type === "image" && u.image && style.mediaFilter) {
              u.image = { ...u.image, ...(style.mediaFilter as Partial<NonNullable<Layer["image"]>>) };
            }
            if (u.type === "video" && u.video && style.mediaFilter) {
              u.video = { ...u.video, ...(style.mediaFilter as Partial<NonNullable<Layer["video"]>>) };
            }
          }
          if (u.children?.length) u = { ...u, children: applyRec(u.children) };
          return u;
        });
      seg.layers = applyRec(seg.layers);
      commitProject(next);
      set({ statusMessage: `Pasted style onto ${layerIds.length} layer(s)` });
    },

    addTextLayer: (segId) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const id = `${segId}_txt_${Date.now().toString(36)}`;
      seg.layers.push({
        id,
        name: "New Text",
        type: "text",
        start: 0,
        end: 1,
        visible: true,
        locked: false,
        blur: 0,
        zIndex: 30,
        transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        shadow: { enabled: false, color: "rgba(0,0,0,0.28)", blur: 18, offsetX: 0, offsetY: 10 },
        text: {
          content: "Double-click / edit",
          fontFamily: "Inter",
          fontSize: 0.075,
          fontWeight: 700,
          fontStyle: "normal",
          color: next.palette.ink,
          align: "center",
          letterSpacing: -0.02,
          lineHeight: 1.08,
          textTransform: "none",
          maxWidth: 0.8,
          underline: false,
          underlineColor: next.palette.accent,
          underlineThickness: 0.008,
          backgroundColor: null,
          paddingX: 0.02,
          paddingY: 0.01,
        },
        keyframes: {},
        children: [],
      });
      commitProject(next);
      set({ selectedLayerIds: [id] });
    },

    addShapeLayer: (segId, kind) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const id = `${segId}_shp_${Date.now().toString(36)}`;
      const isStrokeOnly = kind === "zigzag" || kind === "bracket";
      seg.layers.push({
        id,
        name: `${kind[0].toUpperCase()}${kind.slice(1)} Shape`,
        type: "shape",
        start: 0,
        end: 1,
        visible: true,
        locked: false,
        blur: 0,
        zIndex: 12,
        transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        shadow: { enabled: !isStrokeOnly, color: "rgba(0,0,0,0.2)", blur: 22, offsetX: 0, offsetY: 12 },
        shape: {
          kind,
          width: kind === "line" ? 0.45 : 0.34,
          height: kind === "line" ? 0.012 : kind === "zigzag" ? 0.14 : 0.34,
          fill: isStrokeOnly ? "none" : next.palette.accent,
          stroke: isStrokeOnly ? next.palette.ink : "none",
          strokeWidth: isStrokeOnly ? 0.012 : 0,
          cornerRadius: kind === "rect" ? 0.04 : 0,
          blendMode: "normal",
        },
        keyframes: {},
        children: [],
      });
      commitProject(next);
      set({ selectedLayerIds: [id] });
    },

    addArrowLayer: (segId, fromId, toId) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const id = `${segId}_arr_${Date.now().toString(36)}`;
      seg.layers.push({
        id,
        name: "Text Arrow",
        type: "arrow",
        start: 0,
        end: 1,
        visible: true,
        locked: false,
        blur: 0,
        zIndex: 40,
        transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        shadow: { enabled: false, color: "rgba(0,0,0,0.2)", blur: 8, offsetX: 0, offsetY: 4 },
        arrow: {
          fromLayerId: fromId,
          fromAnchor: "bottom",
          toLayerId: toId,
          toAnchor: "top",
          style: "curved",
          head: "triangle",
          color: next.palette.ink,
          strokeWidth: 0.007,
          dashed: false,
          curveOffset: 0.08,
          drawProgress: 1,
        },
        keyframes: {
          drawProgress: [
            { t: 0.1, value: 0, easing: "snappy" },
            { t: 0.55, value: 1, easing: "linear" },
          ],
        },
        children: [],
      });
      commitProject(next);
      set({ selectedLayerIds: [id] });
    },

    addImageLayerFromAsset: (segId, asset) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const id = `${segId}_img_${Date.now().toString(36)}`;
      seg.layers.push({
        id,
        name: asset.name,
        type: "image",
        start: 0,
        end: 1,
        visible: true,
        locked: false,
        blur: 0,
        zIndex: 18,
        transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        shadow: { enabled: true, color: "rgba(0,0,0,0.32)", blur: 28, offsetX: 0, offsetY: 18 },
        image: {
          assetId: asset.assetId,
          url: asset.useCutout && asset.cutoutUrl ? asset.cutoutUrl : asset.url,
          width: 0.52,
          height: 0.44,
          fit: "contain",
          grayscale: false,
          contrast: 1.08,
          brightness: 1.0,
          halftone: false,
          flipX: false,
        },
        keyframes: {},
        children: [],
      });
      commitProject(next);
      set({ selectedLayerIds: [id] });
    },

    addVideoLayer: (segId, { url, name = "Video", duration, isBackground = false }) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return null;
      const segDur = Math.max(0.2, seg.end - seg.start);
      const id = `${segId}_vid_${Date.now().toString(36)}`;
      seg.layers.push({
        id,
        name: isBackground ? `BG Video · ${name}` : name,
        type: "video",
        slotKey: isBackground ? null : "heroVideo",
        start: 0,
        end: 1,
        visible: true,
        locked: false,
        blur: isBackground ? 0 : 0,
        zIndex: isBackground ? 0 : 18,
        transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: isBackground ? 0.92 : 1, anchorX: 0.5, anchorY: 0.5 },
        shadow: { enabled: !isBackground, color: "rgba(0,0,0,0.32)", blur: 24, offsetX: 0, offsetY: 14 },
        video: {
          assetId: `vid_${Date.now().toString(36)}`,
          url,
          name,
          width: isBackground ? 1.04 : 0.68,
          height: isBackground ? 1.04 : 0.5,
          fit: "cover",
          grayscale: false,
          contrast: 1.0,
          brightness: isBackground ? 0.8 : 1.0,
          flipX: false,
          muted: true,
          volume: 1,
          playbackRate: 1,
          loop: isBackground,
          sourceStart: 0,
          sourceEnd: duration && duration > 0 ? Number(duration.toFixed(3)) : Number(segDur.toFixed(3)),
          sourceDuration: duration && duration > 0 ? Number(duration.toFixed(3)) : null,
          isBackground,
        },
        keyframes: {},
        children: [],
      });
      commitProject(next);
      set({ selectedLayerIds: [id], selectedAudioClipId: null, statusMessage: isBackground ? "Background video added" : "Video layer added" });
      return id;
    },

    replaceLayerWithVideo: (segId, layerId, { url, name = "Video", duration }) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        const isBg = l.image?.fit === "cover" && l.image.width >= 0.98;
        const w = l.image?.width ?? l.video?.width ?? (isBg ? 1.04 : 0.66);
        const h = l.image?.height ?? l.video?.height ?? (isBg ? 1.04 : 0.48);
        return {
          ...l,
          name,
          type: "video",
          visible: true,
          image: null,
          video: {
            assetId: `vid_${Date.now().toString(36)}`,
            url,
            name,
            width: w,
            height: h,
            fit: l.image?.fit || l.video?.fit || "cover",
            grayscale: l.image?.grayscale ?? l.video?.grayscale ?? false,
            contrast: l.image?.contrast ?? l.video?.contrast ?? 1,
            brightness: l.image?.brightness ?? l.video?.brightness ?? 1,
            flipX: l.image?.flipX ?? l.video?.flipX ?? false,
            muted: l.video?.muted ?? true,
            volume: l.video?.volume ?? 1,
            playbackRate: l.video?.playbackRate ?? 1,
            loop: l.video?.loop ?? Boolean(isBg),
            sourceStart: 0,
            sourceEnd: duration && duration > 0 ? Number(duration.toFixed(3)) : null,
            sourceDuration: duration && duration > 0 ? Number(duration.toFixed(3)) : null,
            isBackground: l.video?.isBackground ?? Boolean(isBg),
          },
        };
      });
      commitProject(next);
      set({ statusMessage: `Replaced layer with video "${name}"` });
    },

    replaceVideoWithImage: (segId, layerId, url) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => ({
        ...l,
        type: "image",
        visible: true,
        video: null,
        image: {
          assetId: `img_${Date.now().toString(36)}`,
          url,
          width: l.video?.width ?? 0.62,
          height: l.video?.height ?? 0.48,
          fit: l.video?.fit ?? "cover",
          grayscale: l.video?.grayscale ?? false,
          contrast: l.video?.contrast ?? 1,
          brightness: l.video?.brightness ?? 1,
          halftone: false,
          flipX: l.video?.flipX ?? false,
        },
      }));
      commitProject(next);
      set({ statusMessage: "Switched video layer back to image" });
    },

    splitVideoLayerAt: (segId, layerId, time) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const idx = seg.layers.findIndex((l) => l.id === layerId && l.type === "video" && l.video);
      if (idx === -1) return;
      const l = seg.layers[idx];
      const segDur = Math.max(0.1, seg.end - seg.start);
      const localT = (time - seg.start) / segDur;
      if (localT <= l.start + 0.03 || localT >= l.end - 0.03) {
        set({ statusMessage: "Move playhead inside the video layer to split it." });
        return;
      }
      const splitSecOffset = (localT - l.start) * segDur * (l.video!.playbackRate || 1);
      const splitSrc = Number(((l.video!.sourceStart || 0) + splitSecOffset).toFixed(3));
      const first: Layer = {
        ...clone(l),
        end: Number(localT.toFixed(3)),
        video: { ...l.video!, sourceEnd: splitSrc },
      };
      const secondId = `${l.id}_b_${Date.now().toString(36).slice(-4)}`;
      const second: Layer = {
        ...clone(l),
        id: secondId,
        name: `${l.name} (2)`,
        start: Number(localT.toFixed(3)),
        video: { ...l.video!, sourceStart: splitSrc },
      };
      seg.layers.splice(idx, 1, first, second);
      commitProject(next);
      set({ selectedLayerIds: [secondId], statusMessage: `Split video at ${time.toFixed(2)}s` });
    },

    toggleVideoBackground: (segId, layerId) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        if (!l.video) return l;
        const makeBg = !l.video.isBackground;
        return {
          ...l,
          zIndex: makeBg ? 0 : 18,
          transform: makeBg ? { ...l.transform, x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0 } : l.transform,
          shadow: { ...l.shadow, enabled: !makeBg },
          video: {
            ...l.video,
            isBackground: makeBg,
            fit: "cover",
            width: makeBg ? 1.04 : 0.68,
            height: makeBg ? 1.04 : 0.5,
            loop: makeBg ? true : l.video.loop,
          },
        };
      });
      commitProject(next);
    },

    setSegmentImage: (segId, asset, preferredLayerId) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return null;
      const chosenUrl = asset.useCutout && asset.cutoutUrl ? asset.cutoutUrl : asset.url;

      const findImg = (layers: Layer[]): Layer | null => {
        if (preferredLayerId) {
          for (const l of layers) {
            if (l.id === preferredLayerId && l.type === "image") return l;
            if (l.children?.length) {
              const f = findImg(l.children);
              if (f) return f;
            }
          }
        }
        for (const l of layers) {
          if (l.type === "image" && l.slotKey === "heroImage") return l;
          if (l.children?.length) {
            const f = findImg(l.children);
            if (f) return f;
          }
        }
        for (const l of layers) {
          if (l.type === "image") return l;
          if (l.children?.length) {
            const f = findImg(l.children);
            if (f) return f;
          }
        }
        return null;
      };

      const target = findImg(seg.layers);
      if (target && target.image) {
        target.image.assetId = asset.assetId;
        target.image.url = chosenUrl;
        target.visible = true;
        commitProject(next);
        set({ selectedLayerIds: [target.id] });
        return target.id;
      }

      const id = `${segId}_img_${Date.now().toString(36)}`;
      seg.layers.push({
        id,
        name: asset.name || "Template Image",
        type: "image",
        slotKey: "heroImage",
        start: 0,
        end: 1,
        visible: true,
        locked: false,
        blur: 0,
        zIndex: 18,
        transform: { x: 0.5, y: 0.54, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        shadow: { enabled: true, color: "rgba(0,0,0,0.32)", blur: 28, offsetX: 0, offsetY: 16 },
        image: {
          assetId: asset.assetId,
          url: chosenUrl,
          width: 0.62,
          height: 0.44,
          fit: "contain",
          grayscale: false,
          contrast: 1.08,
          brightness: 1.0,
          halftone: false,
          flipX: false,
        },
        keyframes: {},
        children: [],
      });
      commitProject(next);
      set({ selectedLayerIds: [id] });
      return id;
    },

    clearSegmentImage: (segId, layerId) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) =>
        l.type === "image" && l.image
          ? { ...l, visible: false, image: { ...l.image, assetId: null, url: "" } }
          : l
      );
      commitProject(next);
      set({ selectedLayerIds: [] });
    },

    compoundSelectedLayers: (segId) => {
      const { selectedLayerIds, project } = get();
      if (selectedLayerIds.length < 2) return;
      const next = clone(project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const res = removeLayerRecursive(seg.layers, new Set(selectedLayerIds));
      if (res.extracted.length < 2) return;

      const avgX = res.extracted.reduce((s, l) => s + l.transform.x, 0) / res.extracted.length;
      const avgY = res.extracted.reduce((s, l) => s + l.transform.y, 0) / res.extracted.length;
      const maxZ = Math.max(...res.extracted.map((l) => l.zIndex));

      const existingNames = new Set<string>();
      const collectNames = (layers: Layer[]) => {
        for (const l of layers) {
          existingNames.add(l.name);
          if (l.children?.length) collectNames(l.children);
        }
      };
      collectNames(seg.layers);
      let gNum = 1;
      while (existingNames.has(`Group ${gNum}`)) gNum++;

      const children = res.extracted.map((c) => {
        const dx = c.transform.x - avgX;
        const dy = c.transform.y - avgY;
        const shiftedKf = clone(c.keyframes || {});
        if (shiftedKf.x) shiftedKf.x = shiftedKf.x.map((k: Keyframe) => ({ ...k, value: k.value - avgX }));
        if (shiftedKf.y) shiftedKf.y = shiftedKf.y.map((k: Keyframe) => ({ ...k, value: k.value - avgY }));
        return {
          ...c,
          transform: { ...c.transform, x: dx, y: dy },
          keyframes: shiftedKf,
        };
      });

      const compId = `${segId}_comp_${Date.now().toString(36)}`;
      const compound: Layer = {
        id: compId,
        name: `Group ${gNum}`,
        type: "compound",
        start: 0,
        end: 1,
        visible: true,
        locked: false,
        blur: 0,
        zIndex: maxZ,
        transform: { x: avgX, y: avgY, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        shadow: { enabled: false, color: "rgba(0,0,0,0.2)", blur: 10, offsetX: 0, offsetY: 6 },
        keyframes: {},
        children,
      };
      seg.layers = [...res.remaining, compound];
      commitProject(next);
      set({ selectedLayerIds: [compId], statusMessage: `Created Group ${gNum}` });
    },

    ungroupLayer: (segId, compoundId, applyGroupMotion = false) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;

      const replaceInList = (layers: Layer[]): Layer[] | null => {
        const idx = layers.findIndex((l) => l.id === compoundId && l.type === "compound");
        if (idx !== -1) {
          const comp = layers[idx];
          const cx = comp.transform.x;
          const cy = comp.transform.y;
          const sx = comp.transform.scaleX;
          const sy = comp.transform.scaleY;
          const gKf = comp.keyframes || {};
          const restored = comp.children.map((c) => {
            const shiftedKf = clone(c.keyframes || {});
            if (shiftedKf.x) shiftedKf.x = shiftedKf.x.map((k: Keyframe) => ({ ...k, value: cx + k.value * sx }));
            if (shiftedKf.y) shiftedKf.y = shiftedKf.y.map((k: Keyframe) => ({ ...k, value: cy + k.value * sy }));
            if (applyGroupMotion) {
              for (const [prop, gList] of Object.entries(gKf)) {
                if (!gList?.length) continue;
                if (!shiftedKf[prop] || shiftedKf[prop].length === 0) {
                  shiftedKf[prop] = gList.map((k) => {
                    if (prop === "x") return { ...k, value: Number((k.value + c.transform.x * sx).toFixed(4)) };
                    if (prop === "y") return { ...k, value: Number((k.value + c.transform.y * sy).toFixed(4)) };
                    if (prop === "scaleX") return { ...k, value: Number((k.value * c.transform.scaleX).toFixed(4)) };
                    if (prop === "scaleY") return { ...k, value: Number((k.value * c.transform.scaleY).toFixed(4)) };
                    if (prop === "rotation") return { ...k, value: Number((k.value + c.transform.rotation).toFixed(2)) };
                    if (prop === "opacity") return { ...k, value: Number((k.value * c.transform.opacity).toFixed(3)) };
                    return { ...k };
                  });
                }
              }
            }
            return {
              ...c,
              transform: {
                ...c.transform,
                x: cx + c.transform.x * sx,
                y: cy + c.transform.y * sy,
                scaleX: c.transform.scaleX * sx,
                scaleY: c.transform.scaleY * sy,
                rotation: c.transform.rotation + comp.transform.rotation,
                opacity: c.transform.opacity * comp.transform.opacity,
              },
              keyframes: shiftedKf,
            };
          });
          const out = [...layers];
          out.splice(idx, 1, ...restored);
          return out;
        }
        for (let i = 0; i < layers.length; i++) {
          if (layers[i].children?.length) {
            const sub = replaceInList(layers[i].children);
            if (sub) {
              const out = [...layers];
              out[i] = { ...layers[i], children: sub };
              return out;
            }
          }
        }
        return null;
      };

      const updated = replaceInList(seg.layers);
      if (!updated) return;
      const compFound = (() => {
        const find = (ls: Layer[]): Layer | null => {
          for (const l of ls) {
            if (l.id === compoundId) return l;
            const r = find(l.children || []);
            if (r) return r;
          }
          return null;
        };
        return find(seg.layers);
      })();
      seg.layers = updated;
      commitProject(next);
      set({
        selectedLayerIds: compFound ? compFound.children.map((c) => c.id) : [],
        statusMessage: applyGroupMotion ? "Ungrouped & applied group motion to children" : "Ungrouped (group motion discarded)",
      });
    },

    swapSegmentTemplate: (segId, templateId) => {
      const { project, templates, assets } = get();
      const tpl = templates.find((t) => t.id === templateId);
      if (!tpl) return;
      const next = clone(project);
      const idx = next.segments.findIndex((s) => s.id === segId);
      if (idx === -1) return;
      const old = next.segments[idx];
      // Preserve any image already placed in the segment
      const existingImgLayer = old.layers.find((l) => l.type === "image" && l.image?.url);
      const preservedAsset = existingImgLayer?.image?.url
        ? assets.find((a) => a.assetId === existingImgLayer.image?.assetId) || {
          assetId: existingImgLayer.image.assetId || "preserved",
          name: existingImgLayer.name,
          url: existingImgLayer.image.url,
          cutoutUrl: existingImgLayer.image.url,
          useAt: null,
          endAt: null,
          useCutout: true,
        }
        : null;

      const segInst = instantiateTemplate(
        tpl,
        old.id,
        old.start,
        old.end,
        old.text,
        next.palette,
        preservedAsset,
        old.slots
      );
      segInst.words = old.words;
      if (segInst.posterConfig) {
        const key = detectPosterAspectKey(next.aspect.width, next.aspect.height);
        segInst.posterConfig.aspectKey = key;
        segInst.posterConfig.layout = getPosterLayoutForKey(key);
        const wantDur = Math.max(2, segInst.posterConfig.animation.totalDuration || 6);
        if (segInst.end - segInst.start < wantDur - 0.1) {
          const delta = wantDur - (segInst.end - segInst.start);
          segInst.end = Number((segInst.start + wantDur).toFixed(3));
          for (let i = idx + 1; i < next.segments.length; i++) {
            next.segments[i].start = Number((next.segments[i].start + delta).toFixed(3));
            next.segments[i].end = Number((next.segments[i].end + delta).toFixed(3));
          }
          recalcProjectDuration(next);
        }
      }
      if (segInst.newsConfig) {
        const key = detectPosterAspectKey(next.aspect.width, next.aspect.height);
        segInst.newsConfig.aspectKey = key;
        segInst.newsConfig.layout = getNewsLayoutForKey(key);
        const wantDur = Math.max(2, segInst.newsConfig.animation.totalDuration || 6);
        if (segInst.end - segInst.start < wantDur - 0.1) {
          const delta = wantDur - (segInst.end - segInst.start);
          segInst.end = Number((segInst.start + wantDur).toFixed(3));
          for (let i = idx + 1; i < next.segments.length; i++) {
            next.segments[i].start = Number((next.segments[i].start + delta).toFixed(3));
            next.segments[i].end = Number((next.segments[i].end + delta).toFixed(3));
          }
          recalcProjectDuration(next);
        }
      }
      if (segInst.cinemaConfig) {
        const key = detectPosterAspectKey(next.aspect.width, next.aspect.height);
        const cp = getCinemaPresetDefaults(key);
        segInst.cinemaConfig.aspectKey = key;
        segInst.cinemaConfig.banner = { ...segInst.cinemaConfig.banner, ...cp.banner };
        segInst.cinemaConfig.text = { ...segInst.cinemaConfig.text, align: cp.align };
        segInst.cinemaConfig.layout = cp.layout;
        const wantDur = Math.max(3, computeCinemaTimeline(segInst.cinemaConfig.animation).total);
        if (segInst.end - segInst.start < wantDur - 0.1) {
          const delta = wantDur - (segInst.end - segInst.start);
          segInst.end = Number((segInst.start + wantDur).toFixed(3));
          for (let i = idx + 1; i < next.segments.length; i++) {
            next.segments[i].start = Number((next.segments[i].start + delta).toFixed(3));
            next.segments[i].end = Number((next.segments[i].end + delta).toFixed(3));
          }
          recalcProjectDuration(next);
        }
      }
      if (segInst.scarletConfig) {
        const sk = detectScarletAspectKey(next.aspect.width, next.aspect.height);
        segInst.scarletConfig.aspectKey = sk;
        segInst.scarletConfig.layout = getScarletLayoutForKey(sk);
        const wantDur = Math.max(1.5, computeScarletTimeline(segInst.scarletConfig).total);
        if (Math.abs(segInst.end - segInst.start - wantDur) > 0.1) {
          const delta = wantDur - (segInst.end - segInst.start);
          segInst.end = Number((segInst.start + wantDur).toFixed(3));
          for (let i = idx + 1; i < next.segments.length; i++) {
            next.segments[i].start = Number((next.segments[i].start + delta).toFixed(3));
            next.segments[i].end = Number((next.segments[i].end + delta).toFixed(3));
          }
          recalcProjectDuration(next);
        }
      }
      if (segInst.prismConfig) {
        const pk = detectPrismAspectKey(next.aspect.width, next.aspect.height);
        segInst.prismConfig.aspectKey = pk;
        segInst.prismConfig.layout = getPrismLayoutForKey(pk);
        segInst.prismConfig.rects.items = getPrismRectsForKey(pk);
        const wantDur = Math.max(1.5, computePrismTimeline(segInst.prismConfig).total);
        if (Math.abs(segInst.end - segInst.start - wantDur) > 0.1) {
          const delta = wantDur - (segInst.end - segInst.start);
          segInst.end = Number((segInst.start + wantDur).toFixed(3));
          for (let i = idx + 1; i < next.segments.length; i++) {
            next.segments[i].start = Number((next.segments[i].start + delta).toFixed(3));
            next.segments[i].end = Number((next.segments[i].end + delta).toFixed(3));
          }
          recalcProjectDuration(next);
        }
      }
      if (segInst.newsReportConfig) {
        const nk = detectNewsReportAspectKey(next.aspect.width, next.aspect.height);
        segInst.newsReportConfig.aspectKey = nk;
        segInst.newsReportConfig.layout = getNewsReportLayoutForKey(nk);
        const wantDur = Math.max(1.5, computeNewsReportTimeline(segInst.newsReportConfig).total);
        if (Math.abs(segInst.end - segInst.start - wantDur) > 0.1) {
          const delta = wantDur - (segInst.end - segInst.start);
          segInst.end = Number((segInst.start + wantDur).toFixed(3));
          for (let i = idx + 1; i < next.segments.length; i++) {
            next.segments[i].start = Number((next.segments[i].start + delta).toFixed(3));
            next.segments[i].end = Number((next.segments[i].end + delta).toFixed(3));
          }
          recalcProjectDuration(next);
        }
      }
      if (segInst.monoKitConfig) {
        const mkKey = detectMonoKitAspectKey(next.aspect.width, next.aspect.height);
        segInst.monoKitConfig = applyMonoKitPreset(segInst.monoKitConfig, mkKey);
        const wantDur = Math.max(1.2, computeMonoKitTimeline(segInst.monoKitConfig).total);
        if (Math.abs(segInst.end - segInst.start - wantDur) > 0.1) {
          const delta = wantDur - (segInst.end - segInst.start);
          segInst.end = Number((segInst.start + wantDur).toFixed(3));
          for (let i = idx + 1; i < next.segments.length; i++) {
            next.segments[i].start = Number((next.segments[i].start + delta).toFixed(3));
            next.segments[i].end = Number((next.segments[i].end + delta).toFixed(3));
          }
          recalcProjectDuration(next);
        }
      }
      next.segments[idx] = segInst;
      commitProject(next);
      set({ selectedLayerIds: [], statusMessage: `Swapped segment to "${tpl.name}"` });
    },

    updateSegmentText: (segId, text) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.text = text;
      commitProject(next);
    },

    setSegmentTransition: (segId, which, config) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const sanitized = config
        ? { ...config, duration: Math.max(0, Math.min(5, Number((config.duration || 0).toFixed(2)))) }
        : null;
      if (which === "in") seg.transitionIn = sanitized;
      else seg.transitionOut = sanitized;
      commitProject(next);
      set({ statusMessage: sanitized && sanitized.type !== "none" ? `Set ${which} transition: ${sanitized.type} (${sanitized.duration}s)` : `Cleared ${which} transition` });
    },

    applyTransitionToAllSegments: (which, config) => {
      const next = clone(get().project);
      const sanitized: TransitionConfig = {
        ...config,
        duration: Math.max(0, Math.min(5, Number((config.duration || 0).toFixed(2)))),
      };
      next.segments.forEach((s, idx) => {
        if (which === "in") {
          s.transitionIn = idx === 0 && sanitized.type === "none" ? null : { ...sanitized };
        } else {
          s.transitionOut = { ...sanitized };
        }
      });
      commitProject(next);
      set({ statusMessage: `Applied ${sanitized.type} (${sanitized.duration}s) to all ${next.segments.length} scenes` });
    },

    applyFilterPresetToAllMedia: (presetId) => {
      const preset = FILTER_PRESETS.find((p) => p.id === presetId) || FILTER_PRESETS[0];
      const next = clone(get().project);
      let count = 0;
      const apply = (layers: Layer[]): Layer[] =>
        layers.map((l) => {
          let updated = l;
          if (l.type === "image" && l.image) {
            count++;
            updated = { ...l, image: { ...l.image, ...preset.values, filterPreset: preset.id } };
          } else if (l.type === "video" && l.video) {
            count++;
            updated = { ...l, video: { ...l.video, ...preset.values, filterPreset: preset.id } };
          }
          if (updated.children?.length) {
            updated = { ...updated, children: apply(updated.children) };
          }
          return updated;
        });
      next.segments = next.segments.map((s) => ({ ...s, layers: apply(s.layers) }));
      commitProject(next);
      set({ statusMessage: `Applied "${preset.label}" filter to ${count} image/video layers` });
    },

    updatePosterConfig: (segId, updater, pushUndo = false) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.posterConfig) return;
      seg.posterConfig = updater(clone(seg.posterConfig));
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    reflowPosterForAspect: (segId, key) => {
      const presetAspect: Record<PosterConfig["aspectKey"], AspectConfig> = {
        "16:9": { label: "16:9 YouTube", width: 1920, height: 1080 },
        "9:16": { label: "9:16 Vertical", width: 1080, height: 1920 },
        "1:1": { label: "1:1 Square", width: 1080, height: 1080 },
        "4:5": { label: "4:5 Portrait", width: 1080, height: 1350 },
        "21:9": { label: "21:9 Ultrawide", width: 2560, height: 1080 },
      };
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.posterConfig) return;
      next.aspect = presetAspect[key];
      seg.posterConfig.aspectKey = key;
      seg.posterConfig.layout = getPosterLayoutForKey(key);
      commitProject(next);
      set({ statusMessage: `Reflowed poster layout to ${key}` });
    },

    updateNewsConfig: (segId, updater, pushUndo = false) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.newsConfig) return;
      seg.newsConfig = updater(clone(seg.newsConfig));
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    reflowNewsForAspect: (segId, key) => {
      const presetAspect: Record<NewsConfig["aspectKey"], AspectConfig> = {
        "16:9": { label: "16:9 YouTube", width: 1920, height: 1080 },
        "9:16": { label: "9:16 Vertical", width: 1080, height: 1920 },
        "1:1": { label: "1:1 Square", width: 1080, height: 1080 },
        "4:5": { label: "4:5 Portrait", width: 1080, height: 1350 },
        "21:9": { label: "21:9 Ultrawide", width: 2560, height: 1080 },
      };
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.newsConfig) return;
      next.aspect = presetAspect[key];
      seg.newsConfig.aspectKey = key;
      seg.newsConfig.layout = getNewsLayoutForKey(key);
      commitProject(next);
      set({ statusMessage: `Reflowed news layout to ${key}` });
    },

    updateCinemaConfig: (segId, updater, pushUndo = false) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.cinemaConfig) return;
      seg.cinemaConfig = updater(clone(seg.cinemaConfig));
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    reflowCinemaForAspect: (segId, key) => {
      const presetAspect: Record<CinemaConfig["aspectKey"], AspectConfig> = {
        "16:9": { label: "16:9 YouTube", width: 1920, height: 1080 },
        "9:16": { label: "9:16 Vertical", width: 1080, height: 1920 },
        "1:1": { label: "1:1 Square", width: 1080, height: 1080 },
        "4:5": { label: "4:5 Portrait", width: 1080, height: 1350 },
        "21:9": { label: "21:9 Ultrawide", width: 2560, height: 1080 },
      };
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.cinemaConfig) return;
      const cp = getCinemaPresetDefaults(key);
      next.aspect = presetAspect[key];
      seg.cinemaConfig.aspectKey = key;
      seg.cinemaConfig.banner = { ...seg.cinemaConfig.banner, ...cp.banner };
      seg.cinemaConfig.text = { ...seg.cinemaConfig.text, align: cp.align };
      seg.cinemaConfig.layout = cp.layout;
      commitProject(next);
      set({ statusMessage: `Reflowed cinema key-art layout to ${key}` });
    },

    updateScarletConfig: (segId, updater, pushUndo = false) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.scarletConfig) return;
      seg.scarletConfig = updater(clone(seg.scarletConfig));
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    reflowScarletForAspect: (segId, key) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.scarletConfig) return;
      next.aspect = getScarletAspectDimensions(key);
      seg.scarletConfig.aspectKey = key;
      seg.scarletConfig.layout = getScarletLayoutForKey(key);
      commitProject(next);
      set({ statusMessage: `Reflowed Scarlet Letterbox layout to ${key}` });
    },

    updatePrismConfig: (segId, updater, pushUndo = false) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.prismConfig) return;
      seg.prismConfig = updater(clone(seg.prismConfig));
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    reflowPrismForAspect: (segId, key) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.prismConfig) return;
      next.aspect = getPrismAspectDimensions(key);
      seg.prismConfig.aspectKey = key;
      seg.prismConfig.layout = getPrismLayoutForKey(key);
      seg.prismConfig.rects.items = getPrismRectsForKey(key);
      commitProject(next);
      set({ statusMessage: `Reflowed Prism Columns layout to ${key}` });
    },

    updateNewsReportConfig: (segId, updater, pushUndo = false) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.newsReportConfig) return;
      seg.newsReportConfig = updater(clone(seg.newsReportConfig));
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    reflowNewsReportForAspect: (segId, key) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.newsReportConfig) return;
      next.aspect = getNewsReportAspectDimensions(key);
      seg.newsReportConfig.aspectKey = key;
      seg.newsReportConfig.layout = getNewsReportLayoutForKey(key);
      commitProject(next);
      set({ statusMessage: `Reflowed News Report layout to ${key}` });
    },

    updateMonoKitConfig: (segId, updater, pushUndo = false) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.monoKitConfig) return;
      seg.monoKitConfig = updater(clone(seg.monoKitConfig));
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    reflowMonoKitForAspect: (segId, key) => {
      const presetAspect: Record<MonoKitAspectKey, AspectConfig> = {
        "16:9": { label: "16:9 YouTube", width: 1920, height: 1080 },
        "9:16": { label: "9:16 Vertical", width: 1080, height: 1920 },
        "1:1": { label: "1:1 Square", width: 1080, height: 1080 },
        "4:5": { label: "4:5 Portrait", width: 1080, height: 1350 },
      };
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.monoKitConfig) return;
      next.aspect = presetAspect[key];
      seg.monoKitConfig = applyMonoKitPreset(seg.monoKitConfig, key);
      commitProject(next);
      set({ statusMessage: `Reflowed minimalist layout to ${key}` });
    },

    resizeSegment: (segId, edge, newTime, ripple = true, pushUndo = false) => {
      const next = clone(get().project);
      const idx = next.segments.findIndex((s) => s.id === segId);
      if (idx === -1) return;
      const seg = next.segments[idx];
      const MIN_DUR = 0.4;
      if (edge === "right") {
        const clamped = Math.max(seg.start + MIN_DUR, Number(newTime.toFixed(3)));
        const delta = clamped - seg.end;
        seg.end = clamped;
        if (ripple) {
          for (let i = idx + 1; i < next.segments.length; i++) {
            next.segments[i].start = Number(Math.max(0, next.segments[i].start + delta).toFixed(3));
            next.segments[i].end = Number(Math.max(next.segments[i].start + MIN_DUR, next.segments[i].end + delta).toFixed(3));
          }
        }
      } else {
        const minStart = !ripple && idx > 0 ? next.segments[idx - 1].end : 0;
        const clamped = Math.max(minStart, Math.min(seg.end - MIN_DUR, Number(newTime.toFixed(3))));
        seg.start = clamped;
      }
      recalcProjectDuration(next);
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    setSegmentDuration: (segId, newDuration, ripple = true) => {
      const seg = get().project.segments.find((s) => s.id === segId);
      if (!seg) return;
      get().resizeSegment(segId, "right", seg.start + Math.max(0.4, newDuration), ripple, true);
    },

    splitSegmentAt: (segId, time) => {
      const next = clone(get().project);
      const idx = next.segments.findIndex((s) => s.id === segId);
      if (idx === -1) return;
      const seg = next.segments[idx];
      if (time <= seg.start + 0.25 || time >= seg.end - 0.25) {
        set({ statusMessage: "Move playhead inside the segment to split it." });
        return;
      }
      const splitT = Number(time.toFixed(3));
      const newId = `seg_${Date.now().toString(36)}`;
      const words = seg.text.trim().split(/\s+/);
      const ratio = (splitT - seg.start) / Math.max(0.1, seg.end - seg.start);
      const midW = Math.max(1, Math.min(words.length - 1, Math.round(words.length * ratio)));
      const copy: Segment = clone(seg);
      copy.id = newId;
      copy.start = splitT;
      copy.end = seg.end;
      if (words.length >= 2) {
        seg.text = words.slice(0, midW).join(" ");
        copy.text = words.slice(midW).join(" ");
      }
      copy.layers = copy.layers.map((l) => ({ ...l, id: `${newId}_${l.id.split("_").slice(-2).join("_")}` }));
      seg.end = splitT;
      next.segments.splice(idx + 1, 0, copy);
      recalcProjectDuration(next);
      commitProject(next);
      set({ activeSegmentId: newId, selectedLayerIds: [], statusMessage: `Split segment at ${splitT.toFixed(2)}s` });
    },

    duplicateSegment: (segId) => {
      const next = clone(get().project);
      const idx = next.segments.findIndex((s) => s.id === segId);
      if (idx === -1) return;
      const seg = next.segments[idx];
      const dur = Math.max(0.5, seg.end - seg.start);
      const newId = `seg_${Date.now().toString(36)}`;
      const copy: Segment = clone(seg);
      copy.id = newId;
      copy.start = Number(seg.end.toFixed(3));
      copy.end = Number((seg.end + dur).toFixed(3));
      copy.layers = copy.layers.map((l, i) => ({ ...l, id: `${newId}_l${i}_${l.id.slice(-4)}` }));
      for (let i = idx + 1; i < next.segments.length; i++) {
        next.segments[i].start = Number((next.segments[i].start + dur).toFixed(3));
        next.segments[i].end = Number((next.segments[i].end + dur).toFixed(3));
      }
      next.segments.splice(idx + 1, 0, copy);
      recalcProjectDuration(next);
      commitProject(next);
      set({ activeSegmentId: newId, statusMessage: "Duplicated segment" });
    },

    deleteSegment: (segId) => {
      const next = clone(get().project);
      if (next.segments.length <= 1) {
        set({ statusMessage: "Cannot delete the last segment." });
        return;
      }
      const idx = next.segments.findIndex((s) => s.id === segId);
      if (idx === -1) return;
      const removed = next.segments.splice(idx, 1)[0];
      const dur = removed.end - removed.start;
      for (let i = idx; i < next.segments.length; i++) {
        next.segments[i].start = Number(Math.max(0, next.segments[i].start - dur).toFixed(3));
        next.segments[i].end = Number(Math.max(next.segments[i].start + 0.4, next.segments[i].end - dur).toFixed(3));
      }
      recalcProjectDuration(next);
      commitProject(next);
      set({ activeSegmentId: next.segments[Math.min(idx, next.segments.length - 1)].id, selectedLayerIds: [] });
    },

    addAudioClip: (clip) => {
      const next = clone(get().project);
      const list = normalizeAudioClips(next);
      const id = `aud_${Date.now().toString(36)}`;
      const added: AudioClip = { ...clip, id };
      next.audioClips = [...list, added];
      if (!next.audioUrl) {
        next.audioUrl = added.url;
        next.audioName = added.name;
      }
      recalcProjectDuration(next);
      commitProject(next);
      set({ selectedAudioClipId: id, selectedLayerIds: [], statusMessage: `Added audio "${added.name}"` });
      return id;
    },

    updateAudioClip: (clipId, patch, pushUndo = false) => {
      const next = clone(get().project);
      const list = normalizeAudioClips(next);
      next.audioClips = list.map((c) => {
        if (c.id !== clipId) return c;
        const merged = { ...c, ...patch };
        merged.start = Math.max(0, Number(merged.start.toFixed(3)));
        merged.end = Math.max(merged.start + 0.1, Number(merged.end.toFixed(3)));
        merged.sourceStart = Math.max(0, Number((merged.sourceStart || 0).toFixed(3)));
        if (merged.sourceEnd !== null) {
          merged.sourceEnd = Math.max(merged.sourceStart + 0.1, Number(merged.sourceEnd.toFixed(3)));
        }
        return merged;
      });
      recalcProjectDuration(next);
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    removeAudioClip: (clipId) => {
      const next = clone(get().project);
      const list = normalizeAudioClips(next).filter((c) => c.id !== clipId);
      next.audioClips = list;
      next.audioUrl = list[0]?.url || null;
      next.audioName = list[0]?.name || null;
      recalcProjectDuration(next);
      commitProject(next);
      set({ selectedAudioClipId: list[0]?.id || null, statusMessage: "Removed audio clip" });
    },

    splitAudioClipAt: (clipId, time) => {
      const next = clone(get().project);
      const list = normalizeAudioClips(next);
      const idx = list.findIndex((c) => c.id === clipId);
      if (idx === -1) return;
      const c = list[idx];
      if (time <= c.start + 0.15 || time >= c.end - 0.15) {
        set({ statusMessage: "Move playhead inside the audio clip to split it." });
        return;
      }
      const splitTime = Number(time.toFixed(3));
      const splitSrc = Number((c.sourceStart + (splitTime - c.start)).toFixed(3));
      const first: AudioClip = { ...c, end: splitTime, sourceEnd: splitSrc, fadeOut: 0 };
      const second: AudioClip = {
        ...clone(c),
        id: `aud_${Date.now().toString(36)}`,
        name: `${c.name} (2)`,
        start: splitTime,
        sourceStart: splitSrc,
        fadeIn: 0,
      };
      list.splice(idx, 1, first, second);
      next.audioClips = list;
      commitProject(next);
      set({ selectedAudioClipId: second.id, statusMessage: `Split audio at ${splitTime.toFixed(2)}s` });
    },

    duplicateAudioClip: (clipId) => {
      const next = clone(get().project);
      const list = normalizeAudioClips(next);
      const c = list.find((x) => x.id === clipId);
      if (!c) return;
      const dur = Math.max(0.2, c.end - c.start);
      const dup: AudioClip = {
        ...clone(c),
        id: `aud_${Date.now().toString(36)}`,
        name: `${c.name} copy`,
        start: Number(c.end.toFixed(3)),
        end: Number((c.end + dur).toFixed(3)),
      };
      list.push(dup);
      next.audioClips = list;
      recalcProjectDuration(next);
      commitProject(next);
      set({ selectedAudioClipId: dup.id, statusMessage: "Duplicated audio clip" });
    },

    setKeyframeAtCurrent: (segId, layerId, prop, value, easing = "snappy") => {
      const { currentTime, project } = get();
      const next = clone(project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const dur = Math.max(0.1, seg.end - seg.start);
      const localT = Number(Math.max(0, Math.min(1, (currentTime - seg.start) / dur)).toFixed(3));
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        const list = [...(l.keyframes[prop] || [])];
        const existingIdx = list.findIndex((k) => Math.abs(k.t - localT) < 0.025);
        if (existingIdx >= 0) {
          list[existingIdx] = { ...list[existingIdx], value: Number(value.toFixed(4)) };
        } else {
          list.push({ t: localT, value: Number(value.toFixed(4)), easing });
        }
        list.sort((a, b) => a.t - b.t);
        return { ...l, keyframes: { ...l.keyframes, [prop]: list } };
      });
      commitProject(next);
    },

    toggleKeyframeAtCurrent: (segId, layerId, prop, value, easing = "snappy") => {
      const { currentTime, project } = get();
      const next = clone(project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return "added";
      const dur = Math.max(0.1, seg.end - seg.start);
      const localT = Number(Math.max(0, Math.min(1, (currentTime - seg.start) / dur)).toFixed(3));
      let action: "added" | "removed" = "added";
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        const list = [...(l.keyframes[prop] || [])];
        const existingIdx = list.findIndex((k) => Math.abs(k.t - localT) < 0.025);
        if (existingIdx >= 0) {
          list.splice(existingIdx, 1);
          action = "removed";
        } else {
          list.push({ t: localT, value: Number(value.toFixed(4)), easing });
          list.sort((a, b) => a.t - b.t);
          action = "added";
        }
        const nextKf = { ...l.keyframes };
        if (list.length) nextKf[prop] = list;
        else delete nextKf[prop];
        return { ...l, keyframes: nextKf };
      });
      commitProject(next);
      return action;
    },

    addAllTransformKeyframesAtCurrent: (segId, layerId, evalT, blur) => {
      const { currentTime, project } = get();
      const next = clone(project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const dur = Math.max(0.1, seg.end - seg.start);
      const localT = Number(Math.max(0, Math.min(1, (currentTime - seg.start) / dur)).toFixed(3));
      const entries: Array<[string, number]> = [
        ["x", evalT.x], ["y", evalT.y], ["scaleX", evalT.scaleX], ["scaleY", evalT.scaleY],
        ["rotation", evalT.rotation], ["opacity", evalT.opacity], ["blur", blur],
      ];
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        const nextKf = { ...l.keyframes };
        for (const [prop, val] of entries) {
          const list = [...(nextKf[prop] || [])];
          const existingIdx = list.findIndex((k) => Math.abs(k.t - localT) < 0.025);
          if (existingIdx >= 0) list[existingIdx] = { ...list[existingIdx], value: Number(val.toFixed(4)) };
          else list.push({ t: localT, value: Number(val.toFixed(4)), easing: "snappy" });
          list.sort((a, b) => a.t - b.t);
          nextKf[prop] = list;
        }
        return { ...l, keyframes: nextKf };
      });
      commitProject(next);
      set({ statusMessage: `Keyframed all transform properties at t=${localT}` });
    },

    moveKeyframe: (segId, layerId, prop, oldT, newT, pushUndo = false) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const clamped = Number(Math.max(0, Math.min(1, newT)).toFixed(3));
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        const list = [...(l.keyframes[prop] || [])];
        const idx = list.findIndex((k) => Math.abs(k.t - oldT) < 0.005);
        if (idx === -1) return l;
        list[idx] = { ...list[idx], t: clamped };
        list.sort((a, b) => a.t - b.t);
        return { ...l, keyframes: { ...l.keyframes, [prop]: list } };
      });
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    updateKeyframeValue: (segId, layerId, prop, kfT, value) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        const list = (l.keyframes[prop] || []).map((k) =>
          Math.abs(k.t - kfT) < 0.005 ? { ...k, value: Number(value.toFixed(4)) } : k
        );
        return { ...l, keyframes: { ...l.keyframes, [prop]: list } };
      });
      commitProject(next);
    },

    updateKeyframeEasing: (segId, layerId, prop, kfT, easing) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        const list = (l.keyframes[prop] || []).map((k) =>
          Math.abs(k.t - kfT) < 0.005 ? { ...k, easing } : k
        );
        return { ...l, keyframes: { ...l.keyframes, [prop]: list } };
      });
      commitProject(next);
    },

    deleteKeyframe: (segId, layerId, prop, kfT) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        const list = (l.keyframes[prop] || []).filter((k) => Math.abs(k.t - kfT) >= 0.005);
        const nextKf = { ...l.keyframes };
        if (list.length) nextKf[prop] = list;
        else delete nextKf[prop];
        return { ...l, keyframes: nextKf };
      });
      commitProject(next);
    },

    removeAllKeyframesForProp: (segId, layerId, prop) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        const nextKf = { ...l.keyframes };
        delete nextKf[prop];
        return { ...l, keyframes: nextKf };
      });
      commitProject(next);
    },

    setAudioClips: (clips) => {
      const next = clone(get().project);
      next.audioClips = clone(clips);
      recalcProjectDuration(next);
      commitProject(next);
    },

    setCaptions: (patch) => {
      const next = clone(get().project);
      const base: CaptionConfig = next.captions || {
        enabled: false,
        style: "highlight",
        positionY: 0.84,
        fontFamily: "Inter",
        fontSize: 0.044,
        color: "#FFFFFF",
        highlightColor: next.palette.accent,
        bgColor: "rgba(10,10,12,0.72)",
        maxWordsPerLine: 4,
      };
      next.captions = { ...base, ...patch };
      commitProject(next);
    },

    applyBrandKit: ({ fontFamily, accent, ink, bgCenter, bgEdge }) => {
      const next = clone(get().project);
      if (accent) next.palette.accent = accent;
      if (ink) next.palette.ink = ink;
      if (bgCenter) next.palette.bgCenter = bgCenter;
      if (bgEdge) next.palette.bgEdge = bgEdge;
      if (next.captions && (fontFamily || accent)) {
        if (fontFamily) next.captions.fontFamily = fontFamily;
        if (accent) next.captions.highlightColor = accent;
      }
      const visitLayers = (layers: Layer[]) => {
        for (const l of layers) {
          if (l.type === "text" && l.text) {
            if (fontFamily) l.text.fontFamily = fontFamily;
            if (accent && l.slotKey === "accentText") l.text.color = accent;
            else if (ink && (l.slotKey === "leadText" || l.slotKey === "fullText")) l.text.color = ink;
          }
          if (l.type === "shape" && l.shape && accent && l.shape.fill && l.shape.fill !== "none" && l.shape.fill.toUpperCase() === get().project.palette.accent.toUpperCase()) {
            l.shape.fill = accent;
          }
          if (l.children?.length) visitLayers(l.children);
        }
      };
      for (const seg of next.segments) {
        visitLayers(seg.layers);
        if (seg.monoKitConfig) {
          if (accent) seg.monoKitConfig.colors.accent = accent;
          if (ink) seg.monoKitConfig.colors.text = ink;
          if (bgCenter) seg.monoKitConfig.colors.bg = bgCenter;
          if (fontFamily) {
            seg.monoKitConfig.elements.forEach((el) => {
              if (el.text) el.text.fontFamily = fontFamily;
              if (el.bullets) el.bullets.fontFamily = fontFamily;
            });
          }
        }
        if (seg.newsReportConfig) {
          if (accent) seg.newsReportConfig.colors.accent = accent;
          if (ink) seg.newsReportConfig.colors.ink = ink;
          if (fontFamily) {
            seg.newsReportConfig.heading.fontFamily = fontFamily;
            seg.newsReportConfig.subheading.fontFamily = fontFamily;
            seg.newsReportConfig.subheading.bodyFont = fontFamily;
          }
        }
        if (seg.posterConfig) {
          if (accent) seg.posterConfig.colors.accent = accent;
          if (bgCenter) seg.posterConfig.colors.bg = bgCenter;
          if (fontFamily) seg.posterConfig.text.fontFamily = fontFamily;
        }
        if (seg.newsConfig) {
          if (accent) seg.newsConfig.colors.accent = accent;
          if (ink) seg.newsConfig.colors.ink = ink;
          if (fontFamily) {
            seg.newsConfig.text.headingFont = fontFamily;
            seg.newsConfig.text.bodyFont = fontFamily;
          }
        }
        if (seg.scarletConfig) {
          if (accent) seg.scarletConfig.colors.main = accent;
          if (bgCenter) seg.scarletConfig.colors.bg = bgCenter;
          if (fontFamily) {
            seg.scarletConfig.mainHeading.fontFamily = fontFamily;
            seg.scarletConfig.subHeading.fontFamily = fontFamily;
          }
        }
      }
      commitProject(next);
    },

    snapSegmentsToBeats: (beats) => {
      if (!beats.length) return;
      const next = clone(get().project);
      const segs = next.segments;
      for (let i = 1; i < segs.length; i++) {
        const cur = segs[i].start;
        const nearest = beats.reduce((best, b) => (Math.abs(b - cur) < Math.abs(best - cur) ? b : best), cur);
        if (Math.abs(nearest - cur) <= 0.45 && nearest > segs[i - 1].start + 0.5 && nearest < segs[i].end - 0.5) {
          segs[i - 1].end = Number(nearest.toFixed(3));
          segs[i].start = Number(nearest.toFixed(3));
        }
      }
      recalcProjectDuration(next);
      commitProject(next);
    },

    copyKeyframesFromLayer: (segId, layerId) => {
      const seg = get().project.segments.find((s) => s.id === segId);
      if (!seg) return;
      const find = (ls: Layer[]): Layer | null => {
        for (const l of ls) {
          if (l.id === layerId) return l;
          const r = find(l.children || []);
          if (r) return r;
        }
        return null;
      };
      const layer = find(seg.layers);
      if (!layer) return;
      set({ copiedKeyframes: clone(layer.keyframes || {}), statusMessage: `Copied keyframes from "${layer.name}"` });
    },

    pasteKeyframesToLayer: (segId, layerId) => {
      const copied = get().copiedKeyframes;
      if (!copied) return;
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => ({
        ...l,
        keyframes: clone(copied),
      }));
      commitProject(next);
      set({ statusMessage: "Pasted keyframes onto layer" });
    },

    rippleDeleteLayerSection: (segId, layerId, cutTime) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const segDur = Math.max(0.05, seg.end - seg.start);
      const rel = Math.max(0.05, Math.min(0.95, (cutTime - seg.start) / segDur));
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        const span = Math.max(0.08, l.end - l.start);
        const removeLen = Math.min(0.15, span * 0.25);
        const rStart = Math.max(l.start, rel - removeLen / 2);
        const rEnd = Math.min(l.end, rStart + removeLen);
        const gap = rEnd - rStart;
        const nextKf: Record<string, Keyframe[]> = {};
        for (const [prop, list] of Object.entries(l.keyframes || {})) {
          nextKf[prop] = list
            .filter((k) => k.t < rStart || k.t > rEnd)
            .map((k) => (k.t > rEnd ? { ...k, t: Number(Math.max(0, k.t - gap).toFixed(4)) } : k));
        }
        return {
          ...l,
          end: Number(Math.max(l.start + 0.05, l.end - gap).toFixed(4)),
          keyframes: nextKf,
        };
      });
      commitProject(next);
      set({ statusMessage: "Ripple deleted section & shifted keyframes" });
    },

    splitLayerClipAt: (segId, layerId, time) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const segDur = Math.max(0.05, seg.end - seg.start);
      const rel = (time - seg.start) / segDur;
      const idx = seg.layers.findIndex((l) => l.id === layerId);
      if (idx === -1) return;
      const orig = seg.layers[idx];
      if (rel <= orig.start + 0.03 || rel >= orig.end - 0.03) return;
      const leftKf: Record<string, Keyframe[]> = {};
      const rightKf: Record<string, Keyframe[]> = {};
      for (const [p, list] of Object.entries(orig.keyframes || {})) {
        leftKf[p] = list.filter((k) => k.t <= rel);
        rightKf[p] = list.filter((k) => k.t >= rel);
      }
      const partB: Layer = {
        ...clone(orig),
        id: `${orig.id}_pt2_${Date.now().toString(36).slice(-3)}`,
        name: `${orig.name} (2)`,
        start: Number(rel.toFixed(4)),
        keyframes: rightKf,
      };
      seg.layers[idx] = { ...orig, end: Number(rel.toFixed(4)), keyframes: leftKf };
      seg.layers.splice(idx + 1, 0, partB);
      commitProject(next);
      set({ selectedLayerIds: [partB.id], statusMessage: "Split layer clip at playhead" });
    },

    addNullLayer: (segId) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return null;
      const id = `${segId}_null_${Date.now().toString(36).slice(-4)}`;
      const maxZ = seg.layers.reduce((m, l) => Math.max(m, l.zIndex), 0);
      seg.layers.push({
        id,
        name: "Null Controller",
        type: "shape",
        isNull: true,
        start: 0,
        end: 1,
        visible: true,
        locked: false,
        blur: 0,
        zIndex: maxZ + 1,
        transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        shadow: { enabled: false, color: "rgba(0,0,0,0)", blur: 0, offsetX: 0, offsetY: 0 },
        shape: { kind: "rect", width: 0.16, height: 0.16, fill: "none", stroke: "#38bdf8", strokeWidth: 0.004, cornerRadius: 0, blendMode: "normal" },
        keyframes: {},
        children: [],
      });
      commitProject(next);
      set({ selectedLayerIds: [id], statusMessage: "Added Null Controller layer" });
      return id;
    },

    addLayerMask: (segId, layerId, shape) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return null;
      const m = createDefaultMask(shape);
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => ({
        ...l,
        masks: [...(l.masks || []), m],
      }));
      commitProject(next);
      set({ selectedMaskId: m.id, statusMessage: `Added ${m.name} mask` });
      return m.id;
    },

    updateLayerMask: (segId, layerId, maskId, patch, pushUndo = true) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => ({
        ...l,
        masks: (l.masks || []).map((m) => (m.id === maskId ? { ...m, ...patch } : m)),
      }));
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    removeLayerMask: (segId, layerId, maskId) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => ({
        ...l,
        masks: (l.masks || []).filter((m) => m.id !== maskId),
      }));
      commitProject(next);
      set((s) => ({ selectedMaskId: s.selectedMaskId === maskId ? null : s.selectedMaskId }));
    },

    addLayerEffect: (segId, layerId, fx) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const item: EffectStackItem = { ...fx, id: `fx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}` };
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => ({
        ...l,
        effects: [...(l.effects || []), item],
      }));
      commitProject(next);
    },

    updateLayerEffect: (segId, layerId, fxId, patch) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => ({
        ...l,
        effects: (l.effects || []).map((e) => (e.id === fxId ? { ...e, ...patch } : e)),
      }));
      commitProject(next);
    },

    removeLayerEffect: (segId, layerId, fxId) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => ({
        ...l,
        effects: (l.effects || []).filter((e) => e.id !== fxId),
      }));
      commitProject(next);
    },

    reorderLayerEffect: (segId, layerId, fxId, dir) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        const arr = [...(l.effects || [])];
        const i = arr.findIndex((e) => e.id === fxId);
        const j = i + dir;
        if (i === -1 || j < 0 || j >= arr.length) return l;
        [arr[i], arr[j]] = [arr[j], arr[i]];
        return { ...l, effects: arr };
      });
      commitProject(next);
    },

    addSceneEffect: (segId, fx) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.effects = [...(seg.effects || []), { ...fx, id: `sfx_${Date.now().toString(36)}` }];
      commitProject(next);
    },

    updateSceneEffect: (segId, fxId, patch) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.effects = (seg.effects || []).map((e) => (e.id === fxId ? { ...e, ...patch } : e));
      commitProject(next);
    },

    removeSceneEffect: (segId, fxId) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.effects = (seg.effects || []).filter((e) => e.id !== fxId);
      commitProject(next);
    },

    reorderSceneEffect: (segId, fxId, dir) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const arr = [...(seg.effects || [])];
      const i = arr.findIndex((e) => e.id === fxId);
      const j = i + dir;
      if (i === -1 || j < 0 || j >= arr.length) return;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      seg.effects = arr;
      commitProject(next);
    },

    addSceneMask: (segId, shape) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return null;
      const m = createDefaultMask(shape);
      seg.masks = [...(seg.masks || []), m];
      commitProject(next);
      set({ selectedMaskId: m.id, statusMessage: `Added scene mask: ${m.name}` });
      return m.id;
    },

    updateSceneMask: (segId, maskId, patch, pushUndo = true) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.masks = (seg.masks || []).map((m) => (m.id === maskId ? { ...m, ...patch } : m));
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    removeSceneMask: (segId, maskId) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.masks = (seg.masks || []).filter((m) => m.id !== maskId);
      commitProject(next);
      set((s) => ({ selectedMaskId: s.selectedMaskId === maskId ? null : s.selectedMaskId }));
    },

    updateSegmentCamera: (segId, patch, pushUndo = true) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const base = seg.camera || createDefaultCamera();
      seg.camera = { ...base, ...patch };
      if (pushUndo) commitProject(next);
      else set((s) => ({ project: next, saveVersion: s.saveVersion + 1 }));
    },

    applyCameraPreset: (segId, preset) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const base = seg.camera || createDefaultCamera();
      seg.camera = {
        ...base,
        enabled: true,
        preset,
        x: 0.5,
        y: 0.5,
        zoom: 1,
        rotation: 0,
        tilt: 0,
        keyframes: buildCameraPresetKeyframes(preset),
      };
      commitProject(next);
      set({ statusMessage: `Camera preset: ${preset}` });
    },

    toggleCameraView: () => {
      const next = clone(get().project);
      next.cameraView = !next.cameraView;
      commitProject(next);
      set({ statusMessage: next.cameraView ? "Camera View ON" : "Edit View ON" });
    },

    addTimelineMarker: (label = "Marker", color = "#38bdf8") => {
      const next = clone(get().project);
      const t = Number(get().currentTime.toFixed(2));
      const list = next.markers || [];
      next.markers = [...list, { id: `mk_${Date.now().toString(36)}`, t, label: label || `M${list.length + 1}`, color }];
      commitProject(next);
      set({ statusMessage: `Added marker at ${t.toFixed(2)}s` });
    },

    removeTimelineMarker: (markerId) => {
      const next = clone(get().project);
      next.markers = (next.markers || []).filter((m) => m.id !== markerId);
      commitProject(next);
    },

    setSnapping: (enabled) => {
      const next = clone(get().project);
      next.snapping = enabled;
      commitProject(next);
    },

    savePreset: (name, kind, data) => {
      const next = clone(get().project);
      const existing = next.presets || [...STARTER_SAVED_PRESETS];
      const item: SavedPreset = { id: `pr_${Date.now().toString(36)}`, name, kind, data: clone(data) };
      next.presets = [item, ...existing];
      commitProject(next);
      set({ statusMessage: `Saved preset "${name}"` });
    },

    deletePreset: (id) => {
      const next = clone(get().project);
      next.presets = (next.presets || [...STARTER_SAVED_PRESETS]).filter((p) => p.id !== id);
      commitProject(next);
    },

    applyPresetToLayer: (segId, layerId, preset) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      seg.layers = updateLayerRecursive(seg.layers, layerId, (l) => {
        if (preset.kind === "animation") return { ...l, keyframes: clone(preset.data) };
        if (preset.kind === "effects") return { ...l, effects: [...(l.effects || []), ...clone(preset.data)] };
        if (preset.kind === "mask") return { ...l, masks: [...(l.masks || []), ...clone(preset.data)] };
        return l;
      });
      commitProject(next);
      set({ statusMessage: `Applied preset "${preset.name}"` });
    },

    togglePremiumLayerSelect: (elId, multi = false) => {
      set((s) => {
        if (!multi) return { selectedPremiumIds: [elId] };
        const exists = s.selectedPremiumIds.includes(elId);
        return {
          selectedPremiumIds: exists
            ? s.selectedPremiumIds.filter((id) => id !== elId)
            : [...s.selectedPremiumIds, elId],
        };
      });
    },

    groupSelectedPremiumLayers: (segId) => {
      const { selectedPremiumIds, project } = get();
      if (selectedPremiumIds.length < 2) return;
      const next = clone(project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const existing = seg.groups || [];
      const names = new Set(existing.map((g) => g.name));
      let n = 1;
      while (names.has(`Group ${n}`)) n++;
      const gid = `pgrp_${Date.now().toString(36).slice(-5)}`;
      const memberSet = new Set(selectedPremiumIds);
      // Remove members from any previous group so membership stays clean
      const cleaned = existing
        .map((g) => ({ ...g, memberIds: g.memberIds.filter((id) => !memberSet.has(id)) }))
        .filter((g) => g.memberIds.length > 0);
      seg.groups = [...cleaned, { id: gid, name: `Group ${n}`, memberIds: [...selectedPremiumIds] }];
      commitProject(next);
      set({ selectedPremiumIds: [gid], statusMessage: `Created Group ${n}` });
    },

    ungroupPremiumGroup: (segId, groupId) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.groups) return;
      const target = seg.groups.find((g) => g.id === groupId);
      if (!target) return;
      seg.groups = seg.groups.filter((g) => g.id !== groupId);
      commitProject(next);
      set({ selectedPremiumIds: [...target.memberIds], statusMessage: `Ungrouped "${target.name}"` });
    },

    renamePremiumGroup: (segId, groupId, name) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg || !seg.groups) return;
      seg.groups = seg.groups.map((g) => (g.id === groupId ? { ...g, name } : g));
      commitProject(next);
    },

    addPremiumKeyframe: (segId, elKey, t, prop = "value", value = 1, easing = "easeInOut") => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const pk = seg.premiumKeyframes || {};
      const elMap = pk[elKey] || {};
      const list = (elMap[prop] || []).filter((k) => Math.abs(k.t - t) >= 0.02);
      list.push({ t: Number(Math.max(0, Math.min(1, t)).toFixed(3)), value, easing });
      list.sort((a, b) => a.t - b.t);
      seg.premiumKeyframes = { ...pk, [elKey]: { ...elMap, [prop]: list } };
      commitProject(next);
    },

    removePremiumKeyframeAt: (segId, elKey, t, fallbackKfs) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const pk = clone(seg.premiumKeyframes || {});
      const base = pk[elKey] && Object.keys(pk[elKey]).length ? clone(pk[elKey]) : clone(fallbackKfs || {});
      if (!Object.keys(base).length) return;
      for (const prop of Object.keys(base)) {
        base[prop] = (base[prop] || []).filter((k: Keyframe) => Math.abs(k.t - t) >= 0.03);
      }
      pk[elKey] = base;
      seg.premiumKeyframes = pk;
      commitProject(next);
    },

    movePremiumKeyframe: (segId, elKey, oldT, newT, fallbackKfs) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const segDur = Math.max(0.05, seg.end - seg.start);
      const clamped = Number(Math.max(0, Math.min(1, newT)).toFixed(3));

      // Materialize built-in/fallback keyframes if user drags a diamond that wasn't stored yet
      const pk = clone(seg.premiumKeyframes || {});
      let elMap = pk[elKey] && Object.keys(pk[elKey]).length ? clone(pk[elKey]) : clone(fallbackKfs || {});
      if (!Object.keys(elMap).length) return;

      for (const prop of Object.keys(elMap)) {
        elMap[prop] = (elMap[prop] || [])
          .map((k: Keyframe) => (Math.abs(k.t - oldT) < 0.03 ? { ...k, t: clamped } : k))
          .sort((a: Keyframe, b: Keyframe) => a.t - b.t);
      }
      pk[elKey] = elMap;
      seg.premiumKeyframes = pk;

      // Live-sync monoKit element entrance delay/duration so dragging keyframes actually retimes the animation!
      if (seg.monoKitConfig && elMap.anim && elMap.anim.length >= 2) {
        const el = seg.monoKitConfig.elements.find((x) => x.id === elKey);
        if (el && el.anim) {
          const t0 = Math.max(0, Math.min(0.95, elMap.anim[0].t));
          const t1 = Math.max(t0 + 0.02, Math.min(1, elMap.anim[elMap.anim.length - 1].t));
          el.anim.delay = Number((t0 * segDur).toFixed(3));
          el.anim.dur = Number(Math.max(0.08, (t1 - t0) * segDur).toFixed(3));
        }
      }

      commitProject(next);
    },

    updatePremiumKeyframeEasing: (segId, elKey, t, easing, fallbackKfs) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const pk = clone(seg.premiumKeyframes || {});
      const base = pk[elKey] && Object.keys(pk[elKey]).length ? clone(pk[elKey]) : clone(fallbackKfs || {});
      if (!Object.keys(base).length) return;
      for (const prop of Object.keys(base)) {
        base[prop] = (base[prop] || []).map((k: Keyframe) => (Math.abs(k.t - t) < 0.03 ? { ...k, easing } : k));
      }
      pk[elKey] = base;
      seg.premiumKeyframes = pk;
      commitProject(next);
    },

    setPremiumElementTiming: (segId, elKey, start, end, pushUndo = true) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const s = Number(Math.max(0, Math.min(0.98, start)).toFixed(3));
      const e = Number(Math.max(s + 0.02, Math.min(1, end)).toFixed(3));
      seg.premiumTimingOverrides = {
        ...(seg.premiumTimingOverrides || {}),
        [elKey]: { start: s, end: e },
      };
      // Live-sync monoKit element delay so native entrance animation travels intact with the trimmed bar
      if (seg.monoKitConfig) {
        const el = seg.monoKitConfig.elements.find((x) => x.id === elKey);
        if (el && el.anim) {
          const segDur = Math.max(0.05, seg.end - seg.start);
          el.anim.delay = Number((s * segDur).toFixed(3));
        }
      }
      if (pushUndo) commitProject(next);
      else set({ project: next });
    },

    togglePremiumElementVisible: (segId, elKey) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const hidden = { ...(seg.premiumHiddenElements || {}) };
      if (seg.monoKitConfig) {
        const el = seg.monoKitConfig.elements.find((x) => x.id === elKey);
        if (el) {
          const nextVis = el.visible === false;
          el.visible = nextVis;
          if (nextVis) delete hidden[elKey];
          else hidden[elKey] = true;
          seg.premiumHiddenElements = hidden;
          commitProject(next);
          return;
        }
      }
      if (hidden[elKey]) delete hidden[elKey];
      else hidden[elKey] = true;
      seg.premiumHiddenElements = hidden;
      commitProject(next);
    },

    updateSegmentTransitionDuration: (segId, which, duration, pushUndo = true) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const clamped = Number(Math.max(0.05, Math.min(4.0, duration)).toFixed(2));
      if (which === "in" && seg.transitionIn) {
        seg.transitionIn = { ...seg.transitionIn, duration: clamped };
      } else if (which === "out" && seg.transitionOut) {
        seg.transitionOut = { ...seg.transitionOut, duration: clamped };
      }
      if (pushUndo) commitProject(next);
      else set({ project: next });
    },

    updateLayerTrim: (segId, layerId, start, end, pushUndo = true) => {
      const next = clone(get().project);
      const seg = next.segments.find((s) => s.id === segId);
      if (!seg) return;
      const layer = findLayerById(seg.layers, layerId);
      if (!layer) return;
      const oldS = layer.start;
      const oldE = layer.end;
      const s = Number(Math.max(0, Math.min(0.98, start)).toFixed(3));
      const e = Number(Math.max(s + 0.02, Math.min(1, end)).toFixed(3));
      const delta = s - oldS;
      const isSlide = Math.abs((e - s) - (oldE - oldS)) < 0.008 && Math.abs(delta) > 0.0005;
      layer.start = s;
      layer.end = e;
      // Preserve relative keyframes when sliding a layer clip bar horizontally
      if (isSlide && layer.keyframes) {
        const nk: Layer["keyframes"] = {};
        for (const [prop, list] of Object.entries(layer.keyframes)) {
          const arr = Array.isArray(list) ? list : [];
          nk[prop] = arr
            .map((k: Keyframe) => ({ ...k, t: Number(Math.max(0, Math.min(1, k.t + delta)).toFixed(3)) }))
            .sort((a: Keyframe, b: Keyframe) => a.t - b.t);
        }
        layer.keyframes = nk;
      }
      if (pushUndo) commitProject(next);
      else set({ project: next });
    },
  };
});
