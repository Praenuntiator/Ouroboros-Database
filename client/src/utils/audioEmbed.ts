import { resolveMediaUrl } from '../services/archiveClient';

export type ParsedAudioSource =
  | {
      kind: 'youtube';
      videoId: string;
      embedUrl: string;
      externalUrl: string;
      isPlaylist?: boolean;
    }
  | {
      kind: 'soundcloud';
      embedUrl: string;
      externalUrl: string;
      isPlaylist?: boolean;
    }
  | {
      kind: 'direct';
      src: string;
    };

export interface ParseAudioOptions {
  autoplay?: boolean;
}

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_PLAYLIST_RE = /^(?:PL|UU|OLAK5uy_)[A-Za-z0-9_-]{10,60}$/;
const SOUNDCLOUD_HOST_RE = /^(?:www\.|m\.)?soundcloud\.com$/i;
const YOUTUBE_HOST_RE = /^(?:www\.|m\.|music\.)?youtube(?:-nocookie)?\.com$/i;
const YOUTU_BE_HOST_RE = /^(?:www\.)?youtu\.be$/i;

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;

    if (YOUTU_BE_HOST_RE.test(parsed.hostname)) {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
      return YOUTUBE_ID_RE.test(seg) ? seg : null;
    }

    if (YOUTUBE_HOST_RE.test(parsed.hostname)) {
      const v = parsed.searchParams.get('v') ?? '';
      if (YOUTUBE_ID_RE.test(v)) return v;

      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live')) {
        return YOUTUBE_ID_RE.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function extractYouTubePlaylistId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!YOUTUBE_HOST_RE.test(parsed.hostname)) return null;
    const list = parsed.searchParams.get('list') ?? '';
    return YOUTUBE_PLAYLIST_RE.test(list) ? list : null;
  } catch {
    return null;
  }
}

export function isSoundCloudUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (!SOUNDCLOUD_HOST_RE.test(parsed.hostname)) return false;
    const parts = parsed.pathname.split('/').filter(Boolean);
    return parts.length >= 2;
  } catch {
    return false;
  }
}

export function isSoundCloudPlaylistUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (!SOUNDCLOUD_HOST_RE.test(parsed.hostname)) return false;
    const parts = parsed.pathname.split('/').filter(Boolean);
    return parts.length >= 3 && parts[1].toLowerCase() === 'sets';
  } catch {
    return false;
  }
}

function cleanSoundCloudUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  parsed.protocol = 'https:';
  for (const key of Array.from(parsed.searchParams.keys())) {
    if (key.toLowerCase().startsWith('utm_')) {
      parsed.searchParams.delete(key);
    }
  }
  return parsed.toString();
}

export function parseAudioSource(
  rawUrl: string,
  options: ParseAudioOptions = {}
): ParsedAudioSource | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  const autoplay = options.autoplay ?? true;

  if (trimmed.startsWith('/api/media/')) {
    return {
      kind: 'direct',
      src: resolveMediaUrl(trimmed),
    };
  }

  const ytId = extractYouTubeVideoId(trimmed);
  if (ytId) {
    const params = new URLSearchParams({
      enablejsapi: '1',
      autoplay: autoplay ? '1' : '0',
      rel: '0',
      modestbranding: '1',
      playsinline: '1',
    });
    if (typeof window !== 'undefined' && window.location.origin.startsWith('http')) {
      params.set('origin', window.location.origin);
    }
    return {
      kind: 'youtube',
      videoId: ytId,
      embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}?${params.toString()}`,
      externalUrl: `https://www.youtube.com/watch?v=${ytId}`,
    };
  }

  const playlistId = extractYouTubePlaylistId(trimmed);
  if (playlistId) {
    const params = new URLSearchParams({
      list: playlistId,
      enablejsapi: '1',
      autoplay: autoplay ? '1' : '0',
      rel: '0',
      modestbranding: '1',
      playsinline: '1',
    });
    if (typeof window !== 'undefined' && window.location.origin.startsWith('http')) {
      params.set('origin', window.location.origin);
    }
    return {
      kind: 'youtube',
      videoId: playlistId,
      isPlaylist: true,
      embedUrl: `https://www.youtube-nocookie.com/embed/videoseries?${params.toString()}`,
      externalUrl: `https://www.youtube.com/playlist?list=${playlistId}`,
    };
  }

  if (isSoundCloudUrl(trimmed)) {
    const cleanUrl = cleanSoundCloudUrl(trimmed);
    const isPlaylist = isSoundCloudPlaylistUrl(cleanUrl);
    const params = new URLSearchParams({
      url: cleanUrl,
      color: '#92929a',
      auto_play: autoplay ? 'true' : 'false',
      hide_related: 'true',
      show_comments: 'false',
      show_user: 'true',
      show_reposts: 'false',
      show_teaser: 'false',
      visual: 'false',
    });
    return {
      kind: 'soundcloud',
      isPlaylist,
      embedUrl: `https://w.soundcloud.com/player/?${params.toString()}`,
      externalUrl: cleanUrl,
    };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return {
        kind: 'direct',
        src: parsed.toString(),
      };
    }
  } catch {
    return null;
  }

  return null;
}

export function getAudioBadgeLabel(rawUrl: string): string {
  const src = parseAudioSource(rawUrl);
  if (src?.kind === 'youtube') return src.isPlaylist ? 'YT-PL' : 'YT';
  if (src?.kind === 'soundcloud') return src.isPlaylist ? 'SC-PL' : 'SC';
  return 'AUDIO';
}

export type ParsedOpticalSource =
  | {
      kind: 'youtube';
      videoId: string;
      embedUrl: string;
      externalUrl: string;
      isPlaylist?: boolean;
    }
  | {
      kind: 'direct';
      src: string;
    };

export function parseOpticalSource(
  rawUrl: string,
  options: ParseAudioOptions = {}
): ParsedOpticalSource | null {
  const parsed = parseAudioSource(rawUrl, options);
  if (!parsed || parsed.kind === 'soundcloud') return null;
  return parsed;
}
