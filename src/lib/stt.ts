// ─── Локальное распознавание речи (STT) ─────────────────────────
// Запись Speaking-секции (MediaRecorder → webm/mp4 blob) декодируется
// браузером в PCM 16 кГц моно, упаковывается в WAV, кодируется в
// base64 и передаётся Rust-команде stt_transcribe, которая запускает
// sherpa-onnx-offline из ресурсов приложения. Облако не используется.

import { invoke } from "@tauri-apps/api/core";

export const STT_SAMPLE_RATE = 16000;

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/** PCM Int16 → WAV-контейнер (44-байтный заголовок + данные). */
export function pcm16ToWav(samples: Int16Array, sampleRate: number): Uint8Array {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // размер fmt-блока
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // моно
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // байт/с
  view.setUint16(32, 2, true); // блок-выравнивание
  view.setUint16(34, 16, true); // бит на сэмпл
  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);
  new Int16Array(buffer, 44).set(samples);
  return new Uint8Array(buffer);
}

/** Float32 [-1..1] → Int16 с клиппингом. */
export function floatToPcm16(float: Float32Array): Int16Array {
  const out = new Int16Array(float.length);
  for (let i = 0; i < float.length; i++) {
    const s = Math.max(-1, Math.min(1, float[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/** Среднее по каналам → моно. */
export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(channels[0].length);
  for (const channel of channels) {
    for (let i = 0; i < out.length; i++) out[i] += channel[i] / channels.length;
  }
  return out;
}

/** base64 для передачи через IPC (Tauri-аргументы — JSON). */
export function toBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000; // чтобы не переполнить стек spread-ом
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/**
 * Blob записи → WAV 16 кГц моно.
 * OfflineAudioContext с частотой 16 кГц: decodeAudioData ресэмплит
 * вход в частоту контекста. Если контекст частоту проигнорирует,
 * в заголовок WAV попадёт фактическая частота — sherpa-onnx
 * ресэмплит сам (проверено на 8 и 48 кГц).
 */
export async function blobToWav(blob: Blob): Promise<Uint8Array> {
  const data = await blob.arrayBuffer();
  let buffer: AudioBuffer;
  try {
    const ctx = new OfflineAudioContext(1, 1, STT_SAMPLE_RATE);
    buffer = await ctx.decodeAudioData(data);
  } catch (err) {
    throw new Error(`не удалось декодировать записанный аудиофайл: ${String(err)}`);
  }
  const channels: Float32Array[] = [];
  for (let i = 0; i < buffer.numberOfChannels; i++) {
    channels.push(buffer.getChannelData(i));
  }
  const mono = mixToMono(channels);
  return pcm16ToWav(floatToPcm16(mono), buffer.sampleRate);
}

/** WAV → текст через локальный sherpa-onnx. Пустой ответ — пустая строка. */
export async function transcribeWav(wav: Uint8Array): Promise<string> {
  const text = await invoke<string>("stt_transcribe", { wavB64: toBase64(wav) });
  return text.trim();
}

/** Blob записи → распознанный текст. Ошибка с именем "NoSpeech", если тишина. */
export async function transcribeBlob(blob: Blob): Promise<string> {
  const wav = await blobToWav(blob);
  const text = await transcribeWav(wav);
  if (!text) {
    const err = new Error("stt: речь не распознана");
    err.name = "NoSpeech";
    throw err;
  }
  return text;
}
