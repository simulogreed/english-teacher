import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { ChatMessages } from "@/components/ChatMessages";
import { RoadmapPanel } from "@/components/RoadmapPanel";
import type { Roadmap } from "@/types/roadmap";

/**
 * Регресс двойного скролла (баг: во время генерации появлялся второй
 * вертикальный скролл справа и горизонтальный внизу, composer/футер уезжали
 * за окно).
 *
 * jsdom не считает layout и не парсит `src/index.css`, поэтому контракт
 * проверяется в двух слоях:
 *  - глобальный lock документа — по самому CSS-файлу (иначе `html/body`
 *    дают документный скролл поверх панелей);
 *  - скролл-контейнеры панелей — по классам, которые как раз и удерживают
 *    flex-элемент в высоте родителя (`min-h-0`) и запрещают горизонтальный
 *    рост (`min-w-0` / `overflow-x-hidden`).
 */

const makeRoadmap = (): Roadmap => ({
  id: "r1",
  chatId: "c1",
  goal: "Свободный английский",
  level: "intermediate",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  units: [
    {
      id: "u1",
      title: "Введение",
      description: "Зачем нужен план",
      suggestedTopics: [],
      order: 0,
      status: "in_progress",
      type: "intro",
    },
  ],
});

describe("scrollLock: документ не скроллится", () => {
  it("html, body и #root ограничены высотой с overflow: hidden, body без overscroll", () => {
    const css = readFileSync(join(process.cwd(), "src/index.css"), "utf8");

    expect(css).toMatch(/html,\s*body,\s*#root\s*\{[^}]*height:\s*100%[^}]*overflow:\s*hidden/s);
    expect(css).toMatch(/body\s*\{[^}]*overscroll-behavior:\s*none/s);
  });
});

describe("scrollLock: ChatMessages", () => {
  it("лента сообщений сжата по высоте и не даёт горизонтального скролла", () => {
    const { container } = render(
      <ChatMessages
        messages={[]}
        activeQuiz={null}
        completedQuizStates={[]}
        isLoading={false}
        onQuizAnswer={vi.fn()}
        onQuizAdvance={vi.fn()}
        onQuizRetry={vi.fn()}
        onQuizComplete={vi.fn()}
      />,
    );

    const scroller = container.firstElementChild as HTMLElement;
    expect(scroller).toHaveClass(
      "flex-1",
      "min-h-0",
      "min-w-0",
      "overflow-y-auto",
      "overflow-x-hidden",
      "break-words",
    );
  });
});

describe("scrollLock: RoadmapPanel", () => {
  it("панель плана ограничена высотой, список юнитов скроллится сам", () => {
    const { container } = render(
      <RoadmapPanel
        roadmap={makeRoadmap()}
        activeUnitId="u1"
        collapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );

    const aside = container.firstElementChild as HTMLElement;
    expect(aside.tagName).toBe("ASIDE");
    expect(aside).toHaveClass("h-full", "min-h-0");

    const list = aside.lastElementChild as HTMLElement;
    expect(list).toHaveClass("flex-1", "min-h-0", "overflow-y-auto", "overscroll-contain");
  });
});
