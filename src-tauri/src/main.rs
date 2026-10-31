// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Watchdog llama-server: тот же бинарь, запущенный отдельным процессом
    // при старте сервера. Переживает force-quit/SIGKILL приложения и убивает
    // llama-server, когда pid приложения мёртв — иначе модель держит RAM
    // до следующего запуска приложения (или вечно).
    // Аргументы: --llm-watchdog <app_pid> <server_pid>.
    let args: Vec<String> = std::env::args().collect();
    if args.len() == 4 && args[1] == "--llm-watchdog" {
        let (Ok(app_pid), Ok(server_pid)) = (args[2].parse(), args[3].parse()) else {
            return; // битые аргументы — тихо выходим
        };
        english_teacher_lib::llm::run_watchdog(app_pid, server_pid);
        return;
    }
    english_teacher_lib::run()
}
