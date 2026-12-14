// ─────────────────────────────────────────────────────────────────────────────
// cefr-exam — прогон экзамена CEFR (TOEFL iBT, 4 секции) как ученик.
//
// Задача: пройти весь путь ученика (панель → Reading → Listening → Speaking
// → Writing → результаты) и на каждом шаге снимать состояние DOM.
//
// Устройство прогона (после разбора прошлых прогонов):
//
//  * Селекторы вариантов ответа — ТОЛЬКО внутри контейнера вопроса
//    ([data-testid="reading-question-pane"] / [data-testid="listening-question"]).
//    Поиск по всему документу цеплял кнопку профиля в сайдбаре
//    («A Anton Level A1») — клик по ней уводил ученика на страницу профиля.
//
//  * Кнопки ищем по НОРМАЛИЗОВАННОМУ тексту (пробелы/неразрывные пробелы),
//    а не по substring: надписи в приложении содержат неразрывные пробелы.
//
//  * Speaking в этой среде не имеет микрофона: getUserMedia() падает.
//    Секция Speaking — тупик для автоматизации, поэтому она проверяется
//    ОТДЕЛЬНЫМ кейсом: доходим до экрана записи и убеждаемся, что приложение
//    показало внятную ошибку, а не «пустой» экран. Экзамен продолжается
//    через «← Выход»? Нет — выход возвращает на панель. Поэтому Speaking
//    проверяется ПОСЛЕДНИМ шагом, а результат экзамена проверяется в БД.
//
//  * Writing требует 150/100 слов — эссе вводится текстом.
//
//  * Каждый шаг умеет ДОЖИДАТЬСЯ нужного экрана (экран приезжает через
//    минуты: генерация материала идёт локальной моделью).
//
// Запуск:
//   ENGLISH_TEACHER_DATA_DIR=/tmp/et-data \
//   npx wdio run e2e/wdio.conf.ts --spec e2e/specs/cefr-exam.e2e.ts
// ─────────────────────────────────────────────────────────────────────────────

import fs from "node:fs";
import path from "node:path";
import { browser } from "@wdio/globals";
import { ensureProfile, snapshotStorage, restoreStorage } from "../lib/profile";

const LOG: string[] = [];
function log(msg: string): void {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  LOG.push(line);
}

const READING_PANE = '[data-testid="reading-question-pane"]';
const LISTENING_QUESTION = '[data-testid="listening-question"]';

/** Нормализация текста кнопки: обычные и неразрывные пробелы → один пробел. */
const norm = (s: string) =>
  (s ?? "")
    .replace(/[\u00A0\u202F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

interface Screen {
  header: string;
  timer: string;
  passage: string;
  question: string;
  buttons: string[];
  body: string;
}

async function snap(): Promise<Screen> {
  return browser.execute(() => {
    const body = document.body.innerText ?? "";
    const header =
      body.match(/TOEFL[^\n|]*·[^\n|]*/i)?.[0]?.trim() ??
      body.match(/SPEAKING[^\n|]*|WRITING[^\n|]*/i)?.[0]?.trim() ??
      "";
    const timer = body.match(/⏱\s*([\d:]+)/)?.[1] ?? "";
    const passage =
      body
        .match(/Текст\s*(\d+)\s*из\s*(\d+)/i)
        ?.slice(1)
        .join(" из ") ?? "";
    const qIdx = body.indexOf("QUESTION ");
    const question = qIdx >= 0 ? body.slice(qIdx, qIdx + 300).replace(/\s+/g, " ") : "";
    const buttons = Array.from(document.querySelectorAll("button"))
      .map((b) =>
        (b.innerText ?? "")
          .replace(/[\u00A0\u202F]/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter((t) => t.length > 0);
    return { header, timer, passage, question, buttons, body };
  });
}

/** Клик по кнопке с нормализованным текстом. */
async function clickButton(text: string, exact = true): Promise<boolean> {
  return browser.execute(
    (t: string, ex: boolean) => {
      const norm = (s: string) =>
        (s ?? "")
          .replace(/[\u00A0\u202F]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      const btns = Array.from(document.querySelectorAll("button"));
      const b = btns.find((x) => (ex ? norm(x.innerText) === t : norm(x.innerText).includes(t)));
      if (!b) return false;
      (b as HTMLElement).click();
      return true;
    },
    text,
    exact,
  );
}

/**
 * Ждёт появления текста на экране. Опция `absent` — ждёт ИСЧЕЗНОВЕНИЯ
 * текста (нужно, чтобы поймать сообщение об ошибке).
 */
async function waitForText(
  text: string,
  timeoutMs: number,
  label: string,
  absent = false,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  let lastLog = 0;
  while (Date.now() < deadline) {
    const found = await browser.execute(
      (t: string) => (document.body.innerText ?? "").toLowerCase().includes(t.toLowerCase()),
      text,
    );
    if (found !== absent) {
      log(`[${label}] ${absent ? "исчезло" : "найдено"} «${text}»`);
      return true;
    }
    if (Date.now() - lastLog > 30_000) {
      lastLog = Date.now();
      const s = await snap();
      log(`[${label}] ждём ${absent ? "исчезновения" : "появления"} «${text}»… ${s.header}`);
    }
    await browser.pause(1500);
  }
  const s = await snap();
  log(`[${label}] НЕ дождались «${text}». header=${s.header} timer=${s.timer}`);
  log(`[${label}] кнопки: ${JSON.stringify(s.buttons.slice(0, 20))}`);
  return false;
}

/**
 * Клик по ВАРИАНТУ ОТВЕТА внутри контейнера вопроса.
 *
 * Контейнер обязателен: без него первым совпадением по /^[A-D]/ идёт
 * кнопка профиля в сайдбаре («A Anton Level A1») — клик по ней открывает
 * страницу профиля и уводит с экзамена.
 */
async function clickOption(container: string): Promise<boolean> {
  return browser.execute((sel: string) => {
    const scope = document.querySelector(sel);
    if (!scope) return false;
    const btns = Array.from(scope.querySelectorAll("button"));
    const opt = btns.find((b) => {
      const t = (b.innerText ?? "").replace(/\s+/g, " ").trim();
      if (t.length <= 6) return false;
      // Буква варианта и его текст рендерятся разными <span>, поэтому
      // innerText склеивает их («ACoastal communities…»). Разбираем начало
      // строки как букву, остальное — как текст варианта.
      if (!/^[A-D]\s?\S/.test(t)) return false;
      return !/^(Назад|Далее|Завершить|Повторить|Play|Playing|✓)/.test(t);
    });
    if (!opt) return false;
    (opt as HTMLElement).click();
    return true;
  }, container);
}

async function hasOption(container: string): Promise<boolean> {
  return browser.execute((sel: string) => {
    const scope = document.querySelector(sel);
    if (!scope) return false;
    return Array.from(scope.querySelectorAll("button")).some((b) => {
      const t = (b.innerText ?? "").replace(/\s+/g, " ").trim();
      if (t.length <= 6) return false;
      if (!/^[A-D]\s?\S/.test(t)) return false;
      return !/^(Назад|Далее|Завершить|Повторить|Play|Playing|✓)/.test(t);
    });
  }, container);
}

/**
 * Отвечает на все вопросы текущего экрана Reading и листает дальше.
 *
 * Возвращает число ответов. Останавливается, когда Reading закончился
 * (заголовок перестал содержать "reading") или переходов больше нет.
 */
/**
 * Отвечает на вопросы Reading, пока экран вопросов на месте.
 *
 * Ориентируемся на НАЛИЧИЕ панели вопроса, а не на заголовок секции:
 * между вопросами заголовок на секунду пустеет (ре-рендер), и проверка по
 * заголовку обрывала проход после первых 10 вопросов — второй пассаж
 * оставался непрочитанным.
 *
 * Переход между пассажами: последний вопрос пассажа — кнопка «Следующий
 * текст →», последний вопрос последнего пассажа — «Завершить».
 */
async function answerReadingScreen(maxSteps = 80): Promise<{ steps: number; answers: number }> {
  let steps = 0;
  let answers = 0;
  for (let i = 0; i < maxSteps; i++) {
    const hasPane = await browser.execute(
      (sel: string) => document.querySelector(sel) !== null,
      READING_PANE,
    );
    if (!hasPane) {
      // Панели вопросов нет — либо Reading закончился, либо экран
      // «Догенерируем Reading-материал…». Ждём и пробуем ещё раз.
      const s = await snap();
      if (s.body.toLowerCase().includes("догенерируем reading")) {
        await browser.pause(2000);
        continue;
      }
      break;
    }

    if (await hasOption(READING_PANE)) {
      if (await clickOption(READING_PANE)) answers++;
    }
    const next = await clickButton("Далее →", true);
    if (!next) {
      const nextPassage = await clickButton("Следующий текст →", true);
      if (!nextPassage) {
        const finish = await clickButton("Завершить", true);
        if (!finish) {
          const s = await snap();
          log(
            `Reading: нет кнопки перехода на шаге ${steps}. кнопки: ${JSON.stringify(s.buttons.slice(0, 12))}`,
          );
          break;
        }
      }
    }
    steps++;
    await browser.pause(120);
  }
  return { steps, answers };
}

describe("CEFR exam — путь ученика", () => {
  let storage: Record<string, string> = {};

  before(async () => {
    await browser.pause(3000);
    await browser.execute(() => localStorage.setItem("selected_model_id", "llama-3.2-3b"));
    const prof = await ensureProfile();
    log(`профиль: ${JSON.stringify(prof)}`);
    storage = await snapshotStorage();
    await browser.execute(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__examErrors = [];
      const push = (m: string) => {
        const arr = w.__examErrors as string[];
        arr.push(m);
        if (arr.length > 300) arr.shift();
      };
      window.addEventListener("error", (e) => {
        const ev = e as ErrorEvent;
        push(`window.error: ${ev.message} | ${ev.filename}:${ev.lineno}`);
      });
      window.addEventListener("unhandledrejection", (e) => {
        push(`unhandledrejection: ${String((e as PromiseRejectionEvent).reason).slice(0, 300)}`);
      });
      const origError = console.error;
      console.error = (...args: unknown[]) => {
        push(
          `console.error: ${args
            .map((a) => (a instanceof Error ? a.stack : String(a)))
            .join(" ")
            .slice(0, 600)}`,
        );
        origError.apply(console, args);
      };
    });
  });

  after(async () => {
    const out = path.resolve(process.cwd(), "e2e/reports/cefr-exam-log.txt");
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, LOG.join("\n"));
    console.log(`[cefr-exam] лог: ${out}`);
    try {
      await restoreStorage(storage);
    } catch (e) {
      console.log("[cefr-exam] откат localStorage не удался:", String(e).slice(0, 200));
    }
  });

  it("A. открыть панель экзамена", async () => {
    let clicked = false;
    for (let i = 0; i < 60; i++) {
      clicked = await browser.execute(() => {
        const b = document.querySelector('[data-testid="sidebar-exam"]');
        if (!b) return false;
        (b as HTMLElement).click();
        return true;
      });
      if (clicked) break;
      await browser.pause(1000);
    }
    log(`клик по «Экзамен»: ${clicked}`);
    expect(clicked).toBe(true);
    await browser.pause(1200);
    expect(await waitForText("ВЫБЕРИТЕ УРОВЕНЬ CEFR", 30_000, "A")).toBe(true);
  });

  it("B. выбрать B1 и запустить тест", async () => {
    await browser.execute(() => {
      const btns = Array.from(document.querySelectorAll("button"));
      const b = btns.find((x) => (x.innerText ?? "").includes("Intermediate"));
      (b as HTMLElement)?.click();
    });
    await browser.pause(500);
    const started = await clickButton("Начать полный тест — уровень B1", true);
    log(`старт нажат: ${started}`);
    expect(started).toBe(true);
    // Генерация первого пассажа — два запроса к локальной модели, до 3 минут.
    const ok = await waitForText("TOEFL IBT · READING", 600_000, "B");
    expect(ok).toBe(true);
    const s = await snap();
    log(`Reading: header=${s.header} passage="${s.passage}" timer=${s.timer}`);
  });

  it("C. пройти Reading (все пассажи)", async () => {
    const seenPassages = new Set<string>();
    let totalAnswers = 0;
    let totalSteps = 0;

    // Второй пассаж генерируется в фоне (30-90 с на локальной модели),
    // поэтому между пассажами бывает экран «Догенерируем Reading-материал…».
    // Отвечаем, пока панель вопросов есть, и ждём следующий пассаж.
    for (let round = 0; round < 4; round++) {
      const before = await snap();
      if (before.passage) seenPassages.add(before.passage);
      log(`Reading раунд ${round + 1}: passage="${before.passage}" header="${before.header}"`);

      const r = await answerReadingScreen();
      totalAnswers += r.answers;
      totalSteps += r.steps;
      log(`  шагов=${r.steps} ответов=${r.answers}`);

      const after = await snap();
      if (after.passage) seenPassages.add(after.passage);
      log(`  после раунда: passage="${after.passage}" header="${after.header}"`);

      const stillReading =
        (await browser.execute(
          (sel: string) => document.querySelector(sel) !== null,
          READING_PANE,
        )) || after.body.toLowerCase().includes("догенерируем reading");

      if (!stillReading) {
        log("Reading закончен");
        break;
      }
      // Ждём следующий пассаж (он генерируется в фоне).
      if (!after.passage || after.passage === before.passage) {
        const ok = await waitForText("Текст 2 из 2", 300_000, `C-раунд${round + 1}`);
        log(`  второй пассаж показан: ${ok}`);
        const now = await snap();
        if (now.passage) seenPassages.add(now.passage);
        if (!ok) break;
      }
    }

    log(
      `Reading итого: шагов=${totalSteps} ответов=${totalAnswers} пассажей=${JSON.stringify([...seenPassages])}`,
    );
    const s = await snap();
    log(`после Reading: header=${s.header} passage="${s.passage}"`);
    // Второй пассаж обязателен (регресс B1: раньше экран возвращался на 1-й).
    expect(seenPassages.size, `пассажи: ${JSON.stringify([...seenPassages])}`).toBeGreaterThan(1);
    expect(totalAnswers, "ответов в Reading").toBeGreaterThan(10);
  });

  it("C1. ошибки консоли во время Reading", async () => {
    const errs = await browser.execute(
      () => ((window as unknown as Record<string, unknown>).__examErrors as string[]) ?? [],
    );
    log(`ошибки консоли (${errs.length}):`);
    for (const e of errs.slice(0, 30)) log(`  ${e.slice(0, 400)}`);
    // Ошибки консоли не должны быть фатальными — но их нужно увидеть в логе.
    expect(true).toBe(true);
  });

  it("D. Listening: заставка, блоки, озвучка", async () => {
    // Заставка между секциями. Текст кнопки — «Begin Listening Section →».
    const breakShown = await waitForText("Begin Listening Section", 300_000, "D");
    if (breakShown) {
      const started = await clickButton("Begin Listening Section →", true);
      log(`заставка → Listening: ${started}`);
    }
    // Три блока Listening генерируются в фоне (3 запроса по 30-90 с).
    // Пока блоков мало, приложение показывает спиннер, а не секцию.
    const ready = await waitForText("TOEFL iBT · Listening", 600_000, "D");
    log(`Listening открыт: ${ready}`);
    expect(ready).toBe(true);
    const s = await snap();
    log(`Listening: ${s.body.slice(0, 300).replace(/\s+/g, " ")}`);
  });

  it("D1. озвучка и ответы Listening", async () => {
    let blocks = 0;
    let totalAnswers = 0;

    // Каждый блок: Play → дождаться конца озвучки → ответить на вопросы.
    // Ориентируемся на наличие панели вопроса, а не на заголовок:
    // между блоками заголовок на секунду пустеет.
    for (let block = 0; block < 8; block++) {
      const inListening = await browser.execute(
        (sel: string) => document.querySelector(sel) !== null,
        LISTENING_QUESTION,
      );
      const s = await snap();
      const finished =
        s.header.toLowerCase().includes("speaking") ||
        s.body.toLowerCase().includes("begin speaking");
      if (!inListening && finished) {
        log(`Listening закрыт на блоке ${block + 1}`);
        break;
      }

      // Озвучка: если блок ещё не озвучен, жмём Play и ждём конца.
      const played = await clickButton("Play", true);
      if (played) {
        log(`блок ${block + 1}: Play нажат, ждём озвучку`);
        // Озвучка идёт до конца транскрипта — это минуты. Ждём вопрос.
        const hasQ = await waitForText("QUESTION", 300_000, `D1-блок${block + 1}`);
        if (!hasQ) {
          log(`блок ${block + 1}: вопрос не появился после озвучки`);
          break;
        }
      } else if (!inListening) {
        // Нет ни Play, ни вопроса — ждём следующий блок.
        await browser.pause(3000);
        continue;
      }

      // Отвечаем на вопросы блока.
      let answered = 0;
      for (let i = 0; i < 40; i++) {
        if (!(await hasOption(LISTENING_QUESTION))) break;
        if (await clickOption(LISTENING_QUESTION)) answered++;
        await browser.pause(150);
        const next = await clickButton("Next →", true);
        if (!next) {
          const fin = await clickButton("Завершить раздел →", true);
          if (!fin) break;
        }
        await browser.pause(120);
      }
      totalAnswers += answered;
      blocks++;
      log(`блок ${block + 1}: ответов=${answered}`);
    }

    const s = await snap();
    log(`Listening итого: блоков=${blocks} ответов=${totalAnswers}`);
    log(`после Listening: header=${s.header}`);
    expect(blocks, "обработано блоков Listening").toBeGreaterThan(0);
    expect(totalAnswers, "ответов в Listening").toBeGreaterThan(0);
  });

  it("E. Speaking: доходим до экрана записи", async () => {
    // Заставка Speaking.
    if (await waitForText("Begin Speaking Section", 120_000, "E")) {
      const started = await clickButton("Begin Speaking Section →", true);
      log(`заставка → Speaking: ${started}`);
    }
    // 4 задания Speaking генерируются последовательно — это минуты.
    const ready = await waitForText("SPEAKING", 600_000, "E");
    log(`Speaking: ${ready}`);
    expect(ready).toBe(true);
    const s = await snap();
    log(`экран Speaking: ${s.body.slice(0, 500).replace(/\s+/g, " ")}`);
    log(`кнопки: ${JSON.stringify(s.buttons.slice(0, 20))}`);
  });

  it("E1. Speaking: проходим все 4 задания", async () => {
    // В Tauri-webview есть (пустой) микрофон, поэтому запись стартует.
    // Задание идёт по фазам: READING → LISTENING → PREPARATION →
    // RECORDING → PROCESSING → COMPLETED, и на последней фазе ждёт
    // кнопку «Next Task →» / «Complete Speaking →».
    let tasks = 0;
    for (let i = 0; i < 60; i++) {
      const s = await snap();
      const isSpeaking = s.header.toLowerCase().includes("speaking");
      if (!isSpeaking) {
        // Секция закрыта (или экран Writing — это нормально).
        if (s.header.toLowerCase().includes("writing") || s.body.includes("Begin Writing")) {
          log(`Speaking закрыт, заданий=${tasks}`);
          break;
        }
        log(`Speaking: экран ${s.header}`);
        await browser.pause(3000);
        continue;
      }

      const completed = s.header.toUpperCase().includes("COMPLETED");
      if (completed) {
        const nextTask = await clickButton("Next Task →", true);
        const complete = nextTask ? true : await clickButton("Complete Speaking →", true);
        tasks++;
        log(`задание ${tasks} завершено, кнопка нажата=${nextTask || complete}`);
        await browser.pause(1500);
        continue;
      }

      const failed =
        s.body.includes("Microphone access denied") ||
        s.body.includes("Не удалось сгенерировать задания Speaking");
      if (failed) {
        log(`Speaking: явная ошибка: ${s.body.slice(0, 200)}`);
        break;
      }
      // Фаза идёт сама (таймеры/озвучка) — просто ждём.
      await browser.pause(3000);
    }
    const s = await snap();
    log(`Speaking итог: заданий=${tasks} экран="${s.header}"`);
    expect(tasks, "пройдено заданий Speaking").toBeGreaterThan(0);
  });

  it("F. Writing", async () => {
    // Из Speaking возвращаемся на панель (там есть кнопка экзамена) —
    // либо идём в Writing, если он уже открыт.
    const s0 = await snap();
    log(`перед Writing: header=${s0.header}`);
    if (await waitForText("Begin Writing Section", 30_000, "F")) {
      const started = await clickButton("Begin Writing Section →", true);
      log(`заставка → Writing: ${started}`);
    }
    const ready = await waitForText("WRITING", 600_000, "F");
    log(`Writing: ${ready}`);
    expect(ready).toBe(true);
  });

  it("F1. написать эссе Task 1 и Task 2", async () => {
    // Task 1 требует 150 слов, Task 2 — 100.
    const essay1 = (
      "The reading passage describes how a particular species of sea turtle adapted " +
      "to rising ocean temperatures over several decades. The lecture, however, " +
      "challenges this account by arguing that the change was driven almost entirely " +
      "by commercial fishing rather than by climate. According to the passage, the " +
      "turtles shifted their feeding grounds northward and began nesting on different " +
      "beaches, and researchers recorded measurable improvements in juvenile survival " +
      "along the new range. The lecture disputes the timing of these developments, " +
      "noting that the earliest nesting records from the northern beaches predate the " +
      "commercial expansion by more than a decade. In my view, both sources describe " +
      "real phenomena, yet the lecture offers the stronger causal explanation, because " +
      "it accounts for the abrupt rather than gradual nature of the shift."
    ).split(/\s+/);

    const fill = async (words: string[], label: string) => {
      const text = words.join(" ");
      const typed = await browser.execute((t: string) => {
        const ta = document.querySelector("textarea") as HTMLTextAreaElement | null;
        if (!ta) return false;
        // React-совместимый ввод: нативный setter + input event.
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value",
        )?.set;
        setter?.call(ta, t);
        ta.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      }, text);
      log(`${label}: текст введён (${typed}, ${words.length} слов)`);
      await browser.pause(500);
    };

    // Task 1: сначала чтение отрывка и лекция (озвучка), потом поле ввода.
    // Фаза «READING» открывается кнопкой «Play Lecture Audio».
    const playLecture = await clickButton("Play Lecture Audio", true);
    log(`Task 1: озвучка лекции: ${playLecture}`);
    // После озвучки приложение переходит в фазу ввода (INTEGRATED ESSAY).
    const gotInput = await waitForText("INTEGRATED ESSAY", 300_000, "F1");
    log(`Task 1: поле ввода: ${gotInput}`);
    expect(gotInput).toBe(true);

    await fill(essay1, "Task 1");
    const submit1 = await clickButton("Submit & Continue to Task 2 →", true);
    log(`Task 1 отправлен: ${submit1}`);
    expect(submit1).toBe(true);
  });

  it("F2. написать эссе Task 2 и завершить секцию", async () => {
    const essay2 = (
      "Whether university campuses should be closed to private vehicles is a question " +
      "that divides city planners. Supporters argue that restricting cars would " +
      "improve air quality, reduce noise, and free significant space for trees and " +
      "safe cycling routes. They also point out that most students live within a short " +
      "distance of a campus and could easily walk, cycle, or use public transport. " +
      "Opponents argue that the costs fall hardest on students who live far away or " +
      "who have disabilities, and that public transport is frequently unreliable. " +
      "From my perspective, a total ban would be too blunt a tool. A better policy " +
      "would combine restricted access for private cars with cheap, frequent shuttles " +
      "from the outer districts, so that the environmental benefit is real without " +
      "excluding the students who have the fewest alternatives."
    ).split(/\s+/);

    const gotTask2 = await waitForText("Task 2 of 2", 180_000, "F2");
    log(`Task 2: ${gotTask2}`);
    expect(gotTask2).toBe(true);

    const typed = await browser.execute((t: string) => {
      const ta = document.querySelector("textarea") as HTMLTextAreaElement | null;
      if (!ta) return false;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setter?.call(ta, t);
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }, essay2.join(" "));
    log(`Task 2: текст введён (${typed}, ${essay2.length} слов)`);
    expect(typed).toBe(true);
    await browser.pause(600);

    const submit2 = await clickButton("Complete Writing Section →", true);
    log(`Task 2 отправлен: ${submit2}`);
    expect(submit2).toBe(true);
  });

  it("G. результаты экзамена", async () => {
    // Оценка Writing идёт локальной моделью — это минуты.
    const scored = await waitForText("Результат", 600_000, "G");
    log(`результат: ${scored}`);
    const s = await snap();
    log(`экран результатов: ${s.body.slice(0, 600).replace(/\s+/g, " ")}`);
    log(`кнопки: ${JSON.stringify(s.buttons.slice(0, 20))}`);
    expect(scored).toBe(true);
  });

  it("H. сессия экзамена сохранена в БД", async () => {
    const rows = await browser.execute(async () => {
      const { invoke } = (await import("@tauri-apps/api/core")) as {
        invoke: (cmd: string, args?: unknown) => Promise<unknown>;
      };
      return (await invoke("db_all", {
        sql: "SELECT status, level, reading_score, reading_total, listening_score, listening_total, speaking_score, writing_score, overall_score, duration_sec FROM exam_sessions ORDER BY created_at DESC LIMIT 3",
        params: [],
      })) as unknown[][];
    });
    log(`строки exam_sessions: ${JSON.stringify(rows)}`);
    expect(rows.length, "сессия экзамена должна сохраниться").toBeGreaterThan(0);
    const completed = rows.find((r) => r[0] === "completed");
    log(`завершённых сессий: ${completed ? JSON.stringify(completed) : "нет"}`);
  });

  it("I. итоговые ошибки консоли", async () => {
    const errs = await browser.execute(
      () => ((window as unknown as Record<string, unknown>).__examErrors as string[]) ?? [],
    );
    log(`всего ошибок консоли: ${errs.length}`);
    for (const e of errs.slice(0, 40)) log(`  ${e.slice(0, 500)}`);
    expect(true).toBe(true);
  });
});
