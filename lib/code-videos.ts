export type CodeVideoSourceType =
  | 'upload'
  | 'youtube'
  | 'vimeo'
  | 'streamable'
  | 'direct';

export interface CodeVideoChapter {
  time: string;
  seconds: number;
  label: string;
}

export interface GameCodeVideoRecord {
  universeId: string;
  slug: string;
  sourceType: CodeVideoSourceType;
  /** Safe playback URL: Supabase public MP4/WebM URL, direct HTTPS video URL, or canonical embed URL */
  videoUrl: string;
  /** Optional original watch URL (e.g. YouTube watch URL) */
  watchUrl?: string | null;
  /** Supabase Storage object path inside the code-videos bucket when uploaded */
  storagePath?: string | null;
  title: string;
  description: string;
  codeRevealHint?: string | null;
  posterUrl?: string | null;
  durationSeconds?: number | null;
  chapters?: CodeVideoChapter[];
  /** When true, hides the empty "No active codes" box when 0 text codes exist */
  videoFirstMode: boolean;
  /** When true, hides the text codes section so viewers watch the video for the code */
  hideTextCodes: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface ParsedVideoUrlResult {
  ok: true;
  sourceType: CodeVideoSourceType;
  videoUrl: string;
  watchUrl: string;
  posterUrl?: string | null;
}

export interface ParsedVideoUrlError {
  ok: false;
  error: string;
}

function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '169.254.169.254' ||
    h.startsWith('10.') ||
    h.startsWith('192.168.') ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(h) ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  );
}

/**
 * Strictly validates and normalizes a video URL (YouTube, YouTube Shorts, Vimeo,
 * Streamable, or direct HTTPS MP4/WebM/MOV URL). Blocks javascript:, data:, and private hosts.
 */
export function parseSafeVideoUrl(
  rawInput: string
): ParsedVideoUrlResult | ParsedVideoUrlError {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Please enter a valid HTTPS video URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL format. Include https:// at the start.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only secure https:// video URLs are allowed.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (isBlockedHost(host)) {
    return { ok: false, error: 'Local or private network URLs are not allowed.' };
  }

  // 1. YouTube (watch, shorts, embed, live, youtu.be)
  if (
    host === 'youtube.com' ||
    host === 'www.youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtu.be' ||
    host === 'www.youtube-nocookie.com' ||
    host === 'youtube-nocookie.com'
  ) {
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = parsed.pathname.split('/').filter(Boolean)[0] || '';
    } else if (parsed.pathname.startsWith('/shorts/')) {
      videoId = parsed.pathname.split('/')[2] || '';
    } else if (parsed.pathname.startsWith('/embed/')) {
      videoId = parsed.pathname.split('/')[2] || '';
    } else if (parsed.pathname.startsWith('/live/')) {
      videoId = parsed.pathname.split('/')[2] || '';
    } else {
      videoId = parsed.searchParams.get('v') || '';
    }

    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      return {
        ok: false,
        error: 'Could not extract a valid 11-character YouTube video ID from that link.',
      };
    }

    return {
      ok: true,
      sourceType: 'youtube',
      videoUrl: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1`,
      watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
      posterUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    };
  }

  // 2. Vimeo
  if (host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com') {
    const segments = parsed.pathname.split('/').filter(Boolean);
    const idCandidate =
      segments[0] === 'video' ? segments[1] : segments[segments.length - 1];
    if (!idCandidate || !/^[0-9]{6,14}$/.test(idCandidate)) {
      return { ok: false, error: 'Could not extract a valid Vimeo video ID.' };
    }
    return {
      ok: true,
      sourceType: 'vimeo',
      videoUrl: `https://player.vimeo.com/video/${idCandidate}?dnt=1`,
      watchUrl: `https://vimeo.com/${idCandidate}`,
    };
  }

  // 3. Streamable
  if (host === 'streamable.com' || host === 'www.streamable.com') {
    const segments = parsed.pathname.split('/').filter(Boolean);
    const idCandidate = segments[0] === 'e' ? segments[1] : segments[0];
    if (!idCandidate || !/^[a-zA-Z0-9]{4,16}$/.test(idCandidate)) {
      return { ok: false, error: 'Could not extract a valid Streamable video ID.' };
    }
    return {
      ok: true,
      sourceType: 'streamable',
      videoUrl: `https://streamable.com/e/${idCandidate}`,
      watchUrl: `https://streamable.com/${idCandidate}`,
    };
  }

  // 4. Direct HTTPS video file (MP4, WebM, MOV, or Supabase Storage public URL)
  const lowerPath = parsed.pathname.toLowerCase();
  const isVideoExt =
    lowerPath.endsWith('.mp4') ||
    lowerPath.endsWith('.webm') ||
    lowerPath.endsWith('.mov') ||
    lowerPath.endsWith('.m4v') ||
    lowerPath.includes('/storage/v1/object/public/code-videos/');

  if (!isVideoExt) {
    return {
      ok: false,
      error:
        'Paste a YouTube, YouTube Shorts, Vimeo, Streamable, or direct .mp4 / .webm video link, or upload a video file directly.',
    };
  }

  return {
    ok: true,
    sourceType: lowerPath.includes('/storage/v1/object/public/code-videos/')
      ? 'upload'
      : 'direct',
    videoUrl: parsed.toString(),
    watchUrl: parsed.toString(),
  };
}

export function parseSafePosterUrl(rawInput?: string | null): string | null {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (isBlockedHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function parseChaptersInput(rawText: string): CodeVideoChapter[] {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const chapters: CodeVideoChapter[] = [];
  for (const line of lines) {
    const match = line.match(/^(\d{1,2}:\d{2})\s*[-–—|]?\s*(.+)$/);
    if (!match) continue;
    const [, timeStr, labelRaw] = match;
    const [minsStr, secsStr] = timeStr.split(':');
    const mins = Number(minsStr);
    const secs = Number(secsStr);
    if (!Number.isFinite(mins) || !Number.isFinite(secs) || secs >= 60) continue;
    const label = labelRaw.trim().slice(0, 80);
    if (!label) continue;
    chapters.push({
      time: `${mins}:${String(secs).padStart(2, '0')}`,
      seconds: mins * 60 + secs,
      label,
    });
    if (chapters.length >= 10) break;
  }
  return chapters;
}

export function formatIsoDuration(seconds?: number | null): string | undefined {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins > 0) {
    return `PT${mins}M${secs}S`;
  }
  return `PT${secs}S`;
}
