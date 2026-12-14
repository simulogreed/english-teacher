use rusqlite::{types::Value as SqlValue, Connection};
use serde_json::Value;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

pub struct Db(pub Mutex<Option<Connection>>);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    pub rows_affected: u64,
    pub last_insert_id: i64,
}

fn open_db(app: &AppHandle) -> Result<Connection, String> {
    let dir = crate::paths::data_dir_ready(app)?;
    // Каталог может оказаться недоступен для записи (sandbox/TCC, каталог
    // другого пользователя). SQLite в режиме WAL не падает при открытии
    // такого файла — ошибка всплывает позже, на первом INSERT, и выглядит
    // как «сломалась база». Проверяем запись заранее и объясняем причину.
    crate::paths::ensure_writable(&dir)?;
    let path = dir.join("english-teacher.db");
    let conn = Connection::open(&path).map_err(|e| format!("open db {}: {e}", path.display()))?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA foreign_keys=ON;
         PRAGMA busy_timeout=5000;",
    )
    .map_err(|e| format!("pragma: {e}"))?;
    Ok(conn)
}

/// Понятное сообщение об ошибке SQLite.
///
/// Раньше в текст ошибки попадал весь SQL-запрос целиком, и пользователь
/// видел на экране «Failed query: insert into "profiles" … params: local,…» —
/// это не помогало ни понять причину, ни что делать. Теперь наружу
/// отдаётся короткая причина (например «нет доступа на запись»), а полный
/// текст запроса остаётся в логе приложения.
fn db_error(op: &str, sql: &str, err: &rusqlite::Error) -> String {
    let raw = err.to_string();
    let hint = if raw.contains("readonly") || raw.contains("read-only") {
        " — нет доступа на запись (проверьте права на каталог данных приложения)"
    } else if raw.contains("unable to open database file") {
        " — каталог данных недоступен или повреждён"
    } else if raw.contains("no such table") {
        " — в базе нет такой таблицы (возможно, не применены миграции)"
    } else if raw.contains("UNIQUE constraint") || raw.contains("constraint failed") {
        " — нарушение ограничения целостности данных"
    } else {
        ""
    };
    // Первая строка rusqlite-ошибки: «Failed query: …» / «UNIQUE constraint…».
    let head = raw.lines().next().unwrap_or(&raw).trim();
    let head = head
        .strip_prefix("Failed query: ")
        .unwrap_or(head)
        .trim();
    eprintln!("[db] {op} failed: {raw} | sql={sql}");
    format!("{op}: {head}{hint}")
}

fn with_conn<T>(
    state: &State<Db>,
    f: impl FnOnce(&Connection) -> Result<T, String>,
) -> Result<T, String> {
    let guard = state.0.lock().map_err(|e| format!("db lock: {e}"))?;
    let conn = guard.as_ref().ok_or("БД не инициализирована")?;
    f(conn)
}

fn to_sql(v: &Value) -> SqlValue {
    match v {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(*b as i64),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else if let Some(f) = n.as_f64() {
                SqlValue::Real(f)
            } else {
                SqlValue::Text(n.to_string())
            }
        }
        Value::String(s) => SqlValue::Text(s.clone()),
        Value::Array(_) | Value::Object(_) => SqlValue::Text(v.to_string()),
    }
}

fn from_sql(v: SqlValue) -> Value {
    match v {
        SqlValue::Null => Value::Null,
        SqlValue::Integer(i) => Value::from(i),
        SqlValue::Real(f) => Value::from(f),
        SqlValue::Text(t) => Value::String(t),
        SqlValue::Blob(b) => Value::Array(b.iter().map(|x| Value::from(*x)).collect()),
    }
}

/// Инициализация при старте приложения (вызывается из setup).
pub fn init_db(app: &AppHandle) -> Result<(), String> {
    let conn = open_db(app)?;
    *app
        .state::<Db>()
        .0
        .lock()
        .map_err(|e| format!("db lock: {e}"))? = Some(conn);
    Ok(())
}

/// Выполнить SQL без результата (INSERT/UPDATE/DELETE/DDL).
/// `async` — чтобы prepare/execute/сериализация не блокировали UI-поток.
#[tauri::command(async)]
pub fn db_run(
    sql: String,
    params: Vec<Value>,
    state: State<'_, Db>,
) -> Result<RunResult, String> {
    with_conn(&state, |conn| {
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| db_error("prepare", &sql, &e))?;
        let bound: Vec<SqlValue> = params.iter().map(to_sql).collect();
        let affected = stmt
            .execute(rusqlite::params_from_iter(bound))
            .map_err(|e| db_error("execute", &sql, &e))?;
        Ok(RunResult {
            rows_affected: affected as u64,
            last_insert_id: conn.last_insert_rowid(),
        })
    })
}

/// SELECT: возвращает строки как массивы значений (в порядке колонок).
#[tauri::command(async)]
pub fn db_all(
    sql: String,
    params: Vec<Value>,
    state: State<'_, Db>,
) -> Result<Vec<Vec<Value>>, String> {
    with_conn(&state, |conn| {
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| db_error("prepare", &sql, &e))?;
        let bound: Vec<SqlValue> = params.iter().map(to_sql).collect();
        let col_count = stmt.column_count();
        let mut rows = stmt
            .query(rusqlite::params_from_iter(bound))
            .map_err(|e| db_error("query", &sql, &e))?;
        let mut out: Vec<Vec<Value>> = Vec::new();
        while let Some(row) = rows.next().map_err(|e| format!("row: {e}"))? {
            let mut vals = Vec::with_capacity(col_count);
            for i in 0..col_count {
                let v: SqlValue = row.get(i).map_err(|e| format!("get col {i}: {e}"))?;
                vals.push(from_sql(v));
            }
            out.push(vals);
        }
        Ok(out)
    })
}

/// Пакетное выполнение нескольких SQL-выражений в одной транзакции (миграции).
#[tauri::command(async)]
pub fn db_exec_batch(statements: Vec<String>, state: State<'_, Db>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|e| format!("db lock: {e}"))?;
    let conn = guard.as_mut().ok_or("БД не инициализирована")?;
    let tx = conn.transaction().map_err(|e| format!("begin: {e}"))?;
    for stmt in &statements {
        tx.execute_batch(stmt)
            .map_err(|e| format!("batch [{stmt}]: {e}"))?;
    }
    tx.commit().map_err(|e| format!("commit: {e}"))
}

/// Одно параметризованное выражение пакетной транзакции db_run_batch.
#[derive(serde::Deserialize)]
pub struct BatchStatement {
    pub sql: String,
    pub params: Vec<Value>,
}

/// Список параметризованных выражений в одной транзакции: BEGIN … COMMIT,
/// при любой ошибке — откат (drop Transaction), частичных записей не остаётся.
/// В отличие от db_exec_batch здесь есть параметры ({ sql, params }),
/// в отличие от последовательных db_run — нет разрыва между шагами.
fn run_transaction(conn: &mut Connection, statements: &[BatchStatement]) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| format!("begin: {e}"))?;
    for stmt in statements {
        let mut prepared = tx
            .prepare(&stmt.sql)
            .map_err(|e| format!("prepare [{}]: {e}", stmt.sql))?;
        let bound: Vec<SqlValue> = stmt.params.iter().map(to_sql).collect();
        prepared
            .execute(rusqlite::params_from_iter(bound))
            .map_err(|e| format!("execute [{}]: {e}", stmt.sql))?;
    }
    tx.commit().map_err(|e| format!("commit: {e}"))
}

/// Атомарный пакет: список { sql, params } в одной транзакции.
#[tauri::command(async)]
pub fn db_run_batch(
    statements: Vec<BatchStatement>,
    state: State<'_, Db>,
) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|e| format!("db lock: {e}"))?;
    let conn = guard.as_mut().ok_or("БД не инициализирована")?;
    run_transaction(conn, &statements)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stmt(sql: &str, params: Vec<Value>) -> BatchStatement {
        BatchStatement {
            sql: sql.to_string(),
            params,
        }
    }

    fn table_names(conn: &Connection) -> Vec<String> {
        let mut rows = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .expect("prepare sqlite_master");
        let names = rows
            .query_map([], |r| r.get::<_, String>(0))
            .expect("query sqlite_master");
        names.collect::<Result<_, _>>().expect("rows")
    }

    #[test]
    fn run_transaction_commits_every_statement() {
        let mut conn = Connection::open_in_memory().expect("in-memory db");
        run_transaction(
            &mut conn,
            &[
                stmt("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)", vec![]),
                stmt(
                    "INSERT INTO t (name) VALUES (?)",
                    vec![Value::String("значение".to_string())],
                ),
                stmt("INSERT INTO t (name) VALUES (?)", vec![Value::Bool(true)]),
            ],
        )
        .expect("транзакция должна закоммититься");

        let mut stmt = conn
            .prepare("SELECT name FROM t ORDER BY id")
            .expect("prepare");
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .expect("query");
        let names: Vec<String> = rows.collect::<Result<_, _>>().expect("rows");
        assert_eq!(names, vec!["значение".to_string(), "1".to_string()]);
    }

    #[test]
    fn run_transaction_rolls_back_on_failure() {
        let mut conn = Connection::open_in_memory().expect("in-memory db");
        let result = run_transaction(
            &mut conn,
            &[
                stmt("CREATE TABLE t (id INTEGER PRIMARY KEY)", vec![]),
                stmt("INSERT INTO t (id) VALUES (1)", vec![]),
                stmt("INSERT INTO no_such_table VALUES (1)", vec![]),
            ],
        );
        assert!(result.is_err(), "ошибка SQL должна пробрасываться");

        // Откат: ни таблицы, ни строки — частичных записей не остаётся.
        assert!(
            !table_names(&conn).contains(&"t".to_string()),
            "после отката таблица t не должна существовать"
        );
    }

    #[test]
    fn run_transaction_rejects_empty_statement_list_without_side_effects() {
        let mut conn = Connection::open_in_memory().expect("in-memory db");
        run_transaction(&mut conn, &[]).expect("пустая транзакция — no-op");
        assert!(table_names(&conn).is_empty());
    }
}
