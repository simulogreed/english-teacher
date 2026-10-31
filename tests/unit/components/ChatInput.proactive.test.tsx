import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import fs from "node:fs";
import path from "node:path";
import { ChatInput } from "@/components/ChatInput";
import { EMPTY_TRACK_TEXT, LLM_OFFLINE_TEXT } from "@/lib/proactive";
import type { ProactiveInitiation, ProactiveNudge } from "@/hooks/useProactiveInitiation";

/**
 * F5, часть 2: плашка приглашения в ChatInput. AC-11a…g.
 * Проверяем DOM плашки, состояния, клавиатуру и то, что в её разметке нет
 * hex/rgb/hsl и запрещённого `bg-accent text-accent-foreground`.
 */

vi.mock("@/lib/stt", () => ({ transcribeBlob: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const READY_TEXT = "Хочу вернуться к нашему разговору: тема «Past Simple». Начнём?";

function nudge(over: Partial<ProactiveNudge> = {}): ProactiveNudge {
  return { text: READY_TEXT, status: "ready", canAccept: true, ...over };
}

function proactive(value: ProactiveInitiation["nudge"] = nudge(), animate = true) {
  return { nudge: value, animate, accept: vi.fn(), decline: vi.fn() };
}

function renderInput(p: Partial<Parameters<typeof ChatInput>[0]> = {}) {
  return render(
    <ChatInput
      value=""
      onChange={vi.fn()}
      onSend={vi.fn()}
      isLoading={false}
      onStop={vi.fn()}
      {...p}
    />,
  );
}

const banner = () => screen.queryByRole("group", { name: "Приглашение тьютора" });
const yes = () => screen.queryByRole("button", { name: "Да, продолжить тему" });
const no = () => screen.queryByRole("button", { name: "Не сейчас, не напоминать 3 дня" });
const text = () => screen.getByRole("status");

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());

// ─── Состояния (AC-11b, AC-11c) ────────────────────────────────────────

describe("F5 плашка: состояния", () => {
  it("подавлено — в DOM нет ни плашки, ни контейнера, ни spacer'а", () => {
    const { container } = renderInput({ proactive: proactive(null) });

    expect(banner()).toBeNull();
    // Wrapper начинается сразу со скрытого file input — пустого div'а над ним нет.
    expect(container.firstElementChild?.firstElementChild?.tagName).toBe("INPUT");
    expect(container.querySelector(".border-accent")).toBeNull();
    expect(container.querySelector('[class*="border-l-2"]')).toBeNull();
  });

  it("не передан проп proactive — тоже ничего не рендерится", () => {
    const { container } = renderInput();
    expect(banner()).toBeNull();
    expect(container.querySelector('[class*="border-l-2"]')).toBeNull();
  });

  it("loading: текст виден, aria-busy, обе кнопки disabled с bg-muted, фокус в textarea", () => {
    renderInput({ proactive: proactive(nudge({ status: "loading", text: "Собираю…" })) });

    expect(text()).toHaveTextContent("Собираю…");
    expect(text()).toHaveAttribute("aria-busy", "true");
    expect(yes()).toBeDisabled();
    expect(no()).toBeDisabled();
    expect(yes()?.className).toContain("bg-muted");
    expect(no()?.className).toContain("bg-muted");
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
  });

  it("error: та же плашка и детерминированный текст, без красного", () => {
    const { rerender } = renderInput({ proactive: proactive(nudge()) });
    const readyClass = banner()?.className;

    rerender(
      <ChatInput
        value=""
        onChange={vi.fn()}
        onSend={vi.fn()}
        isLoading={false}
        onStop={vi.fn()}
        proactive={proactive(nudge({ status: "error", canAccept: false, text: LLM_OFFLINE_TEXT }))}
      />,
    );

    expect(text()).toHaveTextContent(LLM_OFFLINE_TEXT);
    expect(banner()?.className).toBe(readyClass);
    for (const el of [banner(), text(), no()]) {
      expect(el?.className ?? "").not.toMatch(/red-\d|bg-red|text-red|destructive/);
    }
    expect(yes()).toBeNull();
  });

  it("empty: кнопки «Да» нет, «Не сейчас» на месте", () => {
    renderInput({
      proactive: proactive(nudge({ status: "empty", canAccept: false, text: EMPTY_TRACK_TEXT })),
    });

    expect(text()).toHaveTextContent(EMPTY_TRACK_TEXT);
    expect(yes()).toBeNull();
    expect(no()).toBeEnabled();
  });

  it("long content: line-clamp-3 + break-words, кнопки не сжимаются", () => {
    renderInput({ proactive: proactive(nudge({ text: "длинный текст ".repeat(40) })) });

    expect(text().className).toContain("line-clamp-3");
    expect(text().className).toContain("break-words");
    expect(text().className).toContain("min-w-0");
    expect(yes()?.className).toContain("shrink-0");
    expect(no()?.className).toContain("shrink-0");
    expect(banner()?.className).toContain("flex-wrap");
  });
});

// ─── Клавиатура и a11y (AC-11d) ────────────────────────────────────────

describe("F5 плашка: кнопки, порядок, клавиатура", () => {
  it('обе кнопки — настоящие <button type="button"> с точными aria-label', () => {
    renderInput({ proactive: proactive() });

    expect(yes()?.tagName).toBe("BUTTON");
    expect(yes()).toHaveAttribute("type", "button");
    expect(no()?.tagName).toBe("BUTTON");
    expect(no()).toHaveAttribute("type", "button");
    expect(yes()).toHaveTextContent("Да");
    expect(no()).toHaveTextContent("Не сейчас");
  });

  it("Tab-порядок: «Да» → «Не сейчас» → дальше composer, обе кнопки до textarea", async () => {
    const user = userEvent.setup();
    renderInput({ proactive: proactive() });
    const textarea = screen.getByRole("textbox");

    await user.tab();
    expect(document.activeElement).toBe(yes());
    await user.tab();
    expect(document.activeElement).toBe(no());

    // Дальше идёт существующий composer («+», микрофон, Send) — плашка обязана
    // закончиться до поля ввода, а не после него.
    for (let i = 0; i < 8 && document.activeElement !== textarea; i++) await user.tab();
    expect(document.activeElement).toBe(textarea);
    expect(no().compareDocumentPosition(textarea)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("у обеих кнопок видимый focus-ring на --color-accent", () => {
    renderInput({ proactive: proactive() });

    for (const btn of [yes(), no()]) {
      expect(btn?.className).toContain("focus-visible:outline-2");
      expect(btn?.className).toContain("focus-visible:outline-offset-2");
      expect(btn?.className).toContain("focus-visible:outline-accent");
    }
  });

  it("«Да» вызывает accept, и плашка снимается без анимации выхода", () => {
    const p = proactive();
    const { rerender } = renderInput({ proactive: p });

    fireEvent.click(yes()!);
    expect(p.accept).toHaveBeenCalledTimes(1);

    rerender(
      <ChatInput
        value=""
        onChange={vi.fn()}
        onSend={vi.fn()}
        isLoading={false}
        onStop={vi.fn()}
        proactive={{ ...p, nudge: null }}
      />,
    );
    expect(banner()).toBeNull();
  });

  it("«Не сейчас» вызывает decline (сноуз — на стороне хука)", () => {
    const p = proactive();
    renderInput({ proactive: p });

    fireEvent.click(no()!);
    expect(p.decline).toHaveBeenCalledTimes(1);
    expect(p.accept).not.toHaveBeenCalled();
  });

  it("Esc внутри плашки = «Не сейчас»", () => {
    const p = proactive();
    renderInput({ proactive: p });

    fireEvent.keyDown(yes()!, { key: "Escape" });
    expect(p.decline).toHaveBeenCalledTimes(1);
  });

  it("Esc в поле ввода плашку не выключает", () => {
    const p = proactive();
    renderInput({ proactive: p });

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(p.decline).not.toHaveBeenCalled();
    expect(banner()).not.toBeNull();
  });
});

// ─── Гейт composer'а (design-review-1, finding 1–2) ──────────────────────

describe("F5 плашка: гейт composer'а (недоступная LLM; квиз больше не блокирует)", () => {
  it("недоступная LLM: «Да» disabled + aria-disabled, поле ввода заблокировано", () => {
    renderInput({ proactive: proactive(), disabled: true });

    expect(yes()).toBeDisabled();
    expect(yes()).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("textbox")).toBeDisabled();
    // «Не сейчас» локален — доступен и без модели.
    expect(no()).toBeEnabled();
  });

  it("недоступная LLM: «Да» не вызывает accept, Esc тоже молчит", () => {
    const p = proactive();
    renderInput({ proactive: p, disabled: true });

    fireEvent.click(yes()!);
    fireEvent.keyDown(yes()!, { key: "Escape" });

    expect(p.accept).not.toHaveBeenCalled();
    expect(p.decline).not.toHaveBeenCalled();
    expect(banner()).not.toBeNull();
  });

  it("спящая LLM без квиза: «Не сейчас» и Esc живы — сноуз локален, модель не нужна", () => {
    const p = proactive(nudge({ status: "error", canAccept: false, text: LLM_OFFLINE_TEXT }));
    renderInput({ proactive: p, disabled: true });

    expect(yes()).toBeNull();
    expect(no()).toBeEnabled();
    expect(no()).not.toHaveAttribute("aria-disabled");

    fireEvent.click(no()!);
    expect(p.decline).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(no()!, { key: "Escape" });
    expect(p.decline).toHaveBeenCalledTimes(2);
    // «Да» модель не зовёт: гейт canAccept в хуке остаётся второй линией.
    expect(p.accept).not.toHaveBeenCalled();
  });

  it("в бою обе кнопки доступны и aria-disabled нет", () => {
    renderInput({ proactive: proactive() });

    for (const btn of [yes(), no()]) {
      expect(btn).toBeEnabled();
      expect(btn).not.toHaveAttribute("aria-disabled");
    }
  });
});

// ─── Токены и motion (AC-11e, AC-11g) ───────────────────────────────────

describe("F5 плашка: токены и motion", () => {
  it("в разметке плашки нет hex/rgb/hsl и запрещённого bg-accent text-accent-foreground", () => {
    const { container } = renderInput({ proactive: proactive() });

    const markup = Array.from(
      container.querySelectorAll(
        '[role="group"], [role="status"], button[aria-label^="Да"], button[aria-label^="Не сейчас"]',
      ),
    )
      .map((el) => el.className)
      .join(" ");

    expect(markup).not.toMatch(/#[0-9a-f]{3,8}/i);
    expect(markup).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/);
    expect(markup).not.toContain("bg-accent text-accent-foreground");
    expect(markup).toContain("text-foreground");
    expect(markup).toContain("border-accent");
  });

  it("появление — fadeUp 200ms ease-out с motion-reduce, исчезновение мгновенное", () => {
    renderInput({ proactive: proactive() });

    const cls = banner()?.className ?? "";
    expect(cls).toContain("animate-[fadeUp_0.2s_ease-out]");
    expect(cls).toContain("motion-reduce:animate-none");
    // Никакой анимации выхода: узел просто исчезает (nudge === null → null).
    expect(cls).not.toMatch(/fadeOut|exit|duration-\[/);
  });

  it("keyframes fadeUp в index.css трогают только opacity и transform", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/index.css"), "utf8");
    const block = css.slice(css.indexOf("@keyframes fadeUp"));
    const body = block.slice(0, block.indexOf("}"));
    const props = [...body.matchAll(/^\s{4}([a-z-]+):/gm)].map((m) => m[1]);

    expect(props.length).toBeGreaterThan(0);
    for (const prop of props) expect(["opacity", "transform"]).toContain(prop);
  });

  it("после появления анимация не переигрывается, motion-reduce остаётся", () => {
    const { rerender } = renderInput({ proactive: proactive() });
    expect(banner()?.className).toContain("animate-[fadeUp_0.2s_ease-out]");

    // Хук живёт выше ChatInput: уход в профиль перемонтирует только его.
    rerender(
      <ChatInput
        value=""
        onChange={vi.fn()}
        onSend={vi.fn()}
        isLoading={false}
        onStop={vi.fn()}
        proactive={proactive(nudge(), false)}
      />,
    );

    expect(banner()?.className).not.toContain("fadeUp");
    expect(banner()?.className).toContain("motion-reduce:animate-none");
  });
});
