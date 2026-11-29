import type { GameCodeVideoRecord } from './code-videos';
import {
  isSupabaseConfigured,
  isSupabaseWriteConfigured,
  supabaseRest,
} from './supabase-server';

const CODE_VIDEOS_CONFIG_KEY = 'game_code_videos_v1';
export const CODE_VIDEOS_BUCKET = 'code-videos';

type VideoMap = Record<string, GameCodeVideoRecord>;

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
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

function buildStorageHeaders(adminKey: string, contentType?: string): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: adminKey,
    Authorization: `Bearer ${adminKey}`,
  };
  if (contentType) {
    headers['Content-Type'] = contentType;
  }
  return headers;
}

async function readAllVideosMap(): Promise<VideoMap> {
  if (!isSupabaseConfigured()) return {};
  try {
    const res = await supabaseRest(
      `system_config?select=value&key=eq.${encodeURIComponent(CODE_VIDEOS_CONFIG_KEY)}&limit=1`
    );
    if (!res.ok) return {};
    const rows = (await res.json()) as Array<{ value?: unknown }>;
    const raw = rows[0]?.value;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return raw as VideoMap;
  } catch {
    return {};
  }
}

async function writeAllVideosMap(
  map: VideoMap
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
          key: CODE_VIDEOS_CONFIG_KEY,
          value: map,
          updated_at: new Date().toISOString(),
        },
      ],
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        ok: false,
        error: `Failed to save video configuration (${res.status}): ${text}`,
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to persist video settings.',
    };
  }
}

export async function fetchGameCodeVideo(
  universeId: string
): Promise<GameCodeVideoRecord | null> {
  const cleanId = String(universeId || '').replace(/[^0-9]/g, '');
  if (!cleanId) return null;
  const map = await readAllVideosMap();
  return map[cleanId] ?? null;
}

export async function fetchAllGameCodeVideos(): Promise<VideoMap> {
  return readAllVideosMap();
}

export async function ensureCodeVideosBucket(): Promise<{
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
    // Check if bucket exists
    const checkRes = await fetch(
      `${env.baseUrl}/storage/v1/bucket/${CODE_VIDEOS_BUCKET}`,
      {
        method: 'GET',
        headers: buildStorageHeaders(env.adminKey),
        cache: 'no-store',
      }
    );
    if (checkRes.ok) {
      return { ok: true };
    }

    // Create public bucket with strict MIME & 50MB file limit
    const createRes = await fetch(`${env.baseUrl}/storage/v1/bucket`, {
      method: 'POST',
      headers: buildStorageHeaders(env.adminKey, 'application/json'),
      body: JSON.stringify({
        id: CODE_VIDEOS_BUCKET,
        name: CODE_VIDEOS_BUCKET,
        public: true,
        file_size_limit: 52428800, // 50 MB
        allowed_mime_types: ['video/mp4', 'video/webm', 'video/quicktime'],
      }),
      cache: 'no-store',
    });

    if (createRes.ok || createRes.status === 409) {
      return { ok: true };
    }

    const errText = await createRes.text().catch(() => '');
    return {
      ok: false,
      error: `Could not initialize Supabase Storage bucket (${createRes.status}): ${errText}`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Storage bucket initialization failed.',
    };
  }
}

export async function createSignedVideoUpload(params: {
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
  if (!ALLOWED_VIDEO_MIMES.has(mime)) {
    return {
      ok: false,
      error: 'Unsupported video format. Please upload MP4, WebM, or MOV.',
    };
  }

  const bucketReady = await ensureCodeVideosBucket();
  if (!bucketReady.ok) {
    return { ok: false, error: bucketReady.error || 'Storage bucket unavailable.' };
  }

  const ext =
    mime === 'video/webm' ? 'webm' : mime === 'video/quicktime' ? 'mov' : 'mp4';
  const baseName = String(params.fileName || 'guide')
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'guide';

  const storagePath = `universe-${cleanUid}/${Date.now()}-${baseName}.${ext}`;

  try {
    const signRes = await fetch(
      `${env.baseUrl}/storage/v1/object/upload/sign/${CODE_VIDEOS_BUCKET}/${storagePath}`,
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
        error: `Failed to create signed upload URL (${signRes.status}): ${text}`,
      };
    }

    const data = (await signRes.json()) as { url?: string };
    if (!data.url) {
      return { ok: false, error: 'Supabase Storage did not return an upload URL.' };
    }

    const uploadUrl = data.url.startsWith('http')
      ? data.url
      : `${env.baseUrl}/storage/v1${data.url.startsWith('/') ? '' : '/'}${data.url}`;
    const publicUrl = `${env.baseUrl}/storage/v1/object/public/${CODE_VIDEOS_BUCKET}/${storagePath}`;

    return {
      ok: true,
      uploadUrl,
      publicUrl,
      storagePath,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to generate upload URL.',
    };
  }
}

export async function deleteStoredVideoObject(
  storagePath?: string | null
): Promise<void> {
  if (!storagePath) return;
  // Strictly allow only sanitized paths inside universe-<id>/...
  if (!/^universe-[0-9]+\/[a-zA-Z0-9._-]+$/.test(storagePath)) {
    return;
  }
  const env = getSupabaseStorageEnv();
  if (!env) return;

  try {
    await fetch(`${env.baseUrl}/storage/v1/object/${CODE_VIDEOS_BUCKET}`, {
      method: 'DELETE',
      headers: buildStorageHeaders(env.adminKey, 'application/json'),
      body: JSON.stringify({ prefixes: [storagePath] }),
      cache: 'no-store',
    });
  } catch {
    // Non-fatal cleanup
  }
}

export async function saveGameCodeVideo(
  record: GameCodeVideoRecord
): Promise<{ ok: boolean; error?: string }> {
  const cleanUid = String(record.universeId || '').replace(/[^0-9]/g, '');
  if (!cleanUid) {
    return { ok: false, error: 'Valid numeric universeId is required.' };
  }

  const map = await readAllVideosMap();
  const previous = map[cleanUid];

  const nextMap: VideoMap = {
    ...map,
    [cleanUid]: {
      ...record,
      universeId: cleanUid,
    },
  };

  const saved = await writeAllVideosMap(nextMap);
  if (!saved.ok) return saved;

  // Clean up replaced storage object if a new file replaced an older upload
  if (
    previous?.storagePath &&
    previous.storagePath !== record.storagePath
  ) {
    await deleteStoredVideoObject(previous.storagePath);
  }

  return { ok: true };
}

export async function deleteGameCodeVideo(
  universeId: string
): Promise<{ ok: boolean; error?: string }> {
  const cleanUid = String(universeId || '').replace(/[^0-9]/g, '');
  if (!cleanUid) {
    return { ok: false, error: 'Valid numeric universeId is required.' };
  }

  const map = await readAllVideosMap();
  const previous = map[cleanUid];
  if (!previous) {
    return { ok: true };
  }

  const nextMap: VideoMap = { ...map };
  delete nextMap[cleanUid];

  const saved = await writeAllVideosMap(nextMap);
  if (!saved.ok) return saved;

  if (previous.storagePath) {
    await deleteStoredVideoObject(previous.storagePath);
  }

  return { ok: true };
}
