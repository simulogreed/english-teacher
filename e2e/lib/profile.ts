// ─────────────────────────────────────────────────────────────────────────────
// Профиль и герметичность прогона.
//
// Реальное приложение хранит профиль в localStorage["kaginari_student_profile"]
// (StudentProfileContext.tsx:16-18) — без него поверх чата лежит онбординг.
// Перед прогоном: снимок всех localStorage-ключей; после: полный откат.
// БД (english-teacher.db) бэкапится в wdio.conf.ts onPrepare/onComplete.
// ─────────────────────────────────────────────────────────────────────────────

import fs from "node:fs";
import path from "node:path";
import { browser } from "@wdio/globals";
import { reloadApp } from "./ui";

export const PROFILE_KEY = "kaginari_student_profile";
/** Ключи приложения, которые e2e может загрязнить. */
export const CHATS_KEY = "kaginari_chats";
export const ACTIVE_CHAT_KEY = "kaginari_active_chat";
export const ROADMAPS_KEY = "kaginari_roadmaps";
export const ROLEPLAY_KEY = "kaginari_roleplay_sessions";
/**
 * Граница «эпохи e2e»: чаты приложения, созданные позже и отсутствующие в БД —
 * это тестовые чаты прошлых прогонов (у реального пользователя все чаты пишутся
 * в БД через createChatDb). Ручная страховка для запусков, упавших до отката.
 */
export const E2E_EPOCH = "2026-10-01T00:00:00.000Z";

const FIXTURE = path.resolve(process.cwd(), "e2e/fixtures/profile.json");
/** Бэкап ролеплей-сессий прошлого прогона (after() мог не отработать). */
const ROLEPLAY_BACKUP = path.resolve(process.cwd(), "e2e/.roleplay-backup.json");
/**
 * Журнал последнего прогона: id созданных им чатов и статусы кейсов.
 * Основа двух механик:
 *  - детерминированная зачистка на старте следующего прогона (по id, а не по
 *    эвристикам «похож на тестовый»);
 *  - resume: кейсы, прошедшие в прошлом прогоне, не перезапускаются, их чаты
 *    защищены от зачистки и остаются для просмотра.
 */
const LAST_RUN_FILE = path.resolve(process.cwd(), "e2e/.last-run.json");

export interface LastRunCase {
  id: string;
  title: string;
  status: "pass" | "fail" | "error";
  /** id чата, в котором исполнялся кейс (у перенесённых — чат прошлого прогона). */
  chatId?: string;
}

export interface LastRun {
  at: string;
  report: string;
  cases: LastRunCase[];
}

export function readLastRun(): LastRun | null {
  try {
    if (!fs.existsSync(LAST_RUN_FILE)) return null;
    const data = JSON.parse(fs.readFileSync(LAST_RUN_FILE, "utf8")) as LastRun;
    return Array.isArray(data?.cases) ? data : null;
  } catch (e) {
    console.error("[e2e] не удалось прочитать .last-run.json:", e);
    return null;
  }
}

export function writeLastRun(run: LastRun): void {
  try {
    fs.writeFileSync(LAST_RUN_FILE, JSON.stringify(run, null, 2));
  } catch (e) {
    console.error("[e2e] не удалось записать .last-run.json:", e);
  }
}

type Storage = Record<string, string>;

export async function snapshotStorage(): Promise<Storage> {
  return browser.execute(() => {
    const out: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      out[k] = localStorage.getItem(k) ?? "";
    }
    return out;
  });
}

export async function restoreStorage(snap: Storage): Promise<void> {
  await browser.execute((s: Record<string, string>) => {
    localStorage.clear();
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
  }, snap);
}

// ── лечение после упавших прогонов ──────────────────────────────────────────

/**
 * Убирает тестовые чаты прошлых прогонов.
 *
 * Правила удаления (localStorage И БД):
 *  1. чат записан в .last-run.json (создан прошлым прогоном) — удаляем,
 *     кроме защищённых (protectedIds — чаты перенесённых кейсов);
 *  2. заголовок совпадает с тестовым шаблоном «NN-id — …»/«mixed-N — …» —
 *     удаляем всегда: такие названия ставит только e2e (renameActiveChat),
 *     пользовательских чатов с ними не бывает;
 *  3. «Новый чат», созданный после эпохи e2e и не существующий в БД —
 *     остатки прогонов до введения переименования.
 *
 * Строки БД удаляем точечно через db_run (chats + roadmaps). Если что-то
 * удалено — перезагружаем страницу, чтобы useChats заново смержил чистое
 * состояние (иначе React-стейт затрёт правку следующим saveChatsToStorage).
 *
 * Возвращает список удалённых названий (для лога).
 */
export async function cleanupTestChats(
  protectedIds: string[] = [],
  recordedIds: string[] = [],
): Promise<string[]> {
  const dbIds = await browser.execute(async () => {
    const invoke = (
      window as unknown as {
        __TAURI_INTERNALS__?: { invoke: (cmd: string, args?: object) => Promise<unknown> };
      }
    ).__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return [] as string[];
    try {
      const rows = (await invoke("db_all", {
        sql: "SELECT id FROM chats",
        params: [],
      })) as unknown;
      const list = Array.isArray(rows) ? rows : [];
      return list.map((r) =>
        Array.isArray(r) ? String(r[0]) : String((r as { id?: unknown }).id ?? ""),
      );
    } catch {
      return [] as string[];
    }
  });

  const removed = await browser.execute(
    (
      dbIdsArg: string[],
      epoch: string,
      chatsKey: string,
      roadmapsKey: string,
      protectedArg: string[],
      recordedArg: string[],
    ) => {
      const removedTitles: string[] = [];
      const removedIds: string[] = [];
      let dirty = false;
      const isProtected = (id: string) => protectedArg.includes(id);
      try {
        const raw = localStorage.getItem(chatsKey);
        if (raw) {
          const chats = JSON.parse(raw) as Array<{ id: string; title: string; createdAt: string }>;
          const removedSet = new Set<string>();
          const keep = chats.filter((c) => {
            if (isProtected(c.id)) return true;
            const inDb = dbIdsArg.includes(c.id);
            // Заголовки вида «01-chat — …»/«mixed-10 — …» — только у тестовых
            // чатов (их ставит renameActiveChat), поэтому удаляются даже если
            // строка осталась в БД (keep-open не откатывает БД).
            const testTitle = /^(\d{2}-[a-z0-9-]+|mixed-\d+|plan-smoke)\s—\s/.test(
              String(c.title ?? ""),
            );
            const test =
              recordedArg.includes(c.id) ||
              testTitle ||
              (!inDb &&
                String(c.createdAt ?? "") >= epoch &&
                String(c.title ?? "") === "Новый чат");
            if (test) {
              removedTitles.push(`${c.title} (${String(c.createdAt)})`);
              removedIds.push(c.id);
              removedSet.add(c.id);
              dirty = true;
            }
            return !test;
          });
          if (dirty) localStorage.setItem(chatsKey, JSON.stringify(keep));
          // Roadmaps, привязанные к удалённым тестовым чатам.
          const rawRm = localStorage.getItem(roadmapsKey);
          if (rawRm && removedSet.size) {
            const rms = JSON.parse(rawRm) as Array<{ chatId?: string }>;
            const kept = rms.filter((r) => !r.chatId || !removedSet.has(r.chatId));
            if (kept.length !== rms.length) {
              localStorage.setItem(roadmapsKey, JSON.stringify(kept));
              dirty = true;
            }
          }
        }
        const active = localStorage.getItem("kaginari_active_chat");
        if (active) {
          // Активный чат указывал на удалённый тестовый — сбросим,
          // useChats при загрузке выберет первый оставшийся.
          const raw = localStorage.getItem(chatsKey);
          const exists = raw
            ? (JSON.parse(raw) as Array<{ id: string }>).some((c) => c.id === active)
            : false;
          if (!exists) {
            localStorage.removeItem("kaginari_active_chat");
            dirty = true;
          }
        }
      } catch {
        /* повреждённый JSON — не трогаем */
      }
      return { removedTitles, removedIds, dirty };
    },
    dbIds,
    E2E_EPOCH,
    CHATS_KEY,
    ROADMAPS_KEY,
    protectedIds,
    recordedIds,
  );

  // Строки БД, пережившие файловый откат (keep-open не восстанавливает БД),
  // удаляем точечно: messages каскадом по FK, roadmaps — явно.
  const dbOwned = removed.removedIds.filter((id) => dbIds.includes(id));
  if (dbOwned.length) {
    const deleted = await browser.execute(async (ids: string[]) => {
      const invoke = (
        window as unknown as {
          __TAURI_INTERNALS__?: { invoke: (cmd: string, args?: object) => Promise<unknown> };
        }
      ).__TAURI_INTERNALS__?.invoke;
      if (typeof invoke !== "function") return 0;
      let n = 0;
      for (const id of ids) {
        try {
          await invoke("db_run", { sql: "DELETE FROM chats WHERE id = ?", params: [id] });
          await invoke("db_run", { sql: "DELETE FROM roadmaps WHERE chat_id = ?", params: [id] });
          n++;
        } catch {
          /* строка уже ушла — не критично */
        }
      }
      return n;
    }, dbOwned);
    console.log(
      `[e2e] удалено строк БД тестовых чатов: ${deleted} (${dbOwned.length} планировалось)`,
    );
  }

  if (removed.dirty) {
    await reloadApp();
  }
  return removed.removedTitles;
}

/** Бэкап ролеплей-сессий на случай, если after() не откатит localStorage. */
export function writeRoleplayBackup(snap: Storage): void {
  try {
    const val = snap[ROLEPLAY_KEY] ?? null;
    fs.writeFileSync(ROLEPLAY_BACKUP, JSON.stringify({ value: val }));
  } catch (e) {
    console.error("[e2e] не удалось записать бэкап ролеплея:", e);
  }
}

/**
 * Откат ролеплей-сессий прошлого (упавшего) прогона — вызывается в before().
 * Файл удаляется сразу: свежий бэкап пишется тут же для текущего прогона.
 */
export function restoreRoleplayBackup(): boolean {
  if (!fs.existsSync(ROLEPLAY_BACKUP)) return false;
  try {
    const data = JSON.parse(fs.readFileSync(ROLEPLAY_BACKUP, "utf8")) as { value: string | null };
    browser.execute(
      (k: string, v: string | null) => {
        if (v === null) localStorage.removeItem(k);
        else localStorage.setItem(k, v);
      },
      ROLEPLAY_KEY,
      data.value,
    );
    fs.rmSync(ROLEPLAY_BACKUP);
    return true;
  } catch (e) {
    console.error("[e2e] не удалось откатить ролеплей-сессии:", e);
    return false;
  }
}

export function clearRoleplayBackup(): void {
  try {
    if (fs.existsSync(ROLEPLAY_BACKUP)) fs.rmSync(ROLEPLAY_BACKUP);
  } catch {
    /* ignore */
  }
}

/**
 * Гарантирует завершённый профиль. Если есть — оставляем как есть;
 * нет — сеем из e2e/fixtures/profile.json (генерируется из реальной функции
 * приложения см. e2e/fixtures/generate-profile.ts) и перезагружаем страницу,
 * чтобы BootGate перечитал состояние.
 */
export async function ensureProfile(): Promise<{ source: "existing" | "seeded"; error?: string }> {
  const has = await browser.execute((k: string) => !!localStorage.getItem(k), PROFILE_KEY);
  if (has) return { source: "existing" };

  if (!fs.existsSync(FIXTURE)) {
    return {
      source: "seeded",
      error: `нет профиля в приложении и нет фикстуры ${FIXTURE} — запустите: npx vite-node e2e/fixtures/generate-profile.ts`,
    };
  }
  const fixture = fs.readFileSync(FIXTURE, "utf8");
  // Фикстура должна быть валидным JSON-профилем.
  JSON.parse(fixture);
  await browser.execute((k: string, v: string) => localStorage.setItem(k, v), PROFILE_KEY, fixture);
  await reloadApp();
  return { source: "seeded" };
}
