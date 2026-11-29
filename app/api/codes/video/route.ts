import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import {
  parseChaptersInput,
  parseSafePosterUrl,
  parseSafeVideoUrl,
  type CodeVideoChapter,
  type GameCodeVideoRecord,
} from '@/lib/code-videos';
import {
  deleteGameCodeVideo,
  fetchGameCodeVideo,
  saveGameCodeVideo,
} from '@/lib/code-videos-server';
import { verifyAdminBearerToken } from '@/lib/supabase-server';

export async function GET(req: NextRequest) {
  const universeId = (req.nextUrl.searchParams.get('universeId') || '').replace(
    /[^0-9]/g,
    ''
  );
  if (!universeId) {
    return NextResponse.json(
      { error: 'universeId query parameter is required.' },
      { status: 400 }
    );
  }
  const video = await fetchGameCodeVideo(universeId);
  return NextResponse.json({ video });
}

export async function POST(req: NextRequest) {
  const auth = await verifyAdminBearerToken(req.headers.get('authorization'));
  if (!auth) {
    return NextResponse.json(
      { error: 'Admin authorization required.' },
      { status: 401 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const action = String(body.action || '').trim();
  const universeId = String(body.universeId || '').replace(/[^0-9]/g, '');
  const slug = String(body.slug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '');
  const canonicalSlug = String(body.canonicalSlug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '');

  if (!universeId) {
    return NextResponse.json(
      { error: 'Valid numeric universeId is required.' },
      { status: 400 }
    );
  }

  const revalidateTargets = () => {
    revalidatePath('/codes');
    if (slug) revalidatePath(`/codes/${slug}`);
    if (canonicalSlug && canonicalSlug !== slug) {
      revalidatePath(`/codes/${canonicalSlug}`);
    }
  };

  if (action === 'delete_video') {
    const deleted = await deleteGameCodeVideo(universeId);
    if (!deleted.ok) {
      return NextResponse.json(
        { error: deleted.error || 'Failed to delete video.' },
        { status: 500 }
      );
    }
    revalidateTargets();
    return NextResponse.json({
      ok: true,
      message: 'Redemption video removed from this page.',
    });
  }

  if (action !== 'save_video') {
    return NextResponse.json(
      { error: 'Invalid action. Use save_video or delete_video.' },
      { status: 400 }
    );
  }

  const rawVideoUrl = String(body.videoUrl || '').trim();
  const parsed = parseSafeVideoUrl(rawVideoUrl);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const title = String(body.title || '').trim().slice(0, 110);
  if (title.length < 3) {
    return NextResponse.json(
      { error: 'Please provide a video title (at least 3 characters).' },
      { status: 400 }
    );
  }

  const description = String(body.description || '').trim().slice(0, 320);
  const codeRevealHint =
    String(body.codeRevealHint || '').trim().slice(0, 160) || null;

  const rawStoragePath =
    typeof body.storagePath === 'string' &&
    /^universe-[0-9]+\/[a-zA-Z0-9._-]+$/.test(body.storagePath)
      ? body.storagePath
      : null;

  const customPoster = parseSafePosterUrl(
    typeof body.posterUrl === 'string' ? body.posterUrl : null
  );
  const durationNum = Number(body.durationSeconds);
  const durationSeconds =
    Number.isFinite(durationNum) && durationNum > 0 && durationNum <= 7200
      ? Math.round(durationNum)
      : null;

  let chapters: CodeVideoChapter[] = [];
  if (typeof body.chaptersText === 'string') {
    chapters = parseChaptersInput(body.chaptersText);
  } else if (Array.isArray(body.chapters)) {
    chapters = (body.chapters as CodeVideoChapter[])
      .filter(
        (c) =>
          c &&
          typeof c.time === 'string' &&
          typeof c.seconds === 'number' &&
          typeof c.label === 'string'
      )
      .slice(0, 10);
  }

  const record: GameCodeVideoRecord = {
    universeId,
    slug: canonicalSlug || slug || universeId,
    sourceType: parsed.sourceType,
    videoUrl: parsed.videoUrl,
    watchUrl: parsed.watchUrl,
    storagePath: rawStoragePath,
    title,
    description,
    codeRevealHint,
    posterUrl: customPoster || parsed.posterUrl || null,
    durationSeconds,
    chapters,
    videoFirstMode: body.videoFirstMode !== false,
    hideTextCodes: Boolean(body.hideTextCodes),
    updatedAt: new Date().toISOString(),
    updatedBy: auth.email,
  };

  const saved = await saveGameCodeVideo(record);
  if (!saved.ok) {
    return NextResponse.json(
      { error: saved.error || 'Failed to save video.' },
      { status: 500 }
    );
  }

  revalidateTargets();
  return NextResponse.json({
    ok: true,
    video: record,
    message: 'Redemption video saved and published.',
  });
}
