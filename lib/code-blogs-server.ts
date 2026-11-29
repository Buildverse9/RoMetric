import {
  VALID_SCREENSHOT_PATH_REGEX,
  type GameCodeBlogRecord,
} from './code-blogs';
import {
  isSupabaseConfigured,
  isSupabaseWriteConfigured,
  supabaseRest,
} from './supabase-server';

const CODE_BLOGS_CONFIG_KEY = 'game_code_blogs_v1';
export const CODE_SCREENSHOTS_BUCKET = 'code-screenshots';

type BlogMap = Record<string, GameCodeBlogRecord>;

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

function getSupabaseStorageEnv(): { baseUrl: string; adminKey: string } | null {
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const adminKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (
    !rawUrl ||
    !adminKey ||
    rawUrl.includes('YOUR_PROJECT_REF') ||
    adminKey.includes('YOUR_SUPABASE_')
  ) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    return { baseUrl: parsed.origin, adminKey };
  } catch {
    return null;
  }
}

function buildStorageHeaders(
  adminKey: string,
  contentType?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: adminKey,
    Authorization: `Bearer ${adminKey}`,
  };
  if (contentType) {
    headers['Content-Type'] = contentType;
  }
  return headers;
}

async function readAllBlogsMap(): Promise<BlogMap> {
  if (!isSupabaseConfigured()) return {};
  try {
    const res = await supabaseRest(
      `system_config?select=value&key=eq.${encodeURIComponent(CODE_BLOGS_CONFIG_KEY)}&limit=1`
    );
    if (!res.ok) return {};
    const rows = (await res.json()) as Array<{ value?: unknown }>;
    const raw = rows[0]?.value;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return raw as BlogMap;
  } catch {
    return {};
  }
}

async function writeAllBlogsMap(
  map: BlogMap
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseWriteConfigured()) {
    return {
      ok: false,
      error: 'Supabase write credentials are not configured on the server.',
    };
  }
  try {
    const res = await supabaseRest('system_config?on_conflict=key', {
      method: 'POST',
      requireAdminKey: true,
      headers: {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: [
        {
          key: CODE_BLOGS_CONFIG_KEY,
          value: map,
          updated_at: new Date().toISOString(),
        },
      ],
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        ok: false,
        error: `Failed to save blog content (${res.status}): ${text}`,
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : 'Failed to persist blog content.',
    };
  }
}

export async function fetchGameCodeBlog(
  universeId: string
): Promise<GameCodeBlogRecord | null> {
  const cleanId = String(universeId || '').replace(/[^0-9]/g, '');
  if (!cleanId) return null;
  const map = await readAllBlogsMap();
  return map[cleanId] ?? null;
}

export async function ensureCodeScreenshotsBucket(): Promise<{
  ok: boolean;
  error?: string;
}> {
  const env = getSupabaseStorageEnv();
  if (!env) {
    return {
      ok: false,
      error: 'Supabase Storage credentials are not configured on the server.',
    };
  }

  try {
    const checkRes = await fetch(
      `${env.baseUrl}/storage/v1/bucket/${CODE_SCREENSHOTS_BUCKET}`,
      {
        method: 'GET',
        headers: buildStorageHeaders(env.adminKey),
        cache: 'no-store',
      }
    );
    if (checkRes.ok) {
      return { ok: true };
    }

    const createRes = await fetch(`${env.baseUrl}/storage/v1/bucket`, {
      method: 'POST',
      headers: buildStorageHeaders(env.adminKey, 'application/json'),
      body: JSON.stringify({
        id: CODE_SCREENSHOTS_BUCKET,
        name: CODE_SCREENSHOTS_BUCKET,
        public: true,
        file_size_limit: 10485760, // 10 MB
        allowed_mime_types: ['image/png', 'image/jpeg', 'image/webp'],
      }),
      cache: 'no-store',
    });

    if (createRes.ok || createRes.status === 409) {
      return { ok: true };
    }

    const errText = await createRes.text().catch(() => '');
    return {
      ok: false,
      error: `Could not initialize screenshot bucket (${createRes.status}): ${errText}`,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Screenshot storage initialization failed.',
    };
  }
}

export async function createSignedScreenshotUpload(params: {
  universeId: string;
  fileName: string;
  contentType: string;
}): Promise<
  | {
      ok: true;
      uploadUrl: string;
      publicUrl: string;
      storagePath: string;
    }
  | { ok: false; error: string }
> {
  const env = getSupabaseStorageEnv();
  if (!env) {
    return {
      ok: false,
      error: 'Supabase Storage credentials are not configured on the server.',
    };
  }

  const cleanUid = String(params.universeId || '').replace(/[^0-9]/g, '');
  if (!cleanUid) {
    return { ok: false, error: 'Valid numeric universeId is required.' };
  }

  const mime = String(params.contentType || '').toLowerCase().trim();
  if (!ALLOWED_IMAGE_MIMES.has(mime)) {
    return {
      ok: false,
      error: 'Unsupported image format. Please upload PNG, JPG, or WebP.',
    };
  }

  const bucketReady = await ensureCodeScreenshotsBucket();
  if (!bucketReady.ok) {
    return {
      ok: false,
      error: bucketReady.error || 'Screenshot storage unavailable.',
    };
  }

  const ext =
    mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const baseName =
    String(params.fileName || 'screenshot')
      .replace(/\.[^.]+$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'screenshot';

  const storagePath = `universe-${cleanUid}/${Date.now()}-${baseName}.${ext}`;

  try {
    const signRes = await fetch(
      `${env.baseUrl}/storage/v1/object/upload/sign/${CODE_SCREENSHOTS_BUCKET}/${storagePath}`,
      {
        method: 'POST',
        headers: buildStorageHeaders(env.adminKey, 'application/json'),
        body: JSON.stringify({}),
        cache: 'no-store',
      }
    );

    if (!signRes.ok) {
      const text = await signRes.text().catch(() => '');
      return {
        ok: false,
        error: `Failed to create signed screenshot upload URL (${signRes.status}): ${text}`,
      };
    }

    const data = (await signRes.json()) as { url?: string };
    if (!data.url) {
      return {
        ok: false,
        error: 'Supabase Storage did not return an upload URL.',
      };
    }

    const uploadUrl = data.url.startsWith('http')
      ? data.url
      : `${env.baseUrl}/storage/v1${data.url.startsWith('/') ? '' : '/'}${data.url}`;
    const publicUrl = `${env.baseUrl}/storage/v1/object/public/${CODE_SCREENSHOTS_BUCKET}/${storagePath}`;

    return {
      ok: true,
      uploadUrl,
      publicUrl,
      storagePath,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Unable to generate screenshot upload URL.',
    };
  }
}

export async function deleteStoredScreenshotObjects(
  storagePaths: string[]
): Promise<void> {
  const validPaths = storagePaths.filter((p) =>
    VALID_SCREENSHOT_PATH_REGEX.test(p)
  );
  if (validPaths.length === 0) return;

  const env = getSupabaseStorageEnv();
  if (!env) return;

  try {
    await fetch(
      `${env.baseUrl}/storage/v1/object/${CODE_SCREENSHOTS_BUCKET}`,
      {
        method: 'DELETE',
        headers: buildStorageHeaders(env.adminKey, 'application/json'),
        body: JSON.stringify({ prefixes: validPaths }),
        cache: 'no-store',
      }
    );
  } catch {
    // Non-fatal cleanup
  }
}

export async function saveGameCodeBlog(
  record: GameCodeBlogRecord
): Promise<{ ok: boolean; error?: string }> {
  const cleanUid = String(record.universeId || '').replace(/[^0-9]/g, '');
  if (!cleanUid) {
    return { ok: false, error: 'Valid numeric universeId is required.' };
  }

  const map = await readAllBlogsMap();
  const previous = map[cleanUid];

  const nextMap: BlogMap = {
    ...map,
    [cleanUid]: {
      ...record,
      universeId: cleanUid,
    },
  };

  const saved = await writeAllBlogsMap(nextMap);
  if (!saved.ok) return saved;

  // Clean up any previously uploaded screenshots that are no longer referenced
  if (previous?.sections?.length) {
    const nextPaths = new Set(
      record.sections
        .map((s) => s.storagePath)
        .filter((p): p is string => Boolean(p))
    );
    const removedPaths = previous.sections
      .map((s) => s.storagePath)
      .filter((p): p is string => typeof p === 'string' && p.length > 0 && !nextPaths.has(p));

    if (removedPaths.length > 0) {
      await deleteStoredScreenshotObjects(removedPaths);
    }
  }

  return { ok: true };
}

export async function deleteGameCodeBlog(
  universeId: string
): Promise<{ ok: boolean; error?: string }> {
  const cleanUid = String(universeId || '').replace(/[^0-9]/g, '');
  if (!cleanUid) {
    return { ok: false, error: 'Valid numeric universeId is required.' };
  }

  const map = await readAllBlogsMap();
  const previous = map[cleanUid];
  if (!previous) {
    return { ok: true };
  }

  const nextMap: BlogMap = { ...map };
  delete nextMap[cleanUid];

  const saved = await writeAllBlogsMap(nextMap);
  if (!saved.ok) return saved;

  const oldPaths = (previous.sections || [])
    .map((s) => s.storagePath)
    .filter((p): p is string => Boolean(p));
  if (oldPaths.length > 0) {
    await deleteStoredScreenshotObjects(oldPaths);
  }

  return { ok: true };
}
