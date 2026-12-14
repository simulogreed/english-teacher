// ─────────────────────────────────────────────────────────────────────────────
// Разбор транскрипта TOEFL-Listening, полученного обычным текстом.
//
// Регрессии:
//  - реплика может содержать «|» — разделитель берём только первые две;
//  - неизвестный speaker_id приводится к первому говорящему (иначе озвучка
//    не найдёт тембр);
//  - при пустом списке говорящих он строится по первому найденному id.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect } from "vitest";
import { parseListeningText, fillMissingListeningFields } from "@/lib/exam/listeningText";

const FULL = `TITLE: Sleep and Memory
TOPIC: how sleep consolidates memories
AREA: Biology
DURATION: 180
SPEAKER: professor | Professor Chen | male

0 | professor | Good morning, today we will talk about sleep and memory.
20 | professor | The hippocampus replays experiences during REM sleep.
40 | professor | This replay strengthens the neural connections.
60 | professor | Students who nap for twenty minutes recall more.
80 | professor | Let us look at the experimental data.
100 | professor | In one study, participants learned a list of words.
120 | professor | Those who slept recalled significantly more.
140 | professor | The effect was strongest after ninety minutes of sleep.`;

describe("parseListeningText", () => {
  it("разбирает полный транскрипт", () => {
    const parsed = parseListeningText(FULL);
    expect(parsed.title).toBe("Sleep and Memory");
    expect(parsed.topic).toBe("how sleep consolidates memories");
    expect(parsed.subject_area).toBe("Biology");
    expect(parsed.duration_sec).toBe(180);
    expect(parsed.speakers).toHaveLength(1);
    expect(parsed.speakers[0]).toEqual({
      id: "professor",
      name: "Professor Chen",
      voice_hint: "male",
    });
    expect(parsed.transcript).toHaveLength(8);
    expect(parsed.transcript[0].timestamp_s).toBe(0);
    expect(parsed.transcript[3].timestamp_s).toBe(60);
  });

  it("не принимает служебные строки за реплики", () => {
    const parsed = parseListeningText(FULL);
    expect(parsed.transcript.every((u) => u.speaker_id === "professor")).toBe(true);
    expect(parsed.transcript.every((u) => !u.text.startsWith("TITLE:"))).toBe(true);
  });

  it("разбирает беседу с двумя говорящими", () => {
    const raw = `TITLE: T
TOPIC: topic
AREA: Campus
DURATION: 120
SPEAKER: ann | Ann | female
SPEAKER: bob | Bob | male

0 | ann | Should we study in the library tonight?
20 | bob | I think the common room is better.
40 | ann | But the common room is always crowded.
60 | bob | We could try the study room on the second floor.
80 | ann | That sounds fine to me.
100 | bob | I will reserve it at six.`;
    const parsed = parseListeningText(raw);
    expect(parsed.speakers).toHaveLength(2);
    expect(parsed.speakers[0].voice_hint).toBe("female");
    expect(parsed.speakers[1].voice_hint).toBe("male");
    expect(parsed.transcript).toHaveLength(6);
  });
});

describe("fillMissingListeningFields", () => {
  it("подставляет значения по умолчанию для пустых полей", () => {
    const parsed = fillMissingListeningFields(parseListeningText("0 | prof | Hello there."));
    expect(parsed.title).toBe("Listening Audio");
    expect(parsed.subject_area).toBe("General Academic");
    expect(parsed.duration_sec).toBe(180);
    expect(parsed.speakers).toHaveLength(1);
    expect(parsed.speakers[0].id).toBe("prof");
  });

  it("заменяет неизвестного говорящего на известного", () => {
    const raw = `TITLE: T
SPEAKER: prof | Prof | male

0 | prof | Hello.
20 | stranger | Hi there.`;
    const parsed = fillMissingListeningFields(parseListeningText(raw));
    expect(parsed.transcript[1].speaker_id).toBe("prof");
  });
});
