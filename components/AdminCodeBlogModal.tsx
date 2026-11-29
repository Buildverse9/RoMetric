'use client';

import React, { useRef, useState } from 'react';
import Image from 'next/image';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FileText,
  ImagePlus,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from './AppProvider';
import { APPLE_EASE } from './MotionPrimitives';
import type { CodeBlogSection, GameCodeBlogRecord } from '@/lib/code-blogs';
import { cleanSeoGameName } from '@/lib/seo';

interface AdminCodeBlogModalProps {
  open: boolean;
  onClose: () => void;
  targetGame: {
    universeId: string;
    name: string;
    slug: string;
    canonicalSlug: string;
  };
  existingBlog: GameCodeBlogRecord | null;
  onBlogSaved: (blog: GameCodeBlogRecord, message: string) => void;
  onBlogDeleted: (message: string) => void;
}

const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024; // 10 MB

function makeBlankSection(index: number): CodeBlogSection {
  return {
    id: `sec-${Date.now()}-${index}`,
    heading: '',
    body: '',
    imageUrl: null,
    storagePath: null,
    imageCaption: '',
  };
}

export function AdminCodeBlogModal({
  open,
  onClose,
  targetGame,
  existingBlog,
  onBlogSaved,
  onBlogDeleted,
}: AdminCodeBlogModalProps) {
  const { user, isAdmin } = useApp();
  const cleanName = cleanSeoGameName(targetGame.name);

  const [customIntro, setCustomIntro] = useState(
    existingBlog?.customIntro || ''
  );
  const [relatedCodesNote, setRelatedCodesNote] = useState(
    existingBlog?.relatedCodesNote || ''
  );
  const [sections, setSections] = useState<CodeBlogSection[]>(() =>
    existingBlog?.sections?.length
      ? existingBlog.sections.map((s) => ({
          ...s,
          imageCaption: s.imageCaption || '',
        }))
      : [makeBlankSection(1)]
  );

  const [uploadingSectionId, setUploadingSectionId] = useState<string | null>(
    null
  );
  const [uploadProgress, setUploadProgress] = useState(0);
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputsRef = useRef<Record<string, HTMLInputElement | null>>({});

  if (!isAdmin || !user) return null;

  const updateSection = (id: string, patch: Partial<CodeBlogSection>) => {
    setSections((prev) =>
      prev.map((sec) => (sec.id === id ? { ...sec, ...patch } : sec))
    );
  };

  const addSection = () => {
    if (sections.length >= 10) return;
    setSections((prev) => [...prev, makeBlankSection(prev.length + 1)]);
  };

  const removeSection = (id: string) => {
    setSections((prev) => prev.filter((sec) => sec.id !== id));
  };

  const moveSection = (index: number, direction: -1 | 1) => {
    const nextIdx = index + direction;
    if (nextIdx < 0 || nextIdx >= sections.length) return;
    setSections((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
  };

  const handleScreenshotSelected = async (
    sectionId: string,
    file: File | null
  ) => {
    if (!file || !user) return;
    setErrorMsg(null);

    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    const mime = file.type.toLowerCase();
    if (!allowed.includes(mime)) {
      setErrorMsg('Please select a PNG, JPG, or WebP screenshot.');
      return;
    }

    if (file.size > MAX_SCREENSHOT_BYTES) {
      setErrorMsg(
        'Screenshot is larger than 10 MB. Please resize or compress the image before uploading.'
      );
      return;
    }

    setUploadingSectionId(sectionId);
    setUploadProgress(5);

    try {
      const token = await user.getIdToken();
      const signRes = await fetch('/api/codes/blog/upload-url', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          universeId: targetGame.universeId,
          fileName: file.name,
          contentType: mime,
          fileSize: file.size,
        }),
      });

      const signData = (await signRes.json()) as {
        ok?: boolean;
        uploadUrl?: string;
        publicUrl?: string;
        storagePath?: string;
        error?: string;
      };

      if (!signRes.ok || !signData.ok || !signData.uploadUrl || !signData.publicUrl) {
        throw new Error(
          signData.error || 'Could not initialize screenshot upload.'
        );
      }

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', signData.uploadUrl!, true);
        xhr.setRequestHeader('Content-Type', mime);
        xhr.setRequestHeader('x-upsert', 'true');
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            const pct = Math.min(98, Math.round((ev.loaded / ev.total) * 100));
            setUploadProgress(pct);
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            setUploadProgress(100);
            resolve();
          } else {
            reject(
              new Error(`Screenshot upload failed (HTTP ${xhr.status}).`)
            );
          }
        };
        xhr.onerror = () =>
          reject(new Error('Network error while uploading screenshot.'));
        xhr.send(file);
      });

      updateSection(sectionId, {
        imageUrl: signData.publicUrl,
        storagePath: signData.storagePath ?? null,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Screenshot upload failed.'
      );
    } finally {
      setUploadingSectionId(null);
      setUploadProgress(0);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || saving || uploadingSectionId) return;
    setErrorMsg(null);
    setSaving(true);

    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/codes/blog', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'save_blog',
          universeId: targetGame.universeId,
          slug: targetGame.slug,
          canonicalSlug: targetGame.canonicalSlug,
          customIntro,
          relatedCodesNote,
          sections,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        blog?: GameCodeBlogRecord;
        message?: string;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.blog) {
        throw new Error(data.error || 'Failed to save blog guide.');
      }

      onBlogSaved(
        data.blog,
        data.message || 'Blog guide and screenshots saved.'
      );
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to save blog guide.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!user || deleting) return;
    setErrorMsg(null);
    setDeleting(true);

    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/codes/blog', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'delete_blog',
          universeId: targetGame.universeId,
          slug: targetGame.slug,
          canonicalSlug: targetGame.canonicalSlug,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to reset blog guide.');
      }

      onBlogDeleted(data.message || 'Custom blog content reset to default.');
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to reset blog guide.'
      );
    } finally {
      setDeleting(false);
      setConfirmReset(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-md"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving && !uploadingSectionId) {
              onClose();
            }
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.22, ease: APPLE_EASE }}
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto liquid-glass-strong rounded-[28px] border border-slate-900/12 dark:border-white/15 shadow-2xl"
          >
            {/* Header */}
            <div className="sticky top-0 z-10 flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-900/8 dark:border-white/10 bg-white/85 dark:bg-[#071016]/90 backdrop-blur-xl">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/15 flex items-center justify-center text-emerald-700 dark:text-[#10E89A] shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-base sm:text-lg font-bold text-slate-950 dark:text-white truncate">
                    Edit Blog Guide &amp; Screenshots
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-[#86A1B0] truncate">
                    {cleanName} — Game overview, related text, and screenshots shown above the video
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                disabled={saving || Boolean(uploadingSectionId)}
                aria-label="Close modal"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-[#86A1B0] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-6">
              {errorMsg && (
                <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* 1. Custom Game Intro */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-800 dark:text-[#E2EEF4]">
                  1. Game Overview / Custom Intro (Optional)
                </label>
                <p className="text-[11px] text-slate-500 dark:text-[#7893A3]">
                  Appears right beneath the game header before the codes text. Leave blank to automatically display the official Roblox game description.
                </p>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={customIntro}
                  onChange={(e) => setCustomIntro(e.target.value)}
                  placeholder={`Write an engaging intro about ${cleanName}, what players do in-game, and why rewards/codes help...`}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/80 dark:bg-black/35 border border-slate-900/12 dark:border-white/12 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#5E7888] focus:outline-none focus:border-emerald-500 resize-y"
                />
              </div>

              {/* 2. Related Codes Notes */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-800 dark:text-[#E2EEF4]">
                  2. Related Text About Codes &amp; Rewards (Optional)
                </label>
                <p className="text-[11px] text-slate-500 dark:text-[#7893A3]">
                  Explain what rewards players unlock, update milestones, or point readers to scroll down to the full redemption video at the bottom.
                </p>
                <textarea
                  rows={3}
                  maxLength={2500}
                  value={relatedCodesNote}
                  onChange={(e) => setRelatedCodesNote(e.target.value)}
                  placeholder={`Explain how ${cleanName} codes work, what free rewards or implants/items they unlock, and mention the video walkthrough at the end of the post...`}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/80 dark:bg-black/35 border border-slate-900/12 dark:border-white/12 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#5E7888] focus:outline-none focus:border-emerald-500 resize-y"
                />
              </div>

              {/* 3. Repeatable Blog Sections + Screenshot Uploads */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-800 dark:text-[#E2EEF4]">
                      3. Blog Sections &amp; Screenshots ({sections.length}/10)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-[#7893A3]">
                      Add headings, detailed text, and uploaded in-game screenshots (PNG, JPG, WebP up to 10 MB).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addSection}
                    disabled={sections.length >= 10}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-700 dark:text-[#10E89A] border border-emerald-500/35 hover:bg-emerald-500/25 transition-colors cursor-pointer disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Section</span>
                  </button>
                </div>

                <div className="space-y-4">
                  {sections.map((section, idx) => {
                    const isUploadingThis = uploadingSectionId === section.id;
                    return (
                      <div
                        key={section.id}
                        className="rounded-2xl border border-slate-900/10 dark:border-white/12 bg-black/[0.02] dark:bg-white/[0.025] p-4 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-700 dark:text-[#C5D8E2]">
                            Section #{idx + 1}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => moveSection(idx, -1)}
                              disabled={idx === 0}
                              aria-label="Move section up"
                              className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveSection(idx, 1)}
                              disabled={idx === sections.length - 1}
                              aria-label="Move section down"
                              className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeSection(section.id)}
                              aria-label="Remove section"
                              className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-rose-500 hover:bg-rose-500/12 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <input
                          type="text"
                          maxLength={120}
                          value={section.heading}
                          onChange={(e) =>
                            updateSection(section.id, { heading: e.target.value })
                          }
                          placeholder="Section heading (e.g. Where to Find the Codes Menu In-Game)"
                          className="w-full px-3.5 py-2 rounded-xl bg-white/80 dark:bg-black/35 border border-slate-900/12 dark:border-white/12 text-xs sm:text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#5E7888] focus:outline-none focus:border-emerald-500"
                        />

                        <textarea
                          rows={4}
                          maxLength={3500}
                          value={section.body}
                          onChange={(e) =>
                            updateSection(section.id, { body: e.target.value })
                          }
                          placeholder="Write your blog paragraphs here. Leave a blank line between paragraphs for clean spacing..."
                          className="w-full px-3.5 py-2.5 rounded-xl bg-white/80 dark:bg-black/35 border border-slate-900/12 dark:border-white/12 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#5E7888] focus:outline-none focus:border-emerald-500 resize-y"
                        />

                        {/* Screenshot Upload Area */}
                        <div className="space-y-2.5">
                          <input
                            ref={(el) => {
                              fileInputsRef.current[section.id] = el;
                            }}
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              const selected = e.target.files?.[0] ?? null;
                              e.target.value = '';
                              void handleScreenshotSelected(
                                section.id,
                                selected
                              );
                            }}
                          />

                          {section.imageUrl ? (
                            <div className="space-y-2">
                              <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-slate-950 border border-slate-900/10 dark:border-white/10">
                                <Image
                                  src={section.imageUrl}
                                  alt={
                                    section.imageCaption ||
                                    section.heading ||
                                    `${cleanName} screenshot`
                                  }
                                  fill
                                  sizes="(max-width: 768px) 100vw, 680px"
                                  referrerPolicy="no-referrer"
                                  className="object-cover"
                                />
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  maxLength={180}
                                  value={section.imageCaption || ''}
                                  onChange={(e) =>
                                    updateSection(section.id, {
                                      imageCaption: e.target.value,
                                    })
                                  }
                                  placeholder="Optional screenshot caption..."
                                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-white/80 dark:bg-black/35 border border-slate-900/12 dark:border-white/12 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    fileInputsRef.current[section.id]?.click()
                                  }
                                  disabled={Boolean(uploadingSectionId)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold liquid-glass-pill text-slate-700 dark:text-[#C5D8E2] cursor-pointer"
                                >
                                  <ImagePlus className="w-3.5 h-3.5" />
                                  <span>Replace</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSection(section.id, {
                                      imageUrl: null,
                                      storagePath: null,
                                      imageCaption: '',
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={Boolean(uploadingSectionId)}
                              onClick={() =>
                                fileInputsRef.current[section.id]?.click()
                              }
                              className="w-full flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl border border-dashed border-slate-900/20 dark:border-white/20 text-xs font-semibold text-slate-600 dark:text-[#9CB3C0] hover:border-emerald-500/50 hover:text-emerald-700 dark:hover:text-[#10E89A] transition-colors cursor-pointer disabled:opacity-50"
                            >
                              {isUploadingThis ? (
                                <>
                                  <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
                                  <span>
                                    Uploading screenshot ({uploadProgress}%)...
                                  </span>
                                </>
                              ) : (
                                <>
                                  <ImagePlus className="w-4 h-4 text-emerald-600 dark:text-[#10E89A]" />
                                  <span>
                                    Upload Screenshot (PNG, JPG, WebP — max 10 MB)
                                  </span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-900/8 dark:border-white/10">
                <div>
                  {existingBlog && (
                    confirmReset ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleDelete}
                          disabled={deleting}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {deleting ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                          <span>Confirm Reset</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmReset(false)}
                          className="px-3 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmReset(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold text-rose-600 dark:text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Reset to Default</span>
                      </button>
                    )
                  )}
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={saving || Boolean(uploadingSectionId)}
                    className="px-4 py-2.5 rounded-full text-xs font-semibold liquid-glass-pill text-slate-700 dark:text-[#C5D8E2] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving || Boolean(uploadingSectionId)}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-semibold bg-emerald-600 dark:bg-[#10E89A] text-white dark:text-[#04130D] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                  >
                    {saving ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Publishing...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Publish Blog &amp; Screenshots</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
