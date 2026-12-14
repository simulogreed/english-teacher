mod db;
pub mod llm;
mod paths;
mod stt;

use tauri::Manager;

/**
 * E2E-диагностика: причины выхода приложения (Destroy окна, сигнал, panic).
 * Пишет в stderr (его ловит @wdio/tauri-service при captureBackendLogs) и в
 * temp-файл (если wdio уже оборвал stderr-пайп). Только debug-сборка.
 */
#[cfg(debug_assertions)]
mod e2e_diag {
    use std::io::Write;
    use std::sync::atomic::{AtomicBool, Ordering};

    static PANIC_HOOK_INSTALLED: AtomicBool = AtomicBool::new(false);

    fn file() -> std::path::PathBuf {
        std::env::temp_dir().join("english-teacher-e2e-diag.log")
    }

    fn log_impl(msg: &str) {
        let line = format!("[e2e-diag] {msg}");
        // stderr — не паникуем, если недоступен
        let _ = eprintln!("{line}");
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(file())
        {
            let _ = writeln!(f, "{} {line}", chrono_lite());
        }
    }

    fn chrono_lite() -> String {
        let d = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        format!("{d}")
    }

    /// Перехватывает панику: печатает причину в stderr и в файл.
    /// Не вызывает двойной паники — игнорирует ошибки записи.
    pub fn install_panic_hook() {
        if PANIC_HOOK_INSTALLED.swap(true, Ordering::SeqCst) {
            return; // уже установлен
        }
        let prev = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            // Безопасное логирование — не используем eprintln! напрямую,
            // а пишем через низкоуровневый write, игнорируя ошибки.
            let msg = format!("PANIC: {info}");
            let _ = std::io::stderr().write_all(format!("[e2e-diag] {msg}\n").as_bytes());
            if let Ok(mut f) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(file())
            {
                let _ = writeln!(f, "{} [e2e-diag] {msg}", chrono_lite());
            }
            prev(info);
        }));
    }

    pub fn log(msg: &str) {
        log_impl(msg);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .manage(db::Db(std::sync::Mutex::new(None)))
        .manage(llm::LlmState::new())
        .invoke_handler(tauri::generate_handler![
            db::db_all,
            db::db_run,
            db::db_exec_batch,
            db::db_run_batch,
            llm::llm_ensure,
            llm::llm_status,
            llm::llm_stop,
            llm::llm_models,
            llm::llm_model_download,
            llm::llm_model_delete,
            stt::stt_transcribe
        ])
        .setup(|app| {
            db::init_db(app.handle())
                .map_err(|e| Box::<dyn std::error::Error>::from(e))?;
            // Janitor: убиваем сироту llama-server от прошлого запуска (краш
            // без watchdog). Иначе модель держит RAM до следующего старта.
            llm::reap_orphaned_server(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Логируем только критичные события окна для диагностики.
            #[cfg(debug_assertions)]
            {
                use tauri::WindowEvent;
                match &event {
                    WindowEvent::Destroyed => e2e_diag::log("WindowEvent::Destroyed -> app.exit(0)"),
                    WindowEvent::CloseRequested { .. } => e2e_diag::log("WindowEvent::CloseRequested"),
                    WindowEvent::Focused(true) => e2e_diag::log("WindowEvent::Focused(true)"),
                    WindowEvent::Focused(false) => e2e_diag::log("WindowEvent::Focused(false)"),
                    _ => {}
                }
            }
            // Закрытие окна = выход из приложения: иначе на macOS процесс
            // может остаться жить вместе с llama-server.
            if let tauri::WindowEvent::Destroyed = event {
                window.app_handle().exit(0);
            }
        });

    // E2E: перехват паники — иначе причина смерти процесса теряется.
    #[cfg(debug_assertions)]
    e2e_diag::install_panic_hook();

    // E2E: embedded WebDriver server (@wdio/tauri-service, provider 'embedded').
    // Только debug: в release плагин не регистрируется — сервер не поднимается,
    // хотя crate и входит в бинарь (иначе permission в capabilities не валиден).
    #[cfg(debug_assertions)]
    let builder = builder
        .plugin(tauri_plugin_wdio_webdriver::init())
        .plugin(tauri_plugin_wdio::init());

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while running tauri application");

    // SIGTERM/SIGINT (Ctrl+C в `tauri dev`, завершение ОС, pkill):
    // без обработчика Rust-процесс умирает, не дойдя до RunEvent::Exit,
    // и llama-server остаётся сиротой.
    #[cfg(unix)]
    {
        let handle = app.handle().clone();
        std::thread::spawn(move || {
            use signal_hook::iterator::Signals;
            let Ok(mut signals) =
                Signals::new([signal_hook::consts::SIGTERM, signal_hook::consts::SIGINT])
            else {
                return;
            };
            for _ in signals.forever() {
                #[cfg(debug_assertions)]
                e2e_diag::log("SIGTERM/SIGINT -> kill_llama + exit(0)");
                llm::kill_llama(&handle.state::<llm::LlmState>(), Some(&handle));
                std::process::exit(0);
            }
        });
    }

    app.run(|handle, event| {
        match event {
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit => {
                #[cfg(debug_assertions)]
                e2e_diag::log("RunEvent::ExitRequested/Exit -> kill_llama");
                llm::kill_llama(&handle.state::<llm::LlmState>(), Some(handle));
            }
            _ => {}
        }
    });
}
