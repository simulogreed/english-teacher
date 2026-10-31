import { useCallback, useRef, useState } from "react";
import { logger } from "@/lib/logger";

/**
 * Состояние one-shot генерации для карточек практики (PracticeHub):
 * loading / error / data + повторный запуск. Сам вызов модели остаётся за
 * вызывающей стороной (замыкание в `run`) — хук только владеет состоянием,
 * как того требует конвенция src/hooks.
 */
export function usePracticeGeneration<T>() {
  const [data, setData] = useState<T | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isError, setIsError] = useState(false);
  const runSeqRef = useRef(0);

  const run = useCallback(async (generate: () => Promise<T>): Promise<T | null> => {
    const seq = ++runSeqRef.current;
    setIsLoading(true);
    setIsError(false);
    try {
      const result = await generate();
      if (runSeqRef.current !== seq) return null; // ушёл повторный запуск
      setData(result);
      return result;
    } catch (error) {
      if (runSeqRef.current === seq) {
        logger.warn("[practice]", "генерация активности не удалась", error);
        setIsError(true);
      }
      return null;
    } finally {
      if (runSeqRef.current === seq) setIsLoading(false);
    }
  }, []);

  const reset = useCallback(() => {
    runSeqRef.current++;
    setData(null);
    setIsLoading(false);
    setIsError(false);
  }, []);

  return { data, isLoading, isError, run, reset };
}
