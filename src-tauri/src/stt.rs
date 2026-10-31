// ─── Локальное распознавание речи (sherpa-onnx) ────────────────
// Команда stt_transcribe принимает WAV (base64) от фронтенда, запускает
// sherpa-onnx-offline из resources/stt/ и возвращает распознанный текст.
// Всё локально: бинарник и модель лежат в ресурсах приложения,
// сетевых вызовов нет.

use base64::Engine;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

/// Распознавание 60-секундного ответа занимает секунды; лимит — от
/// подвисшего процесса, чтобы UI не завис в фазе "Processing".
const STT_TIMEOUT: Duration = Duration::from_secs(120);
/// Симметрично HTTP-лимитам: запись Speaking ≤ 60 с → около 2 МБ WAV.
const MAX_WAV_BYTES: usize = 32 * 1024 * 1024;
/// Base64 расширяет payload в 4/3 (3 байта → 4 символа): строка длиннее
/// `4 * ceil(MAX_WAV_BYTES / 3)` заведомо не декодируется в ≤ MAX_WAV_BYTES —
/// отсекаем ДО decode, не материализуя ~4/3 лишнего объёма в памяти.
const MAX_WAV_B64_BYTES: usize = 4 * ((MAX_WAV_BYTES + 2) / 3);

const MODEL_FILES: [&str; 4] = [
    "encoder-epoch-99-avg-1.int8.onnx",
    "decoder-epoch-99-avg-1.int8.onnx",
    "joiner-epoch-99-avg-1.int8.onnx",
    "tokens.txt",
];

/// Ищем каталог stt/ (bin/ + lib/ + model/) среди ресурсов приложения
/// (bundle) и, на время разработки, в исходном src-tauri/resources/stt.
fn resolve_stt_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let exe = if cfg!(windows) {
        "sherpa-onnx-offline.exe"
    } else {
        "sherpa-onnx-offline"
    };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(resource_dir.join("resources").join("stt"));
        candidates.push(resource_dir.join("stt"));
        candidates.push(resource_dir);
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources").join("stt"));

    candidates
        .into_iter()
        .find(|dir| dir.join("bin").join(exe).is_file())
        .ok_or_else(|| {
            "STT-бинарник не найден — выполните `npm run fetch:stt` (скачивает sherpa-onnx в resources/stt)".to_string()
        })
}

fn resolve_model_dir(stt_dir: &Path) -> Result<PathBuf, String> {
    let model = stt_dir.join("model");
    let missing: Vec<&str> = MODEL_FILES.iter().copied().filter(|f| !model.join(f).is_file()).collect();
    if !missing.is_empty() {
        return Err(format!(
            "STT-модель неполная (нет: {}) — выполните `npm run fetch:stt`",
            missing.join(", ")
        ));
    }
    Ok(model)
}

/// Запускает sherpa-onnx-offline на одном WAV-файле, возвращает текст.
async fn run_offline(stt_dir: &Path, wav: &Path) -> Result<String, String> {
    let exe = stt_dir.join("bin").join(if cfg!(windows) { "sherpa-onnx-offline.exe" } else { "sherpa-onnx-offline" });
    let model = resolve_model_dir(stt_dir)?;

    let mut cmd = tokio::process::Command::new(&exe);
    cmd.arg(format!("--tokens={}", model.join("tokens.txt").display()))
        .arg(format!("--encoder={}", model.join(MODEL_FILES[0]).display()))
        .arg(format!("--decoder={}", model.join(MODEL_FILES[1]).display()))
        .arg(format!("--joiner={}", model.join(MODEL_FILES[2]).display()))
        .arg("--num-threads=2")
        .arg(wav)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let child = cmd
        .spawn()
        .map_err(|e| format!("не удалось запустить {}: {e}", exe.display()))?;

    let output = tokio::time::timeout(STT_TIMEOUT, child.wait_with_output())
        .await
        .map_err(|_| format!("распознавание превысило лимит {} с", STT_TIMEOUT.as_secs()))?
        .map_err(|e| format!("ошибка выполнения sherpa-onnx-offline: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let last = stderr.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("неизвестная ошибка");
        return Err(format!("распознавание не удалось: {}", last.trim()));
    }

    parse_transcript(&output.stdout)
}

/// stdout содержит одну JSON-строку вида {"text": "...", ...}.
fn parse_transcript(stdout: &[u8]) -> Result<String, String> {
    let text = String::from_utf8_lossy(stdout);
    for line in text.lines() {
        let line = line.trim();
        if !line.starts_with('{') {
            continue;
        }
        if let Ok(value) = serde_json::from_str::<Value>(line) {
            if let Some(transcript) = value.get("text").and_then(|t| t.as_str()) {
                return Ok(transcript.trim().to_string());
            }
        }
    }
    Err("в ответе распознавателя нет поля text".to_string())
}

fn temp_wav_path() -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    std::env::temp_dir().join(format!("stt-{}-{nanos}.wav", std::process::id()))
}

/// Проверка размера ПО ДЛИНЕ base64-строки — вызывается до декодирования,
/// чтобы огромный payload не материализовался в память.
fn check_wav_b64_size(b64_len: usize) -> Result<(), String> {
    if b64_len > MAX_WAV_B64_BYTES {
        return Err("stt: аудио слишком большое (максимум 32 МБ)".to_string());
    }
    Ok(())
}

/// Валидация WAV-файла ДО записи на диск: минимальный размер (44 байта —
/// полный RIFF-заголовок) и магия RIFF/WAVE. Произвольные байты не должны
/// попадать ни во временный файл, ни в бинарник.
fn validate_wav(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < 44 {
        return Err("stt: аудио слишком короткое".to_string());
    }
    if bytes.len() > MAX_WAV_BYTES {
        return Err("stt: аудио слишком большое (максимум 32 МБ)".to_string());
    }
    if &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("stt: неверный формат аудио — ожидается WAV (RIFF/WAVE)".to_string());
    }
    Ok(())
}

/// Принимает base64-кодированный WAV от фронтенда, возвращает текст речи.
#[tauri::command]
pub async fn stt_transcribe(app: AppHandle, wav_b64: String) -> Result<String, String> {
    // Порядок важен: сначала длина строки (отсечка без аллокации),
    // только потом decode и проверки уже декодированных байтов.
    check_wav_b64_size(wav_b64.len())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(wav_b64.as_bytes())
        .map_err(|e| format!("stt: некорректные данные аудио: {e}"))?;
    validate_wav(&bytes)?;

    let stt_dir = resolve_stt_dir(&app)?;
    let wav = temp_wav_path();
    std::fs::write(&wav, &bytes).map_err(|e| format!("stt: не удалось записать временный файл: {e}"))?;

    let result = run_offline(&stt_dir, &wav).await;
    let _ = std::fs::remove_file(&wav);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_transcript_extracts_text_from_json_line() {
        let stdout = b"some progress\n{\"lang\": \"\", \"text\": \"Hello world\", \"tokens\": []}\n";
        assert_eq!(parse_transcript(stdout).unwrap(), "Hello world");
    }

    #[test]
    fn parse_transcript_trims_text_and_accepts_empty() {
        let stdout = br#"{"text": "  padded  "}"#;
        assert_eq!(parse_transcript(stdout).unwrap(), "padded");
        assert_eq!(parse_transcript(br#"{"text": ""}"#).unwrap(), "");
    }

    #[test]
    fn parse_transcript_errors_without_text_field() {
        assert!(parse_transcript(b"no json at all\n").is_err());
        assert!(parse_transcript(b"{\"other\": 1}\n").is_err());
    }

    #[test]
    fn validate_wav_accepts_real_wav() {
        assert!(validate_wav(&tone_wav()).is_ok());
    }

    #[test]
    fn validate_wav_rejects_short_payload() {
        let err = validate_wav(b"RIFF").unwrap_err();
        assert!(err.contains("короткое"), "{err}");
        assert!(validate_wav(b"").is_err());
    }

    #[test]
    fn validate_wav_rejects_non_riff_bytes() {
        let mut junk = vec![0x5Au8; 64]; // явно не RIFF/WAVE
        junk[0] = b'X';
        let err = validate_wav(&junk).unwrap_err();
        assert!(err.contains("неверный формат"), "{err}");
    }

    #[test]
    fn validate_wav_rejects_riff_without_wave_magic() {
        let mut bytes = tone_wav();
        bytes[8..12].copy_from_slice(b"AVI "); // RIFF, но не WAVE
        let err = validate_wav(&bytes).unwrap_err();
        assert!(err.contains("неверный формат"), "{err}");
    }

    /// Лимит считается по длине base64-строки ДО декодирования:
    /// строка в пределах лимита проходит, +1 символ — отказ без decode.
    #[test]
    fn wav_b64_size_is_rejected_before_decode() {
        assert!(check_wav_b64_size(MAX_WAV_B64_BYTES).is_ok());
        assert!(check_wav_b64_size(0).is_ok());
        let err = check_wav_b64_size(MAX_WAV_B64_BYTES + 1).unwrap_err();
        assert!(err.contains("слишком большое"), "{err}");
    }

    /// Лимит = 4*ceil(MAX_WAV_BYTES/3) — минимальная длина base64, которая
    /// вообще может вместить больше MAX_WAV_BYTES (рассогласование = баг).
    #[test]
    fn wav_b64_limit_is_exactly_base64_expansion_of_max() {
        assert_eq!(MAX_WAV_B64_BYTES, 4 * ((MAX_WAV_BYTES + 2) / 3));
    }

    fn tone_wav() -> Vec<u8> {
        let samples: Vec<i16> = (0..4000)
            .map(|i| {
                (8000.0 * (2.0 * std::f32::consts::PI * 440.0 * i as f32 / 16000.0).sin()) as i16
            })
            .collect();
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&((36 + samples.len() * 2) as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes()); // PCM
        wav.extend_from_slice(&1u16.to_le_bytes()); // моно
        wav.extend_from_slice(&16000u32.to_le_bytes());
        wav.extend_from_slice(&32000u32.to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&((samples.len() * 2) as u32).to_le_bytes());
        for s in samples {
            wav.extend_from_slice(&s.to_le_bytes());
        }
        wav
    }

    // Полный прогон: реальный бинарник из resources/stt на WAV 16 кГц.
    // Тон не даёт слов (text пустой), но команда обязана отработать без
    // ошибки — так проверяем спавн, аргументы и разбор stdout.
    #[tokio::test]
    async fn run_offline_drives_the_local_binary() {
        let stt_dir =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources").join("stt");
        if !stt_dir.join("bin").join("sherpa-onnx-offline").is_file() {
            eprintln!("binary not fetched — run `npm run fetch:stt` first");
            return;
        }
        let wav = temp_wav_path();
        std::fs::write(&wav, tone_wav()).unwrap();
        let result = run_offline(&stt_dir, &wav).await;
        let _ = std::fs::remove_file(&wav);
        assert!(result.is_ok(), "run_offline failed: {result:?}");
    }
}
