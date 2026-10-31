import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { TranslationPanel } from "@/components/lesson/practice/TranslationPanel";

vi.mock("@/lib/llm/client", () => ({
  llmGenerateObject: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { llmGenerateObject } from "@/lib/llm/client";
const generateMock = vi.mocked(llmGenerateObject);

const OK_PACK = {
  sentences: [
    { ru: "Она обычно работает дома.", en: "She usually works at home." },
    { ru: "Мы говорим по-русски.", en: "We speak Russian." },
    { ru: "Он читает Zeitung.", en: "He reads a newspaper." },
    { ru: "Дети любят чай.", en: "The children love tea." },
  ],
};

const THREE_SENTENCES = OK_PACK.sentences.slice(0, 3).map((s) => ({ ...s }));
const FULL_CHECK = {
  results: [
    { isCorrect: true, corrected: "She usually works at home.", comment: "Верно" },
    { isCorrect: false, corrected: "We speaks Russian.", comment: "Ошибка" },
    { isCorrect: true, corrected: "He reads a newspaper.", comment: "Ок" },
    { isCorrect: true, corrected: "The children love tea.", comment: "Ок" },
  ],
};

const noop = vi.fn();

function renderPanel() {
  return render(
    <TranslationPanel
      modelId="local"
      topic="Present Simple"
      level="A1"
      ruleSummary="V + s для he/she/it"
      words={[{ word: "usually", translation: "обычно" }]}
      onClose={noop}
    />,
  );
}

describe("TranslationPanel: устойчивость генерации и проверки (P1-3)", () => {
  beforeEach(() => {
    // mockReset (не clearAllMocks): persistent-реализации из прошлых тестов
    // переживают clearAllMocks и отравляют очередь once-заглушек.
    generateMock.mockReset();
  });

  it("валидный пак рендерится и проверяется: результаты выровнены", async () => {
    generateMock.mockResolvedValueOnce(OK_PACK as never).mockResolvedValueOnce(FULL_CHECK as never);
    renderPanel();

    expect(await screen.findByText(/Она обычно работает дома/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Перевод предложения 1"), {
      target: { value: "She usually works at home." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Проверить" }));

    await waitFor(() => expect(generateMock).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("Перевод предложения 1")).toBeDisabled();
    expect(screen.getByText(/Верно: 3 из 4/)).toBeInTheDocument();
  });

  it("первый пак невалиден (3 предложения) — ровно один повтор, второй валиден", async () => {
    generateMock
      .mockResolvedValueOnce({ sentences: THREE_SENTENCES } as never)
      .mockResolvedValueOnce(OK_PACK as never);
    renderPanel();

    expect(await screen.findByText(/Она обычно работает дома/)).toBeInTheDocument();
    expect(generateMock).toHaveBeenCalledTimes(2);
    const retryPrompt = String(generateMock.mock.calls[1]?.[2]);
    expect(retryPrompt.toLowerCase()).toContain("4 or 5 sentences");

    // Панель не моргнула ошибкой.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("оба пака невалидны — PracticeError без падения, «Повторить» снова генерирует", async () => {
    generateMock.mockResolvedValue({ sentences: THREE_SENTENCES } as never);
    renderPanel();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Не удалось сгенерировать задание");
    expect(generateMock).toHaveBeenCalledTimes(2);

    // Повтор с невалидным ответом снова честно ловится ошибкой (крэша нет).
    generateMock.mockResolvedValueOnce(OK_PACK as never).mockResolvedValueOnce(OK_PACK as never);
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText(/Она обычно работает дома/)).toBeInTheDocument();
  });

  it("кнопка «Проверить» неактивна, пока нет ответов ученика", async () => {
    generateMock.mockResolvedValueOnce(OK_PACK as never);
    renderPanel();

    await screen.findByText(/Она обычно работает дома/);
    expect(screen.getByRole("button", { name: "Проверить" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Перевод предложения 1"), {
      target: { value: "She usually works at home." },
    });
    expect(screen.getByRole("button", { name: "Проверить" })).toBeEnabled();
  });

  it("частичный ответ проверки (2 из 4) — выравнивание, недостающие без результата", async () => {
    generateMock.mockResolvedValueOnce(OK_PACK as never).mockResolvedValueOnce({
      results: [
        { isCorrect: true, corrected: "She usually works at home.", comment: "Верно" },
        { isCorrect: false, corrected: "We speaks Russian.", comment: "Ошибка" },
      ],
    } as never);
    renderPanel();

    await screen.findByText(/Она обычно работает дома/);
    for (let i = 1; i <= 4; i++) {
      fireEvent.change(screen.getByLabelText(`Перевод предложения ${i}`), {
        target: { value: `answer ${i}` },
      });
    }
    fireEvent.click(screen.getByRole("button", { name: "Проверить" }));

    await waitFor(() => expect(generateMock).toHaveBeenCalledTimes(2));
    // Вердикты первых двух предложений; для 3 и 4 результат null — блоки нет.
    expect(
      screen.getByText((_, el) => el?.textContent?.startsWith("✓") ?? false),
    ).toBeInTheDocument();
    expect(screen.getByText(/We speaks Russian\. — Ошибка/)).toBeInTheDocument();
    expect(screen.getByText(/Верно: 1 из 4/)).toBeInTheDocument();
  });
});
