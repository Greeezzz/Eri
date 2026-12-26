export type Mp3Stage = 'downloading' | 'decoding' | 'encoding';

export type Mp3Progress = {
  stage: Mp3Stage;
  percent: number | null;
};

const MAX_VIDEO_BYTES = 150 * 1024 * 1024;
const SAMPLE_BLOCK_SIZE = 1152;
const TARGET_BITRATE_KBPS = 192;
const YIELD_EVERY_BLOCKS = 40;
const LAME_SAMPLE_RATES = new Set([8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]);

export function toMp3Filename(filename: string): string {
  const trimmed = filename.trim();
  if (!trimmed) return 'eri-audio.mp3';
  const base = trimmed.replace(/\.[a-z0-9]{1,8}$/i, '').trim();
  return base ? `${base}.mp3` : 'eri-audio.mp3';
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
}

function floatToInt16(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const sample = Math.max(-1, Math.min(1, input[i]));
    output[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  return output;
}

async function downloadVideoBytes(
  videoUrl: string,
  onProgress?: (p: Mp3Progress) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  onProgress?.({ stage: 'downloading', percent: 0 });

  const res = await fetch(videoUrl, { signal });
  if (!res.ok) {
    if (res.status === 403) {
      throw new Error('Link sudah kedaluwarsa. Ambil ulang videonya dulu.');
    }
    const json = await res.json().catch(() => null);
    throw new Error(json?.message || 'Gagal mengunduh file video dari server.');
  }

  const contentLengthHeader = res.headers.get('content-length');
  const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;
  if (Number.isFinite(totalBytes) && totalBytes > MAX_VIDEO_BYTES) {
    await res.body?.cancel();
    throw new Error('Videonya terlalu besar untuk dikonversi MP3 di browser (maks 150 MB).');
  }

  if (!res.body) {
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength > MAX_VIDEO_BYTES) {
      throw new Error('Videonya terlalu besar untuk dikonversi MP3 di browser (maks 150 MB).');
    }
    onProgress?.({ stage: 'downloading', percent: 100 });
    return buffer;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;

  while (true) {
    throwIfAborted(signal);
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    receivedBytes += value.byteLength;
    if (receivedBytes > MAX_VIDEO_BYTES) {
      await reader.cancel();
      throw new Error('Videonya terlalu besar untuk dikonversi MP3 di browser (maks 150 MB).');
    }

    chunks.push(value);
    const percent =
      Number.isFinite(totalBytes) && totalBytes > 0
        ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100))
        : null;
    onProgress?.({ stage: 'downloading', percent });
  }

  const merged = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

async function decodeVideoAudio(
  buffer: ArrayBuffer,
  onProgress?: (p: Mp3Progress) => void,
  signal?: AbortSignal,
): Promise<AudioBuffer> {
  throwIfAborted(signal);
  onProgress?.({ stage: 'decoding', percent: null });

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Browser ini tidak mendukung Web Audio API untuk ekstrak audio.');
  }

  const audioCtx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await audioCtx.decodeAudioData(buffer);
  } catch {
    throw new Error('Video ini tidak punya track audio atau format audionya tidak didukung browser.');
  } finally {
    void audioCtx.close();
  }

  if (decoded.numberOfChannels <= 0 || decoded.length <= 0) {
    throw new Error('Video ini tidak punya track audio atau format audionya tidak didukung browser.');
  }

  throwIfAborted(signal);

  const channels = decoded.numberOfChannels >= 2 ? 2 : 1;
  if (LAME_SAMPLE_RATES.has(decoded.sampleRate)) {
    return decoded;
  }

  const targetRate = 44100;
  const frameCount = Math.ceil(decoded.duration * targetRate);
  const offline = new OfflineAudioContext(channels, frameCount, targetRate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start(0);
  return offline.startRendering();
}

export async function extractMp3FromVideo(
  videoUrl: string,
  opts?: { onProgress?: (p: Mp3Progress) => void; signal?: AbortSignal },
): Promise<Blob> {
  const onProgress = opts?.onProgress;
  const signal = opts?.signal;

  const videoBuffer = await downloadVideoBytes(videoUrl, onProgress, signal);
  const audioBuffer = await decodeVideoAudio(videoBuffer, onProgress, signal);

  throwIfAborted(signal);
  onProgress?.({ stage: 'encoding', percent: 0 });

  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const channels = audioBuffer.numberOfChannels >= 2 ? 2 : 1;
  const sampleRate = audioBuffer.sampleRate;
  const encoder = new Mp3Encoder(channels, sampleRate, TARGET_BITRATE_KBPS);

  const leftSamples = floatToInt16(audioBuffer.getChannelData(0));
  const rightSamples = channels === 2 ? floatToInt16(audioBuffer.getChannelData(1)) : null;
  const totalSamples = leftSamples.length;
  const mp3Chunks: Uint8Array<ArrayBuffer>[] = [];

  let blockCount = 0;
  for (let offset = 0; offset < totalSamples; offset += SAMPLE_BLOCK_SIZE) {
    const end = Math.min(offset + SAMPLE_BLOCK_SIZE, totalSamples);
    const leftChunk = leftSamples.subarray(offset, end);
    const encoded = rightSamples
      ? encoder.encodeBuffer(leftChunk, rightSamples.subarray(offset, end))
      : encoder.encodeBuffer(leftChunk);

    if (encoded.length > 0) {
      mp3Chunks.push(new Uint8Array(encoded));
    }

    blockCount++;
    if (blockCount % YIELD_EVERY_BLOCKS === 0) {
      throwIfAborted(signal);
      const percent = Math.min(99, Math.round((offset / totalSamples) * 100));
      onProgress?.({ stage: 'encoding', percent });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    mp3Chunks.push(new Uint8Array(flushed));
  }

  onProgress?.({ stage: 'encoding', percent: 100 });
  return new Blob(mp3Chunks, { type: 'audio/mpeg' });
}
