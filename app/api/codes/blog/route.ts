import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import {
  sanitizeBlogSections,
  type GameCodeBlogRecord,
} from '@/lib/code-blogs';
import {
  deleteGameCodeBlog,
  fetchGameCodeBlog,
  saveGameCodeBlog,
} from '@/lib/code-blogs-server';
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

  const blog = await fetchGameCodeBlog(universeId);
  return NextResponse.json({ blog });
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

  if (action === 'delete_blog') {
    const deleted = await deleteGameCodeBlog(universeId);
    if (!deleted.ok) {
      return NextResponse.json(
        { error: deleted.error || 'Failed to reset blog content.' },
        { status: 500 }
      );
    }
    revalidateTargets();
    return NextResponse.json({
      ok: true,
      message: 'Custom blog guide reset to default.',
    });
  }

  if (action !== 'save_blog') {
    return NextResponse.json(
      { error: 'Invalid action. Use save_blog or delete_blog.' },
      { status: 400 }
    );
  }

  const customIntro =
    String(body.customIntro || '').trim().slice(0, 2000) || null;
  const relatedCodesNote =
    String(body.relatedCodesNote || '').trim().slice(0, 2500) || null;
  const sections = sanitizeBlogSections(body.sections);

  if (!customIntro && !relatedCodesNote && sections.length === 0) {
    return NextResponse.json(
      {
        error:
          'Add an intro, related codes note, or at least one blog section/screenshot before saving.',
      },
      { status: 400 }
    );
  }

  const record: GameCodeBlogRecord = {
    universeId,
    slug: canonicalSlug || slug || universeId,
    customIntro,
    relatedCodesNote,
    sections,
    updatedAt: new Date().toISOString(),
    updatedBy: auth.email,
  };

  const saved = await saveGameCodeBlog(record);
  if (!saved.ok) {
    return NextResponse.json(
      { error: saved.error || 'Failed to save blog guide.' },
      { status: 500 }
    );
  }

  revalidateTargets();
  return NextResponse.json({
    ok: true,
    blog: record,
    message: 'Blog guide and screenshots published.',
  });
}
