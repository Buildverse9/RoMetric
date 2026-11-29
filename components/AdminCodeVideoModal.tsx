'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Film,
  Link2,
  Loader2,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import {
  parseSafeVideoUrl,
  type GameCodeVideoRecord,
} from '@/lib/code-videos';
import { cleanSeoGameName } from '@/lib/seo';

interface AdminCodeVideoModalProps {
  open: boolean;
  onClose: () => void;
  targetGame: {
    universeId: string;
    name: string;
    slug: string;
    canonicalSlug: string;
    thumbnailUrl?: string | null;
  };
  existingVideo: GameCodeVideoRecord | null;
  onVideoSaved: (video: GameCodeVideoRecord, message: string) => void;
  onVideoDeleted: (message: string) => void;
}

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function uploadFileWithProgress(
  uploadUrl: string,
  file: File,
  onProgress: (pct: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
    xhr.setRequestHeader('x-upsert', 'true');

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        onProgress(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(
          new Error(
            `Storage upload failed (HTTP ${xhr.status}). Please verify Supabase Storage permissions.`
          )
        );
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading video to storage.'));
    };

    xhr.send(file);
  });
}

function detectLocalVideoDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const el = document.createElement('video');
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      const dur = Number.isFinite(el.duration) ? Math.round(el.duration) : null;
      URL.revokeObjectURL(objectUrl);
      resolve(dur);
    };
    el.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    el.src = objectUrl;
  });
}

export function AdminCodeVideoModal({
  open,
  onClose,
  targetGame,
  existingVideo,
  onVideoSaved,
  onVideoDeleted,
}: AdminCodeVideoModalProps) {
  const { user, isAdmin } = useApp();
  const cleanName = cleanSeoGameName(targetGame.name);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const initialTab: 'upload' | 'url' =
    existingVideo && existingVideo.sourceType !== 'upload' ? 'url' : 'upload';

  const [sourceTab, setSourceTab] = useState<'upload' | 'url'>(initialTab);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadPct, setUploadPct] = useState<number>(0);
  const [videoUrlInput, setVideoUrlInput] = useState<string>(
    existingVideo?.watchUrl || existingVideo?.videoUrl || ''
  );
  const [title, setTitle] = useState<string>(
    existingVideo?.title ||
      `How to Redeem ${cleanName} Codes — Live Proof & Reward`
  );
  const [description, setDescription] = useState<string>(
    existingVideo?.description ||
      `Watch the full ${cleanName} code redemption video showing where to enter the code in-game and claim your reward.`
  );
  const [codeRevealHint, setCodeRevealHint] = useState<string>(
    existingVideo?.codeRevealHint ||
      `Watch the full clip above for the active code and exact in-game redeem location.`
  );
  const [chaptersText, setChaptersText] = useState<string>(
    existingVideo?.chapters?.length
      ? existingVideo.chapters.map((c) => `${c.time} ${c.label}`).join('\n')
      : ''
  );
  const [videoFirstMode, setVideoFirstMode] = useState<boolean>(
    existingVideo ? existingVideo.videoFirstMode : true
  );
  const [hideTextCodes, setHideTextCodes] = useState<boolean>(
    existingVideo ? existingVideo.hideTextCodes : true
  );

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const urlPreview = useMemo(() => {
    if (sourceTab !== 'url' || !videoUrlInput.trim()) return null;
    return parseSafeVideoUrl(videoUrlInput);
  }, [sourceTab, videoUrlInput]);

  if (!open || !user || !isAdmin) return null;

  const handleFilePicked = (file: File | null) => {
    setErrorMsg(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const allowed = ['video/mp4', 'video/webm', 'video/quicktime'];
    if (!allowed.includes(file.type)) {
      setErrorMsg('Please choose an MP4, WebM, or MOV video file.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorMsg(
        `File is ${formatBytes(file.size)}. Direct upload supports up to 50 MB — compress the clip or paste a YouTube / Streamable link.`
      );
      return;
    }
    setSelectedFile(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || deleting) return;
    setErrorMsg(null);

    if (title.trim().length < 3) {
      setErrorMsg('Please enter a video headline (at least 3 characters).');
      return;
    }

    setSaving(true);
    setUploadPct(0);

    try {
      const token = await user.getIdToken();
      let finalVideoUrl = existingVideo?.videoUrl || '';
      let finalStoragePath: string | null = existingVideo?.storagePath || null;
      let durationSeconds: number | null =
        existingVideo?.durationSeconds ?? null;

      if (sourceTab === 'upload') {
        if (selectedFile) {
          durationSeconds = await detectLocalVideoDuration(selectedFile);

          // Step 1: Request signed Supabase Storage upload URL from admin server route
          const signRes = await fetch('/api/codes/video/upload-url', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              universeId: targetGame.universeId,
              fileName: selectedFile.name,
              contentType: selectedFile.type || 'video/mp4',
              fileSize: selectedFile.size,
            }),
          });
          const signJson = (await signRes.json()) as {
            ok?: boolean;
            uploadUrl?: string;
            publicUrl?: string;
            storagePath?: string;
            error?: string;
          };
          if (!signRes.ok || !signJson.ok || !signJson.uploadUrl || !signJson.publicUrl) {
            throw new Error(
              signJson.error || 'Could not start video upload.'
            );
          }

          // Step 2: Upload video file directly to Supabase Storage (bypasses Vercel 4.5MB limit)
          await uploadFileWithProgress(
            signJson.uploadUrl,
            selectedFile,
            setUploadPct
          );

          finalVideoUrl = signJson.publicUrl;
          finalStoragePath = signJson.storagePath || null;
        } else if (!existingVideo || existingVideo.sourceType !== 'upload') {
          throw new Error('Please choose a video file to upload, or switch to Paste Video Link.');
        }
      } else {
        const parsed = parseSafeVideoUrl(videoUrlInput);
        if (!parsed.ok) {
          throw new Error(parsed.error);
        }
        finalVideoUrl = videoUrlInput.trim();
        finalStoragePath = null;
      }

      // Step 3: Save video metadata and revalidate the codes page
      const saveRes = await fetch('/api/codes/video', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'save_video',
          universeId: targetGame.universeId,
          slug: targetGame.slug,
          canonicalSlug: targetGame.canonicalSlug,
          videoUrl: finalVideoUrl,
          storagePath: finalStoragePath,
          title: title.trim(),
          description: description.trim(),
          codeRevealHint: codeRevealHint.trim(),
          chaptersText,
          posterUrl: targetGame.thumbnailUrl || null,
          durationSeconds,
          videoFirstMode,
          hideTextCodes,
        }),
      });

      const saveJson = (await saveRes.json()) as {
        ok?: boolean;
        video?: GameCodeVideoRecord;
        message?: string;
        error?: string;
      };
      if (!saveRes.ok || !saveJson.ok || !saveJson.video) {
        throw new Error(saveJson.error || 'Failed to save video settings.');
      }

      onVideoSaved(
        saveJson.video,
        saveJson.message || 'Redemption video published!'
      );
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to save video.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existingVideo || deleting || saving) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    setErrorMsg(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/codes/video', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'delete_video',
          universeId: targetGame.universeId,
          slug: targetGame.slug,
          canonicalSlug: targetGame.canonicalSlug,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to delete video.');
      }
      onVideoDeleted(json.message || 'Redemption video deleted.');
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to delete video.'
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md"
      onClick={() => {
        if (!saving && !deleting) onClose();
      }}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto liquid-glass-strong rounded-3xl p-6 space-y-5 border border-slate-900/12 dark:border-white/15 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-900/8 dark:border-white/10">
          <div className="space-y-0.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-[#10E89A]">
              <Video className="w-3.5 h-3.5" />
              <span>Admin Video Walkthrough Manager</span>
            </div>
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              {existingVideo ? 'Edit' : 'Upload'} Code Video for {cleanName}
            </h2>
          </div>
          <button
            type="button"
            disabled={saving || deleting}
            onClick={onClose}
            aria-label="Close video modal"
            className="p-2 rounded-full text-slate-500 hover:text-slate-950 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Source Switcher */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-black/[0.04] dark:bg-white/[0.06]">
          <button
            type="button"
            onClick={() => {
              setSourceTab('upload');
              setErrorMsg(null);
            }}
            className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-semibold rounded-xl transition-colors cursor-pointer ${
              sourceTab === 'upload'
                ? 'bg-emerald-600 dark:bg-[#10E89A] text-white dark:text-[#04130D]'
                : 'text-slate-600 dark:text-[#9CB3C0] hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload MP4 / WebM</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSourceTab('url');
              setErrorMsg(null);
            }}
            className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-semibold rounded-xl transition-colors cursor-pointer ${
              sourceTab === 'url'
                ? 'bg-emerald-600 dark:bg-[#10E89A] text-white dark:text-[#04130D]'
                : 'text-slate-600 dark:text-[#9CB3C0] hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>YouTube / Video Link</span>
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          {sourceTab === 'upload' ? (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-[#C5D8E2]">
                Video File (MP4, WebM, or MOV · up to 50 MB)
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                onChange={(e) => handleFilePicked(e.target.files?.[0] || null)}
                className="hidden"
              />
              <button
                type="button"
                disabled={saving}
                onClick={() => fileInputRef.current?.click()}
                className="w-full rounded-2xl border-2 border-dashed border-slate-900/15 dark:border-white/15 hover:border-emerald-500/55 p-6 text-center space-y-2 transition-colors cursor-pointer bg-black/[0.02] dark:bg-white/[0.02]"
              >
                <Film className="w-7 h-7 mx-auto text-emerald-600 dark:text-[#10E89A]" />
                {selectedFile ? (
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {selectedFile.name}
                    </p>
                    <p className="text-xs text-emerald-700 dark:text-[#10E89A]">
                      {formatBytes(selectedFile.size)} · Ready to upload directly to Supabase Storage
                    </p>
                  </div>
                ) : existingVideo?.sourceType === 'upload' ? (
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      Current uploaded video attached
                    </p>
                    <p className="text-xs text-slate-500 dark:text-[#86A1B0]">
                      Click to replace with a new MP4 / WebM clip (or save changes below)
                    </p>
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      Click to choose a redemption video file
                    </p>
                    <p className="text-xs text-slate-500 dark:text-[#86A1B0]">
                      Uploads straight from your browser to Supabase Storage for instant HD playback
                    </p>
                  </div>
                )}
              </button>

              {saving && uploadPct > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-[#9CB3C0] tabular-nums">
                    <span>Uploading video...</span>
                    <span>{uploadPct}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 dark:bg-[#10E89A] transition-all"
                      style={{ width: `${uploadPct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <label
                htmlFor="code-video-url"
                className="block text-xs font-semibold text-slate-700 dark:text-[#C5D8E2]"
              >
                YouTube, YouTube Shorts, Vimeo, Streamable, or Direct MP4 Link
              </label>
              <input
                id="code-video-url"
                type="url"
                value={videoUrlInput}
                onChange={(e) => setVideoUrlInput(e.target.value)}
                placeholder="https://youtube.com/watch?v=... or https://youtube.com/shorts/..."
                className="w-full px-4 py-2.5 text-sm rounded-2xl liquid-glass-pill text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#6F8796] focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              />
              {urlPreview && (
                <p
                  className={`text-xs flex items-center gap-1.5 ${
                    urlPreview.ok
                      ? 'text-emerald-700 dark:text-[#10E89A]'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {urlPreview.ok ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Valid {urlPreview.sourceType.toUpperCase()} video link detected.</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{urlPreview.error}</span>
                    </>
                  )}
                </p>
              )}
            </div>
          )}

          {/* Title */}
          <div className="space-y-1.5">
            <label
              htmlFor="code-video-title"
              className="block text-xs font-semibold text-slate-700 dark:text-[#C5D8E2]"
            >
              Video Headline (Shown above player &amp; in Google Video Schema)
            </label>
            <input
              id="code-video-title"
              type="text"
              required
              maxLength={110}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-4 py-2.5 text-sm rounded-2xl liquid-glass-pill text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>

          {/* Reveal Hint */}
          <div className="space-y-1.5">
            <label
              htmlFor="code-video-hint"
              className="block text-xs font-semibold text-slate-700 dark:text-[#C5D8E2]"
            >
              Watch Prompt / Code Reveal Hint (Boosts Watch Time)
            </label>
            <input
              id="code-video-hint"
              type="text"
              maxLength={160}
              value={codeRevealHint}
              onChange={(e) => setCodeRevealHint(e.target.value)}
              placeholder="e.g. Watch until 0:24 for the working code & exact menu location"
              className="w-full px-4 py-2.5 text-sm rounded-2xl liquid-glass-pill text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <label
              htmlFor="code-video-desc"
              className="block text-xs font-semibold text-slate-700 dark:text-[#C5D8E2]"
            >
              Short SEO Description
            </label>
            <textarea
              id="code-video-desc"
              rows={2}
              maxLength={320}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-4 py-2.5 text-sm rounded-2xl liquid-glass-pill text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40 resize-none"
            />
          </div>

          {/* Chapters */}
          <div className="space-y-1.5">
            <label
              htmlFor="code-video-chapters"
              className="block text-xs font-semibold text-slate-700 dark:text-[#C5D8E2]"
            >
              Optional Video Chapters (One per line, e.g. 0:00 Open Menu)
            </label>
            <textarea
              id="code-video-chapters"
              rows={3}
              value={chaptersText}
              onChange={(e) => setChaptersText(e.target.value)}
              placeholder={'0:00 Launch game & open HUD\n0:12 Find the Codes button\n0:24 Working code reveal & redeem proof'}
              className="w-full px-4 py-2.5 text-xs font-mono rounded-2xl liquid-glass-pill text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#6F8796] focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>

          {/* Engagement Display Toggles */}
          <div className="space-y-2.5 pt-1">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={hideTextCodes}
                onChange={(e) => setHideTextCodes(e.target.checked)}
                className="mt-0.5 rounded accent-emerald-600"
              />
              <span className="text-xs text-slate-700 dark:text-[#C5D8E2] leading-relaxed">
                <strong className="text-slate-950 dark:text-white">
                  Video-Only Code Reveal Mode:
                </strong>{' '}
                Hide the written code list on this page so visitors watch the video to get the code and learn how to redeem it (maximizes engagement time).
              </span>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={videoFirstMode}
                onChange={(e) => setVideoFirstMode(e.target.checked)}
                className="mt-0.5 rounded accent-emerald-600"
              />
              <span className="text-xs text-slate-700 dark:text-[#C5D8E2] leading-relaxed">
                <strong className="text-slate-950 dark:text-white">
                  Hide empty codes notice:
                </strong>{' '}
                Never show a &ldquo;no active codes&rdquo; box when this walkthrough video is published.
              </span>
            </label>
          </div>

          {errorMsg && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-900/8 dark:border-white/10">
            <div>
              {existingVideo && (
                <button
                  type="button"
                  disabled={saving || deleting}
                  onClick={() => void handleDelete()}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                    confirmDelete
                      ? 'bg-rose-600 text-white'
                      : 'text-rose-600 dark:text-rose-400 hover:bg-rose-500/10'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>
                    {deleting
                      ? 'Removing...'
                      : confirmDelete
                        ? 'Confirm Delete Video'
                        : 'Delete Video'}
                  </span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving || deleting}
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium liquid-glass-pill rounded-full text-slate-700 dark:text-[#C5D8E2] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || deleting}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-full bg-emerald-600 dark:bg-[#10E89A] text-white dark:text-[#04130D] hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {saving
                    ? uploadPct > 0
                      ? `Uploading (${uploadPct}%)...`
                      : 'Publishing...'
                    : existingVideo
                      ? 'Save Video Changes'
                      : 'Publish Video Guide'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
