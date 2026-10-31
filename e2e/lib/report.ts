// ─────────────────────────────────────────────────────────────────────────────
// Модель отчёта LLM-прогона и генератор JSON + Markdown.
//
// Отчёт — главный артефакт прогона: что было подано на вход, что пришло,
// какие проверки из DOC/llm прошли/не прошли. Файлы:
//   e2e/reports/<timestamp>/report.json — машиночитаемый (для диффа до/после)
//   e2e/reports/<timestamp>/report.md   — для анализа человеком
// ─────────────────────────────────────────────────────────────────────────────

import fs from "node:fs";
import path from "node:path";

export interface CheckResult {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
  /** "skip" — предусловие не выполнено (например, квиз прошёлся и кнопки нет). */
  status?: "ok" | "fail" | "skip";
}

export interface StepRecord {
  kind: string;
  input?: string;
  startedAt: string;
  durationMs: number;
  /** Новые ответы ассистента, полученные на этом шаге (обрезаны для читаемости). */
  replies: string[];
  /** Счётчики карточных маркеров в DOM после шага. */
  cards: Record<string, number>;
  checks: CheckResult[];
  notes: string[];
}

export interface CaseRecord {
  id: string;
  title: string;
  doc: string;
  status: "pass" | "fail" | "error";
  durationMs: number;
  steps: StepRecord[];
  error?: string;
  /** id чата приложения, в котором исполнялся кейс. */
  chatId?: string;
  /** Кейс не исполнялся: перенесён из прошлого прогона (прошёл, чат сохранён). */
  carried?: boolean;
  /** Каталог отчёта прогона, откуда перенесён кейс. */
  carriedFrom?: string;
}

export interface RunReport {
  startedAt: string;
  finishedAt?: string;
  env: {
    platform: string;
    binary: string;
    binaryMtime?: string;
    llmHealth?: string;
    wdioVersion?: string;
    gitRev?: string;
  };
  profileSource: string;
  cases: CaseRecord[];
}

export const run: RunReport = {
  startedAt: new Date().toISOString(),
  env: {
    platform: process.platform,
    binary: "",
    wdioVersion: readWdioVersion(),
  },
  profileSource: "unknown",
  cases: [],
};

function readWdioVersion(): string | undefined {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(
        path.resolve(process.cwd(), "node_modules/@wdio/tauri-service/package.json"),
        "utf8",
      ),
    ) as { version?: string };
    return pkg.version;
  } catch {
    return undefined;
  }
}

export function recordCase(c: CaseRecord): void {
  run.cases.push(c);
}

export function truncate(text: string, max = 1200): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}… [обрезано, всего ${t.length} симв.]` : t;
}

function stats() {
  let checks = 0;
  let failed = 0;
  let skipped = 0;
  let replies = 0;
  let steps = 0;
  for (const c of run.cases) {
    steps += c.steps.length;
    for (const s of c.steps) {
      replies += s.replies.length;
      for (const ch of s.checks) {
        checks++;
        const st = ch.status ?? (ch.ok ? "ok" : "fail");
        if (st === "fail") failed++;
        if (st === "skip") skipped++;
      }
    }
  }
  const pass = run.cases.filter((c) => c.status === "pass").length;
  const carried = run.cases.filter((c) => c.carried).length;
  return { checks, failed, skipped, replies, steps, pass, carried, total: run.cases.length };
}

const STATUS_ICON: Record<CaseRecord["status"], string> = {
  pass: "✅",
  fail: "❌",
  error: "💥",
};

/** Записывает report.json + report.md в dir; возвращает пути. */
export function writeReport(dir: string): { json: string; md: string } {
  run.finishedAt = new Date().toISOString();
  fs.mkdirSync(dir, { recursive: true });
  const json = path.join(dir, "report.json");
  const md = path.join(dir, "report.md");
  fs.writeFileSync(json, JSON.stringify(run, null, 2));
  fs.writeFileSync(md, renderMarkdown());
  return { json, md };
}

function renderMarkdown(): string {
  const s = stats();
  const lines: string[] = [];
  const durationMin = run.finishedAt
    ? ((new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()) / 60000).toFixed(1)
    : "?";

  lines.push("# Отчёт LLM-прогона (AS IS)");
  lines.push("");
  lines.push(`- Начат: ${run.startedAt}`);
  lines.push(`- Длительность: ${durationMin} мин`);
  lines.push(
    `- Бинарь: \`${run.env.binary}\`${run.env.binaryMtime ? ` (mtime ${run.env.binaryMtime})` : ""}`,
  );
  lines.push(`- Модель (health): ${run.env.llmHealth ?? "не проверялась"}`);
  lines.push(`- Профиль: ${run.profileSource}`);
  if (run.env.gitRev) lines.push(`- Git: \`${run.env.gitRev}\``);
  lines.push("");
  lines.push("## Сводка");
  lines.push("");
  lines.push(
    `Кейсов: ${s.total} · pass: ${s.pass} · fail/error: ${s.total - s.pass}${s.carried ? ` · перенесено из прошлого прогона: ${s.carried}` : ""} · шагов: ${s.steps} · ответов LLM: ${s.replies} · проверок: ${s.checks} (упало: ${s.failed}, пропущено: ${s.skipped})`,
  );
  lines.push("");
  lines.push("| Кейс | Статус | DOC | Длительность | Шагов | Проверок |");
  lines.push("|---|---|---|---|---|---|");
  for (const c of run.cases) {
    const checks = c.steps.flatMap((st) => st.checks);
    const bad = checks.filter((ch) => (ch.status ?? (ch.ok ? "ok" : "fail")) === "fail").length;
    const status = c.carried
      ? `🔁 ${c.status} (перенесён)`
      : `${STATUS_ICON[c.status]} ${c.status}`;
    lines.push(
      `| ${c.id} — ${c.title} | ${status} | ${c.doc} | ${(c.durationMs / 1000).toFixed(0)} с | ${c.steps.length} | ${checks.length}${bad ? ` (${bad} ❌)` : ""} |`,
    );
  }
  lines.push("");

  lines.push("## Не прошедшие проверки");
  lines.push("");
  let anyFail = false;
  for (const c of run.cases) {
    for (const st of c.steps) {
      for (const ch of st.checks) {
        const stt = ch.status ?? (ch.ok ? "ok" : "fail");
        if (stt === "fail") {
          anyFail = true;
          lines.push(`- **${c.id}** (шаг «${truncate(st.input ?? st.kind, 80)}»): ${ch.name}`);
          lines.push(`  - ожидалось: ${ch.expected}`);
          lines.push(`  - факт: ${ch.actual}`);
        }
      }
    }
    if (c.status === "error" && c.error) {
      anyFail = true;
      lines.push(`- **${c.id}**: 💥 ошибка выполнения — ${c.error}`);
    }
  }
  if (!anyFail) lines.push("_Все проверки прошли._");
  lines.push("");

  lines.push("## Детали по кейсам");
  for (const c of run.cases) {
    lines.push("");
    lines.push(`### ${STATUS_ICON[c.status]} ${c.id} — ${c.title}`);
    lines.push("");
    lines.push(`DOC: ${c.doc} · ${(c.durationMs / 1000).toFixed(0)} с`);
    if (c.carried) {
      lines.push(
        `> 🔁 Перенесён из прогона ${c.carriedFrom ?? "?"} — кейс уже проходил, чат сохранён для просмотра.`,
      );
    }
    if (c.error) lines.push(`> 💥 ${c.error}`);
    lines.push("");
    for (const [i, st] of c.steps.entries()) {
      lines.push(`#### Шаг ${i + 1} · \`${st.kind}\` · ${(st.durationMs / 1000).toFixed(1)} с`);
      lines.push("");
      if (st.input) lines.push(`**Вход:** ${st.input}`);
      lines.push("");
      if (st.replies.length) {
        lines.push(`**Ответы (${st.replies.length}):**`);
        for (const r of st.replies) lines.push(`> ${truncate(r)}`);
        lines.push("");
      } else {
        lines.push("**Ответы:** нет новых");
        lines.push("");
      }
      const cards = Object.entries(st.cards).filter(([, n]) => n > 0);
      lines.push(
        `**Карточки в DOM:** ${cards.length ? cards.map(([k, n]) => `${k}×${n}`).join(", ") : "нет"}`,
      );
      lines.push("");
      if (st.checks.length) {
        lines.push("| Проверка | OK | Ожидалось | Факт |");
        lines.push("|---|---|---|---|");
        for (const ch of st.checks) {
          const stt = ch.status ?? (ch.ok ? "ok" : "fail");
          const icon = stt === "ok" ? "✅" : stt === "skip" ? "⏭️" : "❌";
          lines.push(`| ${ch.name} | ${icon} | ${ch.expected} | ${truncate(ch.actual, 300)} |`);
        }
        lines.push("");
      }
      for (const n of st.notes) lines.push(`_Заметка:_ ${n}`);
      if (st.notes.length) lines.push("");
    }
  }

  lines.push("## Выводы");
  lines.push("");
  lines.push("_Заполняется по итогам анализа отчёта: какие расхождения с DOC/llm системны,_");
  lines.push("_какие правки кода/промптов требуются, что улучшить._");
  lines.push("");
  return lines.join("\n");
}
