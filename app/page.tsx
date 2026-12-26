'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Toaster, toast } from 'sonner';
import { ArrowDown, ClipboardPaste, ExternalLink, Loader2, Music, X } from 'lucide-react';
import { extractMp3FromVideo, toMp3Filename, type Mp3Progress } from '@/lib/video-to-mp3';

const PLATFORMS = ['TikTok', 'Instagram', 'Facebook'] as const;

type Quality = 'HD' | 'SD' | 'UNKNOWN';
type MediaType = 'video' | 'image' | 'slideshow';

type SlideItem = {
  previewUrl: string;
  downloadUrl: string;
  filename: string;
};

type Result = {
  platform: string;
  title: string;
  thumbnail: string | null;
  downloadUrl: string;
  images?: SlideItem[];
  quality: Quality;
  qualityNote?: string;
  mediaType: MediaType;
  filename: string;
};

const QUALITY_LABEL: Record<Quality, string> = {
  HD: 'HD',
  SD: 'SD',
  UNKNOWN: 'kualitas asli',
};

const PLATFORM_LABEL: Record<string, string> = {
  tiktok: 'tiktok',
  instagram: 'instagram',
  facebook: 'facebook',
};

function stampNow(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(
    d.getMinutes(),
  )}:${p(d.getSeconds())}`;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export default function Home() {
  const [url, setUrl] = useState('');
  const [data, setData] = useState<Result | null>(null);
  const [activeSlide, setActiveSlide] = useState(0);
  const [loading, setLoading] = useState(false);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [convertingMp3, setConvertingMp3] = useState(false);
  const [mp3Progress, setMp3Progress] = useState<Mp3Progress | null>(null);
  const [clock, setClock] = useState('');
  const [pIdx, setPIdx] = useState(0);
  const [status, setStatus] = useState('');

  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const scrollToResultRef = useRef<(() => void) | null>(null);
  const mp3AbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setClock(stampNow());
    const t = setInterval(() => setClock(stampNow()), 1000);
    const c = setInterval(() => setPIdx((i) => (i + 1) % PLATFORMS.length), 2400);
    return () => {
      clearInterval(t);
      clearInterval(c);
      mp3AbortRef.current?.abort();
    };
  }, []);

  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrl(text.trim());
        setStatus('Link ketempel dari clipboard.');
        inputRef.current?.focus();
      }
    } catch {
      toast('Izinkan akses clipboard dulu ya.');
    }
  }

  function handleClear() {
    setUrl('');
    setStatus('');
    inputRef.current?.focus();
  }

  async function handleGet(e?: React.FormEvent) {
    e?.preventDefault();
    const clean = url.trim();
    if (!clean) {
      toast.error('Link-nya masih kosong.');
      setStatus('Link masih kosong.');
      return;
    }

    mp3AbortRef.current?.abort();
    mp3AbortRef.current = null;
    setConvertingMp3(false);
    setMp3Progress(null);
    setLoading(true);
    setData(null);
    setActiveSlide(0);
    setStatus('Lagi ngambil medianya…');

    try {
      const res = await fetch(`/api/download?url=${encodeURIComponent(clean)}`);
      const json = await res.json().catch(() => null);

      if (!res.ok || !json?.success) {
        const message = json?.message || 'Ada yang salah, coba lagi.';
        toast.error(message);
        setStatus(message);
        return;
      }

      const next: Result = json.data;
      setData(next);
      setActiveSlide(0);
      const slideNote = next.images && next.images.length > 1 ? ` (${next.images.length} slide)` : '';
      toast.success(`Medianya ketemu${slideNote}.`);
      setStatus(
        `Ketemu: ${next.title} · ${QUALITY_LABEL[next.quality] ?? 'kualitas asli'}${slideNote}.`,
      );

      scrollToResultRef.current = () => {
        const el = resultRef.current;
        if (!el) return;
        const top = el.getBoundingClientRect().top + window.scrollY - 12;
        window.scrollTo({
          top: Math.max(0, top),
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
      };
      requestAnimationFrame(() => scrollToResultRef.current?.());
      window.setTimeout(() => scrollToResultRef.current?.(), 400);
    } catch {
      toast.error('Ga bisa nyambung ke server. Coba lagi.');
      setStatus('Ga bisa nyambung ke server.');
    } finally {
      setLoading(false);
    }
  }

  async function handleDownloadAll() {
    if (!data?.images?.length || downloadingAll) return;
    setDownloadingAll(true);
    setStatus(`Menyimpan ${data.images.length} foto…`);
    try {
      for (let i = 0; i < data.images.length; i++) {
        const item = data.images[i];
        const a = document.createElement('a');
        a.href = item.downloadUrl;
        a.download = item.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        if (i < data.images.length - 1) {
          await new Promise((r) => setTimeout(r, 350));
        }
      }
      toast.success(`${data.images.length} foto mulai diunduh.`);
      setStatus(`Selesai menyimpan ${data.images.length} foto.`);
    } finally {
      setDownloadingAll(false);
    }
  }

  async function handleDownloadMp3() {
    if (!data || data.mediaType !== 'video' || convertingMp3) return;
    const controller = new AbortController();
    mp3AbortRef.current = controller;
    setConvertingMp3(true);
    setMp3Progress({ stage: 'downloading', percent: 0 });
    setStatus('Mengunduh video untuk diambil audionya…');

    try {
      const mp3Blob = await extractMp3FromVideo(data.downloadUrl, {
        signal: controller.signal,
        onProgress: (p) => {
          setMp3Progress(p);
          if (p.stage === 'decoding') {
            setStatus('Mengekstrak track audio dari video…');
          } else if (p.stage === 'encoding') {
            setStatus(
              p.percent != null ? `Mengonversi ke MP3… ${p.percent}%` : 'Mengonversi ke MP3…',
            );
          }
        },
      });

      const mp3Filename = toMp3Filename(data.filename);
      const objectUrl = URL.createObjectURL(mp3Blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = mp3Filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);

      toast.success('MP3 berhasil dibuat.');
      setStatus(`Menyimpan ${mp3Filename}`);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const message = err instanceof Error ? err.message : 'Gagal membuat MP3 dari video.';
      toast.error(message);
      setStatus(message);
    } finally {
      if (mp3AbortRef.current === controller) {
        mp3AbortRef.current = null;
      }
      setConvertingMp3(false);
      setMp3Progress(null);
    }
  }

  const mp3ButtonLabel = !mp3Progress
    ? 'menyiapkan mp3…'
    : mp3Progress.stage === 'downloading'
      ? mp3Progress.percent != null
        ? `mengunduh video… ${mp3Progress.percent}%`
        : 'mengunduh video…'
      : mp3Progress.stage === 'decoding'
        ? 'mengekstrak audio…'
        : mp3Progress.percent != null
          ? `mengonversi mp3… ${mp3Progress.percent}%`
          : 'mengonversi mp3…';

  const isSlideshow = Boolean(data?.images && data.images.length > 1);
  const isImage = data?.mediaType === 'image' || isSlideshow;
  const currentSlide = isSlideshow && data?.images ? data.images[activeSlide] ?? data.images[0] : null;
  const previewSrc = currentSlide ? currentSlide.previewUrl : data?.thumbnail ?? null;
  const primaryDownloadUrl = currentSlide ? currentSlide.downloadUrl : data?.downloadUrl ?? '';
  const primaryFilename = currentSlide ? currentSlide.filename : data?.filename ?? 'eri-media';
  const qualityLabel = data ? QUALITY_LABEL[data.quality] ?? 'kualitas asli' : '';

  return (
    <MotionConfig reducedMotion="user">
      <Toaster
        position="bottom-center"
        toastOptions={{
          style: {
            background: 'var(--rose)',
            color: 'var(--navy)',
            border: '2px solid var(--navy)',
            borderRadius: 0,
            fontFamily: 'var(--gothic)',
            fontWeight: 700,
            fontSize: 15,
          },
        }}
      />

      <main className="eri">
        <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden focusable="false">
          <filter id="rough" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="4" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="3" />
          </filter>
          <filter id="roughLight" x="-3%" y="-3%" width="106%" height="106%">
            <feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves="2" seed="9" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="2" />
          </filter>
          <filter id="duotone" colorInterpolationFilters="sRGB">
            <feColorMatrix
              type="matrix"
              values="0.2126 0.7152 0.0722 0 0
                      0.2126 0.7152 0.0722 0 0
                      0.2126 0.7152 0.0722 0 0
                      0      0      0      1 0"
            />
            <feComponentTransfer>
              <feFuncR type="table" tableValues="0.1255 0.8471" />
              <feFuncG type="table" tableValues="0.1765 0.4588" />
              <feFuncB type="table" tableValues="0.2863 0.5686" />
            </feComponentTransfer>
          </filter>
        </svg>

        <header className="top rise">
          <span className="brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/favicon.jpg" alt="" width={20} height={20} className="brand-logo" />
            Eri <i>downloader</i>
          </span>
          <span className="top-meta" aria-hidden>
            № 001 · edisi duotone
          </span>
          <time>{clock}</time>
        </header>

        <div className="main">
          <section className="left">
            <p className="jp rise" style={{ '--d': '.5s' } as React.CSSProperties} aria-hidden>
              さよなら絵梨
            </p>

            <h1 className="word" aria-label="Eri downloader">
              <span className="letters" aria-hidden>
                {'Eri'.split('').map((c, i) => (
                  <motion.span
                    key={i}
                    className="big"
                    initial={{ y: '32%', opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    transition={{ delay: 0.06 + i * 0.08, type: 'spring', stiffness: 150, damping: 16 }}
                    style={{ display: 'inline-block' }}
                  >
                    {c}
                  </motion.span>
                ))}
              </span>
              <small>downloader</small>
            </h1>
            <svg className="scribble" viewBox="0 0 400 40" preserveAspectRatio="none" aria-hidden>
              <path d="M6 24 C 60 6, 110 36, 170 18 S 280 8, 394 22" />
            </svg>

            <div className="rule rise" style={{ '--d': '.28s' } as React.CSSProperties} aria-hidden />

            <p className="lede rise" style={{ '--d': '.3s' } as React.CSSProperties}>
              Video &amp; slide{' '}
              <span className="cycle">
                <span className="sr-only">{PLATFORMS.join(', ')}</span>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.b
                    key={pIdx}
                    aria-hidden
                    initial={{ y: 18, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: -18, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    {PLATFORMS[pIdx]}
                  </motion.b>
                </AnimatePresence>
              </span>{' '}
              pulang dengan <mark>kualitas terbaik yang tersedia</mark>. Tempel link, tunggu
              sebentar, selesai.
            </p>

            <form
              className="script rise"
              style={{ '--d': '.4s' } as React.CSSProperties}
              onSubmit={handleGet}
            >
              <label className="line">
                <span className="sr-only">Link video atau foto</span>
                <input
                  ref={inputRef}
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="tempel link di sini…"
                  inputMode="url"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  enterKeyHint="go"
                />
                {url && (
                  <button
                    type="button"
                    className="paste"
                    onClick={handleClear}
                    aria-label="Hapus link"
                  >
                    <X size={20} aria-hidden />
                  </button>
                )}
                <button
                  type="button"
                  className="paste"
                  onClick={pasteFromClipboard}
                  aria-label="Tempel link dari clipboard"
                >
                  <ClipboardPaste size={22} aria-hidden />
                </button>
              </label>

              <button className="stamp" type="submit" disabled={loading} aria-label="Ambil media">
                {loading ? <Loader2 size={28} className="spinning" aria-hidden /> : 'ambil'}
              </button>
            </form>

            <p className="status" role="status" aria-live="polite">
              {status}
            </p>

            <div className="footnote" aria-hidden>
              <span>tiktok</span>
              <span>instagram</span>
              <span>facebook</span>
            </div>
          </section>

          <div className="result-col" ref={resultRef}>
            <section className="reel rise" style={{ '--d': '.35s' } as React.CSSProperties}>
              <AnimatePresence mode="wait" initial={false}>
                {data ? (
                  <motion.div
                    className="frame"
                    key={data.downloadUrl}
                    initial={{ opacity: 0, y: 18 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -12 }}
                    transition={{ type: 'spring', stiffness: 180, damping: 20 }}
                  >
                    <div className="chips">
                      <span className="chip solid">{qualityLabel}</span>
                      <span className="chip">[ {PLATFORM_LABEL[data.platform] ?? data.platform} ]</span>
                      {isSlideshow && data.images && (
                        <span className="chip">[ {activeSlide + 1}/{data.images.length} ]</span>
                      )}
                    </div>

                    <div className="ink shotwrap">
                      <div className="shot">
                        <span className="ts">▶ {clock.split(' ')[0]}</span>
                        {previewSrc ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={previewSrc}
                            alt=""
                            onLoad={() => {
                              window.setTimeout(() => scrollToResultRef.current?.(), 60);
                            }}
                          />
                        ) : (
                          <span className="noimg" aria-hidden>
                            絵
                          </span>
                        )}
                      </div>
                    </div>

                    {isSlideshow && data.images && (
                      <div className="slides-strip" role="listbox" aria-label="Pilih slide foto">
                        {data.images.map((slide, idx) => (
                          <button
                            key={slide.filename}
                            type="button"
                            role="option"
                            aria-selected={idx === activeSlide}
                            className={`slide-thumb ${idx === activeSlide ? 'active' : ''}`}
                            onClick={() => setActiveSlide(idx)}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={slide.previewUrl} alt={`Slide ${idx + 1}`} />
                            <span>{idx + 1}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="narr ink">
                      <p>{data.title}</p>
                      <small>
                        {isSlideshow
                          ? `slideshow · ${data.images?.length} foto · `
                          : isImage
                            ? 'foto · '
                            : 'video · '}
                        {data.qualityNote ??
                          (data.quality === 'UNKNOWN' ? 'resolusi belum diketahui' : data.quality)}
                      </small>
                    </div>

                    <a
                      className="dl ink"
                      href={primaryDownloadUrl}
                      download={primaryFilename}
                      onClick={() => setStatus(`Menyimpan ${primaryFilename}`)}
                    >
                      <span>
                        {isSlideshow
                          ? `Simpan slide ${activeSlide + 1}`
                          : isImage
                            ? 'Simpan foto'
                            : 'Simpan video'}
                      </span>
                      <ArrowDown size={24} strokeWidth={2.6} aria-hidden />
                    </a>

                    {data.mediaType === 'video' && (
                      <button
                        type="button"
                        className="dl-all"
                        onClick={handleDownloadMp3}
                        disabled={convertingMp3}
                      >
                        {convertingMp3 ? (
                          <>
                            <Loader2 size={16} className="spinning" aria-hidden />
                            <span>{mp3ButtonLabel}</span>
                          </>
                        ) : (
                          <>
                            <Music size={16} aria-hidden />
                            <span>simpan mp3 (dari video)</span>
                          </>
                        )}
                      </button>
                    )}

                    {isSlideshow && data.images && (
                      <button
                        type="button"
                        className="dl-all"
                        onClick={handleDownloadAll}
                        disabled={downloadingAll}
                      >
                        {downloadingAll ? (
                          <>
                            <Loader2 size={16} className="spinning" aria-hidden />
                            <span>menyimpan semua…</span>
                          </>
                        ) : (
                          <span>simpan semua ({data.images.length} foto)</span>
                        )}
                      </button>
                    )}

                    <a
                      className="fallback"
                      href={primaryDownloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink size={14} aria-hidden /> kalau gagal, buka di tab baru
                    </a>
                  </motion.div>
                ) : (
                  <motion.div
                    className="frame"
                    key="empty"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                  >
                    <div className="chips">
                      <span className="chip">[ standby ]</span>
                    </div>

                    <div className="ink shotwrap">
                      <div className="shot empty">
                        <span className="ts">▶ {clock.split(' ')[0]}</span>
                        {loading ? (
                          <Loader2 size={54} className="spinning empty-spin" aria-hidden />
                        ) : (
                          <span className="kanji" aria-hidden>
                            空
                          </span>
                        )}
                        <span className="empty-line">
                          {loading ? 'lagi ngambil medianya' : 'tempel link di kolom sebelah'}
                        </span>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>

            <p className="colophon" aria-hidden>
              tempel · ambil · simpan
            </p>
          </div>
        </div>
      </main>
    </MotionConfig>
  );
}
