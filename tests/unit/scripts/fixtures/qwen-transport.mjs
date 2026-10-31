/**
 * Фейковый transport Qwen для тестов дочернего процесса: подменяет ВЕСЬ
 * сетевой слой scripts/lib/qwen.mjs (хук SEED_VOCAB_QWEN_TRANSPORT) —
 * unit-прогоны не ходят в сеть и не запускают llama-server.
 *
 * Режим FAKE_QWEN_MODE:
 *   "valid" (по умолчанию) — на каждый батч валидный JSON-ответ;
 *   "invalid" — всегда битый текст (путь AC-8: ретраи → дробление батча →
 *               слова в failed → exit-код ≠ 0).
 * FAKE_QWEN_CALLS_FILE — путь, куда дописывается JSON-строка на каждый
 * POST /v1/chat/completions (тесты считают вызовы модели).
 */
import { appendFileSync } from "node:fs";

const mode = process.env.FAKE_QWEN_MODE ?? "valid";
const callsFile = process.env.FAKE_QWEN_CALLS_FILE ?? null;

const USER_MARKER = "Input data (JSON):\n";

function recordCall(words) {
  if (!callsFile) return;
  appendFileSync(callsFile, `${JSON.stringify({ mode, words })}\n`);
}

/** Валидный ответ: для каждого слова из промпта — полный объект результата. */
function buildItems(prompt) {
  const start = prompt.indexOf(USER_MARKER);
  if (start === -1) throw new Error("в промпте нет Input data (JSON)");
  const inputs = JSON.parse(prompt.slice(start + USER_MARKER.length));
  return inputs.map((input) => ({
    word: input.word,
    phonetic: "/ˈfɜːk/",
    synonyms: [`synonym-a-${input.word}`, `synonym-b-${input.word}`, `synonym-c-${input.word}`],
    translation: input.translation || `перевод-${input.word}`,
    definition: input.definition || `definition of ${input.word}`,
    examples:
      input.examples.length > 0 && input.examples.every((example) => example.ru !== "")
        ? input.examples
        : [
            {
              en: input.examples[0]?.en ?? `Example sentence with ${input.word}.`,
              ru: `пример-перевод-${input.word}`,
            },
          ],
  }));
}

export async function fetchJson(url, init = {}) {
  const target = String(url);
  if (target.endsWith("/health")) {
    return { status: 200, json: { status: "ok" }, text: '{"status":"ok"}' };
  }
  if (target.endsWith("/v1/chat/completions")) {
    const body = JSON.parse(init.body);
    const prompt = body.messages.find((message) => message.role === "user")?.content ?? "";
    const inputs = JSON.parse(prompt.slice(prompt.indexOf(USER_MARKER) + USER_MARKER.length));
    recordCall(inputs.map((input) => input.word));

    const content =
      mode === "invalid" ? "битый ответ модели {oops" : JSON.stringify(buildItems(prompt));
    return { status: 200, json: { choices: [{ message: { content } }] }, text: "" };
  }
  return { status: 404, json: null, text: `unexpected url: ${target}` };
}
