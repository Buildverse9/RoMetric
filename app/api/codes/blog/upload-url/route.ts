import { NextRequest, NextResponse } from 'next/server';
import { createSignedScreenshotUpload } from '@/lib/code-blogs-server';
import { verifyAdminBearerToken } from '@/lib/supabase-server';

const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024; // 10 MB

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
  const fileName = String(body.fileName || 'screenshot.png').trim();
  const contentType = String(body.contentType || 'image/png')
    .trim()
    .toLowerCase();
  const fileSize = Number(body.fileSize || 0);

  if (!universeId) {
    return NextResponse.json(
      { error: 'Valid numeric universeId is required.' },
      { status: 400 }
    );
  }

  if (fileSize > MAX_SCREENSHOT_BYTES) {
    return NextResponse.json(
      {
        error:
          'Screenshot exceeds the 10 MB upload limit. Please compress or resize the image.',
      },
      { status: 400 }
    );
  }

  const signed = await createSignedScreenshotUpload({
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
