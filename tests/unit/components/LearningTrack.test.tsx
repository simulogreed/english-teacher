import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { LearningTrack, START_CHAT_PROMPT } from "@/components/profile/LearningTrack";
import type { GrammarLevel } from "@/types/student-profile";

/**
 * F6: «Трек обучения» — AC-4 (источник данных, старый генератор рекомендаций
 * не вызывается), AC-11h (5 состояний), AC-11i/AC-11k/AC-11l (остаток текстом,
 * токены @theme, строки-«кнопки» с доступным именем), AC-11j (плитка метрики —
 * в ProfileStats.activeVocab.test.tsx).
 */

const stats = vi.fn();
const dueWords = vi.fn();
const dueCount = vi.fn();

vi.mock("@/lib/db/queries", () => ({
  getRecentErrorCategoryStats: (...a: unknown[]) => stats(...a),
  getDueVocabWords: (...a: unknown[]) => dueWords(...a),
  getDueVocabCount: (...a: unknown[]) => dueCount(...a),
}));

// AC-4: старый генератор рекомендаций для этого блока вызываться не должен.
const { generateRecommendations } = vi.hoisted(() => ({
  generateRecommendations: vi.fn(() => [] as unknown[]),
}));
vi.mock("@/lib/topicMatcher", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/topicMatcher")>();
  return { ...actual, generateRecommendations };
});

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const grammarPath: GrammarLevel[] = [
  {
    id: "b1",
    code: "B1",
    name: "Intermediate",
    tagBg: "#fff",
    tagColor: "#000",
    state: "current",
    done: 0,
    total: 2,
    topics: [
      {
        name: "Present Perfect",
        status: "prog",
        comment: "",
        strong: [],
        weak: [],
        tip: [],
      },
      {
        name: "Conditionals",
        status: "none",
        comment: "",
        strong: [],
        weak: [],
        tip: [],
      },
    ],
  },
];

const errStat = (category: string, count: number, latestCorrect: string) => ({
  category,
  count,
  latestCorrect,
});

const words = (list: string[]) => list.map((word) => ({ word }));

function renderTrack(props: Partial<Parameters<typeof LearningTrack>[0]> = {}) {
  const onRecommendationClick = vi.fn();
  const view = render(
    <LearningTrack
      grammarPath={grammarPath}
      onRecommendationClick={onRecommendationClick}
      {...props}
    />,
  );
  return { ...view, onRecommendationClick };
}

const focusRow = (name: string) => screen.getByRole("button", { name: new RegExp(name) });

beforeEach(() => {
  stats.mockReset();
  dueWords.mockReset();
  dueCount.mockReset();
  generateRecommendations.mockClear();
  stats.mockResolvedValue([errStat("tenses", 4, "present perfect")]);
  dueWords.mockResolvedValue(words(["leap", "borrow"]));
  dueCount.mockResolvedValue(2);
});

describe("LearningTrack — источник данных (AC-4)", () => {
  it("читает трек ошибок и due-слова, а не сгенерированные рекомендации", async () => {
    renderTrack();
    expect(
      await screen.findByRole("button", { name: /Present Perfect, повторов: 4/ }),
    ).toBeTruthy();
    expect(stats).toHaveBeenCalled();
    expect(dueWords).toHaveBeenCalled();
    expect(dueCount).toHaveBeenCalled();
    expect(generateRecommendations).not.toHaveBeenCalled();
  });

  it("клик по строке уходит в существующий onRecommendationClick с конструкцией", async () => {
    const { onRecommendationClick } = renderTrack();
    fireEvent.click(await screen.findByRole("button", { name: /Present Perfect, повторов: 4/ }));
    expect(onRecommendationClick).toHaveBeenCalledTimes(1);
    expect(onRecommendationClick.mock.calls[0][0]).toContain("present perfect");
  });
});

describe("LearningTrack — состояния", () => {
  it("loading: два бара, role=status + aria-busy, высота боевой", () => {
    stats.mockReturnValue(new Promise(() => {}));
    dueWords.mockReturnValue(new Promise(() => {}));
    dueCount.mockReturnValue(new Promise(() => {}));
    const { container } = render(
      <LearningTrack grammarPath={grammarPath} onRecommendationClick={vi.fn()} />,
    );

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    const bars = status.querySelectorAll("div");
    expect(bars).toHaveLength(2);
    for (const bar of bars) {
      expect(bar.className).toContain("bg-muted");
      expect(bar.className).toContain("animate-pulse");
    }
    expect(bars[0].className).toContain("w-full");
    expect(bars[1].className).toContain("w-2/3");
    for (const bar of bars) {
      expect(bar.className).toContain("motion-reduce:animate-none");
    }
    expect(container.querySelector("[aria-busy]")?.className).toContain("min-h-");
    expect(screen.queryByText("Фокус")).toBeNull();
  });

  it("empty (первый день): текст про цикл + рабочая кнопка «Начать разговор»", async () => {
    stats.mockResolvedValue([]);
    dueWords.mockResolvedValue([]);
    dueCount.mockResolvedValue(0);
    const { onRecommendationClick } = renderTrack();

    expect(await screen.findByText(/появится после первого разговора с Emma/)).toBeTruthy();
    expect(screen.queryByText("Фокус")).toBeNull();
    const start = screen.getByRole("button", { name: "Начать разговор" });
    fireEvent.click(start);
    expect(onRecommendationClick).toHaveBeenCalledWith(START_CHAT_PROMPT);
  });

  it("error: человеческий текст + «Повторить», сбой локален для секции", async () => {
    stats.mockRejectedValue(new Error("db down"));
    renderTrack();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось загрузить трек обучения.",
    );
    expect(screen.queryByText(/No data/i)).toBeNull();
    expect(screen.queryByText("Фокус")).toBeNull();

    stats.mockResolvedValue([errStat("tenses", 4, "present perfect")]);
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await waitFor(() => expect(screen.getByText("Фокус")).toBeTruthy());
  });

  it("disabled: при идущей генерации строки фокуса недоступны и не кликаются", async () => {
    const { onRecommendationClick } = renderTrack({ busy: true });
    const row = await screen.findByRole("button", { name: /Present Perfect, повторов: 4/ });

    expect(row.hasAttribute("disabled")).toBe(true);
    expect(row.getAttribute("aria-disabled")).toBe("true");
    // неактивность видна заливкой, а не только прозрачностью (visual spec, DESIGN.md §3)
    expect(row.className).toContain("disabled:bg-muted");
    expect(row.className).toContain("disabled:opacity-100");
    expect(row.className).not.toContain("disabled:opacity-60");
    expect(row.className).toContain("disabled:cursor-not-allowed");
    // заливка держится и под курсором: `disabled:hover:bg-transparent` перебивал `disabled:bg-muted`
    // по каскаду (специфичность 0,3,0) и строка выглядела живой (validation-8.md §6)
    expect(row.className).toContain("disabled:hover:bg-muted");
    expect(row.className).not.toContain("disabled:hover:bg-transparent");
    fireEvent.click(row);
    expect(onRecommendationClick).not.toHaveBeenCalled();
  });

  it("long content §A: 4 строки + «Показать ещё N» с aria-expanded и текст «+N ещё в треке»", async () => {
    stats.mockResolvedValue([5, 4, 3, 2, 1].map((n) => errStat(`cat${n}`, n, `form${n}`)));
    renderTrack();

    await screen.findByText("Фокус");
    const rows = () => screen.getAllByRole("button", { name: /^Потренировать:/ });
    expect(rows()).toHaveLength(4);
    expect(screen.getByText("+1 ещё в треке")).toBeTruthy();

    const more = screen.getByRole("button", { name: "Показать ещё 1" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(rows()).toHaveLength(5);
    expect(screen.queryByText("+1 ещё в треке")).toBeNull();
    expect(
      screen.getByRole("button", { name: /Показать ещё|Свернуть/ }).getAttribute("aria-expanded"),
    ).toBe("true");
  });

  // AC-11i: остаток §A — такой же неочевидный текст, как «и ещё N слов» в §B:
  // не кнопка, не фокусируется, не стилизован под кликабельный.
  it("AC-11i: «+N ещё в треке» — текст, не кнопка и не стилизован под кликабельный", async () => {
    stats.mockResolvedValue([5, 4, 3, 2, 1].map((n) => errStat(`cat${n}`, n, `form${n}`)));
    renderTrack();
    await screen.findByText("Фокус");

    const rest = screen.getByText("+1 ещё в треке");
    expect(rest.tagName).toBe("P");
    expect(rest.className).not.toContain("cursor-pointer");
    expect(rest.className).not.toContain("hover:");
    expect(screen.queryByRole("button", { name: /ещё в треке/ })).toBeNull();
    // «Показать ещё N» — единственная настоящая кнопка хвоста §A
    expect(screen.getAllByRole("button", { name: /Показать ещё|Свернуть/ })).toHaveLength(1);
  });

  // DESIGN.md §5: слово без пробелов длиннее контейнера переносится, а не распирает
  // и не обрезается. Регрессия на снятых `min-w-0 break-words` у чипа (§B).
  it("длинное слово без пробелов переносится внутри чипа и не обрезается", async () => {
    const long = "Donaudampfschifffahrtsgesellschaftskapitän";
    dueWords.mockResolvedValue(words([long, "borrow"]));
    dueCount.mockResolvedValue(2);
    const { container } = renderTrack();
    await screen.findByText("Возвращаемся к");

    const chip = screen.getByText(long);
    expect(chip.tagName).toBe("LI");
    expect(chip.textContent).toBe(long);
    expect(chip.className).toContain("break-words");
    expect(chip.className).toContain("min-w-0");
    // перенос, а не усечение многоточием и не запрет переносов
    expect(chip.className).not.toMatch(/truncate|whitespace-nowrap/);
    // список переносит чипы целиком, а не по одной длинной строке
    const ul = container.querySelector("ul")!;
    expect(ul.className).toContain("flex-wrap");
    expect(ul.querySelectorAll("li")).toHaveLength(2);
  });

  it("long content §B: 8 слов списком ul/li + текст «и ещё N слов» (не кнопка)", async () => {
    const list = Array.from({ length: 11 }, (_, i) => `word${i + 1}`);
    dueWords.mockResolvedValue(words(list.slice(0, 8)));
    dueCount.mockResolvedValue(11);
    const { container } = renderTrack();

    await screen.findByText("Возвращаемся к");
    const ul = container.querySelector("ul");
    expect(ul).toBeTruthy();
    expect(ul!.querySelectorAll("li")).toHaveLength(8);
    expect(screen.getByText("11 слов")).toBeTruthy();
    const rest = screen.getByText("и ещё 3 слов");
    expect(rest.tagName).toBe("P");
    expect(screen.queryByRole("button", { name: /ещё 3/ })).toBeNull();
  });

  it("конструкция без метки (пустой latestCorrect) не рендерится вовсе", async () => {
    stats.mockResolvedValue([errStat("misc", 9, "  "), errStat("tenses", 2, "present perfect")]);
    renderTrack();
    expect(await screen.findByText("Фокус")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Потренировать:/ })).toHaveLength(1);
    expect(screen.queryByText("misc")).toBeNull();
  });
});

describe("LearningTrack — доступность и токены", () => {
  it("строка фокуса — один <button> с focus-ring и числом повторов в имени", async () => {
    const { container } = renderTrack();
    const row = (await screen.findByRole("button", {
      name: /Present Perfect, повторов: 4/,
    })) as HTMLButtonElement;

    expect(row.tagName).toBe("BUTTON");
    expect(row.className).toContain("focus-visible:outline-accent");
    // число повторов продублировано в доступном имени, но сам счётчик скрыт от скринридера
    const counter = row.querySelector("[aria-hidden='true']");
    expect(counter?.textContent).toBe("×4");
  });

  it("чипы §B не интерактивные и не стилизованы под кликабельные", async () => {
    dueWords.mockResolvedValue(words(["leap"]));
    dueCount.mockResolvedValue(1);
    const { container } = renderTrack();
    await screen.findByText("Возвращаемся к");
    const chip = container.querySelector("li")!;
    expect(chip.tagName).toBe("LI");
    expect(chip.className).toContain("bg-muted");
    // длинное слово не распирает флекс-строку (DESIGN.md §5)
    expect(chip.className).toContain("break-words");
    expect(chip.className).toContain("min-w-0");
    expect(chip.className).not.toContain("hover:");
    expect(chip.className).not.toContain("cursor-pointer");
    expect(screen.queryByRole("button", { name: "leap" })).toBeNull();
  });

  it("секция называется своим заголовком, счётчик §A несёт единицу измерения", async () => {
    const { container } = renderTrack();
    await screen.findByText("Фокус");

    const section = container.querySelector("section")!;
    const title = section.querySelector("h2")!;
    expect(section.getAttribute("aria-labelledby")).toBe(title.id);
    expect(section.hasAttribute("aria-label")).toBe(false);
    expect(screen.getByText("1 конструкций")).toBeTruthy();
  });

  // Доступное имя секции реально вычисляется (а не «висит» на несуществующем id):
  // landmark region доступен по имени «Трек обучения», имя не задвоено.
  it("регион секции доступен скринридеру по имени из заголовка", async () => {
    renderTrack();
    await screen.findByText("Фокус");

    const region = screen.getByRole("region", { name: "Трек обучения" });
    expect(region.tagName).toBe("SECTION");
    expect(region.querySelector("h2")?.textContent).toBe("Трек обучения");
  });

  it("в разметке блока нет hex/rgb/hsl и запрещённых текстовых токенов", async () => {
    const { container } = renderTrack();
    await screen.findByText("Фокус");
    const html = container.innerHTML;
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(html).not.toMatch(/rgb\(|hsl\(/);
    expect(html).not.toMatch(/style="/);
    expect(html).not.toContain("muted-foreground");
    expect(html).not.toContain("secondary-foreground");
    expect(html).not.toContain("text-[11px]");
    expect(focusRow("Present Perfect").className).toContain("hover:bg-muted");
  });

  it("порядок DOM = визуальный: §A выше §B, чтения сверху вниз", async () => {
    const { container } = renderTrack();
    await screen.findByText("Возвращаемся к");
    const order = [...container.querySelectorAll("h3")].map((h) => h.textContent);
    expect(order).toEqual(["Фокус", "Возвращаемся к"]);
  });
});
