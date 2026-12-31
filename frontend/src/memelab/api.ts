import type {
  ExtractResponse,
  FolderListResponse,
  MemeLabHealth,
  MemeLabPlatform,
  SaveMediaRequest,
  SaveMediaResponse,
} from "./types";

const BASE = "/memelab-api";

export function detectPlatformClient(url: string): MemeLabPlatform {
  const u = url.trim();
  if (/instagram\.com/i.test(u)) return "instagram";
  if (/snapchat\.com|t\.snapchat\.com/i.test(u)) return "snapchat";
  if (/youtube\.com|youtu\.be/i.test(u)) return "youtube";
  if (/twitter\.com|x\.com/i.test(u)) return "twitter";
  if (/pinterest\.|pin\.it\//i.test(u)) return "pinterest";
  return "auto";
}

export async function fetchHealth(): Promise<MemeLabHealth> {
  const r = await fetch(`${BASE}/health`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export async function extractMedia(url: string, platform: MemeLabPlatform): Promise<ExtractResponse> {
  const endpoint =
    platform === "instagram"
      ? `${BASE}/instagram`
      : platform === "snapchat"
      ? `${BASE}/snapchat`
      : platform === "youtube"
      ? `${BASE}/youtube`
      : platform === "twitter"
      ? `${BASE}/twitter`
      : platform === "pinterest"
      ? `${BASE}/pinterest`
      : `${BASE}/extract`;

  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: url.trim() }),
    });
  } catch {
    throw new Error(
      "Cannot reach MemeLab localhost server (port 5050). Start it in a terminal: cd memelab-server && npm start"
    );
  }

  let data: ExtractResponse | null = null;
  try {
    data = await res.json();
  } catch {
    /* ignore */
  }

  if (!res.ok || !data || data.success === false) {
    throw new Error(data?.error || `Extraction failed (HTTP ${res.status})`);
  }
  return data;
}

export function proxyUrl(rawUrl: string): string {
  return `${BASE}/proxy?url=${encodeURIComponent(rawUrl)}`;
}

export function remotePreviewUrl(rawUrl: string): string {
  return `${BASE}/remote-preview?url=${encodeURIComponent(rawUrl)}`;
}

export function proxyDownloadUrl(rawUrl: string, filename: string): string {
  return `${BASE}/proxy?url=${encodeURIComponent(rawUrl)}&dl=1&filename=${encodeURIComponent(filename)}`;
}

export function ytStreamUrl(vid: string, formatId: string, dl = false, filename = ""): string {
  const params = new URLSearchParams({ vid, formatId });
  if (dl) {
    params.set("dl", "1");
    if (filename) params.set("filename", filename);
  }
  return `${BASE}/yt-stream?${params.toString()}`;
}

export function ytMuxUrl(
  permalink: string,
  formatId: string,
  mode: "video" | "audio" | "mp3",
  filename: string,
  height?: number | null
): string {
  const params = new URLSearchParams({
    url: permalink,
    formatId,
    mode,
    filename,
  });
  if (height && Number.isFinite(height)) {
    params.set("height", String(height));
  }
  return `${BASE}/yt-mux?${params.toString()}`;
}

export function hlsDownloadUrl(rawUrl: string, filename: string): string {
  const params = new URLSearchParams({ url: rawUrl, filename });
  return `${BASE}/hls-download?${params.toString()}`;
}

export function triggerDownload(href: string, filename?: string): void {
  const a = document.createElement("a");
  a.href = href;
  if (filename) a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function safeName(text: string, fallback = "memelab"): string {
  return (
    (text || fallback)
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 60)
      .replace(/^-|-$/g, "") || fallback
  );
}

export function formatCount(n?: number | null): string {
  if (n === null || n === undefined) return "";
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

export async function fetchFolders(): Promise<FolderListResponse> {
  const r = await fetch(`${BASE}/folders`);
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.ok) throw new Error(d?.error || `Failed to load folders (HTTP ${r.status})`);
  return d;
}

export async function createSaveFolder(name: string): Promise<FolderListResponse & { created: { relPath: string; fullPath: string } }> {
  const r = await fetch(`${BASE}/folders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: name.trim() }),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.ok) throw new Error(d?.error || `Failed to create folder (HTTP ${r.status})`);
  return d;
}

export async function uploadLocalMedia(file: File): Promise<{
  ok: boolean;
  localId: string;
  kind: "video" | "image";
  ext: string;
  filename: string;
  originalName: string;
  sizeBytes: number;
  sizeH: string | null;
  durationHint?: number | null;
  width?: number | null;
  height?: number | null;
  needsTranscode?: boolean;
  previewUrl: string;
  fallbackPreviewUrl?: string;
  downloadUrl: string;
}> {
  const r = await fetch(`${BASE}/upload-local?filename=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.ok) throw new Error(d?.error || `Local upload failed (HTTP ${r.status})`);
  return d;
}

export async function saveMediaToFolder(payload: SaveMediaRequest): Promise<SaveMediaResponse> {
  const r = await fetch(`${BASE}/save-media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.ok) throw new Error(d?.error || `Save failed (HTTP ${r.status})`);
  return d;
}
