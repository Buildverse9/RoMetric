import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { fetchGameCodesBySlugOrId } from '@/lib/codes-server';
import { fetchGameCodeBlog } from '@/lib/code-blogs-server';
import { formatIsoDuration } from '@/lib/code-videos';
import { fetchGameCodeVideo } from '@/lib/code-videos-server';
import { fetchSupabaseGameById } from '@/lib/supabase-server';
import { GameCodesDetailClient } from '@/components/GameCodesDetailClient';
import {
  SITE_URL,
  buildCanonicalCodeSlug,
  buildCodeFaqItems,
  cleanSeoGameName,
  findGameAliasEntry,
  formatAliasPhrase,
  getCurrentMonthYear,
  safeJsonLd,
} from '@/lib/seo';

export const revalidate = 900;

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const payload = await fetchGameCodesBySlugOrId(slug);
  const game = payload.game;

  if (!game) {
    return {
      title: 'Roblox Game Codes Not Found',
      description: 'We could not find codes for this Roblox experience.',
      robots: { index: false, follow: true },
    };
  }

  const videoGuide = await fetchGameCodeVideo(game.universeId);
  const seoName = cleanSeoGameName(game.name);
  const aliasEntry = findGameAliasEntry(seoName);
  const monthYear = getCurrentMonthYear();
  const activeCodes = payload.codes.filter((c) => c.status === 'active');
  const activeCount = activeCodes.length;
  const canonicalSlug = buildCanonicalCodeSlug(game) || game.slug || slug;

  const title = videoGuide
    ? activeCount > 0 && !videoGuide.hideTextCodes
      ? `${seoName} Codes (${monthYear}) — ${activeCount} Working + Video Guide`
      : `${seoName} Codes (${monthYear}) — Video Walkthrough & Rewards`
    : activeCount > 0
      ? aliasEntry && seoName.length <= 24
        ? `${seoName} (${aliasEntry.shortAcronym}) Codes (${monthYear}) — ${activeCount} Working`
        : `${seoName} Codes (${monthYear}) — ${activeCount} Working Codes`
      : `${seoName} Codes (${monthYear}) — Rewards & Redeem Guide`;

  const aliasNote = aliasEntry ? ` (${formatAliasPhrase(aliasEntry)})` : '';
  const description = videoGuide
    ? `Watch the ${seoName}${aliasNote} code showcase & step-by-step redemption video for ${monthYear}. See how to redeem rewards in-game plus live player count on RoMetric.`
    : activeCount > 0
      ? `${activeCount} verified working ${seoName}${aliasNote} codes for ${monthYear}. One-tap copy, redeem checklist, how-to-redeem guide & live player count on RoMetric.`
      : `Get the latest ${seoName}${aliasNote} Roblox codes, how-to-redeem walkthrough, and live update reward tracker for ${monthYear} on RoMetric.`;

  const pageUrl = `${SITE_URL}/codes/${encodeURIComponent(canonicalSlug)}`;
  const ogCardUrl = `${SITE_URL}/og/social?t=codes&slug=${encodeURIComponent(game.slug || canonicalSlug)}`;

  return {
    title,
    description,
    alternates: {
      canonical: pageUrl,
    },
    openGraph: {
      title: `${title} | RoMetric`,
      description,
      url: pageUrl,
      type: 'website',
      images: [
        {
          url: ogCardUrl,
          width: 1200,
          height: 630,
          alt: `${seoName} Roblox codes (${monthYear}) on RoMetric`,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} | RoMetric`,
      description,
      images: [ogCardUrl],
    },
  };
}

export default async function GameCodesDetailPage({ params }: PageProps) {
  const { slug } = await params;
  const payload = await fetchGameCodesBySlugOrId(slug);

  if (!payload.game) {
    notFound();
  }

  const game = payload.game;
  const canonicalSlug = buildCanonicalCodeSlug(game);
  const decodedSlug = decodeURIComponent(slug).trim().toLowerCase();

  // Safely redirect noisy event-prefixed or alias slugs (e.g. "upd-21-5-anime-adventures" -> "anime-adventures")
  // only when the canonical slug resolves cleanly to the same game (loop-free guard).
  if (canonicalSlug && canonicalSlug !== decodedSlug) {
    const check = await fetchGameCodesBySlugOrId(canonicalSlug);
    if (check.game && check.game.universeId === game.universeId) {
      permanentRedirect(`/codes/${encodeURIComponent(canonicalSlug)}`);
    }
  }

  const [videoGuide, blogGuide, fullGame] = await Promise.all([
    fetchGameCodeVideo(game.universeId),
    fetchGameCodeBlog(game.universeId),
    fetchSupabaseGameById(game.universeId).catch(() => null),
  ]);
  const seoName = cleanSeoGameName(game.name);
  const monthYear = getCurrentMonthYear();
  const activeCodes = payload.codes.filter((c) => c.status === 'active');
  const expiredCount = payload.codes.filter((c) => c.status === 'expired').length;
  const pageUrl = `${SITE_URL}/codes/${encodeURIComponent(canonicalSlug || game.slug || slug)}`;

  const faqItems = buildCodeFaqItems({
    gameName: game.name,
    activeCount: videoGuide?.hideTextCodes ? 0 : activeCodes.length,
    expiredCount,
    monthYear,
    newestCode: videoGuide?.hideTextCodes ? null : (activeCodes[0]?.code ?? null),
    hasVideoGuide: Boolean(videoGuide),
  });

  const isDirectVideo =
    videoGuide?.sourceType === 'upload' || videoGuide?.sourceType === 'direct';
  const isoDuration = formatIsoDuration(videoGuide?.durationSeconds);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Roblox Codes',
            item: `${SITE_URL}/codes`,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: `${seoName} Codes`,
            item: pageUrl,
          },
        ],
      },
      ...(videoGuide
        ? [
            {
              '@type': 'VideoObject',
              name: videoGuide.title,
              description:
                videoGuide.description ||
                `Step-by-step ${seoName} Roblox code showcase and redemption guide for ${monthYear}.`,
              thumbnailUrl: [
                videoGuide.posterUrl ||
                  game.thumbnailUrl ||
                  game.iconUrl ||
                  `${SITE_URL}/og/social?t=codes&slug=${encodeURIComponent(game.slug || canonicalSlug)}`,
              ],
              uploadDate: videoGuide.updatedAt,
              ...(isoDuration ? { duration: isoDuration } : {}),
              ...(isDirectVideo
                ? { contentUrl: videoGuide.videoUrl }
                : { embedUrl: videoGuide.videoUrl }),
              publisher: {
                '@type': 'Organization',
                name: 'RoMetric',
                url: SITE_URL,
              },
            },
          ]
        : []),
      {
        '@type': 'BlogPosting',
        headline: `${seoName} Codes (${monthYear}) — Complete Guide & Rewards`,
        description:
          blogGuide?.customIntro ||
          fullGame?.description?.slice(0, 260) ||
          `Complete ${seoName} Roblox codes guide, gameplay overview, screenshots, and redemption walkthrough for ${monthYear}.`,
        image:
          blogGuide?.sections?.find((s) => s.imageUrl)?.imageUrl ||
          game.thumbnailUrl ||
          game.iconUrl ||
          `${SITE_URL}/og/social?t=codes&slug=${encodeURIComponent(game.slug || canonicalSlug)}`,
        dateModified:
          blogGuide?.updatedAt ||
          videoGuide?.updatedAt ||
          game.codesLastCheckedAt ||
          new Date().toISOString(),
        author: {
          '@type': 'Organization',
          name: 'RoMetric',
          url: SITE_URL,
        },
        publisher: {
          '@type': 'Organization',
          name: 'RoMetric',
          url: SITE_URL,
        },
        mainEntityOfPage: pageUrl,
      },
      {
        '@type': 'FAQPage',
        mainEntity: faqItems.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.answer,
          },
        })),
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />
      <GameCodesDetailClient
        initialPayload={payload}
        initialVideo={videoGuide}
        initialBlog={blogGuide}
        gameDescription={fullGame?.description ?? null}
        monthYear={monthYear}
      />
    </>
  );
}
