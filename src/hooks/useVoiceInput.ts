import { useCallback, useEffect, useRef, useState } from "react";
import { logger } from "@/lib/logger";
import { transcribeBlob } from "@/lib/stt";

/** Состояния голосового ввода: покой → запись → распознавание. */
export type VoiceInputStatus = "idle" | "recording" | "transcribing";

export interface UseVoiceInputResult {
  status: VoiceInputStatus;
  isRecording: boolean;
  isTranscribing: boolean;
  /** Короткая пользовательская подсказка о последней ошибке (null — ошибки нет). */
  error: string | null;
  start: () => Promise<void>;
  stop: () => void;
  toggle: () => void;
  clearError: () => void;
}

interface UseVoiceInputOptions {
  /** Вызывается с распознанным текстом, когда тот не пуст. */
  onTranscribed?: (text: string) => void;
}

const HINT_PERMISSION_DENIED = "Microphone access denied";
const HINT_MIC_FAILED = "Microphone unavailable";
const HINT_NO_SPEECH = "No speech recognized";
const HINT_TRANSCRIBE_FAILED = "Voice transcription failed";

const PERMISSION_ERROR_NAMES = new Set([
  "NotAllowedError",
  "SecurityError",
  "PermissionDeniedError",
]);

/**
 * Имя ошибки без привязки к instanceof: DOMException в Node/jsdom
 * не наследует Error, поэтому duck-typing по полю name.
 */
function errorName(err: unknown): string {
  if (typeof err === "object" && err !== null && "name" in err) {
    const name = (err as { name: unknown }).name;
    if (typeof name === "string") return name;
  }
  return "";
}

/**
 * Запись с микрофона → локальное распознавание (src/lib/stt, sherpa-onnx).
 * Повторяет подход SpeakingSectionScreen: getUserMedia (моно 16 кГц) →
 * MediaRecorder (webm/opus). Ошибки не бросаются в рендер: логируются и
 * превращаются в короткий hint. Треки MediaStream освобождаются на stop
 * и при размонтировании.
 */
export function useVoiceInput({ onTranscribed }: UseVoiceInputOptions = {}): UseVoiceInputResult {
  const [status, setStatus] = useState<VoiceInputStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startingRef = useRef(false);
  const onTranscribedRef = useRef(onTranscribed);
  onTranscribedRef.current = onTranscribed;

  const releaseStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const start = useCallback(async () => {
    if (status !== "idle" || startingRef.current) return;
    startingRef.current = true;
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
        "audio/mp4",
      ].find((m) => MediaRecorder.isTypeSupported(m));

      const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 128000 });
      recorderRef.current = recorder;
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.start(100);
      setStatus("recording");
    } catch (err) {
      releaseStream();
      recorderRef.current = null;
      const hint = PERMISSION_ERROR_NAMES.has(errorName(err))
        ? HINT_PERMISSION_DENIED
        : HINT_MIC_FAILED;
      setError(hint);
      logger.error("voice-input", "не удалось начать запись с микрофона", err);
    } finally {
      startingRef.current = false;
    }
  }, [status, releaseStream]);

  const stop = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    setStatus("transcribing");
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
      releaseStream();
      recorderRef.current = null;
      void (async () => {
        try {
          const text = await transcribeBlob(blob);
          setError(null);
          if (text) onTranscribedRef.current?.(text);
        } catch (err) {
          if (errorName(err) === "NoSpeech") {
            setError(HINT_NO_SPEECH);
            logger.warn("voice-input", "речь не распознана");
          } else {
            setError(HINT_TRANSCRIBE_FAILED);
            logger.error("voice-input", "не удалось распознать запись", err);
          }
        } finally {
          setStatus("idle");
        }
      })();
    };
    recorder.stop();
  }, [releaseStream]);

  const toggle = useCallback(() => {
    if (status === "idle") void start();
    else if (status === "recording") stop();
  }, [status, start, stop]);

  const clearError = useCallback(() => setError(null), []);

  // При размонтировании всегда освобождаем микрофон; запись не распознаём.
  useEffect(() => {
    return () => {
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.onstop = null;
        recorder.stop();
      }
      recorderRef.current = null;
      releaseStream();
    };
  }, [releaseStream]);

  return {
    status,
    isRecording: status === "recording",
    isTranscribing: status === "transcribing",
    error,
    start,
    stop,
    toggle,
    clearError,
  };
}
