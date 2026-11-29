import {
  isSupabaseConfigured,
  isSupabaseWriteConfigured,
  supabaseRest,
} from './supabase-server';

const FALLBACK_ID_PREFIX = 'rometric_cfg:';

function isMissingTableError(status: number, bodyText: string): boolean {
  if (status === 404) return true;
  const lower = bodyText.toLowerCase();
  return (
    lower.includes('pgrst205') ||
    lower.includes('could not find the table') ||
    lower.includes('does not exist')
  );
}

/**
 * Reads a JSON config document from Supabase.
 * Prefers `public.system_config` if created, and seamlessly falls back to
 * `public.data_sources` (already present in every RoMetric Supabase schema)
 * so admin features work immediately with zero manual SQL migration.
 */
export async function readKvConfig<T>(key: string, fallback: T): Promise<T> {
  if (!isSupabaseConfigured()) return fallback;
  const safeKey = String(key || '').replace(/[^a-zA-Z0-9._:-]/g, '');
  if (!safeKey) return fallback;

  // 1) Try dedicated public.system_config table first
  try {
    const res = await supabaseRest(
      `system_config?select=value&key=eq.${encodeURIComponent(safeKey)}&limit=1`
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{ value?: unknown }>;
      if (rows.length > 0 && rows[0]?.value !== undefined && rows[0]?.value !== null) {
        return rows[0].value as T;
      }
    }
  } catch {
    // Fall through to data_sources fallback
  }

  // 2) Fallback: read JSON payload from existing public.data_sources table
  try {
    const fallbackId = `${FALLBACK_ID_PREFIX}${safeKey}`;
    const res = await supabaseRest(
      `data_sources?select=notes&id=eq.${encodeURIComponent(fallbackId)}&limit=1`
    );
    if (!res.ok) return fallback;
    const rows = (await res.json()) as Array<{ notes?: string | null }>;
    const rawNotes = rows[0]?.notes;
    if (!rawNotes || typeof rawNotes !== 'string') return fallback;
    const parsed = JSON.parse(rawNotes) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Persists a JSON config document to Supabase using the server-side service role key.
 * Automatically falls back from `public.system_config` to `public.data_sources`
 * if `system_config` has not been created in the Supabase schema cache.
 */
export async function writeKvConfig<T>(
  key: string,
  value: T
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseWriteConfigured()) {
    return {
      ok: false,
      error: 'Supabase write credentials are not configured on the server.',
    };
  }

  const safeKey = String(key || '').replace(/[^a-zA-Z0-9._:-]/g, '');
  if (!safeKey) {
    return { ok: false, error: 'Invalid configuration key.' };
  }

  const nowIso = new Date().toISOString();

  // 1) Try dedicated public.system_config first
  try {
    const res = await supabaseRest('system_config?on_conflict=key', {
      method: 'POST',
      requireAdminKey: true,
      headers: {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: [
        {
          key: safeKey,
          value,
          updated_at: nowIso,
        },
      ],
    });

    if (res.ok) {
      return { ok: true };
    }

    const errText = await res.text().catch(() => '');
    if (!isMissingTableError(res.status, errText)) {
      return {
        ok: false,
        error: `Failed to save configuration (${res.status}): ${errText}`,
      };
    }
  } catch {
    // Fall through to data_sources fallback
  }

  // 2) Zero-migration fallback using existing public.data_sources table
  try {
    const fallbackId = `${FALLBACK_ID_PREFIX}${safeKey}`;
    const res = await supabaseRest('data_sources?on_conflict=id', {
      method: 'POST',
      requireAdminKey: true,
      headers: {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: [
        {
          id: fallbackId,
          name: `RoMetric Config (${safeKey})`,
          endpoint: `internal://rometric-config/${safeKey}`,
          batch_limit: 1,
          status: 'disabled',
          notes: JSON.stringify(value),
          updated_at: nowIso,
        },
      ],
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        ok: false,
        error: `Failed to save configuration (${res.status}): ${text}`,
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : 'Failed to persist configuration.',
    };
  }
}
