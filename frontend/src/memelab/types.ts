export type MemeLabPlatform =
  | "auto"
  | "instagram"
  | "snapchat"
  | "youtube"
  | "twitter"
  | "pinterest";

export interface ResolutionOption {
  width: number | null;
  height: number | null;
  label: string;
  url: string;
}

export interface VideoVariantOption {
  key?: string;
  label: string;
  url: string;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  isMp4?: boolean;
  isHls?: boolean;
}

export interface MediaItem {
  type: "video" | "image" | "audio";
  label: string;
  url: string;
  thumb?: string | null;
  isHls?: boolean;
  duration?: number | null;
  dimensions?: { width: number; height: number } | null;
  video_view_count?: number | null;
  available_resolutions?: ResolutionOption[];
  display_resources?: ResolutionOption[];
  thumbnail_resources?: ResolutionOption[];
  video_formats?: VideoVariantOption[];
  __typename?: string;
  id?: string | null;
  shortcode?: string | null;
}

export interface OwnerInfo {
  id?: string | null;
  username?: string | null;
  displayName?: string | null;
  is_verified?: boolean;
  is_private?: boolean;
  profile_pic_url?: string;
  followers_count?: number | null;
  posts_count?: number | null;
  url?: string | null;
}

export interface MusicInfo {
  artist_name: string | null;
  song_name: string | null;
  uses_original_audio: boolean;
}

export interface YouTubeVideoFormat {
  formatId: string;
  quality: string;
  height: number | null;
  width?: number | null;
  fps: number | null;
  vcodec: string | null;
  acodec: string | null;
  codecLabel?: string | null;
  ext: string;
  filesize: number | null;
  filesizeH: string | null;
  url: string;
  hasAudio: boolean;
  muxRequired: boolean;
}

export interface YouTubeAudioFormat {
  formatId: string;
  quality: string;
  abr: number | null;
  acodec: string | null;
  codecLabel?: string | null;
  ext: string;
  filesize: number | null;
  filesizeH: string | null;
  url: string;
}

export interface ExtractResponse {
  success: boolean;
  platform: string;
  contentType?: string;
  type?: string;
  id?: string | null;
  shortcode?: string;
  title?: string | null;
  caption?: string | null;
  description?: string | null;
  permalink?: string | null;
  shortUrl?: string | null;
  embedUrl?: string | null;
  board?: string | null;
  timestamp?: number | null;
  duration?: number | null;
  durationH?: string | null;
  uploadDate?: string | null;
  likes_count?: number | null;
  comments_count?: number | null;
  retweet_count?: number | null;
  video_view_count?: number | null;
  viewCount?: number | null;
  viewCountH?: string | null;
  isLive?: boolean;
  isShort?: boolean;
  ffmpegAvailable?: boolean;
  thumbnail?: string | null;
  thumbnails?: ResolutionOption[];
  owner?: OwnerInfo | null;
  music?: MusicInfo | null;
  totalItems?: number;
  totalVideos?: number;
  totalImages?: number;
  items: MediaItem[];
  allVideos?: string[];
  combinedFormats?: YouTubeVideoFormat[];
  videoFormats?: YouTubeVideoFormat[];
  audioFormats?: YouTubeAudioFormat[];
  source?: string;
  error?: string;
}

export interface MemeLabHealth {
  ok: boolean;
  status: string;
  ts: number;
  tools: {
    chrome: {
      available: boolean;
      executablePath: string | null;
      running: boolean;
    };
    ytdlp: string | null;
    ffmpeg: string | null;
    cookies: {
      youtube: boolean;
      instagram: boolean;
    };
  };
}

export interface HistoryEntry {
  url: string;
  platform: string;
  label: string;
  thumb?: string | null;
  ts: number;
}

export interface SaveFolderInfo {
  name: string;
  relPath: string;
  fullPath: string;
  fileCount: number;
}

export interface FolderListResponse {
  ok: boolean;
  rootDir: string;
  excluded: string[];
  folders: SaveFolderInfo[];
}

export interface CropRect {
  enabled: boolean;
  x: number; // normalized 0..1
  y: number;
  w: number;
  h: number;
}

export interface SaveMediaRequest {
  folder: string;
  filename: string;
  overwrite?: boolean;
  kind: "image" | "video" | "audio";
  url?: string;
  source?: "direct" | "youtube" | "hls" | "local";
  localId?: string;
  youtubeUrl?: string;
  formatId?: string;
  height?: number | null;
  mode?: "video" | "audio" | "mp3";
  title?: string;
  platform?: string;
  tags?: string[];
  durationHint?: number | null;
  includeAudio?: boolean;
  crop?: CropRect;
  trim?: {
    enabled: boolean;
    start: number;
    end: number;
    fastCopy: boolean;
  };
}

export interface SaveMediaResponse {
  ok: boolean;
  folder: string;
  filename: string;
  savedPath: string;
  workspaceUrl?: string;
  metaPath?: string | null;
  sizeBytes: number;
  sizeH: string | null;
  trimmed: boolean;
  cropped?: boolean;
  hasAudio?: boolean;
  method: string;
  error?: string;
}

export interface SaveModalTarget {
  kind: "image" | "video" | "audio";
  title: string;
  defaultFilename: string;
  extHint: string;
  previewSrc: string;
  fallbackPreviewSrc?: string;
  poster?: string;
  isHls?: boolean;
  rawUrl: string;
  browserDownloadHref: string;
  source: "direct" | "youtube" | "hls" | "local";
  localId?: string;
  youtubeUrl?: string;
  youtubeVideoId?: string;
  embedUrl?: string;
  needsTranscode?: boolean;
  formatId?: string;
  height?: number | null;
  mode?: "video" | "audio" | "mp3";
  durationHint?: number | null;
  qualityLabel?: string;
}
