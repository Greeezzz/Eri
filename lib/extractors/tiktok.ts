import axios from 'axios';
import { ApiError } from '../errors';
import { btch } from '../btch';
import type { ExtractedMedia } from '../types';

const TIKWM = 'https://www.tikwm.com/api/';

function firstString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.length > 0) return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string' && item.length > 0) return item;
    }
  }
  return undefined;
}

function absolute(url: string | undefined): string | undefined {
  if (!url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('//')) return `https:${url}`;
  if (url.startsWith('/')) return `https://www.tikwm.com${url}`;
  return url;
}

export async function extractTikTok(url: string): Promise<ExtractedMedia> {
  // 1. TikWM: hdplay = varian HD terpisah, play = versi standar.
  try {
    const res = await axios.get(TIKWM, {
      params: { url, hd: 1 },
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
        Referer: 'https://www.tikwm.com/',
      },
      timeout: 15000,
      validateStatus: () => true,
    });

    const body = res.data as any;
    if (body && body.code === 0 && body.data) {
      // TikTok Photo Mode / Slideshow: TikWM mengembalikan daftar gambar di `images`.
      const rawImages = Array.isArray(body.data.images)
        ? body.data.images
            .map((item: unknown) => absolute(firstString(item)))
            .filter((u: string | undefined): u is string => Boolean(u))
        : [];

      if (rawImages.length > 0) {
        return {
          title: String(body.data.title || 'TikTok foto').trim() || 'TikTok foto',
          thumbnail: absolute(firstString(body.data.cover) || firstString(body.data.origin_cover)) || rawImages[0],
          downloadUrl: rawImages[0],
          images: rawImages,
          quality: 'HD',
          qualityNote:
            rawImages.length > 1
              ? `${rawImages.length} slide gambar TikTok`
              : 'foto TikTok kualitas asli',
          mediaType: rawImages.length > 1 ? 'slideshow' : 'image',
          source: 'tikwm',
        };
      }

      const hd = firstString(body.data.hdplay);
      const sd = firstString(body.data.play);

      // Untuk banyak video, hdplay dan play menunjuk file yang sama persis —
      // URL-nya beda (token CDN) tapi byte-nya identik. TikWM memberi ukuran
      // keduanya, jadi itu penanda yang bisa dipercaya. Jangan bandingkan URL.
      const sizeSd = Number(body.data.size) || 0;
      const sizeHd = Number(body.data.hd_size) || 0;
      const hdIsSeparate = sizeSd > 0 && sizeHd > 0 ? sizeHd > sizeSd : Boolean(hd && sd && hd !== sd);

      const media = hd || sd;

      if (media) {
        return {
          title: String(body.data.title || 'TikTok video').trim() || 'TikTok video',
          thumbnail: absolute(firstString(body.data.cover) || firstString(body.data.origin_cover)),
          downloadUrl: absolute(media) as string,
          quality: hdIsSeparate ? 'HD' : 'SD',
          qualityNote: hdIsSeparate ? 'varian HD TikTok' : 'versi standar TikTok',
          mediaType: 'video',
          source: 'tikwm',
        };
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[eri] TikWM gagal, coba fallback btch:', msg);
  }

  // 2. Fallback btch ttdl: cek images dulu untuk slideshow, baru video.
  try {
    const res = await btch('ttdl', url);
    const rawImages = Array.isArray(res?.images)
      ? res.images
          .map((item: unknown) => absolute(firstString(item)))
          .filter((u: string | undefined): u is string => Boolean(u))
      : [];

    if (rawImages.length > 0) {
      return {
        title: String(res?.title || 'TikTok foto').trim() || 'TikTok foto',
        thumbnail: absolute(firstString(res?.thumbnail) || firstString(res?.cover)) || rawImages[0],
        downloadUrl: rawImages[0],
        images: rawImages,
        quality: 'UNKNOWN',
        qualityNote:
          rawImages.length > 1
            ? `${rawImages.length} slide gambar TikTok`
            : 'foto TikTok',
        mediaType: rawImages.length > 1 ? 'slideshow' : 'image',
        source: 'btch',
      };
    }

    const media = firstString(res?.hdplay) || firstString(res?.video) || firstString(res?.play);
    if (media) {
      return {
        title: String(res?.title || 'TikTok video').trim() || 'TikTok video',
        thumbnail: absolute(firstString(res?.thumbnail) || firstString(res?.cover)),
        downloadUrl: absolute(media) as string,
        // btch tidak memberi info resolusi, jadi jangan mengklaim HD.
        quality: 'UNKNOWN',
        mediaType: 'video',
        source: 'btch',
      };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[eri] btch ttdl gagal:', msg);
  }

  throw new ApiError('NOT_FOUND', 'Video TikTok-nya ga ketemu. Pastiin link-nya publik dan masih ada.');
}
