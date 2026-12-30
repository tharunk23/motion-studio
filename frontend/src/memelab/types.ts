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
