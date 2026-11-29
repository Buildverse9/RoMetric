'use client';

import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  Play,
  Video,
} from 'lucide-react';
import { LiquidGlassCard } from '@/components/MotionPrimitives';
import type { GameCodeVideoRecord } from '@/lib/code-videos';
import { formatRelativeTime } from '@/lib/format';

interface CodeVideoPlayerCardProps {
  gameName: string;
  robloxPlaceId: string;
  video: GameCodeVideoRecord;
  fallbackPosterUrl?: string | null;
  isAdmin?: boolean;
  onEditVideo?: () => void;
}

export function CodeVideoPlayerCard({
  gameName,
  robloxPlaceId,
  video,
  fallbackPosterUrl,
  isAdmin = false,
  onEditVideo,
}: CodeVideoPlayerCardProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [hasStarted, setHasStarted] = useState(false);
  const [watchedPct, setWatchedPct] = useState(0);
  const [activeChapterIdx, setActiveChapterIdx] = useState<number | null>(null);

  const isNativeVideo =
    video.sourceType === 'upload' || video.sourceType === 'direct';
  const poster = video.posterUrl || fallbackPosterUrl || undefined;
  const chapters = video.chapters || [];

  const handleJumpToChapter = (seconds: number, idx: number) => {
    setActiveChapterIdx(idx);
    if (videoRef.current) {
      videoRef.current.currentTime = seconds;
      void videoRef.current.play().catch(() => {
        // Autoplay restriction handled by native controls
      });
      setHasStarted(true);
    }
  };

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el || !el.duration || !Number.isFinite(el.duration)) return;
    const pct = Math.min(100, Math.round((el.currentTime / el.duration) * 100));
    setWatchedPct(pct);
  };

  return (
    <LiquidGlassCard
      exportTitle={`${gameName} — Code Video Walkthrough`}
      className="rounded-[28px] p-5 sm:p-6 space-y-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-emerald-700 dark:text-[#10E89A]">
            <Video className="w-4 h-4 shrink-0" />
            <span>Code Showcase &amp; Redemption Walkthrough</span>
            <span aria-hidden="true" className="text-slate-400 dark:text-[#5E7888]">
              ·
            </span>
            <span className="font-normal text-slate-500 dark:text-[#86A1B0] tabular-nums">
              Updated {formatRelativeTime(video.updatedAt)}
            </span>
          </div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-950 dark:text-white tracking-tight">
            {video.title}
          </h2>
          {video.description && (
            <p className="text-xs sm:text-sm text-slate-600 dark:text-[#9CB3C0] leading-relaxed max-w-3xl">
              {video.description}
            </p>
          )}
        </div>

        {isAdmin && onEditVideo && (
          <button
            type="button"
            onClick={onEditVideo}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold border border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-[#10E89A] hover:bg-emerald-500/20 transition-colors cursor-pointer shrink-0"
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>Edit Video</span>
          </button>
        )}
      </div>

      {/* Video Player Surface (16:9 responsive frame) */}
      <div className="relative w-full aspect-video rounded-2xl overflow-hidden bg-slate-950 border border-slate-900/10 dark:border-white/10 shadow-lg">
        {isNativeVideo ? (
          <video
            ref={videoRef}
            src={video.videoUrl}
            poster={poster}
            controls
            playsInline
            preload="metadata"
            controlsList="nodownload"
            onPlay={() => setHasStarted(true)}
            onTimeUpdate={handleTimeUpdate}
            className="w-full h-full object-contain bg-black"
          />
        ) : (
          <iframe
            src={video.videoUrl}
            title={video.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            className="w-full h-full border-0"
          />
        )}
      </div>

      {/* Code Reveal Hint + Watch Progress + Quick Launch */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 border-t border-slate-900/8 dark:border-white/10">
        <div className="flex items-start sm:items-center gap-2.5 text-xs sm:text-sm text-slate-700 dark:text-[#C5D8E2]">
          {watchedPct >= 85 ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-[#10E89A] shrink-0 mt-0.5 sm:mt-0" />
          ) : (
            <Play className="w-4 h-4 text-emerald-600 dark:text-[#10E89A] shrink-0 mt-0.5 sm:mt-0" />
          )}
          <span>
            {video.codeRevealHint ||
              `Watch the full walkthrough above to see where to open the ${gameName} code menu and claim the active reward.`}
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {isNativeVideo && hasStarted && (
            <span className="text-xs font-medium text-slate-500 dark:text-[#86A1B0] tabular-nums">
              {watchedPct >= 95 ? 'Completed' : `${watchedPct}% watched`}
            </span>
          )}
          <a
            href={`https://www.roblox.com/games/${robloxPlaceId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-emerald-600 dark:bg-[#10E89A] text-white dark:text-[#04130D] hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            <span>Open {gameName}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Optional Clickable Video Chapters */}
      {chapters.length > 0 && (
        <div className="space-y-2 pt-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-[#86A1B0]">
            <Clock className="w-3.5 h-3.5 text-emerald-600 dark:text-[#10E89A]" />
            <span>Video Chapters</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {chapters.map((ch, idx) => (
              <button
                key={`${ch.time}-${ch.label}`}
                type="button"
                disabled={!isNativeVideo}
                onClick={() => handleJumpToChapter(ch.seconds, idx)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-left text-xs transition-colors ${
                  isNativeVideo
                    ? 'cursor-pointer hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    : 'cursor-default'
                } ${
                  activeChapterIdx === idx
                    ? 'bg-emerald-500/12 dark:bg-[#10E89A]/14 text-slate-950 dark:text-white'
                    : 'bg-black/[0.025] dark:bg-white/[0.03] text-slate-700 dark:text-[#C5D8E2]'
                }`}
              >
                <span className="font-mono font-bold text-emerald-700 dark:text-[#10E89A] tabular-nums shrink-0">
                  {ch.time}
                </span>
                <span className="truncate">{ch.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </LiquidGlassCard>
  );
}
