import { NextRequest, NextResponse } from 'next/server';
import { createSignedVideoUpload } from '@/lib/code-videos-server';
import { verifyAdminBearerToken } from '@/lib/supabase-server';

const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB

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

  const universeId = String(body.universeId || '').replace(/[^0-9]/g, '');
  const fileName = String(body.fileName || 'redemption-guide.mp4').trim();
  const contentType = String(body.contentType || 'video/mp4').trim().toLowerCase();
  const fileSize = Number(body.fileSize || 0);

  if (!universeId) {
    return NextResponse.json(
      { error: 'Valid numeric universeId is required.' },
      { status: 400 }
    );
  }

  if (fileSize > MAX_VIDEO_BYTES) {
    return NextResponse.json(
      {
        error:
          'Video file exceeds the 50 MB direct-upload limit. Compress the MP4 or link it via YouTube / Streamable.',
      },
      { status: 400 }
    );
  }

  const signed = await createSignedVideoUpload({
    universeId,
    fileName,
    contentType,
  });

  if (!signed.ok) {
    return NextResponse.json({ error: signed.error }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    uploadUrl: signed.uploadUrl,
    publicUrl: signed.publicUrl,
    storagePath: signed.storagePath,
  });
}
