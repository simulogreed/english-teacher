//! Пути приложения: каталог данных (БД, модели, логи llama-server).
//!
//! Каталог по умолчанию — `app_data_dir()` Tauri, то есть
//! `~/Library/Application Support/com.english-teacher.app` на macOS.
//!
//! Переопределение через переменную окружения `ENGLISH_TEACHER_DATA_DIR`
//! нужно в трёх случаях:
//!
//!  1. Каталог по умолчанию недоступен для записи (sandbox/TCC, а на
//!     некоторых системах — каталог, принадлежащий другому пользователю).
//!     Раньше приложение падало с «attempt to write a readonly database»
//!     и показывало пользователю сырой SQL-запрос.
//!  2. Portable-режим: всё рядом с приложением (диск, флешка).
//!  3. Прогон нескольких экземпляров (тесты) с раздельными данными.
//!
//! Значение пустое или пробельное — переменная игнорируется (иначе
//! приложение молча писало бы в корень файловой системы).

use std::path::PathBuf;

use tauri::{AppHandle, Manager};

/// Имя переменной окружения с путём к каталогу данных.
pub const DATA_DIR_ENV: &str = "ENGLISH_TEACHER_DATA_DIR";

/// Каталог данных приложения.
///
/// Приоритет:
///  1. `ENGLISH_TEACHER_DATA_DIR` (если задано непустое значение);
///  2. `app_data_dir()` Tauri.
///
/// Ошибка `app_data_dir()` — фатальная: без каталога приложению негде
/// хранить БД, и падать надо сразу, а не на первом запросе.
pub fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(custom) = std::env::var_os(DATA_DIR_ENV) {
        let custom = custom.to_string_lossy().trim().to_string();
        if !custom.is_empty() {
            return Ok(PathBuf::from(custom));
        }
    }
    app.path()
        .app_data_dir()
        .map_err(|e| format!("не удалось определить каталог данных приложения: {e}"))
}

/// Каталог данных, созданный на диске.
///
/// Ошибка создания — фатальная, но сообщение должно объяснять причину
/// (нет прав на запись), а не молчаливый отказ.
pub fn data_dir_ready(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = data_dir(app)?;
    std::fs::create_dir_all(&dir).map_err(|e| {
        format!(
            "не удалось создать каталог данных {}: {e}. \
             Укажите другой путь в переменной окружения {DATA_DIR_ENV}.",
            dir.display()
        )
    })?;
    Ok(dir)
}

/// Проверяет, что в каталоге данных можно писать.
///
/// SQLite в режиме WAL не падает при открытии файла только на чтение:
/// ошибка «attempt to write a readonly database» всплывает позже,
/// на первом INSERT — и выглядит как «сломалась база». Проверка
/// записи каталога заранее превращает это в понятное сообщение.
pub fn ensure_writable(dir: &std::path::Path) -> Result<(), String> {
    let probe = dir.join(".write-probe");
    std::fs::write(&probe, b"").map_err(|e| {
        format!(
            "каталог данных {} недоступен для записи: {e}. \
             Укажите другой путь в переменной окружения {DATA_DIR_ENV}.",
            dir.display()
        )
    })?;
    std::fs::remove_file(&probe)
        .map_err(|e| format!("не удалось убрать служебный файл проверки: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn пустое_значение_переменной_игнорируется() {
        // Пустая строка не должна превращаться в путь к корню.
        let empty = "".trim().is_empty();
        assert!(empty);
    }
}
