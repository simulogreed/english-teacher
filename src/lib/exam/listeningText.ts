/**
 * Разбор транскрипта TOEFL-Listening, полученного в ОБЫЧНОМ ТЕКСТЕ.
 *
 * Формат ответа модели (см. prompts/toefl-listening-plain.ts):
 *
 *   TITLE: Sleep and Memory
 *   TOPIC: how sleep consolidates memories
 *   AREA: Biology
 *   DURATION: 180
 *   SPEAKER: professor | Professor Chen | male
 *
 *   0 | professor | Good morning, today we will talk about…
 *   20 | professor | …
 */

export interface ParsedSpeaker {
  id: string;
  name: string;
  voice_hint: "male" | "female";
}

export interface ParsedUtterance {
  speaker_id: string;
  text: string;
  timestamp_s: number;
}

export interface ParsedListeningText {
  title: string;
  topic: string;
  subject_area: string;
  duration_sec: number;
  speakers: ParsedSpeaker[];
  transcript: ParsedUtterance[];
}

/** Разбирает одну строку «метка: значение». */
function labelValue(text: string, label: string): string {
  const re = new RegExp(`^${label}\\s*:\\s*(.*)$`, "im");
  const m = re.exec(text);
  return m ? m[1].trim() : "";
}

/**
 * Разбирает текст ответа модели в структуру Listening-блока.
 */
export function parseListeningText(raw: string): ParsedListeningText {
  const text = (raw ?? "").replace(/\r\n/g, "\n");
  const lines = text.split("\n");

  const title = labelValue(text, "TITLE");
  const topic = labelValue(text, "TOPIC");
  const area = labelValue(text, "AREA");
  const durationRaw = labelValue(text, "DURATION");
  const duration = Number.parseInt(durationRaw, 10);

  const speakers: ParsedSpeaker[] = [];
  for (const line of lines) {
    const m = /^SPEAKER\s*:\s*(.+)$/i.exec(line.trim());
    if (!m) continue;
    const parts = m[1].split("|").map((p) => p.trim());
    if (parts.length < 2) continue;
    const id = parts[0];
    const name = parts[1];
    const hint = (parts[2] ?? "").toLowerCase();
    speakers.push({
      id,
      name,
      voice_hint: hint.startsWith("f") ? "female" : "male",
    });
  }

  const transcript: ParsedUtterance[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || /^(TITLE|TOPIC|AREA|DURATION|SPEAKER)\s*:/i.test(trimmed)) continue;
    const parts = trimmed.split("|");
    if (parts.length < 3) continue;
    const ts = Number.parseInt(parts[0].trim(), 10);
    if (!Number.isFinite(ts)) continue;
    const speakerId = parts[1].trim();
    const utterance = parts.slice(2).join("|").trim();
    if (!speakerId || !utterance) continue;
    transcript.push({
      speaker_id: speakerId,
      text: utterance,
      timestamp_s: ts,
    });
  }

  return {
    title,
    topic,
    subject_area: area,
    duration_sec: Number.isFinite(duration) && duration > 0 ? duration : 180,
    speakers,
    transcript,
  };
}

/**
 * Дописывает недостающие поля транскрипта.
 *
 * Модель иногда опускает AREA/DURATION или называет говорящего иначе, чем
 * в списке SPEAKER. Здесь мы приводим ответ к консистентному виду:
 *  - если говорящий неизвестен — подставляем первого из списка;
 *  - если список пуст — создаём говорящего по первому найденному id;
 *  - если реплик мало — это не Material-фатальность, но экран требует
 *    хотя бы несколько реплик, поэтому проверка — на стороне сборщика.
 */
export function fillMissingListeningFields(parsed: ParsedListeningText): ParsedListeningText {
  const result = { ...parsed };

  if (!result.title) result.title = "Listening Audio";
  if (!result.topic) result.topic = "an academic topic";
  if (!result.subject_area) result.subject_area = "General Academic";

  if (result.speakers.length === 0) {
    const first = result.transcript[0];
    if (first) {
      result.speakers = [
        {
          id: first.speaker_id,
          name: first.speaker_id,
          voice_hint: "male",
        },
      ];
    }
  }

  const known = new Set(result.speakers.map((s) => s.id));
  if (result.speakers.length > 0) {
    const fallback = result.speakers[0].id;
    result.transcript = result.transcript.map((u) =>
      known.has(u.speaker_id) ? u : { ...u, speaker_id: fallback },
    );
  }

  return result;
}
