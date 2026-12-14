// ─── Озвучка (TTS) через браузерный speechSynthesis ────────────
// Разделы Listening/Writing/Speaking читают транскрипт голосом:
// построчно, с разными голосами по voice_hint спикера. Защита от
// известных глюков: голоса грузятся асинхронно, onend может не
// прийти, Chrome стопит длинную речь без resume.

import { logger } from "@/lib/logger";

const SCOPE = "speech";

export interface SpeakLine {
  text: string;
  voiceHint?: "male" | "female" | null;
}

export interface SpeakOptions {
  rate?: number;
  onProgress?: (percent: number) => void;
  onDone?: () => void;
}

export interface SpeakHandle {
  cancel(): void;
}

// Оценка длительности: ~16 символов/сек при rate 0.9.
const MS_PER_CHAR = 60;
// Запас к оценке, прежде чем счесть onend «зависшим».
const WATCHDOG_GRACE_MS = 10_000;
// Сколько ждать голоса speechSynthesis.getVoices() → voiceschanged.
const VOICES_WAIT_MS = 1000;
// Chrome останавливает речь через ~15с без вызова resume().
const KEEPALIVE_MS = 8000;

let activeHandle: SpeakHandle | null = null;

export function isSpeechSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance !== "undefined"
  );
}

/** Прервать любую текущую озвучку (размонтирование секции, новый блок). */
export function stopSpeech(): void {
  activeHandle?.cancel();
}

function estimateMs(text: string, rate: number): number {
  return Math.max(1200, (text.length * MS_PER_CHAR) / rate);
}

/** Режет длинный текст на фразы ≤ maxChars по границам предложений. */
export function splitSpeakText(text: string, maxChars = 240): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = clean.match(/[^.!?]+[.!?]+|\S+(?=\s|$)/g) ?? [clean];
  const chunks: string[] = [];
  let current = "";
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (sentence.length > maxChars) {
      // Аномально длинная «фраза» — делим по словам.
      if (current) {
        chunks.push(current);
        current = "";
      }
      let wordChunk = "";
      for (const word of sentence.split(" ")) {
        const next = wordChunk ? `${wordChunk} ${word}` : word;
        if (wordChunk && next.length > maxChars) {
          chunks.push(wordChunk);
          wordChunk = word;
        } else {
          wordChunk = next;
        }
      }
      if (wordChunk) chunks.push(wordChunk);
      continue;
    }
    const next = current ? `${current} ${sentence}` : sentence;
    if (next.length > maxChars) {
      chunks.push(current);
      current = sentence;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

const FEMALE_VOICE_NAMES = [
  "female",
  "samantha",
  "victoria",
  "karen",
  "zira",
  "moira",
  "fiona",
  "serena",
  "tessa",
  "allison",
  "ava",
  "susan",
  "kate",
  "alice",
  "amy",
  "nicole",
  "emma",
  "mia",
  "joanna",
  "ivy",
  "kimberly",
  "salli",
  "martha",
];
const MALE_VOICE_NAMES = [
  "male",
  "daniel",
  "alex",
  "fred",
  "thomas",
  "david",
  "george",
  "oliver",
  "aaron",
  "guy",
  "arthur",
  "joey",
  "matthew",
  "brian",
  "richard",
  "ryan",
];

/**
 * Голос для спикера: сначала англоязычный пул, затем совпадение по
 * известным именам; если не нашли — male → первый голос, female →
 * второй, чтобы спикеры звучали по-разному.
 */
export function pickVoice(
  hint: "male" | "female" | null | undefined,
  voices: SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  if (!hint) return voices[0];
  const pool = voices.filter((v) => /^en/i.test(v.lang));
  const candidates = pool.length > 0 ? pool : voices;

  const names = hint === "female" ? FEMALE_VOICE_NAMES : MALE_VOICE_NAMES;
  const matched = candidates.find((v) => {
    const name = v.name.toLowerCase();
    // «Female» содержит «male» — для male-подсказки исключаем.
    if (hint === "male" && name.includes("female")) return false;
    return names.some((n) => name.includes(n));
  });
  if (matched) return matched;

  const idx = hint === "female" ? Math.min(1, candidates.length - 1) : 0;
  return candidates[idx];
}

function waitForVoices(timeoutMs: number): Promise<SpeechSynthesisVoice[]> {
  if (!isSpeechSupported()) return Promise.resolve([]);
  const synth = window.speechSynthesis;
  const cached = synth.getVoices();
  if (cached.length > 0) return Promise.resolve(cached);

  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      synth.removeEventListener("voiceschanged", finish);
      resolve(synth.getVoices());
    };
    synth.addEventListener("voiceschanged", finish);
    window.setTimeout(finish, timeoutMs);
  });
}

/**
 * Проигрывает строки по очереди. Возвращает handle с cancel().
 * Гарантии: onDone вызывается ровно один раз (кроме cancel) —
 * сбой очередной строки не вешает секцию, а переводит дальше.
 */
export function speakSequence(lines: SpeakLine[], options: SpeakOptions = {}): SpeakHandle {
  const { rate = 0.9, onProgress, onDone } = options;

  const chunks: { text: string; voiceHint: "male" | "female" | null }[] = [];
  for (const line of lines) {
    for (const text of splitSpeakText(line.text)) {
      chunks.push({ text, voiceHint: line.voiceHint ?? null });
    }
  }

  // Одна активная последовательность: новая прерывает старую.
  activeHandle?.cancel();

  if (chunks.length === 0 || !isSpeechSupported()) {
    onProgress?.(100);
    onDone?.();
    return { cancel() {} };
  }

  const synth = window.speechSynthesis;
  let cancelled = false;
  let index = 0;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  let progressTimer: ReturnType<typeof setInterval> | null = null;
  let keepaliveTimer: ReturnType<typeof setInterval> | null = null;

  const totalMs = chunks.reduce((sum, c) => sum + estimateMs(c.text, rate), 0);
  const startedAt = Date.now();

  const cleanupTimers = () => {
    if (watchdog) clearTimeout(watchdog);
    if (progressTimer) clearInterval(progressTimer);
    if (keepaliveTimer) clearInterval(keepaliveTimer);
    watchdog = null;
    progressTimer = null;
    keepaliveTimer = null;
  };

  const handle: SpeakHandle = {
    cancel() {
      if (cancelled) return;
      cancelled = true;
      cleanupTimers();
      if (isSpeechSupported()) synth.cancel();
      if (activeHandle === handle) activeHandle = null;
    },
  };

  const advance = () => {
    if (cancelled) return;
    if (watchdog) {
      clearTimeout(watchdog);
      watchdog = null;
    }
    index += 1;
    if (index >= chunks.length) {
      cleanupTimers();
      onProgress?.(100);
      onDone?.();
      if (activeHandle === handle) activeHandle = null;
      return;
    }
    speakCurrent();
  };

  const speakCurrent = () => {
    if (cancelled) return;
    const chunk = chunks[index];
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      advance();
    };

    const utterance = new SpeechSynthesisUtterance(chunk.text);
    utterance.lang = "en-US";
    utterance.rate = rate;
    const voices = synth.getVoices();
    // Без voiceHint (чтение книги, тексты) нельзя молча брать voices[0]:
    // в системе с русской локалью первым может оказаться ru-RU, и английский
    // текст прочитается русским голосом. Сначала ищем английский голос.
    const english = voices.filter((voice) => /^en/i.test(voice.lang));
    const voice = chunk.voiceHint
      ? pickVoice(chunk.voiceHint, voices)
      : pickVoice(null, english.length > 0 ? english : voices);
    if (voice) utterance.voice = voice;
    utterance.onend = settle;
    utterance.onerror = () => {
      // Ошибка синтеза не должна блокировать экзамен — идём дальше.
      logger.warn(SCOPE, `TTS error on chunk ${index + 1}/${chunks.length}`);
      settle();
    };

    synth.speak(utterance);

    // Watchdog: если onend не пришёл (баг длинных фраз в Chrome/Safari),
    // срываем зависшую строку и продолжаем.
    watchdog = setTimeout(
      () => {
        if (settled || cancelled) return;
        logger.warn(SCOPE, `TTS watchdog fired for chunk ${index + 1}/${chunks.length}`);
        synth.cancel();
        settle();
      },
      estimateMs(chunk.text, rate) + WATCHDOG_GRACE_MS,
    );
  };

  const start = () => {
    if (cancelled) return;
    synth.cancel(); // подчистить возможный остаток от прошлой очереди
    progressTimer = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      onProgress?.(Math.min((elapsed / Math.max(totalMs, 1)) * 100, 99));
    }, 200);
    keepaliveTimer = setInterval(() => {
      if (synth.speaking && !synth.paused) synth.resume();
    }, KEEPALIVE_MS);
    speakCurrent();
  };

  activeHandle = handle;
  void waitForVoices(VOICES_WAIT_MS).then(start);
  return handle;
}
