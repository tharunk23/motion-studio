import type {
  AspectConfig, AudioClip, CustomFontAsset, LibraryAudioItem, LibraryVideoItem, Palette, Project, TemplateDef, TranscriptCue, UploadedImageAsset,
} from "../types/scene";

export const api = {
  async health(): Promise<{
    status: string;
    ffmpegAvailable: boolean;
    geminiConfigured: boolean;
    geminiModel: string;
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

  async listLibraryImages(): Promise<Array<{ name: string; folder: string; url: string; cutoutUrl: string | null }>> {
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
    audioUrl: string | null;
    audioName: string | null;
    audioDuration: number | null;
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
    audioClips?: AudioClip[]
  ): Promise<{ jobId: string; encoder: string }> {
    const fd = new FormData();
    fd.append("fps", String(fps));
    fd.append("duration", String(duration));
    if (audioUrl) fd.append("audio_url", audioUrl);
    if (audioClips && audioClips.length > 0) fd.append("audio_clips_json", JSON.stringify(audioClips));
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
};
