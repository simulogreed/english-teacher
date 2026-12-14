use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

// ─── Локальная LLM: llama-server (sidecar) + модель с HF ─────
// Модель скачивается один раз при первом запуске, llama-server
// запускается приложением на 127.0.0.1:8081 и живёт вместе с окном.

// ─── Каталог моделей ────────────────────────────────────────
// Пользователь выбирает модель в настройках; выбранная хранится во фронте
// (localStorage `selected_model_id`) и передаётся в llm_ensure. Неизвестный id
// падает на DEFAULT_MODEL_ID — старые записи ("local") не ломают запуск.

pub struct ModelSpec {
    pub id: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    pub url: &'static str,
    pub file: &'static str,
    pub bytes: u64,
    pub sha256: &'static str,
    /// Верхняя граница контекста для этой модели (токены). Фактический
    /// контекст = min(это значение, потолок по RAM). None — общая политика.
    pub preferred_context: Option<u32>,
    /// Дополнительные аргументы llama-server для этой модели
    /// (например, выключение thinking-режима у Qwen3.5).
    pub extra_args: &'static [&'static str],
}

pub const MODELS: &[ModelSpec] = &[
    ModelSpec {
        id: "qwen3-4b",
        label: "Qwen3-4B Instruct",
        description: "Текущая модель по умолчанию: уверенный вызов инструментов, хороший русский.",
        url: "https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
        file: "Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
        bytes: 2_497_280_736,
        sha256: "2fde00ce69dd4899c70d020845e2638353015bba0fdf161b3eb965f2bca4464e",
        preferred_context: None,
        extra_args: &[],
    },
    ModelSpec {
        id: "qwen35-4b",
        label: "Qwen3.5-4B",
        description: "Новое поколение Qwen: точнее следует инструкциям, крепче инструменты, 262K контекст.",
        url: "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/main/Qwen3.5-4B-Q4_K_M.gguf",
        file: "Qwen3.5-4B-Q4_K_M.gguf",
        bytes: 2_740_937_888,
        sha256: "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
        // Гибридный thinking у Qwen3.5 замедляет ответы и ломает формат
        // инструментов — для диалога его выключаем (рекомендация Habr 05/2026).
        preferred_context: Some(32_768),
        extra_args: &["--reasoning", "off"],
    },
    ModelSpec {
        id: "gemma4-e4b",
        label: "Gemma 4 E4B",
        description: "Самый естественный диалог из каталога, нативный function calling (Google, 2026).",
        url: "https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF/resolve/main/gemma-4-E4B-it-Q4_K_M.gguf",
        file: "gemma-4-E4B-it-Q4_K_M.gguf",
        bytes: 4_977_171_584,
        sha256: "85a896a047553e842f25297ee5b031d64ff30147d9c4af17b1e4b394cd1fab87",
        // Gemma 4 E4B обучена на 128K. На 32 ГиБ даём 64K: длинные чаты и
        // генерация урока не упираются в окно; потолок по RAM ниже.
        preferred_context: Some(65_536),
        extra_args: &[],
    },
    ModelSpec {
        id: "llama-3.2-3b",
        label: "Llama 3.2 3B Instruct",
        description: "Самая лёгкая и быстрая (1.9 ГБ); сложные сценарии инструментов уходят хуже.",
        url: "https://huggingface.co/unsloth/Llama-3.2-3B-Instruct-GGUF/resolve/main/Llama-3.2-3B-Instruct-Q4_K_M.gguf",
        file: "Llama-3.2-3B-Instruct-Q4_K_M.gguf",
        bytes: 2_019_377_600,
        sha256: "6c99cc00ae910f6a532a80022cb4bc1939094527a089c29294b841c0bd87f74d",
        preferred_context: None,
        extra_args: &[],
    },
];

pub const DEFAULT_MODEL_ID: &str = "qwen3-4b";

fn spec_by_id(id: &str) -> Option<&'static ModelSpec> {
    MODELS.iter().find(|m| m.id == id)
}

fn default_spec() -> &'static ModelSpec {
    // Константа по определению в каталоге.
    spec_by_id(DEFAULT_MODEL_ID).expect("DEFAULT_MODEL_ID есть в каталоге")
}

const LLAMA_PORT: u16 = 8081;
/// Алиас, с которым наша сторона запускает llama-server (--alias).
const MODEL_ALIAS: &str = "local";
const USER_AGENT: &str = "english-teacher/0.1 (local model bootstrap)";
const START_TIMEOUT: Duration = Duration::from_secs(120);
const HEALTH_INTERVAL: Duration = Duration::from_millis(400);
/// Простой llama-server перед освобождением памяти: секунд до сна.
/// Замерено на b11292: во сне /health мгновенно отвечает 200 и не будит
/// сервер, RSS падает с ~3.5 до 0.11 ГиБ, пробуждение <1 с.
const SLEEP_IDLE_SECS: u64 = 60;

// ─── Адаптив размера контекста под объём RAM ─────────────────
// llama-server держит KV-кэш и compute-буферы в общей памяти
// (unified memory), поэтому размер контекста выбираем по RAM:
//   ≥24 ГиБ — база 24576, кэш f16;
//   ≥16 ГиБ — 16384, кэш q8_0 (замерено: 3.66 ГиБ против 3.58
//             у 8192/f16, т.е. вдвое больше контекста почти даром);
//   меньше либо неизвестно — 8192, кэш q8_0 (безопасный пол).
//
// Модель может просить больше (preferred_context): Gemma 4 E4B обучена на
// 128K и на 32 ГиБ получает 64K. Сверху — жёсткий потолок по RAM, чтобы
// KV-кэш не увёл машину в swap.
//
// Сервер запускается с `--parallel 1`: контекст в llama-server задаётся на
// слот, и дефолтные 4 слота умножали KV-кэш на 4, оставляя пользователю
// объявленное окно лишь формально.

struct ServerMemory {
    context: u32,
    kv_cache: Option<&'static str>,
}

/// Потолок контекста по RAM: выше не пускаем ни одну модель.
fn context_cap_for_ram(ram_gib: Option<u64>) -> u32 {
    match ram_gib {
        Some(g) if g >= 24 => 65_536,
        Some(g) if g >= 16 => 24_576,
        _ => 8_192,
    }
}

fn server_memory_for_model(ram_gib: Option<u64>, spec: &ModelSpec) -> ServerMemory {
    let base = match ram_gib {
        Some(g) if g >= 24 => 24_576,
        Some(g) if g >= 16 => 16_384,
        _ => 8_192,
    };
    let context = spec
        .preferred_context
        .map(|preferred| preferred.min(context_cap_for_ram(ram_gib)))
        .unwrap_or(base);
    let kv_cache = if matches!(ram_gib, Some(g) if g >= 24) {
        None
    } else {
        Some("q8_0")
    };
    ServerMemory { context, kv_cache }
}

/// Контекст llama-server в токенах для бюджета истории чата на фронте
/// (та же политика, что при запуске: `server_memory_for_model`).
pub fn context_tokens_for_model(ram_gib: Option<u64>, spec: &ModelSpec) -> u32 {
    server_memory_for_model(ram_gib, spec).context
}

/// Аргументы командной строки llama-server: память, алиас каталога и сон при
/// простое (иначе модель держит ~3.5 ГиБ, пока приложение ничем не занято).
fn build_server_args(
    model: &std::path::Path,
    memory: &ServerMemory,
    spec: &ModelSpec,
) -> Vec<String> {
    let mut args: Vec<String> = [
        "-m",
        &model.display().to_string(),
        "--host",
        "127.0.0.1",
        "--port",
        &LLAMA_PORT.to_string(),
        "-c",
        &memory.context.to_string(),
        // Один слот: контекст не делится и не умножается на 4 KV-кэша.
        "--parallel",
        "1",
        "-ngl",
        "99",
        "--jinja",
        "--alias",
        MODEL_ALIAS,
        "--sleep-idle-seconds",
        &SLEEP_IDLE_SECS.to_string(),
    ]
    .iter()
    .map(|s| (*s).to_string())
    .collect();
    if let Some(cache) = memory.kv_cache {
        args.push("--cache-type-k".into());
        args.push(cache.into());
        args.push("--cache-type-v".into());
        args.push(cache.into());
    }
    args.extend(spec.extra_args.iter().map(|s| (*s).to_string()));
    args
}

/// Объём физической RAM в ГиБ. None → безопасный конфиг ниже.
fn total_ram_gib() -> Option<u64> {
    total_ram_bytes().map(|b| b / (1024 * 1024 * 1024))
}

#[cfg(target_os = "macos")]
fn total_ram_bytes() -> Option<u64> {
    let out = Command::new("sysctl").arg("-n").arg("hw.memsize").output().ok()?;
    if !out.status.success() {
        return None;
    }
    std::str::from_utf8(&out.stdout).ok()?.trim().parse().ok()
}

#[cfg(target_os = "linux")]
fn total_ram_bytes() -> Option<u64> {
    parse_meminfo(&fs::read_to_string("/proc/meminfo").ok()?)
}

#[cfg(target_os = "linux")]
fn parse_meminfo(text: &str) -> Option<u64> {
    let line = text.lines().find(|l| l.starts_with("MemTotal:"))?;
    let kb: u64 = line.split_whitespace().nth(1)?.parse().ok()?;
    Some(kb * 1024)
}

#[cfg(target_os = "windows")]
fn total_ram_bytes() -> Option<u64> {
    // wmic удалён в свежих Windows; PowerShell вызывается один раз при старте.
    let out = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory",
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    std::str::from_utf8(&out.stdout).ok()?.trim().parse().ok()
}

#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
fn total_ram_bytes() -> Option<u64> {
    None
}

pub struct LlmState {
    child: Mutex<Option<Child>>,
    pid: Mutex<Option<u32>>,
    busy: Mutex<bool>,
}

impl LlmState {
    pub fn new() -> Self {
        Self {
            child: Mutex::new(None),
            pid: Mutex::new(None),
            busy: Mutex::new(false),
        }
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LlmProgress {
    pub stage: String,
    /// К какой модели относится прогресс (id из каталога) —
    /// фильтрация на фронте, когда качаются разные модели.
    pub model_id: String,
    pub downloaded: u64,
    pub total: u64,
    pub message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmStatus {
    pub ready: bool,
    pub running: bool,
    pub model_exists: bool,
    pub busy: bool,
    pub model_path: String,
    /// Какую модель (id каталога) сейчас грузит наш llama-server; null — не наш
    /// сервер или не запущен.
    pub active_model_id: Option<String>,
    /// Контекст, с которым запущен llama-server: бюджет истории чата на фронте
    /// (`src/lib/llm/contextBudget.ts`).
    pub context_tokens: u32,
}

/// Строка каталога для UI: установлена ли модель, активна ли сейчас.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: String,
    pub label: String,
    pub description: String,
    pub bytes: u64,
    pub file: String,
    pub installed: bool,
    pub installed_bytes: u64,
    pub is_default: bool,
    pub is_active: bool,
    /// Контекст, с которым сервер запустит эту модель на текущей RAM.
    pub context_tokens: u32,
}

fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn emit_progress(
    app: &AppHandle,
    model_id: &str,
    stage: &str,
    downloaded: u64,
    total: u64,
    message: &str,
) {
    let _ = app.emit(
        "llm-progress",
        LlmProgress {
            stage: stage.to_string(),
            model_id: model_id.to_string(),
            downloaded,
            total,
            message: message.to_string(),
        },
    );
}

fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::paths::data_dir_ready(app)?.join("models");
    fs::create_dir_all(&dir).map_err(|e| format!("create models dir: {e}"))?;
    Ok(dir)
}

fn llm_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::paths::data_dir_ready(app)?.join("llm");
    fs::create_dir_all(&dir).map_err(|e| format!("create llm dir: {e}"))?;
    Ok(dir)
}

fn model_path(app: &AppHandle, spec: &ModelSpec) -> Result<PathBuf, String> {
    Ok(models_dir(app)?.join(spec.file))
}

/// Ищем llama-server среди ресурсов приложения (bundle) и, на время
/// разработки, в исходном каталоге src-tauri/resources/llama.
fn resolve_server(app: &AppHandle) -> Result<PathBuf, String> {
    let exe = if cfg!(windows) {
        "llama-server.exe"
    } else {
        "llama-server"
    };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(resource_dir.join("resources").join("llama").join(exe));
        candidates.push(resource_dir.join("llama").join(exe));
        candidates.push(resource_dir.join(exe));
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("llama")
            .join(exe),
    );
    candidates
        .into_iter()
        .find(|p| p.is_file())
        .ok_or_else(|| {
            format!(
                "llama-server не найден (искали в: {})",
                ["resources/llama", "llama", "каталог ресурсов", "src-tauri/resources/llama"]
                    .join(", ")
            )
        })
}

async fn server_healthy() -> bool {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .build();
    let Ok(client) = client else {
        return false;
    };
    client
        .get(format!("http://127.0.0.1:{LLAMA_PORT}/health"))
        .send()
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false)
}

/// Разбор ответа GET /v1/models: {"data": [{"id": "local"}, …]} —
/// присутствует ли наш алиас. Чистая функция (юнит-тесты без сети).
fn models_list_has_alias(body: &serde_json::Value, alias: &str) -> bool {
    body.get("data")
        .and_then(|data| data.as_array())
        .map(|items| {
            items
                .iter()
                .any(|item| item.get("id").and_then(|id| id.as_str()) == Some(alias))
        })
        .unwrap_or(false)
}

/// GET /v1/models на порту LLAMA_PORT: отдаёт ли слушающий сервис алиас.
async fn serves_model_alias(alias: &str) -> bool {
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
    else {
        return false;
    };
    let Ok(resp) = client
        .get(format!("http://127.0.0.1:{LLAMA_PORT}/v1/models"))
        .send()
        .await
    else {
        return false;
    };
    if !resp.status().is_success() {
        return false;
    }
    // json()-метод в reqwest выключен (фича json не включена) — парсим текстом.
    let Ok(text) = resp.text().await else {
        return false;
    };
    let Ok(body) = serde_json::from_str::<serde_json::Value>(&text) else {
        return false;
    };
    models_list_has_alias(&body, alias)
}

/// Сервер на 8081 — действительно наш: healthy + алиас `local` в /v1/models.
/// Любой чужой HTTP-сервис чужую модель НЕ проходит эту проверку.
async fn server_is_ours() -> bool {
    server_healthy().await && serves_model_alias(MODEL_ALIAS).await
}

// ─── PID-файл: усыновление «сироты» после краша ───────────────
// Если прошлый запуск приложения упал без Exit, llama-server остаётся
// жить. При старте сервер уже healthy → запоминаем его pid из файла,
// чтобы на выходе всё равно его убить.

fn pid_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(llm_dir(app)?.join("server.pid"))
}

fn write_pid_file(app: &AppHandle, pid: u32) {
    if let Ok(path) = pid_file(app) {
        let _ = fs::write(path, pid.to_string());
    }
}

fn read_pid_file(app: &AppHandle) -> Option<u32> {
    let path = pid_file(app).ok()?;
    fs::read_to_string(path).ok()?.trim().parse().ok()
}

fn remove_pid_file(app: &AppHandle) {
    if let Ok(path) = pid_file(app) {
        let _ = fs::remove_file(path);
    }
}

/// Janitor при старте: если прошлый запуск упал без watchdog (краш до его
/// спавна, старая версия приложения), llama-server остаётся сиротой и держит
/// RAM модели. Убиваем по pid из файла — новый сервер запустит ensure_ready.
pub fn reap_orphaned_server(app: &AppHandle) {
    let Some(pid) = read_pid_file(app) else {
        return; // pid-файла нет — сироты не было
    };
    if !pid_alive(pid) {
        remove_pid_file(app);
        return;
    }
    kill_pid(pid);
    remove_pid_file(app);
}

/// Убить процесс по pid (когда Child уже потерян, но сервер жив).
fn kill_pid(pid: u32) {
    #[cfg(unix)]
    unsafe {
        libc::kill(pid as i32, libc::SIGKILL);
    }
    #[cfg(windows)]
    {
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/F", "/T"])
            .output();
    }
}

fn tail_file(path: &Path, max: usize) -> String {
    let Ok(mut f) = File::open(path) else {
        return String::new();
    };
    let Ok(meta) = f.metadata() else {
        return String::new();
    };
    let len = meta.len();
    let start = len.saturating_sub(max as u64);
    let mut buf = vec![0u8; (len - start) as usize];
    if f.seek(std::io::SeekFrom::Start(start)).is_err() || f.read_exact(&mut buf).is_err() {
        return String::new();
    }
    String::from_utf8_lossy(&buf).to_string()
}

/// sha256 файла целиком (поблочно, без загрузки в память) с прогрессом.
/// На моделях в 2.5–5 ГиБ хеш занимает секунды; без процентов экран
/// «Проверяем целостность модели…» выглядит зависшим — поэтому колбэк
/// получает (done, total) по мере чтения.
fn hash_file_into(
    path: &Path,
    mut hasher: Sha256,
    mut on_progress: impl FnMut(u64, u64),
) -> Result<Sha256, String> {
    let mut f = File::open(path).map_err(|e| format!("open {}: {e}", path.display()))?;
    let total = f.metadata().map(|m| m.len()).unwrap_or(0);
    let mut buf = vec![0u8; 1024 * 1024];
    let mut done = 0u64;
    let mut last_emit = 0u64;
    loop {
        let n = f
            .read(&mut buf)
            .map_err(|e| format!("read {}: {e}", path.display()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        done += n as u64;
        // Не чаще раза в 64 МиБ: события частые, а UI-обновление дорогое.
        if done - last_emit >= 64 * 1024 * 1024 {
            last_emit = done;
            on_progress(done, total);
        }
    }
    on_progress(done, total);
    Ok(hasher)
}

/// sha256 файла целиком без прогресса (юнит-тесты, короткие файлы).
fn hash_file_sha256(path: &Path) -> Result<String, String> {
    hash_file_into(path, Sha256::new(), |_, _| {}).map(|hasher| hex_encode(&hasher.finalize()))
}

/// Завершённый, но не переименованный `.part` (краш между hash и rename:
/// sha256-проверка занимает секунды, rename мог не состояться).
/// Хеш совпал → переименовываем, скачивание не нужно (true);
/// не совпал → удаляем, чтобы следующий проход начал качать заново (false).
/// `on_progress(done, total)` получает прогресс перехеша для UI.
fn recover_complete_part(
    part: &Path,
    dest: &Path,
    expected_sha256: &str,
    mut on_progress: impl FnMut(u64, u64),
) -> Result<bool, String> {
    let digest = hash_file_into(part, Sha256::new(), &mut on_progress)
        .map(|hasher| hex_encode(&hasher.finalize()))
        .map_err(|e| {
            format!(
                "проверка скачанной модели: {e} — удалите {} и повторите",
                part.display()
            )
        })?;
    if digest == expected_sha256 {
        fs::rename(part, dest).map_err(|e| format!("rename model: {e}"))?;
        return Ok(true);
    }
    let _ = fs::remove_file(part);
    Ok(false)
}

/// Скачивание модели с возобновлением (Range) и проверкой sha256 по ходу записи.
async fn download_model(app: &AppHandle, spec: &ModelSpec, dest: &Path) -> Result<(), String> {
    let part = dest.with_extension("gguf.part");
    let mut offset = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if offset == spec.bytes {
        // .part скачан целиком, но rename не случился (краш между verify и
        // rename). Без этой ветки следующий старт шлёт Range: bytes=spec.bytes-,
        // получает 416 и падает на КАЖДОМ запуске, пока файл не удалят вручную.
        emit_progress(
            app,
            spec.id,
            "model-verify",
            offset,
            spec.bytes,
            "Проверяем целостность модели…",
        );
        let recovered = recover_complete_part(&part, dest, spec.sha256, |done, total| {
            emit_progress(
                app,
                spec.id,
                "model-verify",
                done,
                total,
                "Проверяем целостность модели…",
            )
        })?;
        if recovered {
            emit_progress(app, spec.id, "model-ready", spec.bytes, spec.bytes, "Модель готова");
            return Ok(());
        }
        offset = 0; // хеш не совпал — битый .part удалён, качаем заново
    }
    if offset > spec.bytes {
        offset = 0;
    }

    let mut hasher = Sha256::new();
    if offset > 0 {
        emit_progress(
            app,
            spec.id,
            "model-download",
            offset,
            spec.bytes,
            "Возобновляем скачивание модели…",
        );
        // Перехеш уже скачанного куска перед продолжением: без прогресса
        // большие .part выглядели как зависшее «Возобновляем…».
        let mut part_file = File::open(&part).map_err(|e| format!("open part: {e}"))?;
        let mut buf = vec![0u8; 1024 * 1024];
        let mut done = 0u64;
        let mut last_emit = 0u64;
        loop {
            let n = part_file
                .read(&mut buf)
                .map_err(|e| format!("read part: {e}"))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            done += n as u64;
            if done - last_emit >= 64 * 1024 * 1024 {
                last_emit = done;
                emit_progress(
                    app,
                    spec.id,
                    "model-download",
                    done,
                    spec.bytes,
                    "Возобновляем скачивание модели…",
                );
            }
        }
    }

    let client = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()
        .map_err(|e| format!("http client: {e}"))?;

    let mut req = client.get(spec.url);
    if offset > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={offset}-"));
    }
    let resp = req.send().await.map_err(|e| format!("запрос модели: {e}"))?;
    if !resp.status().is_success() && resp.status() != reqwest::StatusCode::PARTIAL_CONTENT {
        return Err(format!("скачивание модели: HTTP {}", resp.status()));
    }

    // Сервер проигнорировал Range — начинаем заново.
    if offset > 0 && resp.status() != reqwest::StatusCode::PARTIAL_CONTENT {
        offset = 0;
        hasher = Sha256::new();
        let _ = fs::remove_file(&part);
    }

    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(offset > 0)
        .write(true)
        .truncate(offset == 0)
        .open(&part)
        .map_err(|e| format!("open part: {e}"))?;

    let mut received: u64 = offset;
    let mut last_emit = Instant::now();
    let mut stream = resp.bytes_stream();
    loop {
        // Таймаут на каждый кусок: зависший поток HF (реальный случай —
        // «Скачиваем…» висит вечно) падает с ошибкой, а .part остаётся
        // для возобновления, вместо вечного ожидания.
        let chunk = match tokio::time::timeout(Duration::from_secs(60), stream.next()).await {
            Ok(Some(chunk)) => chunk.map_err(|e| format!("чтение потока: {e}"))?,
            Ok(None) => break,
            Err(_) => {
                return Err(format!(
                    "сеть не отвечает дольше 60с на {received} байт — повторите, скачивание возобновится с этого места"
                ))
            }
        };
        file.write_all(&chunk).map_err(|e| format!("запись: {e}"))?;
        hasher.update(&chunk);
        received += chunk.len() as u64;
        if last_emit.elapsed() >= Duration::from_millis(250) || received >= spec.bytes {
            last_emit = Instant::now();
            emit_progress(
                app,
                spec.id,
                "model-download",
                received,
                spec.bytes,
                "Скачиваем локальную модель…",
            );
        }
    }
    file.flush().map_err(|e| format!("flush: {e}"))?;
    drop(file);

    emit_progress(
        app,
        spec.id,
        "model-verify",
        received,
        spec.bytes,
        "Проверяем целостность модели…",
    );
    let digest = hex_encode(&hasher.finalize());
    if digest != spec.sha256 || received != spec.bytes {
        let _ = fs::remove_file(&part);
        return Err(format!(
            "модель повреждена (sha256 {digest}, ожидалось {}) — скачайте заново",
            spec.sha256
        ));
    }

    fs::rename(&part, dest).map_err(|e| format!("rename model: {e}"))?;
    Ok(())
}

/// Разбор ответа GET /props llama-server: {"model_path": "...", …} —
/// путь к загруженной модели. Чистая функция (юнит-тесты без сети).
fn props_model_file(body: &serde_json::Value) -> Option<&str> {
    body.get("model_path")?
        .as_str()?
        .rsplit('/')
        .next()
        .filter(|name| !name.is_empty())
}

/// GET /props на порту LLAMA_PORT: какую модель фактически грузит сервер.
async fn serving_model_file() -> Option<String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
        .ok()?;
    let resp = client
        .get(format!("http://127.0.0.1:{LLAMA_PORT}/props"))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let text = resp.text().await.ok()?;
    let body = serde_json::from_str::<serde_json::Value>(&text).ok()?;
    props_model_file(&body).map(str::to_string)
}

/// Алиас каталога для файла модели: null, если файл — не из каталога.
fn spec_for_file(file: &str) -> Option<&'static ModelSpec> {
    MODELS.iter().find(|m| m.file == file)
}

/// PID процесса существует (kill(pid, 0)).
#[cfg(unix)]
fn pid_alive(pid: u32) -> bool {
    unsafe { libc::kill(pid as i32, 0) == 0 }
}

#[cfg(windows)]
fn pid_alive(pid: u32) -> bool {
    // OpenProcess вернёт handle, если процесс есть; закрыть его обязательно.
    extern "system" {
        #[link_name = "OpenProcess"]
        fn open_process(access: u32, inherit: i32, pid: u32) -> *mut std::ffi::c_void;
        #[link_name = "CloseHandle"]
        fn close_handle(handle: *mut std::ffi::c_void) -> i32;
    }
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    unsafe {
        let handle = open_process(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return false;
        }
        close_handle(handle) != 0
    }
}

/// Watchdog-процесс: живёт отдельно от приложения (переживает force-quit),
/// опрашивает pid приложения и убивает llama-server, когда приложение мертво.
/// Запускается тем же бинарём с аргументом --llm-watchdog <app_pid> <server_pid>.
pub fn run_watchdog(app_pid: u32, server_pid: u32) {
    const POLL: Duration = Duration::from_secs(1);
    // Watchdog — последний рубеж: не живём вечно, если pid-файл устарел.
    const MAX_LIFETIME: Duration = Duration::from_secs(60 * 60 * 12);
    let start = Instant::now();
    while start.elapsed() < MAX_LIFETIME {
        std::thread::sleep(POLL);
        if !pid_alive(server_pid) {
            return; // сервер уже мёртв — watchdog не нужен
        }
        if !pid_alive(app_pid) {
            kill_pid(server_pid);
            return;
        }
    }
}

/// Спавнит watchdog для этого запуска сервера; watchdog переживает
/// force-quit/SIGKILL приложения и убивает llama-server, когда приложение мертво.
fn spawn_watchdog(app_pid: u32, server_pid: u32) {
    let Ok(exe) = std::env::current_exe() else {
        return; // без пути к себе watchdog невозможен — не фатально
    };
    let _ = Command::new(exe)
        .arg("--llm-watchdog")
        .arg(app_pid.to_string())
        .arg(server_pid.to_string())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
}

async fn ensure_ready(
    app: &AppHandle,
    state: &LlmState,
    spec: &ModelSpec,
) -> Result<(), String> {
    if server_healthy().await {
        // 200 на /health — недостаточно: на порту может слушать чужой сервис
        // или llama-server с другой моделью. Усыновляем только своего.
        if !serves_model_alias(MODEL_ALIAS).await {
            return Err(format!(
                "порт {LLAMA_PORT} занят другим сервисом — наш llama-server с моделью «{MODEL_ALIAS}» не найден. Остановите чужой процесс и повторите запуск"
            ));
        }
        // Сервер уже жив, но грузит другую модель (пользователь переключился) —
        // перезапускаем под выбранную.
        let running_file = serving_model_file().await;
        if running_file.as_deref() != Some(spec.file) {
            kill_llama(state, Some(app));
        } else {
            // Сервер уже грузит нужную модель — усыновляем его pid, чтобы
            // завершить вместе с приложением.
            if let Some(pid) = read_pid_file(app) {
                if let Ok(mut guard) = state.pid.lock() {
                    *guard = Some(pid);
                }
            }
            return Ok(());
        }
    }

    let model = model_path(app, spec)?;
    if !model.is_file() {
        download_model(app, spec, &model).await?;
        emit_progress(app, spec.id, "model-ready", spec.bytes, spec.bytes, "Модель готова");
    }

    let server = resolve_server(app)?;
    let log_path = llm_dir(app)?.join("server.log");
    let mut log_file = File::create(&log_path).map_err(|e| format!("server.log: {e}"))?;
    let log_err = log_file
        .try_clone()
        .map_err(|e| format!("server.log clone: {e}"))?;

    let ram_gib = total_ram_gib();
    let memory = server_memory_for_model(ram_gib, spec);
    let _ = writeln!(
        log_file,
        "[english-teacher] RAM: {} ГиБ → контекст {}, kv-cache {}",
        ram_gib
            .map(|g| g.to_string())
            .unwrap_or_else(|| "неизвестно".into()),
        memory.context,
        memory.kv_cache.unwrap_or("f16"),
    );

    emit_progress(app, spec.id, "server-start", 0, 0, "Запускаем локальный ИИ…");

    let mut cmd = Command::new(&server);
    cmd.args(build_server_args(&model, &memory, spec));
    let mut child = cmd
        .stdout(Stdio::from(log_file))
        .stderr(Stdio::from(log_err))
        .spawn()
        .map_err(|e| format!("запуск llama-server: {e}"))?;

    // pid-файл пишем сразу: окно между spawn и ready (~секунды) — это тоже
    // окно сиротства при force-quit, его закрывает watchdog.
    let server_pid = child.id();
    write_pid_file(app, server_pid);
    if let Ok(mut guard) = state.pid.lock() {
        *guard = Some(server_pid);
    }
    spawn_watchdog(std::process::id(), server_pid);

    let deadline = Instant::now() + START_TIMEOUT;
    loop {
        if server_healthy().await {
            emit_progress(app, spec.id, "ready", 0, 0, "Локальный ИИ готов");
            *state.child.lock().map_err(|e| e.to_string())? = Some(child);
            return Ok(());
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                let tail = tail_file(&log_path, 4000);
                return Err(format!(
                    "llama-server завершился ({status}): {tail}"
                ));
            }
            Ok(None) => {}
            Err(e) => return Err(format!("llama-server: {e}")),
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            let tail = tail_file(&log_path, 4000);
            return Err(format!("llama-server не поднялся за 120с: {tail}"));
        }
        tokio::time::sleep(HEALTH_INTERVAL).await;
    }
}

/// Гарантирует модель `model_id` (null → дефолт каталога) и запущенный сервер.
#[tauri::command]
pub async fn llm_ensure(
    app: AppHandle,
    state: State<'_, LlmState>,
    model_id: Option<String>,
) -> Result<(), String> {
    let spec = model_id
        .as_deref()
        .and_then(spec_by_id)
        .unwrap_or_else(default_spec);
    // Один одновременный запуск; конкуренты ждут и проверяют готовность.
    loop {
        {
            let mut busy = state.busy.lock().map_err(|e| e.to_string())?;
            if !*busy {
                *busy = true;
                break;
            }
        }
        // Ждём не просто «сервер наш», а «сервер наш И грузит НУЖНУЮ модель».
        // Раньше проверка была только на алиас: если с прошлого запуска
        // остался llama-server с другой моделью (алиас у всех один —
        // "local"), llm_ensure возвращался с Ok, и выбор пользователя
        // в Настройках молча игнорировался: приложение работало на
        // чужой модели.
        if server_is_ours().await {
            if serving_model_file().await.as_deref() == Some(spec.file) {
                return Ok(());
            }
            // Сервер наш, но грузит другую модель — перезапускаем под нужную.
            kill_llama(&state, Some(&app));
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }

    let result = ensure_ready(&app, &state, spec).await;
    if let Ok(mut busy) = state.busy.lock() {
        *busy = false;
    }
    result
}

#[tauri::command]
pub async fn llm_status(app: AppHandle, state: State<'_, LlmState>) -> Result<LlmStatus, String> {
    // Путь к модели — справочное поле статуса. Если каталог недоступен
    // для записи (sandbox/TCC), модель_path падает — а вместе с ним
    // падал весь llm_status, и фронтенд не получал статуса вовсе.
    // Статус сервера от этого не зависит: отдаём пустой путь.
    let model = model_path(&app, default_spec()).unwrap_or_default();
    let running = {
        let mut guard = state.child.lock().map_err(|e| e.to_string())?;
        match guard.as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(None)),
            None => false,
        }
    };
    let busy = *state.busy.lock().map_err(|e| e.to_string())?;
    let ours = server_is_ours().await;
    // Какую модель фактически грузит наш сервер (для UI: активная строка каталога).
    let active_model_id = if ours {
        serving_model_file()
            .await
            .as_deref()
            .and_then(spec_for_file)
            .map(|spec| spec.id.to_string())
    } else {
        None
    };
    // Контекст — у активной модели: у Gemma он выше базовой политики RAM.
    let active_spec = active_model_id
        .as_deref()
        .and_then(spec_by_id)
        .unwrap_or_else(default_spec);
    Ok(LlmStatus {
        // ready = именно НАШ сервер: чужой сервис на 8081 не должен
        // выглядеть как «модель готова» (трафик ушёл бы не туда).
        ready: ours,
        running,
        model_exists: model.is_file(),
        busy,
        model_path: model.to_string_lossy().to_string(),
        active_model_id,
        context_tokens: context_tokens_for_model(total_ram_gib(), active_spec),
    })
}

/// Каталог моделей для UI: что установлено, что активно сейчас.
#[tauri::command]
pub async fn llm_models(app: AppHandle) -> Result<Vec<ModelInfo>, String> {
    let active_file = if server_is_ours().await {
        serving_model_file().await
    } else {
        None
    };
    let mut list = Vec::with_capacity(MODELS.len());
    for spec in MODELS {
        let path = model_path(&app, spec)?;
        let installed_bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        list.push(ModelInfo {
            id: spec.id.to_string(),
            label: spec.label.to_string(),
            description: spec.description.to_string(),
            bytes: spec.bytes,
            file: spec.file.to_string(),
            installed: installed_bytes > 0,
            installed_bytes,
            is_default: spec.id == DEFAULT_MODEL_ID,
            is_active: active_file.as_deref() == Some(spec.file),
            context_tokens: context_tokens_for_model(total_ram_gib(), spec),
        });
    }
    Ok(list)
}

/// Скачивает модель каталога (не запускает её).
#[tauri::command]
pub async fn llm_model_download(
    app: AppHandle,
    state: State<'_, LlmState>,
    model_id: String,
) -> Result<(), String> {
    let Some(spec) = spec_by_id(&model_id) else {
        return Err(format!("неизвестная модель «{model_id}»"));
    };
    // Не качаем вторую модель, пока идёт другая операция (сбой сети/диска).
    {
        let mut busy = state.busy.lock().map_err(|e| e.to_string())?;
        if *busy {
            return Err("дождитесь окончания текущей операции с моделью".into());
        }
        *busy = true;
    }
    let result = async {
        let dest = model_path(&app, spec)?;
        if dest.is_file() {
            return Ok(()); // уже установлена — идемпотентно
        }
        download_model(&app, spec, &dest).await
    }
    .await;
    if let Ok(mut busy) = state.busy.lock() {
        *busy = false;
    }
    result
}

/// Удаляет файл модели каталога (+ .part). Нельзя удалять активную модель.
#[tauri::command]
pub async fn llm_model_delete(
    app: AppHandle,
    state: State<'_, LlmState>,
    model_id: String,
) -> Result<(), String> {
    let Some(spec) = spec_by_id(&model_id) else {
        return Err(format!("неизвестная модель «{model_id}»"));
    };
    {
        let busy = *state.busy.lock().map_err(|e| e.to_string())?;
        if busy {
            return Err("дождитесь окончания текущей операции с моделью".into());
        }
    }
    // Активную модель не удаляем: файл может быть занят сервером, и после
    // удаления llama-server продолжит работать до перезапуска.
    if server_is_ours().await && serving_model_file().await.as_deref() == Some(spec.file) {
        return Err("эта модель сейчас запущена — выберите другую и повторите".into());
    }
    let dest = model_path(&app, spec)?;
    let _ = fs::remove_file(dest.with_extension("gguf.part"));
    match fs::remove_file(&dest) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()), // уже нет
        Err(e) => Err(format!("удаление модели: {e}")),
    }
}

#[tauri::command]
pub async fn llm_stop(app: AppHandle, state: State<'_, LlmState>) -> Result<(), String> {
    kill_llama(state.inner(), Some(&app));
    Ok(())
}

/// Убить llama-server при завершении приложения (иначе остаётся сиротой).
pub fn kill_llama(state: &LlmState, app: Option<&AppHandle>) {
    let mut killed_child = false;
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
            killed_child = true;
        }
    }
    if !killed_child {
        if let Ok(mut guard) = state.pid.lock() {
            if let Some(pid) = guard.take() {
                kill_pid(pid);
            }
        }
    }
    if let Some(app) = app {
        remove_pid_file(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Политика размера контекста по объёму RAM (модель без предпочтений).
    #[test]
    fn server_memory_scales_with_ram() {
        let big = server_memory_for_model(Some(32), default_spec());
        assert_eq!(big.context, 24_576);
        assert_eq!(big.kv_cache, None, "32 ГиБ — честный f16 и запас контекста");

        let mid = server_memory_for_model(Some(16), default_spec());
        assert_eq!(mid.context, 16_384);
        assert_eq!(mid.kv_cache, Some("q8_0"), "16 ГиБ — q8, цель по памяти");

        let small = server_memory_for_model(Some(8), default_spec());
        assert_eq!(small.context, 8_192);
        assert_eq!(small.kv_cache, Some("q8_0"), "8 ГиБ — безопасный пол");

        let unknown = server_memory_for_model(None, default_spec());
        assert_eq!(unknown.context, 8_192);
        assert_eq!(unknown.kv_cache, Some("q8_0"), "неизвестная RAM — как на 8 ГиБ");
    }

    /// Модель может просить больше контекста, но потолок по RAM — закон.
    #[test]
    fn model_preferred_context_is_capped_by_ram() {
        let gemma = spec_by_id("gemma4-e4b").expect("gemma в каталоге");
        assert_eq!(server_memory_for_model(Some(32), gemma).context, 65_536);
        assert_eq!(
            server_memory_for_model(Some(16), gemma).context,
            24_576,
            "16 ГиБ: Gemma просит 64K, но потолок ниже"
        );
        assert_eq!(server_memory_for_model(Some(8), gemma).context, 8_192);

        let qwen35 = spec_by_id("qwen35-4b").expect("qwen3.5 в каталоге");
        assert_eq!(server_memory_for_model(Some(32), qwen35).context, 32_768);
    }

    /// Границы выбора: 24 включительно, ниже 16 — пол.
    #[test]
    fn server_memory_boundaries() {
        let spec = default_spec();
        assert_eq!(server_memory_for_model(Some(24), spec).kv_cache, None);
        assert_eq!(server_memory_for_model(Some(24), spec).context, 24_576);
        assert_eq!(server_memory_for_model(Some(23), spec).kv_cache, Some("q8_0"));
        assert_eq!(server_memory_for_model(Some(16), spec).context, 16_384);
        assert_eq!(server_memory_for_model(Some(15), spec).context, 8_192);
        // Тот же контекст уходит фронту в `llm_status` — бюджет истории чата.
        assert_eq!(context_tokens_for_model(Some(16), spec), 16_384);
        assert_eq!(context_tokens_for_model(Some(32), spec), 24_576);
        assert_eq!(context_tokens_for_model(None, spec), 8_192);
    }

    /// Аргументы спавна: сон при простое обязателен (иначе модель держит
    /// RAM весь простой), алиас и extra_args каталога доходят до сервера.
    #[test]
    fn server_args_enable_idle_sleep_and_keep_catalog_flags() {
        let spec = default_spec();
        let memory = server_memory_for_model(Some(32), &spec);
        let args = build_server_args(std::path::Path::new("/tmp/model.gguf"), &memory, &spec);

        let i = args
            .iter()
            .position(|a| a == "--sleep-idle-seconds")
            .expect("--sleep-idle-seconds обязателен");
        let secs: u64 = args[i + 1].parse().expect("секунды — число");
        assert!(secs > 0, "сон должен включаться, получено {secs}");

        let alias = args
            .iter()
            .position(|a| a == "--alias")
            .expect("--alias обязателен");
        assert_eq!(args[alias + 1], MODEL_ALIAS);

        // Контекст слота не множится на 4: сервер запускается с одним слотом.
        let parallel = args
            .iter()
            .position(|a| a == "--parallel")
            .expect("--parallel обязателен");
        assert_eq!(args[parallel + 1], "1", "один слот: KV-кэш не умножается на 4");
        let ctx = args.iter().position(|a| a == "-c").expect("-c обязателен");
        assert_eq!(args[ctx + 1], "24576");

        // extra_args каталога доходят до сервера (проверяем на модели с флагами).
        let qwen35 = spec_by_id("qwen35-4b").expect("qwen35 в каталоге");
        let args = build_server_args(std::path::Path::new("/tmp/model.gguf"), &memory, qwen35);
        assert!(
            args.windows(2).any(|w| w == ["--reasoning", "off"]),
            "extra_args каталога должны дойти до сервера"
        );

        // Gemma 4 E4B: 64K на 32 ГиБ (обучена на 128K) и один слот.
        let gemma = spec_by_id("gemma4-e4b").expect("gemma в каталоге");
        let gemma_memory = server_memory_for_model(Some(32), gemma);
        let gemma_args = build_server_args(
            std::path::Path::new("/tmp/model.gguf"),
            &gemma_memory,
            gemma,
        );
        let ctx = gemma_args
            .iter()
            .position(|a| a == "-c")
            .expect("-c обязателен");
        assert_eq!(
            gemma_args[ctx + 1], "65536",
            "Gemma должна получать 64K на 32 ГиБ"
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn parse_meminfo_extracts_total_bytes() {
        let text = "MemTotal:       16384000 kB\nMemFree:         100 kB\n";
        assert_eq!(parse_meminfo(text), Some(16_384_000 * 1024));
        assert_eq!(parse_meminfo("нет такого поля"), None);
        assert_eq!(parse_meminfo("MemTotal: не число"), None);
    }

    /// RAM на живой машине читается без паники (иначе — безопасный конфиг).
    #[test]
    fn total_ram_is_readable() {
        if let Some(g) = total_ram_gib() {
            assert!(g >= 1, "RAM должна быть хотя бы 1 ГиБ, получено {g}");
        }
    }

    /// Дочерний процесс (child) убивается при выходе приложения.
    #[cfg(unix)]
    #[test]
    fn kill_llama_kills_child_process() {
        let state = LlmState::new();
        let child = Command::new("sleep").arg("300").spawn().expect("sleep");
        let pid = child.id();
        *state.child.lock().unwrap() = Some(child);
        kill_llama(&state, None);
        let status = state.child.lock().unwrap();
        assert!(status.is_none(), "child должен быть take()нут");
        drop(status);
        // переждать, пока pid реально исчезнет
        for _ in 0..50 {
            if unsafe { libc::kill(pid as i32, 0) } != 0 {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        panic!("процесс sleep {pid} всё ещё жив после kill_llama");
    }

    /// Усыновлённый «сирота» (только pid из файла, child потерян)
    /// убивается по pid.
    #[cfg(unix)]
    #[test]
    fn kill_llama_kills_adopted_pid() {
        let state = LlmState::new();
        let mut child = Command::new("sleep").arg("300").spawn().expect("sleep");
        let pid = child.id();
        *state.pid.lock().unwrap() = Some(pid);
        kill_llama(&state, None);
        // SIGKILL доставлен — пере-aping через wait нашего handle
        let status = child.wait().expect("wait");
        assert!(
            !status.success(),
            "sleep должен был умереть от SIGKILL, а не завершиться успешно"
        );
    }

    /// Watchdog убивает сервер, когда приложение уже мертво (force-quit).
    /// app-процесс репаим (иначе зомби жив по kill(pid,0) и watchdog не сработает).
    #[cfg(unix)]
    #[test]
    fn watchdog_kills_server_after_app_death() {
        let mut app = Command::new("sleep").arg("300").spawn().expect("app");
        let mut server = Command::new("sleep").arg("300").spawn().expect("server");
        let app_pid = app.id();
        let server_pid = server.id();

        // force-quit приложения: SIGKILL + reaping, pid реально мёртв
        let _ = app.kill();
        let _ = app.wait();

        let wd = std::thread::spawn(move || run_watchdog(app_pid, server_pid));

        // Watchdog опрашивает раз в секунду — даём до 5 с.
        for _ in 0..50 {
            match server.try_wait() {
                Ok(Some(status)) => {
                    assert!(
                        !status.success(),
                        "сервер должен был умереть от SIGKILL watchdog"
                    );
                    wd.join().expect("watchdog-поток");
                    return;
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(100)),
                Err(e) => panic!("try_wait сервера: {e}"),
            }
        }
        let _ = server.kill();
        let _ = server.wait();
        panic!("watchdog не убил сервер {server_pid} после смерти приложения {app_pid}");
    }

    fn temp_test_path(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!(
            "english-teacher-llm-test-{}-{tag}-{nanos}",
            std::process::id()
        ))
    }

    /// sha256 файла — контрольный вектор FIPS 180 для «abc».
    #[test]
    fn hash_file_sha256_matches_known_vector() {
        let path = temp_test_path("hash");
        fs::write(&path, b"abc").expect("write");
        let digest = hash_file_sha256(&path).expect("hash");
        let _ = fs::remove_file(&path);
        assert_eq!(
            digest,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    /// Полностью скачанный .part с верным sha256 переименовывается —
    /// без повторного скачивания (краш между verify и rename).
    #[test]
    fn recover_complete_part_renames_when_hash_matches() {
        let part = temp_test_path("part-ok");
        let dest = temp_test_path("model-ok");
        fs::write(&part, b"model bytes").expect("write");
        let digest = hash_file_sha256(&part).expect("hash");

        let recovered = recover_complete_part(&part, &dest, &digest, |_, _| {}).expect("recover");

        assert!(recovered, "совпавший хеш должен дать true");
        assert!(!part.exists(), ".part должен быть переименован");
        assert_eq!(fs::read(&dest).expect("dest"), b"model bytes");
        let _ = fs::remove_file(&dest);
    }

    /// Битый .part (другой sha256) удаляется: следующий проход начнёт
    /// скачивание с нуля, а не будет застревать на HTTP 416.
    #[test]
    fn recover_complete_part_deletes_on_hash_mismatch() {
        let part = temp_test_path("part-bad");
        let dest = temp_test_path("model-bad");
        fs::write(&part, b"corrupted").expect("write");

        let recovered =
            recover_complete_part(&part, &dest, default_spec().sha256, |_, _| {}).expect("recover");

        assert!(!recovered, "не тот хеш должен дать false");
        assert!(!part.exists(), "битый .part должен быть удалён");
        assert!(!dest.exists(), "из битого .part модель не появляется");
    }

    /// Перехеш большого файла шлёт прогресс (done растёт, total = размеру) —
    /// без этого UI показывал бесконечный спиннер «Проверяем целостность…».
    #[test]
    fn recover_complete_part_reports_hash_progress() {
        let part = temp_test_path("part-progress");
        let dest = temp_test_path("model-progress");
        fs::write(&part, vec![7u8; 3 * 1024 * 1024]).expect("write");
        let digest = hash_file_sha256(&part).expect("hash");

        let mut reports: Vec<(u64, u64)> = Vec::new();
        let recovered =
            recover_complete_part(&part, &dest, &digest, |done, total| reports.push((done, total)))
                .expect("recover");

        assert!(recovered, "хеш совпал");
        assert!(!reports.is_empty(), "прогресс должен сообщаться хотя бы раз");
        let (done, total) = reports.last().expect("последний отчёт");
        assert_eq!(*done, 3 * 1024 * 1024, "done доходит до размера файла");
        assert_eq!(*total, 3 * 1024 * 1024, "total = размер файла");
        assert!(
            reports.windows(2).all(|w| w[0].0 <= w[1].0),
            "done не убывает"
        );
        let _ = fs::remove_file(&dest);
    }

    /// Каталог консистентен: id уникальны, дефолт существует, у Qwen3.5
    /// выключен thinking (extra_args), sha256 — 64 hex-символа.
    #[test]
    fn model_catalog_is_consistent() {
        let mut ids = std::collections::HashSet::new();
        for spec in MODELS {
            assert!(ids.insert(spec.id), "дубликат id в каталоге: {}", spec.id);
            assert!(spec.bytes > 0, "bytes > 0 для {}", spec.id);
            assert_eq!(spec.sha256.len(), 64, "sha256 длиной 64 для {}", spec.id);
            assert!(
                spec.sha256.chars().all(|c| c.is_ascii_hexdigit()),
                "sha256 — hex для {}",
                spec.id
            );
            assert!(spec.url.starts_with("https://"), "https для {}", spec.id);
        }
        assert!(spec_by_id(DEFAULT_MODEL_ID).is_some(), "дефолт есть в каталоге");

        let qwen35 = spec_by_id("qwen35-4b").expect("qwen35-4b в каталоге");
        assert!(
            qwen35.extra_args.windows(2).any(|w| w == ["--reasoning", "off"]),
            "у Qwen3.5 thinking выключен"
        );
        // Все остальные — без extra_args (не ломаем их запуск).
        for spec in MODELS.iter().filter(|s| s.id != "qwen35-4b") {
            assert!(spec.extra_args.is_empty(), "лишние extra_args у {}", spec.id);
        }
        // spec_for_file находит каталог по имени файла, чужой файл — нет.
        assert!(spec_for_file(default_spec().file).is_some());
        assert!(spec_for_file("some-other-model.gguf").is_none());
    }

    /// Разбор /props: model_path → имя файла модели; junk → None.
    #[test]
    fn props_model_file_parses_path_and_rejects_junk() {
        let ok = serde_json::json!({"model_path": "/Users/x/models/Qwen_Qwen3-4B.gguf"});
        assert_eq!(props_model_file(&ok), Some("Qwen_Qwen3-4B.gguf"));

        let no_path = serde_json::json!({"error": "not found"});
        assert_eq!(props_model_file(&no_path), None);
        let empty = serde_json::json!({"model_path": ""});
        assert_eq!(props_model_file(&empty), None);
        assert_eq!(props_model_file(&serde_json::json!(null)), None);
    }

    /// pid_alive: текущий процесс жив.
    #[test]
    fn pid_alive_detects_current_process() {
        assert!(pid_alive(std::process::id()), "текущий процесс жив");
    }

    /// Усыновление только своего сервера: алиас `local` в /v1/models.
    /// Чужой сервис (или llama-server с другой моделью) алиаса не отдаёт.
    #[test]
    fn models_list_has_alias_detects_ours_and_strangers() {
        let ours =
            serde_json::json!({"object":"list","data":[{"object":"model","id":"local","created":1}]});
        assert!(models_list_has_alias(&ours, MODEL_ALIAS));

        let stranger = serde_json::json!({"data":[{"id":"some-other-model"}]});
        assert!(!models_list_has_alias(&stranger, MODEL_ALIAS));

        for junk in [
            serde_json::json!({"error":"not found"}),
            serde_json::json!({"data":"local"}),
            serde_json::json!(null),
        ] {
            assert!(!models_list_has_alias(&junk, MODEL_ALIAS), "junk: {junk}");
        }
    }
}
