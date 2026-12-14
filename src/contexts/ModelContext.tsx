import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import {
  DEFAULT_MODEL_ID,
  MODEL_PREFS_KEY,
  getStoredModelId,
  llmEnsure,
  llmModelDownload,
  llmStatus,
  onLlmProgress,
  type LlmProgress,
} from "@/lib/llmRuntime";
import { logger } from "@/lib/logger";

/**
 * Локальная модель: выбор из каталога (Settings), хранится в localStorage.
 *
 * Плюс здоровье локального llama-server: опрос llmStatus() каждые ~10 c
 * (на время перезапуска опрос на паузе) и restartLlm() — повторный llm_ensure,
 * чтобы оживить sidecar, умерший уже после загрузки приложения.
 */
export interface LlmHealthState {
  /** null = статус неизвестен (ещё проверяем или Tauri IPC недоступен). */
  ready: boolean | null;
  /**
   * Причина недоступности модели (null — причина неизвестна или модель
   * доступна). Нужна, чтобы баннер объяснял, что именно случилось:
   * «порт 8081 занят чужой программой» и «сервер не запустился» —
   * разные ситуации с разными действиями, а раньше обе выглядели
   * одинаковым «ИИ отключён».
   */
  error?: string | null;
  /** Идёт перезапуск через llm_ensure — кнопка и опрос заблокированы. */
  busyRestarting: boolean;
  /** Сообщение прогресса перезапуска (событие llm-progress), пока идёт restart. */
  restartMessage: string | null;
}

/** Идущее скачивание модели каталога. */
export interface LlmDownloadState {
  /** id модели каталога. */
  modelId: string;
  /** Последний llm-progress этой модели. */
  progress: LlmProgress | null;
}

interface ModelContextValue {
  selectedModelId: string;
  setSelectedModelId: (id: string) => void;
  health: LlmHealthState;
  /**
   * Идущее скачивание модели. Живёт в провайдере, а не в SettingsPage,
   * чтобы переживать закрытие/открытие экрана настроек (бэкенд качает
   * дальше, а повторный клик «Скачать» получал «модель занята»).
   */
  download: LlmDownloadState | null;
  /** Текст последней неудачи скачивания; сбрасывается новым запуском. */
  downloadError: string | null;
  /**
   * Скачивает модель каталога (не запускает). Идемпотентно: повторный
   * вызов во время скачивания — no-op.
   */
  downloadModel: (id: string) => Promise<void>;
  /**
   * Перезапуск llama-server через llm_ensure с обновлением статуса после.
   * Идемпотентно: повторный вызов во время перезапуска — no-op.
   */
  restartLlm: () => Promise<void>;
  /**
   * Выбор модели из каталога: сохраняет в localStorage и перезапускает
   * сервер под новую модель (тот же restartLlm, идемпотентно).
   */
  selectModel: (id: string) => void;
}

/**
 * Экспортируется для опционального потребления без throw (usePracticeGeneration
 * и карточки практики работают и вне провайдера — тесты).
 */
export const ModelContext = createContext<ModelContextValue | null>(null);

/**
 * Режим «продолжить без модели» (оффлайн-запуск из BootGate).
 * BootGate стоит выше ModelProvider, поэтому флаг передаётся отдельным
 * контекстом: ModelProvider при монтировании считает модель недоступной
 * (ready=false вместо «неизвестно»), а health-опрос при подъёме модели
 * переведёт флаг обратно в true — баннер и ввод включатся сами.
 */
const OfflineModelContext = createContext<boolean>(false);

export function OfflineModelProvider({
  offline,
  children,
}: {
  offline: boolean;
  children: React.ReactNode;
}) {
  return <OfflineModelContext.Provider value={offline}>{children}</OfflineModelContext.Provider>;
}

export function useOfflineModel(): boolean {
  return useContext(OfflineModelContext);
}

const HEALTH_POLL_INTERVAL_MS = 10_000;
const HEALTH_LOG_SCOPE = "llm-health";

export function ModelProvider({ children }: { children: React.ReactNode }) {
  const offline = useOfflineModel();
  const [selectedModelId, setSelectedModelIdState] = useState<string>(
    () => getStoredModelId() || DEFAULT_MODEL_ID,
  );
  const [health, setHealth] = useState<LlmHealthState>({
    // Оффлайн-запуск: модель заведомо не запущена, а не «статус неизвестен».
    ready: offline ? false : null,
    error: null,
    busyRestarting: false,
    restartMessage: null,
  });

  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const downloadingRef = useRef<string | null>(null);
  const [download, setDownload] = useState<LlmDownloadState | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const healthRef = useRef(health);

  useEffect(() => {
    healthRef.current = health;
  }, [health]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const setSelectedModelId = useCallback((id: string) => {
    setSelectedModelIdState(id);
    localStorage.setItem(MODEL_PREFS_KEY, id);
  }, []);

  /**
   * Опрос статуса llama-server: сразу после монтирования и далее раз в ~10 c.
   * Пока идёт перезапуск (busyRef) тики пропускаются. Ошибка опроса (нет Tauri
   * IPC, sidecar не отвечает) сохраняет последнее известное состояние; если
   * состояния ещё не было — молча остаёмся в «unknown».
   */
  useEffect(() => {
    let alive = true;

    const tick = async () => {
      if (busyRef.current) return;
      try {
        const status = await llmStatus();
        if (!alive || !mountedRef.current) return;
        // Новый объект health только при реальном изменении: иначе каждый
        // 10-секундный тик пересоздавал контекстное значение и размонтировал
        // (а затем ремонтировал) всех потребителей — перерендер-шторм.
        //
        // ready=false означает «сервера нет» — это и есть офлайн-баннер.
        // Ошибка опроса (таймаут IPC, сервер перезапускается) — это НЕ
        // офлайн: раньше такое состояние тоже поднимало баннер
        // «ИИ отключён», хотя через секунду всё работало.
        setHealth((h) =>
          h.ready === status.ready && h.error === null
            ? h
            : { ...h, ready: status.ready, error: null },
        );
      } catch (err) {
        if (!alive) return;
        // Ошибка опроса — статус НЕИЗВЕСТЕН, а не «модель недоступна».
        // Оставляем последнее известное состояние: если модель была
        // доступна, баннер не появляется из-за единичного сбоя опроса.
        if (healthRef.current.ready !== null) {
          logger.warn(HEALTH_LOG_SCOPE, "Не удалось получить статус llama-server", err);
        }
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), HEALTH_POLL_INTERVAL_MS);

    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  /**
   * Прогресс перезапуска (llm-progress): пока busyRestarting, показываем
   * сообщение бэкенда («Запускаем локальный ИИ…» и т.п.).
   */
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | null = null;

    onLlmProgress((p) => {
      if (!alive) return;
      // Прогресс скачиваемой модели — в download (переживает смену экрана).
      if (p.modelId === downloadingRef.current) {
        setDownload((d) => (d ? { ...d, progress: p } : d));
        return;
      }
      if (!busyRef.current) return;
      setHealth((h) =>
        h.busyRestarting && h.restartMessage !== p.message
          ? { ...h, restartMessage: p.message }
          : h,
      );
    })
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => {
        // Не-Tauri окружение (jsdom/браузер): события недоступны — это нормально.
      });

    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  const restartLlm = useCallback(async (modelId?: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    if (mountedRef.current) {
      setHealth((h) => ({ ...h, busyRestarting: true, restartMessage: null }));
    }

    let error: string | null = null;
    try {
      await llmEnsure(modelId ?? localStorage.getItem(MODEL_PREFS_KEY));
    } catch (err) {
      logger.error(HEALTH_LOG_SCOPE, "Не удалось перезапустить llama-server", err);
      error = err instanceof Error ? err.message : String(err);
    }

    // Статус обновляем и после ошибки: возможно, сервер всё же поднялся.
    let ready: boolean | null = healthRef.current.ready;
    try {
      const status = await llmStatus();
      ready = status.ready;
      // Сервер отвечает — значит, конкретной причины больше нет.
      if (ready) error = null;
    } catch {
      // Оставляем последнее известное состояние.
    }

    busyRef.current = false;
    if (mountedRef.current) {
      setHealth((h) => ({
        ...h,
        ready,
        error,
        busyRestarting: false,
        restartMessage: null,
      }));
    }
  }, []);

  /**
   * Скачивание модели каталога: состояние живёт в провайдере, поэтому
   * прогресс не теряется при уходе с экрана настроек. Идемпотентно.
   */
  const downloadModel = useCallback(async (id: string) => {
    if (downloadingRef.current) return;
    downloadingRef.current = id;
    if (mountedRef.current) {
      setDownloadError(null);
      setDownload({ modelId: id, progress: null });
    }
    try {
      await llmModelDownload(id);
    } catch (err) {
      logger.error(HEALTH_LOG_SCOPE, "Скачивание модели не удалось", err);
      downloadingRef.current = null;
      if (mountedRef.current) {
        setDownload(null);
        setDownloadError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    downloadingRef.current = null;
    if (mountedRef.current) setDownload(null);
  }, []);

  /**
   * Выбор модели из каталога: сохраняет и перезапускает сервер под новую.
   * Идемпотентно, как и restartLlm.
   */
  const selectModel = useCallback(
    (id: string) => {
      setSelectedModelId(id);
      void restartLlm(id);
    },
    [restartLlm, setSelectedModelId],
  );

  // Мемоизация значения: health меняется только при реальных изменениях
  // (см. setHealth выше), поэтому потребители не перерендериваются каждый тик.
  const value = useMemo<ModelContextValue>(
    () => ({
      selectedModelId,
      setSelectedModelId,
      health,
      download,
      downloadError,
      downloadModel,
      restartLlm,
      selectModel,
    }),
    [
      selectedModelId,
      setSelectedModelId,
      health,
      download,
      downloadError,
      downloadModel,
      restartLlm,
      selectModel,
    ],
  );

  return <ModelContext.Provider value={value}>{children}</ModelContext.Provider>;
}

export function useModelContext() {
  const ctx = useContext(ModelContext);
  if (!ctx) throw new Error("useModelContext must be used within ModelProvider");
  return ctx;
}
