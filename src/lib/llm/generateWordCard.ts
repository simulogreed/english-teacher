import type { z } from "zod";
import { LOCAL_LLM_MODEL } from "@/agents/shared/model";
import { buildWordCardPrompt } from "@/agents/choreographer/prompts";
import { wordCardSchema } from "@/agents/choreographer/schemas";
import { llmGenerateObject } from "@/lib/llm/client";

/** Сгенерированная карточка слова — вывод wordCardSchema локальной модели. */
export type WordCard = z.infer<typeof wordCardSchema>;

/**
 * Одноразовая генерация карточки слова (глобальный поиск вокабуляра):
 * structured output через llmGenerateObject — нативный generateObject
 * с текстовым JSON-fallback, как у остальных одноразовых вызовов.
 */
export async function generateWordCard(word: string): Promise<WordCard> {
  return llmGenerateObject<WordCard>(
    LOCAL_LLM_MODEL,
    "wordCardSchema",
    buildWordCardPrompt({ word }),
  );
}
