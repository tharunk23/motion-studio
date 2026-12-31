import type {
  AspectConfig, AudioClip, CustomFontAsset, DirectorPlan, DirectorPromptItem, HopEffectItem,
  LibraryAudioItem, LibraryVideoItem, Palette, Project, QAReport, SfxItem, ShotListItem,
  StockSearchResult, StylePackInfo, TasteStyle, TemplateDef, TranscriptCue, UploadedImageAsset,
  VideoCueAsset,
} from "../types/scene";

export const api = {
  async health(): Promise<{
    status: string;
    ffmpegAvailable: boolean;
    ffprobeAvailable?: boolean;
    ytdlpAvailable?: boolean;
    memelabOnline?: boolean;
    geminiConfigured: boolean;
    geminiModel: string;
    pexelsConfigured?: boolean;
    pixabayConfigured?: boolean;
    whisperModel: string;
    rembgModel: string;
  }> {
    const r = await fetch("/api/health");
    if (!r.ok) throw new Error("Backend offline");
    return r.json();
  },

  async listTemplates(): Promise<TemplateDef[]> {
    const r = await fetch("/api/templates");
    if (!r.ok) throw new Error("Failed to load templates");
    const d = await r.json();
    return d.templates || [];
  },

  async listTemplatesWithPacks(): Promise<{ templates: TemplateDef[]; packs: StylePackInfo[] }> {
    const r = await fetch("/api/templates");
    if (!r.ok) throw new Error("Failed to load templates");
    const d = await r.json();
    return { templates: d.templates || [], packs: d.packs || [] };
  },

  async listSfx(): Promise<SfxItem[]> {
    const r = await fetch("/api/sfx");
    if (!r.ok) return [];
    const d = await r.json();
    return d.sfx || [];
  },

  async getShotList(payload: {
    transcriptText: string;
    cues: TranscriptCue[];
    images: UploadedImageAsset[];
    videos: VideoCueAsset[];
  }): Promise<{ duration: number; totalBeats: number; missingAssets: number; items: ShotListItem[] }> {
    const r = await fetch("/api/planner/shot-list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Shot list failed");
    return r.json();
  },

  async computeRoughCut(payload: {
    url: string;
    duration?: number;
    words?: { word: string; start: number; end: number }[];
    minSilenceDur?: number;
    removeFillers?: boolean;
  }): Promise<{
    originalDuration: number;
    newDuration: number;
    savedSeconds: number;
    silenceCount: number;
    fillerCount: number;
    keeps: Array<{ sourceStart: number; sourceEnd: number; start: number; end: number }>;
  }> {
    const r = await fetch("/api/audio/rough-cut", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Rough-cut failed");
    return r.json();
  },

  async detectBeats(url: string): Promise<{ bpm: number; beats: number[] }> {
    const r = await fetch("/api/audio/beats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Beat detection failed");
    return r.json();
  },

  async batchCutout(urls: string[], modelName = "silueta"): Promise<Array<{ url: string; ok: boolean; cutoutUrl?: string; error?: string }>> {
    const r = await fetch("/api/assets/batch-cutout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls, modelName }),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Batch cutout failed");
    const d = await r.json();
    return d.results || [];
  },

  async searchAssets(query: string, kind = "all"): Promise<{
    results: StockSearchResult[];
    providers: { local: boolean; pexels: boolean; pixabay: boolean };
  }> {
    const r = await fetch("/api/assets/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, kind }),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Asset search failed");
    return r.json();
  },

  async fetchStockAsset(payload: {
    url: string;
    kind: "image" | "video";
    title: string;
    folder?: string;
    source?: string;
    removeBg?: boolean;
  }): Promise<{ url: string; cutoutUrl?: string | null; filename: string; folder: string; title: string }> {
    const r = await fetch("/api/assets/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Download failed");
    return r.json();
  },

  async importTemplateFile(file: File): Promise<TemplateDef> {
    const fd = new FormData();
    fd.append("file", file);
    const r = await fetch("/api/templates/import", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "Template import failed");
    const d = await r.json();
    return d.template;
  },

  async saveCustomTemplate(tpl: TemplateDef): Promise<{ template: TemplateDef; folder: string }> {
    const r = await fetch("/api/templates/custom", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tpl),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Failed to save custom template");
    return r.json();
  },

  async deleteCustomTemplate(id: string): Promise<void> {
    const r = await fetch(`/api/templates/custom/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!r.ok) throw new Error((await r.json()).detail || "Failed to delete custom template");
  },

  async uploadAudioClip(file: File): Promise<{
    audioId: string;
    name: string;
    url: string;
    duration: number;
    peaks: number[];
  }> {
    const fd = new FormData();
    fd.append("file", file);
    const r = await fetch("/api/audio/upload", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "Audio upload failed");
    return r.json();
  },

  async listLibraryAudio(): Promise<LibraryAudioItem[]> {
    const r = await fetch("/api/library-audio");
    if (!r.ok) return [];
    const d = await r.json();
    return d.audio || [];
  },

  async getAudioWaveform(url: string, bins = 160): Promise<{ peaks: number[]; duration: number }> {
    const name = url.split("/").pop() || "";
    if (!name) return { peaks: [], duration: 0 };
    const r = await fetch(`/api/audio/waveform/${encodeURIComponent(name)}?bins=${bins}`);
    if (!r.ok) return { peaks: [], duration: 0 };
    return r.json();
  },

  async uploadVideo(file: File): Promise<LibraryVideoItem & { assetId: string }> {
    const fd = new FormData();
    fd.append("file", file);
    const r = await fetch("/api/videos/upload", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "Video upload failed");
    const d = await r.json();
    return { ...d, folder: "videos" };
  },

  async listLibraryVideos(): Promise<LibraryVideoItem[]> {
    const r = await fetch("/api/library-videos");
    if (!r.ok) return [];
    const d = await r.json();
    return d.videos || [];
  },

  async transcribeAudio(file: File, modelSize?: string): Promise<{
    audioUrl: string;
    audioName: string;
    duration: number;
    text: string;
    cues: TranscriptCue[];
  }> {
    const fd = new FormData();
    fd.append("file", file);
    if (modelSize) fd.append("model_size", modelSize);
    const r = await fetch("/api/transcribe", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "Transcription failed");
    return r.json();
  },

  async parseTranscript(text: string, file?: File): Promise<{
    cues: TranscriptCue[];
    duration: number;
    text: string;
  }> {
    const fd = new FormData();
    if (file) fd.append("file", file);
    else fd.append("text", text);
    const r = await fetch("/api/parse-transcript", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "Transcript parse failed");
    return r.json();
  },

  async uploadImage(
    file: File,
    name: string,
    removeBg: boolean,
    modelName: string,
    useAt: number | null,
    endAt: number | null
  ): Promise<UploadedImageAsset> {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("name", name);
    fd.append("remove_bg", String(removeBg));
    fd.append("model_name", modelName);
    if (useAt !== null) fd.append("use_at", String(useAt));
    if (endAt !== null) fd.append("end_at", String(endAt));
    const r = await fetch("/api/images/upload", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "Image upload failed");
    return r.json();
  },

  async rerunCutout(url: string, modelName: string): Promise<string> {
    const fd = new FormData();
    fd.append("url", url);
    fd.append("model_name", modelName);
    const r = await fetch("/api/images/remove-bg", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "Cutout failed");
    const d = await r.json();
    return d.cutoutUrl;
  },

  async listLibraryImages(): Promise<Array<{ name: string; folder: string; url: string; cutoutUrl: string | null; tags?: string[]; platform?: string }>> {
    const r = await fetch("/api/library-images");
    if (!r.ok) return [];
    const d = await r.json();
    return d.images || [];
  },

  async removeBgLibrary(url: string, modelName: string): Promise<string> {
    const fd = new FormData();
    fd.append("url", url);
    fd.append("model_name", modelName);
    const r = await fetch("/api/library-images/remove-bg", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "Cutout failed");
    const d = await r.json();
    return d.cutoutUrl;
  },

  async listFonts(): Promise<CustomFontAsset[]> {
    const r = await fetch("/api/fonts");
    if (!r.ok) return [];
    const d = await r.json();
    return d.fonts || [];
  },

  async uploadFont(file: File, family: string): Promise<CustomFontAsset> {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("family", family);
    const r = await fetch("/api/fonts/upload", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "Font upload failed");
    return r.json();
  },

  async generateProject(payload: {
    title: string;
    transcriptText: string;
    cues: TranscriptCue[];
    images: UploadedImageAsset[];
    videos?: VideoCueAsset[];
    audioUrl: string | null;
    audioName: string | null;
    audioDuration: number | null;
    musicUrl?: string | null;
    stylePack?: string;
    includeCaptions?: boolean;
    captionStyle?: string;
    autoSfx?: boolean;
    duckMusic?: boolean;
    aspect: AspectConfig;
    fps: 24 | 30 | 60;
    useGemini: boolean;
    geminiApiKey?: string;
    palette: Palette;
  }): Promise<Project> {
    const r = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Auto-generation failed");
    const d = await r.json();
    return d.project;
  },

  async saveProject(project: Project): Promise<void> {
    const r = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(project),
    });
    if (!r.ok) throw new Error("Failed to save project");
  },

  async listProjects(): Promise<Array<{ id: string; title: string; duration: number; aspect?: AspectConfig }>> {
    const r = await fetch("/api/projects");
    if (!r.ok) return [];
    const d = await r.json();
    return d.projects || [];
  },

  async getProject(id: string): Promise<Project> {
    const r = await fetch(`/api/projects/${encodeURIComponent(id)}`);
    if (!r.ok) throw new Error("Project not found");
    const d = await r.json();
    return d.project;
  },

  async exportStreamInit(
    fps: number,
    audioUrl: string | null,
    duration: number,
    audioClips?: AudioClip[],
    videoAudioClips?: Array<{
      url: string;
      start: number;
      end: number;
      sourceStart: number;
      sourceEnd: number | null;
      volume: number;
      muted: boolean;
      playbackRate: number;
    }>,
    duckMusic?: boolean,
    normalizeLoudness?: boolean,
    silenceRanges?: Array<{ start: number; end: number }>
  ): Promise<{ jobId: string; encoder: string }> {
    const fd = new FormData();
    fd.append("fps", String(fps));
    fd.append("duration", String(duration));
    if (audioUrl) fd.append("audio_url", audioUrl);
    if (audioClips && audioClips.length > 0) fd.append("audio_clips_json", JSON.stringify(audioClips));
    if (videoAudioClips && videoAudioClips.length > 0) fd.append("video_audio_json", JSON.stringify(videoAudioClips));
    if (duckMusic) fd.append("duck_music", "true");
    if (normalizeLoudness) fd.append("normalize_loudness", "true");
    if (silenceRanges && silenceRanges.length > 0) fd.append("silence_ranges_json", JSON.stringify(silenceRanges));
    const r = await fetch("/api/export/stream/init", { method: "POST", body: fd });
    if (!r.ok) {
      let msg = `Stream init failed (HTTP ${r.status})`;
      try { msg = (await r.json()).detail || msg; } catch { /* ignore */ }
      throw new Error(msg);
    }
    return r.json();
  },

  async exportStreamBatch(jobId: string, batchIndex: number, frameCount: number, payload: Uint8Array): Promise<void> {
    const url = `/api/export/stream/batch?job_id=${encodeURIComponent(jobId)}&batch_index=${batchIndex}&frame_count=${frameCount}`;
    const body = payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength) as ArrayBuffer;
    let lastErr = "Batch upload failed";
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body,
        });
        if (r.ok) return;
        let detail = `HTTP ${r.status}`;
        try { detail = (await r.json()).detail || detail; } catch { /* ignore */ }
        lastErr = `Batch #${batchIndex} failed: ${detail}`;
        if (r.status === 404 || r.status === 400) break;
      } catch (e: unknown) {
        lastErr = `Batch #${batchIndex} network error: ${e instanceof Error ? e.message : String(e)}`;
      }
      await new Promise((res) => setTimeout(res, 300 * (attempt + 1) * (attempt + 1)));
    }
    throw new Error(lastErr);
  },

  async exportStreamFinalize(jobId: string): Promise<{ downloadUrl: string; encoder: string; sizeBytes: number; framesWritten: number }> {
    const fd = new FormData();
    fd.append("job_id", jobId);
    const r = await fetch("/api/export/stream/finalize", { method: "POST", body: fd });
    if (!r.ok) {
      let msg = `MP4 finalize failed (HTTP ${r.status})`;
      try { msg = (await r.json()).detail || msg; } catch { /* ignore */ }
      throw new Error(msg);
    }
    return r.json();
  },

  async exportStreamCancel(jobId: string): Promise<void> {
    const fd = new FormData();
    fd.append("job_id", jobId);
    try {
      await fetch("/api/export/stream/cancel", { method: "POST", body: fd });
    } catch {
      /* ignore cancel errors */
    }
  },

  async exportInit(): Promise<string> {
    const r = await fetch("/api/export/init", { method: "POST" });
    if (!r.ok) throw new Error("Failed to init export");
    return (await r.json()).jobId;
  },

  async exportFrame(jobId: string, index: number, blob: Blob): Promise<void> {
    const fd = new FormData();
    fd.append("job_id", jobId);
    fd.append("index", String(index));
    fd.append("frame", blob, `frame_${index}.jpg`);
    const r = await fetch("/api/export/frame", { method: "POST", body: fd });
    if (!r.ok) throw new Error("Frame upload failed");
  },

  async exportFinalize(jobId: string, fps: number, audioUrl: string | null, duration: number): Promise<{
    downloadUrl: string;
    encoder: string;
    sizeBytes: number;
  }> {
    const fd = new FormData();
    fd.append("job_id", jobId);
    fd.append("fps", String(fps));
    fd.append("duration", String(duration));
    if (audioUrl) fd.append("audio_url", audioUrl);
    const r = await fetch("/api/export/finalize", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "MP4 finalize failed");
    return r.json();
  },

  // --- Exports Listing ---
  async listExports(): Promise<Array<{ filename: string; url: string; downloadUrl: string; sizeBytes: number; duration: number; width: number; height: number }>> {
    const r = await fetch("/api/exports/list");
    if (!r.ok) return [];
    const d = await r.json();
    return d.exports || [];
  },

  // --- Hop Effects & Curated Resources ---
  async getHopEffects(): Promise<{
    effects: HopEffectItem[];
    moments: string[];
    captionStyles: Array<{ id: string; label: string }>;
    resources: { sounds: any[]; fonts: any[]; logos: any[]; musicTip: string };
  }> {
    const r = await fetch("/api/hop-effects");
    if (!r.ok) throw new Error("Failed to load Hop effects catalog");
    return r.json();
  },

  // --- Director Workflow (Stages 1, 2, 3) ---
  async listDirectorProjects(): Promise<Array<{ id: string; title: string; duration: number; beatsCount: number; planApproved: boolean; previewApproved: boolean }>> {
    const r = await fetch("/api/director/projects");
    if (!r.ok) return [];
    return (await r.json()).projects || [];
  },

  async getDirectorProject(id: string): Promise<DirectorPlan> {
    const r = await fetch(`/api/director/projects/${encodeURIComponent(id)}`);
    if (!r.ok) throw new Error("Director project not found");
    return (await r.json()).plan;
  },

  async directorIngest(opts: { file?: File; videoUrl?: string; title?: string; modelSize?: string }): Promise<any> {
    const fd = new FormData();
    if (opts.file) fd.append("file", opts.file);
    if (opts.videoUrl) fd.append("video_url", opts.videoUrl);
    if (opts.title) fd.append("title", opts.title);
    fd.append("model_size", opts.modelSize || "small");
    const r = await fetch("/api/director/ingest", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "Clip ingest failed");
    return r.json();
  },

  async directorCreatePlan(payload: Record<string, any>): Promise<DirectorPlan> {
    const r = await fetch("/api/director/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Plan build failed");
    return (await r.json()).plan;
  },

  async directorUpdatePlan(id: string, patch: Partial<DirectorPlan>): Promise<DirectorPlan> {
    const r = await fetch(`/api/director/projects/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Plan update failed");
    return (await r.json()).plan;
  },

  async directorGeneratePrompts(id: string): Promise<{ imagesDir: string; prompts: DirectorPromptItem[]; phonePhotoBeats: any[] }> {
    const r = await fetch(`/api/director/projects/${encodeURIComponent(id)}/prompts`, { method: "POST" });
    if (!r.ok) throw new Error((await r.json()).detail || "Prompt generation failed");
    return r.json();
  },

  async directorScanImages(id: string): Promise<{ bound: number; filesFound: string[]; plan: DirectorPlan }> {
    const r = await fetch(`/api/director/projects/${encodeURIComponent(id)}/scan-images`, { method: "POST" });
    if (!r.ok) throw new Error((await r.json()).detail || "Image scan failed");
    return r.json();
  },

  async directorUploadBeatImage(id: string, filename: string, file: File): Promise<{ bound: number; plan: DirectorPlan }> {
    const fd = new FormData();
    fd.append("filename", filename);
    fd.append("file", file);
    const r = await fetch(`/api/director/projects/${encodeURIComponent(id)}/upload-image`, { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "Beat image upload failed");
    return r.json();
  },

  async directorRender(id: string, opts: { previewFirst5s: boolean; useSpeakerCutout: boolean; normalizeLoudness: boolean; fps?: number }): Promise<{
    mode: string;
    duration: number;
    filename: string;
    mediaUrl: string;
    downloadUrl: string;
    sizeBytes: number;
    stills: Array<{ index: number; t: number; url: string }>;
  }> {
    const r = await fetch(`/api/director/projects/${encodeURIComponent(id)}/render`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Poster Reel render failed");
    return r.json();
  },

  async directorToStudio(id: string): Promise<Project> {
    const r = await fetch(`/api/director/projects/${encodeURIComponent(id)}/to-studio`, { method: "POST" });
    if (!r.ok) throw new Error((await r.json()).detail || "Convert to studio project failed");
    return (await r.json()).project;
  },

  // --- Taste / House Style Library ---
  async listStyles(): Promise<TasteStyle[]> {
    const r = await fetch("/api/styles");
    if (!r.ok) return [];
    return (await r.json()).styles || [];
  },

  async saveStyle(style: Partial<TasteStyle>): Promise<TasteStyle> {
    const r = await fetch("/api/styles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(style),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Style save failed");
    return (await r.json()).style;
  },

  async appendStyleRule(id: string, time: string, rule: string, addToNever: boolean): Promise<TasteStyle> {
    const r = await fetch(`/api/styles/${encodeURIComponent(id)}/rule`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ time, rule, addToNever }),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Failed to add rule");
    return (await r.json()).style;
  },

  async extractReferenceSheet(file: File): Promise<{ sheetUrl: string; videoUrl: string; intervalSec: number; frames: number }> {
    const fd = new FormData();
    fd.append("file", file);
    const r = await fetch("/api/styles/reference-sheet", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "Reference sheet extraction failed");
    return r.json();
  },

  // --- Checker / Picky-Editor QA ---
  async runQaCheck(payload: { videoUrl: string; directorProjectId?: string; retranscribe?: boolean }): Promise<QAReport> {
    const r = await fetch("/api/qa/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "QA check failed");
    return r.json();
  },

  async uploadAndCheckQa(file: File, directorProjectId?: string, retranscribe = false): Promise<QAReport & { videoUrl: string }> {
    const fd = new FormData();
    fd.append("file", file);
    if (directorProjectId) fd.append("director_project_id", directorProjectId);
    fd.append("retranscribe", String(retranscribe));
    const r = await fetch("/api/qa/upload-and-check", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail || "QA upload check failed");
    return r.json();
  },

  // --- RAW vs EDITED Comparison Exporter ---
  async renderCompareReel(payload: {
    rawUrl: string;
    editedUrl: string;
    headline: string;
    layout: "stacked" | "side_by_side";
    accent: string;
    previewOnly: boolean;
  }): Promise<{
    jobId: string;
    mode: "preview" | "render";
    stills: Array<{ label: string; t: number; url: string }>;
    syncWarning?: string | null;
    durationDeltaSec?: number;
    downloadUrl?: string;
    mediaUrl?: string;
    filename?: string;
    sizeBytes?: number;
  }> {
    const r = await fetch("/api/compare/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error((await r.json()).detail || "Compare render failed");
    return r.json();
  },
};
