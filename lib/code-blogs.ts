export interface CodeBlogSection {
  id: string;
  heading: string;
  body: string;
  imageUrl?: string | null;
  storagePath?: string | null;
  imageCaption?: string | null;
}

export interface GameCodeBlogRecord {
  universeId: string;
  slug: string;
  customIntro?: string | null;
  relatedCodesNote?: string | null;
  sections: CodeBlogSection[];
  updatedAt: string;
  updatedBy: string;
}

const PRIVATE_OR_LOCAL_HOST_REGEX =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\]|172\.(1[6-9]|2[0-9]|3[01])\.)/i;

export const VALID_SCREENSHOT_PATH_REGEX =
  /^universe-[0-9]+\/[a-zA-Z0-9._-]+$/;

/**
 * Strictly validates screenshot URLs for safe rendering with Next.js <Image>.
 * Only allows HTTPS images hosted on Supabase Storage public buckets or Roblox CDN.
 */
export function parseSafeScreenshotUrl(raw?: string | null): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;

    const host = parsed.hostname.toLowerCase();
    if (PRIVATE_OR_LOCAL_HOST_REGEX.test(host)) return null;

    const isSupabasePublicStorage =
      host.endsWith('.supabase.co') &&
      parsed.pathname.startsWith('/storage/v1/object/public/');
    const isRobloxCdn = host.endsWith('.rbxcdn.com');

    if (!isSupabasePublicStorage && !isRobloxCdn) {
      return null;
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeBlogSections(input: unknown): CodeBlogSection[] {
  if (!Array.isArray(input)) return [];

  const result: CodeBlogSection[] = [];
  for (let i = 0; i < input.length && result.length < 10; i++) {
    const raw = input[i];
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;

    const heading = String(item.heading || '').trim().slice(0, 120);
    const body = String(item.body || '').trim().slice(0, 3500);
    const imageUrl = parseSafeScreenshotUrl(
      typeof item.imageUrl === 'string' ? item.imageUrl : null
    );
    const storagePath =
      imageUrl &&
      typeof item.storagePath === 'string' &&
      VALID_SCREENSHOT_PATH_REGEX.test(item.storagePath)
        ? item.storagePath
        : null;
    const imageCaption =
      imageUrl && typeof item.imageCaption === 'string'
        ? item.imageCaption.trim().slice(0, 180) || null
        : null;

    // Require at least a heading, body paragraph, or uploaded screenshot
    if (!heading && !body && !imageUrl) continue;

    const rawId = String(item.id || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 48);

    result.push({
      id: rawId || `section-${i + 1}`,
      heading,
      body,
      imageUrl,
      storagePath,
      imageCaption,
    });
  }

  return result;
}

/**
 * Splits multi-paragraph editorial prose safely into plain text paragraphs.
 */
export function splitBlogParagraphs(text?: string | null): string[] {
  if (!text) return [];
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}
