/**
 * Проактивная инициация (F5): решение на монтировании ChatCard.
 *
 * Хук только решает и хранит состояние плашки: рендера здесь нет (UI — в
 * ChatInput). Модель зовётся исключительно по явному «Да» — один вызов
 * sendDirectMessage; при спящей/недоступной LLM плашка показывает
 * детерминированный текст и ни одного запроса к 127.0.0.1:8081 не уходит.
 * Гейт решается один раз, синхронно: открыт → плашка монтируется сразу в
 * состоянии `loading` и разрешается в ready/empty/error.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  EMPTY_TRACK_TEXT,
  LLM_OFFLINE_TEXT,
  LOADING_TEXT,
  buildProactiveBadgeText,
  buildProactiveDraft,
  buildProactivePrompt,
  evaluateProactive,
  markProactiveShown,
  readProactiveState,
  snoozeProactive,
} from "@/lib/proactive";
import { llmStatus } from "@/lib/llmRuntime";
import { logger } from "@/lib/logger";
import type { StudentProfile } from "@/types/student-profile";

export type ProactiveNudgeStatus = "loading" | "ready" | "empty" | "error";

export interface ProactiveNudge {
  /** Текст плашки (детерминированный, без вызова модели). */
  text: string;
  status: ProactiveNudgeStatus;
  /** «Да» рендерится только когда есть что продолжать и модель готова. */
  canAccept: boolean;
}

interface UseProactiveInitiationOptions {
  profile: StudentProfile;
  sendDirectMessage: (text: string) => void;
}

export interface ProactiveInitiation {
  /** null — инициатива подавлена (сегодня / тихие часы / «Не сейчас» / выключена). */
  nudge: ProactiveNudge | null;
  /** fadeUp отрабатывает один раз за сессию: уход в профиль/настройки/словарь
   *  перемонтирует ChatInput, но состояние живёт здесь и переживает ремонт. */
  animate: boolean;
  accept: () => void;
  decline: () => void;
}

export function useProactiveInitiation({
  profile,
  sendDirectMessage,
}: UseProactiveInitiationOptions): ProactiveInitiation {
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const sendRef = useRef(sendDirectMessage);
  sendRef.current = sendDirectMessage;
  const [nudge, setNudge] = useState<ProactiveNudge | null>(() =>
    evaluateProactive(readProactiveState(profileRef.current.proactiveEnabled)) === "ok"
      ? { text: LOADING_TEXT, status: "loading", canAccept: false }
      : null,
  );
  const nudgeRef = useRef(nudge);
  nudgeRef.current = nudge;
  const promptRef = useRef<string | null>(null);
  const shownRef = useRef(false);

  // Плашка монтируется вместе с хуком и живёт до «Да»/«Не сейчас», поэтому
  // первый рендер с nudge и есть появление: дальше fadeUp не переигрывается.
  useEffect(() => {
    if (nudge) shownRef.current = true;
  }, [nudge]);
  const animate = nudge !== null && !shownRef.current;

  useEffect(() => {
    // Гейт закрыт — плашки нет вообще, асинхронной работы тоже.
    if (!nudgeRef.current) return;
    let cancelled = false;

    void (async () => {
      let ready = false;
      try {
        ready = (await llmStatus()).ready;
      } catch (error) {
        logger.error("[useProactiveInitiation]", "не удалось прочитать статус LLM", error);
      }
      // Трек собирается всегда: он локальный (профиль + SQLite), к :8081 не ходит.
      const draft = await buildProactiveDraft(profileRef.current);
      if (cancelled) return;

      const isEmpty = !draft.topic && !draft.errorCategory && !draft.recallWord;
      // День засчитывается только на боевой инициативе: спящая модель или пустой
      // трек — транзиентно, и ученик должен увидеть плашку ещё раз при запуске.
      if (isEmpty) {
        setNudge({ text: EMPTY_TRACK_TEXT, status: "empty", canAccept: false });
        return;
      }
      if (!ready) {
        setNudge({ text: LLM_OFFLINE_TEXT, status: "error", canAccept: false });
        return;
      }
      promptRef.current = buildProactivePrompt(draft);
      markProactiveShown();
      setNudge({ text: buildProactiveBadgeText(draft), status: "ready", canAccept: true });
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  /** «Да» — одна реплика тьютора в тот же чат. Guard: нечего принимать, если
   *  плашка ещё грузится, показала error/empty или уже снята. */
  const accept = useCallback(() => {
    const prompt = promptRef.current;
    if (!prompt || !nudgeRef.current?.canAccept) return;
    setNudge(null);
    sendRef.current(prompt);
  }, []);

  /** «Не сейчас» — тишина 3 дня, без тоста. */
  const decline = useCallback(() => {
    setNudge(null);
    snoozeProactive();
  }, []);

  return { nudge, animate, accept, decline };
}
