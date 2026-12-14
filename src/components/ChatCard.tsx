import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { ChatHeader } from "./ChatHeader";
import { ChatMessages } from "./ChatMessages";
import { ChatInput } from "./ChatInput";
import { Sidebar } from "./Sidebar";
import { PersonalizedEmptyState } from "./PersonalizedEmptyState";
import { RoadmapPanel } from "./RoadmapPanel";
import { Toast } from "./Toast";
import { ErrorBoundary } from "./ErrorBoundary";
import { RoleplayChat } from "./roleplay/RoleplayChat";
import { useTeacherChat } from "@/hooks/useTeacherChat";
import { useChats } from "@/hooks/useChats";
import { useProjects } from "@/hooks/useProjects";
import { useRoadmap } from "@/hooks/useRoadmap";
import { useModelContext } from "@/contexts/ModelContext";
import { RoleplayProvider, useRoleplay } from "@/contexts/RoleplayContext";
import { useStudentProfile } from "@/contexts/StudentProfileContext";
import { StudentProfileView } from "./profile/StudentProfileView";
import { VocabularyDashboard } from "./vocabulary/VocabularyDashboard";
import { ExamDashboard } from "./exam/ExamDashboard";
import { SettingsPage } from "./settings/SettingsPage";
import { ReaderView } from "./reader/ReaderView";
import { ReaderLibrary } from "./reader/ReaderLibrary";
import { useProfileSync } from "@/hooks/useProfileSync";
import { useProactiveInitiation } from "@/hooks/useProactiveInitiation";
import { markStudentInput } from "@/lib/proactive";
import { fetchSavedVocabWords, saveVocabularyWords, updateQuizStateDb } from "@/lib/db";
import { resolveChatProjectPrompt } from "@/lib/chatProjectPrompt";
import { logger } from "@/lib/logger";
import type { AttachmentData } from "@/lib/attachments/types";
import type { QuizStateData } from "@/types/chat";
import type { ActiveQuiz } from "@/types/quiz";
import type { Roadmap } from "@/types/roadmap";
import type { ReaderGlossaryEntry } from "@/types/reader";
import type { ReaderLevel } from "@/lib/reader/level";

/**
 * Авто-промпт intro-юнита (краткое введение без правил — анонс темы).
 */
function buildIntroPrompt(level: string, unitTitle: string, unitDescription: string): string {
  return `Напиши краткое введение на русском языке по теме "${unitTitle}: ${unitDescription}" для уровня ${level}. Объясни простыми словами, как будто ученику 5 лет: зачем нужна эта тема, что студент узнает в процессе изучения. 3-4 предложения — только анонс, без примеров и правил.`;
}

/**
 * Авто-промпт следующего lesson-юнита. Формулировка содержит «урок» — точный
 * триггер startLesson в роутере (router.ts:109). Старая «объясни грамматику»
 * вела на startGrammar без практики, и PracticeHub ученику не показывался.
 */
function buildLessonPrompt(
  level: string,
  topics: string,
  unitTitle: string,
  unitDescription: string,
): string {
  return `Проведи полный урок по теме "${topics}" для уровня ${level}. Это юнит "${unitTitle}". Описание юнита: ${unitDescription}. Нужны все части урока: объяснение правила, слова и фразы и практика с мини-квизом. Сделай урок практико-ориентированным: если юнит про реальную ситуацию (аэропорт, отель, собеседование), грамматика и лексика должны обслуживать эту ситуацию, а квиз — проверять употребление в ней, а не только знание формулы.`;
}

/** Уровень для промптов: фактический CEFR важнее enum-ярлыка (F4). */
function roadmapLevel(roadmap: Roadmap): string {
  return roadmap.cefrLevel ?? roadmap.level;
}

/** Авто-промпт функционального урока: роутер должен выбрать startPracticalLesson. */
function buildPracticalLessonPrompt(
  level: string,
  topics: string,
  unitTitle: string,
  unitDescription: string,
  review = false,
): string {
  return `Проведи практический урок по теме "${topics}" для уровня ${level}. Это юнит "${unitTitle}". Описание юнита: ${unitDescription}. ${review ? "Это итоговое повторение: смешай пройденные функции и фразы, не вводи новую теорию. " : ""}Нужны ключевые фразы для реальной ситуации, диалог-образец, коммуникативное задание и мини-квиз на выбор уместной фразы. Не превращай урок в грамматическую лекцию.`;
}

function isPracticalKind(unit: Roadmap["units"][number], roadmapGoal: string): boolean {
  if (unit.lessonKind === "practical") return true;
  // В грамматическом roadmap «повторение» — это mixed grammar practice,
  // а не функциональный урок из другого домена.
  if (unit.lessonKind === "review") {
    return !/грамматическ/iu.test(roadmapGoal);
  }
  return false;
}

function buildUnitPrompt(
  level: string,
  unit: Roadmap["units"][number],
  roadmapGoal: string,
): string {
  const topics = unit.suggestedTopics.length > 0 ? unit.suggestedTopics.join(", ") : unit.title;
  if (unit.type === "intro") {
    return buildIntroPrompt(level, unit.title, unit.description);
  }
  return isPracticalKind(unit, roadmapGoal)
    ? buildPracticalLessonPrompt(
        level,
        topics,
        unit.title,
        unit.description,
        unit.lessonKind === "review",
      )
    : buildLessonPrompt(level, topics, unit.title, unit.description);
}

function ChatContent() {
  const { selectedModelId, health, restartLlm } = useModelContext();
  const { isRoleplayActive } = useRoleplay();
  const { profile, isProfileVisible, showProfile, hideProfile, updateProfile } =
    useStudentProfile();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [roadmapPanelCollapsed, setRoadmapPanelCollapsed] = useState(false);
  const [isVocabularyVisible, setIsVocabularyVisible] = useState(false);
  const [isExamVisible, setIsExamVisible] = useState(false);
  const [isSettingsVisible, setIsSettingsVisible] = useState(false);
  const [isLibraryVisible, setIsLibraryVisible] = useState(false);
  const [activeReaderId, setActiveReaderId] = useState<string | null>(null);
  /**
   * Книга, чью строку в библиотеке сфокусировать после возврата из ReaderView
   * (F7, visual spec §1). null — обычное открытие библиотеки, фокус не крадём.
   */
  const [libraryFocusReaderId, setLibraryFocusReaderId] = useState<string | null>(null);
  const [errorToast, setErrorToast] = useState<string | null>(null);

  /**
   * Закрывает все полноэкранные представления (настройки, словарь, экзамен,
   * профиль, читалка) — переключение окон как в десктопном приложении: новое
   * окно всегда заменяет предыдущее, а не наслаивается на него.
   */
  const closeAllViews = useCallback(() => {
    hideProfile();
    setIsVocabularyVisible(false);
    setIsExamVisible(false);
    setIsSettingsVisible(false);
    setIsLibraryVisible(false);
    setActiveReaderId(null);
  }, [hideProfile]);

  const handleShowVocabulary = useCallback(() => {
    closeAllViews();
    setIsVocabularyVisible(true);
  }, [closeAllViews]);

  const handleShowExam = useCallback(() => {
    closeAllViews();
    setIsExamVisible(true);
  }, [closeAllViews]);

  const handleShowSettings = useCallback(() => {
    closeAllViews();
    setIsSettingsVisible(true);
  }, [closeAllViews]);

  /** Пункт «Библиотека» в footer Sidebar открывает список книг (F7). */
  const handleShowLibrary = useCallback(() => {
    closeAllViews();
    setLibraryFocusReaderId(null);
    setIsLibraryVisible(true);
  }, [closeAllViews]);

  /** Закрытие библиотеки возвращает фокус на триггер в Sidebar (AC-F7-1). */
  const handleHideLibrary = useCallback(() => {
    setIsLibraryVisible(false);
    setTimeout(() => {
      document.querySelector<HTMLElement>("[data-library-trigger]")?.focus();
    }, 0);
  }, []);

  const handleShowProfile = useCallback(() => {
    closeAllViews();
    showProfile();
  }, [closeAllViews, showProfile]);

  /** CTA ReaderCard открывает полноэкранное чтение (F5). */
  const handleOpenReader = useCallback((readerId: string) => {
    setActiveReaderId(readerId);
  }, []);

  /**
   * «Continue» в библиотеке открывает чтение, не закрывая библиотеку: после
   * закрытия читалки пользователь возвращается в список (F7, visual spec §1).
   */
  const handleOpenReaderFromLibrary = useCallback((readerId: string) => {
    setActiveReaderId(readerId);
  }, []);

  /**
   * Закрытие читалки возвращает фокус на триггер: CTA карточки в чате или
   * строку библиотеки, из которой открыли чтение (visual spec §1).
   */
  const handleCloseReader = useCallback(() => {
    const readerId = activeReaderId;
    setActiveReaderId(null);
    if (readerId && isLibraryVisible) setLibraryFocusReaderId(readerId);
    setTimeout(() => {
      if (!readerId || isLibraryVisible) return;
      document.querySelector<HTMLElement>(`[data-reader-trigger="${readerId}"]`)?.focus();
    }, 0);
  }, [activeReaderId, isLibraryVisible]);
  const previousChatIdRef = useRef<string | null>(null);
  /**
   * Чат-владелец массива сообщений useChat — тот, куда пишет активный стрим.
   * Отделён от активного (просматриваемого) чата: при переключении во время
   * генерации стрим продолжает принадлежать своему чату, ответ дописывается
   * в него, а не в открытый пользователем. boundChatId — реактивное зеркало
   * ref для пропсов useTeacherChat и выбора отображаемых сообщений.
   */
  const messagesChatIdRef = useRef<string | null>(null);
  const [boundChatId, setBoundChatId] = useState<string | null>(null);
  const bindMessagesChat = useCallback((chatId: string | null) => {
    messagesChatIdRef.current = chatId;
    setBoundChatId(chatId);
  }, []);
  const initialLoadDoneRef = useRef(false);
  const pendingGrammarStartRef = useRef<{
    topic: string;
    unitTitle: string;
    unitDescription: string;
    level: string;
  } | null>(null);
  const sendDirectMessageRef = useRef<
    ((text: string, attachments?: AttachmentData[], opts?: { hidden?: boolean }) => void) | null
  >(null);
  const sourceTopicRef = useRef<string | null>(null);
  /**
   * Промпт, ожидающий отправки: контекст создал новый чат, но useChat ещё
   * хранит историю другого (или добивает фоновый стрим). Отправляем, когда
   * просматриваемый чат загружен в useChat и приложение свободно.
   * hidden — служебная команда приложения (не рендерится пузырём).
   */
  const pendingSendRef = useRef<{
    text: string;
    hidden: boolean;
    /** Юнит, чья это генерация (F2/F8): привязка ставится в момент отправки. */
    unit?: { id: string; chatId: string };
  } | null>(null);
  /** Вложения, отложенные вместе с pendingSendRef (иначе бы протухли). */
  const pendingAttachmentsRef = useRef<AttachmentData[] | null>(null);
  /**
   * Юнит, материал которого ждёт скрытая генерация (F2): если ответ модели не
   * удался, юнит помечается `failed`, а не `completed`. Обычные сообщения
   * ученика ref не заполняют — их сбой план не трогает.
   */
  const pendingHiddenUnitRef = useRef<{
    unitId: string;
    chatId: string;
  } | null>(null);

  const {
    chats,
    activeChatId,
    setActiveChatId,
    createChat,
    updateChatMessages,
    renameChat,
    deleteChat,
    isLoaded,
    getDraft,
    setDraft,
    setProjectForChat,
    waitForChatDb,
  } = useChats();

  const { projects, createProject, renameProject, deleteProject, updateProjectPrompt, getProject } =
    useProjects();

  const {
    getRoadmapForChat,
    createRoadmap: createRoadmapEntry,
    getActiveUnit,
    markUnitFailed,
    resumeUnit,
    advanceToNextUnit,
    advanceIntroUnit,
    deleteRoadmap,
    getRoadmapContext,
  } = useRoadmap();

  const activeChat = chats.find((c) => c.id === activeChatId) ?? null;
  /** Чат-владелец сообщений useChat (для quiz-state и восстановления квиза). */
  const boundChat = chats.find((c) => c.id === boundChatId) ?? null;
  // Промт папки — из чата-владельца стрима (boundChat), а не из просматриваемого:
  // иначе фоновая генерация уходила бы с промтом чужой папки.
  const customPrompt = resolveChatProjectPrompt(chats, boundChatId, getProject);

  const currentRoadmap = activeChatId ? getRoadmapForChat(activeChatId) : null;
  const roadmapContext = activeChatId ? getRoadmapContext(activeChatId) : null;
  const activeRoadmapUnit = activeChatId ? getActiveUnit(activeChatId) : null;

  const handleGetActiveRoadmap = useCallback(
    () => (activeChatId ? getRoadmapForChat(activeChatId) : null),
    [activeChatId, getRoadmapForChat],
  );

  const {
    markTopicStarted,
    markQuizResult,
    markTopicCompletedFromRoadmap,
    markDayActive,
    recordErrorTurn,
    touchRecall,
    getProfileContext,
  } = useProfileSync({ profile, updateProfile, modelId: selectedModelId });

  const handleRoadmapCreated = useCallback(
    (roadmap: import("@/types/roadmap").Roadmap) => {
      if (!activeChatId) return;
      const sourceTopic = sourceTopicRef.current?.trim() || null;
      // План, созданный из Grammar Path, обязан оставаться грамматическим.
      // Даже если слабая модель пометила юниты practical, принудительно
      // возвращаем grammar/review: иначе вместо урока темы запустится
      // функциональная практика из чужого домена.
      const effectiveRoadmap = sourceTopic
        ? {
            ...roadmap,
            goal: `изучить грамматическую тему «${sourceTopic}»`,
            units: roadmap.units.map((unit) => ({
              ...unit,
              lessonKind:
                unit.type === "lesson"
                  ? unit.lessonKind === "review"
                    ? ("review" as const)
                    : ("grammar" as const)
                  : unit.lessonKind,
            })),
          }
        : roadmap;
      const chatDbReady = waitForChatDb(activeChatId);
      createRoadmapEntry(
        {
          ...effectiveRoadmap,
          chatId: activeChatId,
          sourceTopicName: sourceTopic ?? undefined,
        },
        chatDbReady,
      );
      sourceTopicRef.current = null;
      const firstUnit = effectiveRoadmap.units[0];
      if (firstUnit) {
        pendingGrammarStartRef.current = {
          topic: firstUnit.suggestedTopics[0] || firstUnit.title,
          unitTitle: firstUnit.title,
          unitDescription: firstUnit.description,
          level: roadmapLevel(roadmap),
        };
      }
    },
    [activeChatId, createRoadmapEntry, waitForChatDb],
  );

  /**
   * Итог ответа модели (F2): сбой скрытой генерации юнита помечает его `failed`
   * и не двигает план. `aborted` — остановка пользователем, не ошибка.
   */
  const handleReplySettled = useCallback(
    ({ ok, aborted }: { ok: boolean; aborted: boolean }) => {
      const pending = pendingHiddenUnitRef.current;
      if (!pending) return;
      if (!ok && !aborted) markUnitFailed(pending.chatId, pending.unitId);
      pendingHiddenUnitRef.current = null;
    },
    [markUnitFailed],
  );

  const {
    messages,
    input,
    setInput,
    sendMessage,
    sendDirectMessage,
    attachments,
    attachmentError,
    attachmentsBusy,
    addAttachments,
    removeLastAttachment,
    clearAttachments,
    isLoading,
    stop,
    clear,
    setMessages,
    activeQuiz,
    completedQuizStates,

    handleQuizComplete,
    discardQuiz,
    submitQuizAnswer,
    advanceQuizQuestion,
    restartQuiz,
    flushQuizState,
  } = useTeacherChat({
    modelId: selectedModelId,
    customPrompt,
    roadmapContext,
    onRoadmapCreated: handleRoadmapCreated,
    getActiveRoadmap: handleGetActiveRoadmap,
    getSourceTopic: () => sourceTopicRef.current,
    onChatError: (msg) => setErrorToast(msg),
    onReplySettled: handleReplySettled,
    onLessonStart: markTopicStarted,
    // Квиз, запущенный из панели плана, приходит без темы урока
    // (lessonContextRef пуст) — без фолбэка его результат не доходит до
    // профиля: markQuizResult молча пропускался по `if (topic && quiz)`.
    onQuizComplete: useCallback(
      (topic: string, quiz: ActiveQuiz) => {
        const unitTopics = activeRoadmapUnit?.suggestedTopics ?? [];
        const fallback = unitTopics.find(Boolean) ?? currentRoadmap?.sourceTopicName ?? "";
        return markQuizResult(topic || fallback, quiz);
      },
      [markQuizResult, activeRoadmapUnit, currentRoadmap],
    ),
    getProfileContext,
    // Фокус learner-трека (F2): каждый разобранный ход обновляет состояние
    // фокуса в профиле (появление/снятие конструкции).
    onErrorTurn: recordErrorTurn,
    // Возвращённое в речь due-слово (F7): прогресс повторения SM-2.
    onRecallWord: touchRecall,
    chatId: boundChatId ?? undefined,
    savedQuizState: boundChat?.quizState,
    onQuizStateChange: useCallback((quizState: QuizStateData) => {
      // Квиз принадлежит чату-владельцу стрима, а не тому чату, который
      // пользователь просматривает в момент завершения генерации.
      const owner = messagesChatIdRef.current;
      if (!owner) return;
      updateQuizStateDb(owner, quizState).catch((err) => {
        logger.error("[ChatCard]", "Не удалось сохранить состояние квиза", err);
      });
    }, []),
    // Гарантированный персист отката неудавшейся отправки (см. дефект run-10
    // step 99): зеркальный эффект троттлится во время стрима и может не
    // догнать снапшот — dead-реплика воскресала после reload.
    onRollbackPersist: useCallback(
      (ownerId: string | undefined, messages: Parameters<typeof updateChatMessages>[1]) => {
        const owner = ownerId ?? messagesChatIdRef.current;
        if (!owner) return;
        updateChatMessages(owner, messages);
      },
      [updateChatMessages],
    ),
  });

  sendDirectMessageRef.current = sendDirectMessage;

  // Проактивная инициация (F5): решение принимается один раз, на монтировании.
  // Принятое приглашение — служебная команда (hidden): текст промпта не должен
  // появляться в чате как реплика ученика.
  const proactive = useProactiveInitiation({
    profile,
    sendDirectMessage: (text: string) => sendDirectMessage(text, undefined, { hidden: true }),
  });

  // Переключили чат — черновик вложений из другого чата отправлять нельзя.
  useEffect(() => {
    clearAttachments();
    pendingAttachmentsRef.current = null;
  }, [activeChatId, clearAttachments]);

  /**
   * Живой стрим показываем только когда пользователь смотрит чат-владелец;
   * иначе — сохранённую историю просматриваемого чата. Так стрим никогда
   * не рендерится в чужом чате.
   */
  const isLiveChat = activeChatId !== null && boundChatId === activeChatId;
  const displayMessages = isLiveChat ? messages : (activeChat?.messages ?? []);
  const handleQuizCompleteRef = useRef(handleQuizComplete);
  handleQuizCompleteRef.current = handleQuizComplete;
  /** Какой lesson-юнит реально сдал квиз (для отметки темы в профиле). */
  const passedQuizUnitRef = useRef<string | null>(null);

  useEffect(() => {
    if (activeQuiz?.isCompleted && activeQuiz.isPassed && activeRoadmapUnit?.type !== "intro") {
      passedQuizUnitRef.current = activeRoadmapUnit?.id ?? null;
    }
  }, [
    activeQuiz?.isCompleted,
    activeQuiz?.isPassed,
    activeRoadmapUnit?.id,
    activeRoadmapUnit?.type,
  ]);

  // Restore messages from active chat on mount
  useEffect(() => {
    if (isLoaded && activeChatId && !initialLoadDoneRef.current) {
      const chat = chats.find((c) => c.id === activeChatId);
      if (chat && chat.messages.length > 0) {
        setMessages(chat.messages, { chatId: activeChatId, savedQuizState: chat.quizState });
      }
      previousChatIdRef.current = activeChatId;
      bindMessagesChat(activeChatId);
      initialLoadDoneRef.current = true;
    }
  }, [isLoaded, activeChatId, chats, setMessages, bindMessagesChat]);

  /**
   * Сообщения useChat всегда принадлежат messagesChatIdRef (чату-владельцу):
   * зеркалим их в хранилище этого чата — и во время стрима (с троттлингом:
   * каждый апдейт сериализует всю историю чатов в localStorage), и после него.
   * Поэтому ответ, стримившийся в «фоновом» чате, не теряется и не попадает
   * в чат, открытый пользователем.
   */
  const lastStreamSyncRef = useRef(0);
  useEffect(() => {
    const targetId = messagesChatIdRef.current;
    if (!targetId || !isLoaded || !initialLoadDoneRef.current) return;
    if (isLoading) {
      const now = Date.now();
      if (now - lastStreamSyncRef.current < 3000) return;
      lastStreamSyncRef.current = now;
    } else {
      lastStreamSyncRef.current = 0;
    }
    // Загруженную из хранилища историю пишем назад только при реальном
    // изменении (чистка сохраняет ссылку на массив, если менять нечего):
    // no-op-запись двигает updatedAt — порядок чатов в Sidebar — и способна
    // перегенерировать название у чата с «сырым» титулом.
    const stored = chats.find((c) => c.id === targetId)?.messages;
    if (stored === messages) return;
    updateChatMessages(targetId, messages);
  }, [messages, isLoaded, isLoading, updateChatMessages, chats]);

  /**
   * Фоновый стрим закончился, а пользователь смотрит другой чат — подгружаем
   * историю просматриваемого чата в useChat, чтобы следующий запрос к модели
   * использовал именно её, а не историю чата-владельца прошлого стрима.
   */
  useEffect(() => {
    if (isLoading || !isLoaded || !initialLoadDoneRef.current || !activeChatId) return;
    if (messagesChatIdRef.current === activeChatId) return;
    const chat = chats.find((c) => c.id === activeChatId);
    setMessages(chat?.messages ?? [], { chatId: activeChatId, savedQuizState: chat?.quizState });
    bindMessagesChat(activeChatId);
  }, [isLoading, isLoaded, activeChatId, chats, setMessages, bindMessagesChat]);

  /** Подгружает историю просматриваемого чата в useChat, если она ещё не там. */
  const ensureBoundChatLoaded = useCallback((): boolean => {
    if (messagesChatIdRef.current === activeChatId) return true;
    const chat = chats.find((c) => c.id === activeChatId);
    setMessages(chat?.messages ?? [], { chatId: activeChatId, savedQuizState: chat?.quizState });
    bindMessagesChat(activeChatId);
    return false; // история ещё не в useChat — отправку нужно отложить
  }, [chats, activeChatId, setMessages, bindMessagesChat]);

  /**
   * Скрытая команда модели (F8). Отправляем сразу, а не таймером: отложенный
   * setTimeout терялся (панель продвигалась, запроса не было), а юнит оставался
   * in_progress навсегда. Пока идёт стрим или чат ещё не в useChat — промпт ждёт
   * в pendingSendRef, откуда его отправит эффект ниже.
   */
  const sendHiddenPrompt = useCallback(
    (text: string, unit?: { id: string; chatId: string }) => {
      if (isLoading || !ensureBoundChatLoaded()) {
        pendingSendRef.current = { text, hidden: true, unit };
        return;
      }
      const send = sendDirectMessageRef.current;
      if (!send) {
        if (unit) markUnitFailed(unit.chatId, unit.id);
        return;
      }
      if (unit) {
        pendingHiddenUnitRef.current = { unitId: unit.id, chatId: unit.chatId };
      }
      try {
        send(text, undefined, { hidden: true });
      } catch (err) {
        logger.error("[ChatCard]", "Не удалось отправить скрытую команду", err);
        pendingHiddenUnitRef.current = null;
        if (unit) markUnitFailed(unit.chatId, unit.id);
      }
    },
    [isLoading, ensureBoundChatLoaded, markUnitFailed],
  );

  // Отложенная отправка (см. pendingSendRef): ждём привязки целевого чата и тишины.
  useEffect(() => {
    const pending = pendingSendRef.current;
    if (pending === null || isLoading) return;
    if (messagesChatIdRef.current !== activeChatId) return;
    pendingSendRef.current = null;
    if (pending.unit) {
      pendingHiddenUnitRef.current = {
        unitId: pending.unit.id,
        chatId: pending.unit.chatId,
      };
    }
    const pendingAttachments = pendingAttachmentsRef.current;
    pendingAttachmentsRef.current = null;
    sendDirectMessageRef.current?.(pending.text, pendingAttachments ?? undefined, {
      hidden: pending.hidden,
    });
  }, [isLoading, activeChatId, boundChatId, messages]);

  // Auto-start grammar for first unit after roadmap creation
  useEffect(() => {
    if (!isLoading && pendingGrammarStartRef.current && currentRoadmap) {
      const { topic, unitTitle, unitDescription, level } = pendingGrammarStartRef.current;
      pendingGrammarStartRef.current = null;

      const activeUnit = currentRoadmap.units.find((u) => u.status === "in_progress");
      const isIntro = activeUnit?.type === "intro";
      const unitRef = activeUnit ? { id: activeUnit.id, chatId: currentRoadmap.chatId } : undefined;

      if (isIntro) {
        sendHiddenPrompt(buildIntroPrompt(level, unitTitle, unitDescription), unitRef);
      } else {
        sendHiddenPrompt(buildLessonPrompt(level, topic, unitTitle, unitDescription), unitRef);
      }
    }
  }, [isLoading, currentRoadmap, sendHiddenPrompt]);

  const handleChatSelect = useCallback(
    (chatId: string) => {
      if (chatId === activeChatId) return;

      // Выбор чата в сайдбаре закрывает настройки/словарь/экзамен/профиль —
      // иначе оверлей оставался поверх чата (переключение окон, не наслоение).
      closeAllViews();

      // Flush quiz state for current chat before switching
      flushQuizState();

      // Сохраняем состояние покидаемого чата: черновик ввода — всегда,
      // сообщения — только если это чат-владелец (копию другого чата в
      // хранилище мы не трогали, там нечего сохранять).
      const departing = activeChatId;
      if (departing) {
        setDraft(departing, input);
        if (departing === messagesChatIdRef.current && !isLoading) {
          updateChatMessages(departing, messages);
        }
      }

      const chat = chats.find((c) => c.id === chatId);
      setActiveChatId(chatId);
      setInput(getDraft(chatId));
      previousChatIdRef.current = chatId;

      if (isLoading) {
        // Генерация продолжается в чате-владельце: НЕ останавливаем стрим и
        // НЕ подменяем сообщения useChat — иначе ответ потеряется или
        // допишется в выбранный чат. Вид переключается на сохранённую
        // историю выбранного чата (displayMessages); ответ приедет в свой
        // чат, а просматриваемый чат загрузится в useChat после тишины.
        return;
      }

      setMessages(chat?.messages ?? [], { chatId, savedQuizState: chat?.quizState });
      bindMessagesChat(chatId);
    },
    [
      chats,
      messages,
      input,
      isLoading,
      activeChatId,
      setActiveChatId,
      setMessages,
      updateChatMessages,
      getDraft,
      setDraft,
      flushQuizState,
      bindMessagesChat,
      closeAllViews,
    ],
  );

  const handleNewChat = useCallback(
    (projectId: string | null) => {
      closeAllViews();
      flushQuizState();
      if (activeChatId) {
        setDraft(activeChatId, input);
      }
      const ownerId = messagesChatIdRef.current;
      if (ownerId && ownerId === activeChatId && !isLoading) {
        updateChatMessages(ownerId, messages);
      }
      const newId = createChat(projectId);
      setInput("");
      previousChatIdRef.current = newId;
      initialLoadDoneRef.current = true;
      if (!isLoading) {
        // Спокойный путь: новый чат сразу становится владельцем сообщений.
        clear();
        bindMessagesChat(newId);
      }
      // Во время стрима clear() не зовём — он стёр бы сообщения чата-владельца.
      // Новый чат остаётся пустым (view), а после окончания фоновой генерации
      // эффект подгрузки привяжет useChat к нему.
    },
    [
      input,
      createChat,
      clear,
      messages,
      updateChatMessages,
      setDraft,
      flushQuizState,
      bindMessagesChat,
      activeChatId,
      isLoading,
      closeAllViews,
    ],
  );

  /**
   * Создаёт новый чат и отправляет в него промпт. Безопасен во время чужого
   * стрима: генерация в чате-владельце не прерывается, промпт уходит
   * отложенно (pendingSendRef), когда новый чат загружен в useChat.
   */
  const startChatWithPrompt = useCallback(
    (prompt: string) => {
      closeAllViews();
      flushQuizState();
      if (activeChatId) {
        setDraft(activeChatId, input);
      }
      const ownerId = messagesChatIdRef.current;
      if (ownerId && ownerId === activeChatId && !isLoading) {
        updateChatMessages(ownerId, messages);
      }
      const newId = createChat(null);
      setInput("");
      previousChatIdRef.current = newId;
      initialLoadDoneRef.current = true;
      if (!isLoading) {
        clear();
        bindMessagesChat(newId);
      }
      pendingSendRef.current = { text: prompt, hidden: true };
    },
    [
      flushQuizState,
      activeChatId,
      input,
      isLoading,
      messages,
      updateChatMessages,
      setDraft,
      createChat,
      clear,
      bindMessagesChat,
      closeAllViews,
    ],
  );

  const handleDeleteProject = useCallback(
    (projectId: string) => {
      const projectChats = chats.filter((c) => c.projectId === projectId);
      const projectChatIds = new Set(projectChats.map((c) => c.id));
      const isActiveChatDeleted = projectChatIds.has(messagesChatIdRef.current ?? "");

      if (isActiveChatDeleted) {
        const remainingChats = chats.filter((c) => !projectChatIds.has(c.id));
        if (remainingChats.length > 0) {
          handleChatSelect(remainingChats[0].id);
        } else {
          if (isLoading) stop();
          clear();
          setInput("");
          bindMessagesChat(null);
          previousChatIdRef.current = null;
        }
      }

      projectChats.forEach((c) => {
        deleteRoadmap(c.id);
        deleteChat(c.id);
      });
      deleteProject(projectId);
    },
    [
      chats,
      deleteChat,
      deleteRoadmap,
      deleteProject,
      handleChatSelect,
      isLoading,
      stop,
      clear,
      setInput,
    ],
  );

  const handleDeleteChat = useCallback(
    async (chatId: string) => {
      deleteRoadmap(chatId);

      const isStreamOwner = chatId === messagesChatIdRef.current;
      const isBound = chatId === boundChatId;

      // Если удаляем чат-владельца стрима
      if (isStreamOwner) {
        const remaining = chats.filter((c) => c.id !== chatId);
        if (remaining.length > 0) {
          handleChatSelect(remaining[0].id);
        } else {
          if (isLoading) stop();
          clear();
          setInput("");
          bindMessagesChat(null);
          previousChatIdRef.current = null;
        }
      }

      // Если удаляем привязанный чат (даже если не стрим-владелец) — сбрасываем привязку
      if (isBound) {
        bindMessagesChat(null);
      }

      try {
        await deleteChat(chatId);
      } catch (err) {
        logger.error("ChatCard", `Failed to delete chat ${chatId}`, String(err));
        // Можно добавить toast/ошибку в UI
      }
    },
    [
      chats,
      deleteChat,
      deleteRoadmap,
      handleChatSelect,
      isLoading,
      stop,
      clear,
      setInput,
      boundChatId,
      bindMessagesChat,
    ],
  );

  /**
   * Закрывает текущий lesson-юнит и активирует следующий. Вызывается только
   * явным действием ученика («Следующий юнит →»), поэтому нет гонки с
   * фоновой генерацией и никто не перескакивает через юнит.
   */
  const completeActiveLessonUnit = useCallback(() => {
    if (!activeChatId || !currentRoadmap) return null;
    const activeUnit = currentRoadmap.units.find((u) => u.status === "in_progress");
    if (!activeUnit || activeUnit.type === "intro") return null;

    // Фиксируем результат квиза в профиле до смены активного юнита. true —
    // не очищать карточку результата: ученик ещё может её читать.
    if (activeQuiz?.isCompleted) {
      handleQuizCompleteRef.current(true);
    }

    const passedQuiz = passedQuizUnitRef.current === activeUnit.id;
    if (passedQuiz) {
      const topicsToComplete = new Set(
        [...activeUnit.suggestedTopics, currentRoadmap.sourceTopicName].filter(
          (topic): topic is string => Boolean(topic?.trim()),
        ),
      );
      for (const topic of topicsToComplete) {
        markTopicCompletedFromRoadmap(topic, {
          strong: [],
          weak: [],
          tip: [],
          comment: `Юнит "${activeUnit.title}" пройден`,
        });
      }
    }
    passedQuizUnitRef.current = null;
    return advanceToNextUnit(activeChatId);
  }, [
    activeChatId,
    currentRoadmap,
    activeQuiz?.isCompleted,
    advanceToNextUnit,
    markTopicCompletedFromRoadmap,
  ]);

  const handleAdvanceFromIntro = useCallback(() => {
    if (!activeChatId || !currentRoadmap) return;
    const nextUnit = advanceIntroUnit(activeChatId);
    if (nextUnit) {
      sendHiddenPrompt(
        buildUnitPrompt(roadmapLevel(currentRoadmap), nextUnit, currentRoadmap.goal),
        {
          id: nextUnit.id,
          chatId: activeChatId,
        },
      );
    }
  }, [activeChatId, currentRoadmap, advanceIntroUnit, sendHiddenPrompt]);

  /**
   * Кнопка «Следующий юнит» у lesson-юнита: мини-квиз не обязателен — юнит
   * завершается принудительно, следующий генерируется мгновенно.
   */
  const handleAdvanceFromLesson = useCallback(() => {
    if (isLoading || !activeRoadmapUnit || !activeChatId || !currentRoadmap) return;
    // Двойной клик — одно намерение: следующий юнит уже продвинут, его скрытая
    // генерация ещё не завершилась (F8).
    if (pendingHiddenUnitRef.current || pendingSendRef.current?.unit) return;
    // Незавершённый квиз закрываем БЕЗ результата: иначе в профиль уходит
    // «0/N» за неотвеченный квиз, а эффект авто-прода после квиза сработал бы
    // позже и сдвинул юнит второй раз.
    if (activeQuiz && !activeQuiz.isCompleted) {
      logger.info("[ChatCard] advance:discard-stale", activeQuiz.messageId);
      discardQuiz();
    }
    const nextUnit = completeActiveLessonUnit();
    if (!nextUnit) return;
    sendHiddenPrompt(buildUnitPrompt(roadmapLevel(currentRoadmap), nextUnit, currentRoadmap.goal), {
      id: nextUnit.id,
      chatId: activeChatId,
    });
  }, [
    isLoading,
    activeRoadmapUnit,
    activeChatId,
    currentRoadmap,
    activeQuiz,
    discardQuiz,
    completeActiveLessonUnit,
    sendHiddenPrompt,
  ]);

  /**
   * «Повторить» у failed-юнита (F2): юнит возвращается в работу, тот же промпт
   * уходит в модель заново. План при этом НЕ продвигается.
   */
  const handleRetryUnit = useCallback(() => {
    if (isLoading || !activeChatId || !currentRoadmap || !activeRoadmapUnit) return;
    const unit = activeRoadmapUnit;
    if (unit.status !== "failed") return;

    resumeUnit(activeChatId, unit.id);

    sendHiddenPrompt(buildUnitPrompt(roadmapLevel(currentRoadmap), unit, currentRoadmap.goal), {
      id: unit.id,
      chatId: activeChatId,
    });
  }, [isLoading, activeChatId, currentRoadmap, activeRoadmapUnit, resumeUnit, sendHiddenPrompt]);

  const handleSend = useCallback(() => {
    // Показан незавершённый квиз — composer заблокирован; guard страхует
    // Enter/программный вызов (F9).
    if (activeQuiz && !activeQuiz.isCompleted) return;
    if (isLoading || (!input.trim() && attachments.length === 0)) return;
    if (!activeChatId) {
      const newId = createChat(null);
      previousChatIdRef.current = newId;
      bindMessagesChat(newId);
      initialLoadDoneRef.current = true;
    } else if (messagesChatIdRef.current !== activeChatId) {
      // Просматриваемый чат ещё не в useChat: отправка напрямую ушла бы с
      // историей другого чата. Подгружаем и отправляем отложенно.
      if (!ensureBoundChatLoaded()) {
        pendingSendRef.current = { text: input.trim(), hidden: false };
        pendingAttachmentsRef.current = attachments;
        clearAttachments();
        setInput("");
      }
      return;
    }
    sendMessage();
    markDayActive();
    // 10-минутный буфер F5: тьютор не начинает разговор, пока ученик свежий.
    markStudentInput();
  }, [
    activeQuiz,
    isLoading,
    input,
    attachments,
    activeChatId,
    createChat,
    sendMessage,
    markDayActive,
    ensureBoundChatLoaded,
    bindMessagesChat,
    setInput,
    clearAttachments,
  ]);

  /**
   * Интеграция чтения со словарём: глоссарий книги сохраняет слова в тот же
   * SRS-словарь, что уроки и профиль. Функции стабильны — ReaderGlossary не
   * перезапрашивает сохранённое на каждом рендере ChatCard.
   */
  const handleLoadReaderSavedWords = useCallback(
    (words: string[]) => fetchSavedVocabWords(words),
    [],
  );
  const handleSaveReaderWord = useCallback(
    async (entry: ReaderGlossaryEntry, level: ReaderLevel) => {
      await saveVocabularyWords([
        {
          word: entry.word,
          cefrLevel: level,
          translation: entry.translation,
          definition: entry.definition,
          example: entry.example,
        },
      ]);
    },
    [],
  );

  // ReaderCard error CTA: повтор — это повторная отправка последнего вопроса
  // пользователя (F4). Во время стрима не дублируем запрос.
  const handleRetryReader = useCallback(() => {
    if (isLoading) return;
    const lastUser = [...messages].reverse().find((message) => message.role === "user");
    const text = lastUser?.parts
      .filter((part) => part.type === "text")
      .map((part) => (part as { text: string }).text)
      .join("")
      .trim();
    if (text) sendDirectMessage(text);
  }, [isLoading, messages, sendDirectMessage]);

  const hasMessages = displayMessages.length > 0;

  const sidebarChats = useMemo(
    () =>
      chats.map(({ id, title, createdAt, updatedAt, projectId }) => ({
        id,
        title,
        createdAt,
        updatedAt,
        projectId,
      })),
    [chats],
  );

  // h-full (не h-screen): высоту задаёт #root (height:100%, overflow:hidden),
  // поэтому документ не получает собственного скролла.
  return (
    <div className="bg-white h-full w-full flex overflow-hidden">
      <Sidebar
        chats={sidebarChats}
        activeChatId={activeChatId}
        projects={projects}
        onChatSelect={handleChatSelect}
        onNewChat={handleNewChat}
        onRenameChat={renameChat}
        onDeleteChat={handleDeleteChat}
        onMoveChatToProject={setProjectForChat}
        onCreateProject={(name) => createProject(name)}
        onRenameProject={renameProject}
        onDeleteProject={handleDeleteProject}
        onUpdateProjectPrompt={updateProjectPrompt}
        onShowVocabulary={handleShowVocabulary}
        onShowExam={handleShowExam}
        onShowProfile={handleShowProfile}
        onShowSettings={handleShowSettings}
        onShowLibrary={handleShowLibrary}
        collapsed={sidebarCollapsed}
      />

      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {health.ready === false && (
          <div
            role="status"
            data-testid="model-offline-banner"
            className="shrink-0 flex items-center gap-2 px-4 py-2 bg-[#fff8e6] border-b border-[#f0e0b0] text-[12.5px] text-[#7a5c00]"
          >
            <span className="w-2 h-2 rounded-full bg-[#d97740] shrink-0" aria-hidden="true" />
            <span className="flex-1">
              {health.error ? (
                <>
                  Локальная модель недоступна: {health.error} Чат и другие AI-функции отключены.
                  История, словарь, планы и профиль работают.
                </>
              ) : (
                <>
                  Локальная модель недоступна — чат и другие AI-функции отключены. История, словарь,
                  планы и профиль работают.
                </>
              )}
            </span>
            <button
              type="button"
              onClick={() => void restartLlm()}
              disabled={health.busyRestarting}
              className="shrink-0 px-2 py-0.5 rounded-md border border-[#e8d9a8] bg-white text-[11.5px] text-[#7a5c00] hover:bg-[#fdf3d8] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {health.busyRestarting ? (health.restartMessage ?? "Запуск…") : "Запустить модель"}
            </button>
          </div>
        )}
        {activeReaderId ? (
          <ReaderView
            readerId={activeReaderId}
            onClose={handleCloseReader}
            loadSavedWords={handleLoadReaderSavedWords}
            onSaveWord={handleSaveReaderWord}
          />
        ) : isLibraryVisible ? (
          <ReaderLibrary
            onClose={handleHideLibrary}
            onOpen={handleOpenReaderFromLibrary}
            focusReaderId={libraryFocusReaderId}
            onFocusApplied={() => setLibraryFocusReaderId(null)}
          />
        ) : isVocabularyVisible ? (
          <VocabularyDashboard onClose={() => setIsVocabularyVisible(false)} />
        ) : isExamVisible ? (
          <ExamDashboard onClose={() => setIsExamVisible(false)} />
        ) : isSettingsVisible ? (
          <SettingsPage onClose={() => setIsSettingsVisible(false)} />
        ) : isProfileVisible ? (
          <StudentProfileView
            onBack={hideProfile}
            busy={isLoading}
            onStudyTopic={(topicName) => {
              hideProfile();
              setIsVocabularyVisible(false);
              setIsExamVisible(false);
              sourceTopicRef.current = topicName;
              markTopicStarted(topicName);
              const description = profile.grammarPath
                .flatMap((l) => l.topics)
                .find((t) => t.name === topicName)?.description;
              const levelCode = profile.cefr.current;
              startChatWithPrompt(
                `Создай учебный план. GOAL: изучить грамматическую тему «${topicName}». ${description ? `Описание темы: ${description}.` : ""} Уровень: ${levelCode}. Сделай 5-8 грамматических юнитов по этой теме: теория, формы, употребление и итоговое повторение. Не заменяй тему другими целями из профиля.`,
              );
              markDayActive();
            }}
            onRecommendationClick={(prompt) => {
              hideProfile();
              setIsVocabularyVisible(false);
              setIsExamVisible(false);
              startChatWithPrompt(prompt);
            }}
          />
        ) : isRoleplayActive ? (
          <RoleplayChat />
        ) : !isLoaded && activeChatId ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-[#c0c0c0] text-sm animate-pulse">Загрузка...</div>
          </div>
        ) : hasMessages || activeChatId ? (
          <>
            <ChatHeader onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed)} />
            <ErrorBoundary
              compact
              title="Не удалось показать сообщения"
              message="Одно из сообщений не отрисовалось. Нажмите «Повторить», чтобы обновить список."
            >
              <ChatMessages
                messages={displayMessages}
                activeQuiz={activeQuiz}
                completedQuizStates={completedQuizStates}
                isLoading={isLoading && isLiveChat}
                onQuizAnswer={submitQuizAnswer}
                onQuizAdvance={advanceQuizQuestion}
                onQuizRetry={restartQuiz}
                onQuizComplete={handleQuizComplete}
                onContinueLesson={
                  activeRoadmapUnit && activeRoadmapUnit.type !== "intro"
                    ? handleAdvanceFromLesson
                    : undefined
                }
                onOpenReader={handleOpenReader}
                onRetryReader={handleRetryReader}
              />
            </ErrorBoundary>
            <div className="shrink-0">
              <ChatInput
                value={input}
                onChange={setInput}
                onSend={handleSend}
                isLoading={isLoading && isLiveChat}
                onStop={stop}
                disabled={health.ready === false}
                attachments={attachments}
                onAddFiles={addAttachments}
                onRemoveLastAttachment={removeLastAttachment}
                attachmentError={attachmentError}
                attachmentsBusy={attachmentsBusy}
                proactive={proactive}
                quizActive={!!activeQuiz && !activeQuiz.isCompleted}
              />
            </div>
            <div className="shrink-0 text-center py-2 px-4 text-[11px] text-[#c5c5c5]">
              English Teacher is here to help you improve your English skills.
            </div>
          </>
        ) : (
          <>
            <PersonalizedEmptyState profile={profile} onSuggestionSelect={setInput} />
            <div className="shrink-0">
              <ChatInput
                value={input}
                onChange={setInput}
                onSend={handleSend}
                isLoading={isLoading && isLiveChat}
                onStop={stop}
                disabled={health.ready === false}
                attachments={attachments}
                onAddFiles={addAttachments}
                onRemoveLastAttachment={removeLastAttachment}
                attachmentError={attachmentError}
                attachmentsBusy={attachmentsBusy}
                proactive={proactive}
                quizActive={!!activeQuiz && !activeQuiz.isCompleted}
              />
            </div>
          </>
        )}
      </div>

      {isLoaded &&
        currentRoadmap &&
        !activeReaderId &&
        !isProfileVisible &&
        !isVocabularyVisible &&
        !isExamVisible &&
        !isSettingsVisible &&
        !isLibraryVisible && (
          <RoadmapPanel
            roadmap={currentRoadmap}
            activeUnitId={activeRoadmapUnit?.id ?? null}
            onAdvanceFromIntro={handleAdvanceFromIntro}
            onAdvanceLesson={handleAdvanceFromLesson}
            onRetryUnit={handleRetryUnit}
            collapsed={roadmapPanelCollapsed}
            onToggleCollapse={() => setRoadmapPanelCollapsed(!roadmapPanelCollapsed)}
          />
        )}

      {errorToast && <Toast message={errorToast} onClose={() => setErrorToast(null)} />}
    </div>
  );
}

export function ChatCard() {
  return (
    <RoleplayProvider>
      <ChatContent />
    </RoleplayProvider>
  );
}
