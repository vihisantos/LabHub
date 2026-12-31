//! Banco local SQLite do LabHub TV: catálogo, fila, histórico e checkpoint.
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{fs, path::PathBuf};

fn database_path() -> Result<PathBuf, String> {
    let root = dirs::data_dir().ok_or("Não foi possível localizar AppData")?;
    Ok(root.join("LabHub TV").join("library.sqlite3"))
}

fn ensure_schema(connection: &Connection, verify_integrity: bool) -> Result<(), String> {
    connection.execute_batch(
        "CREATE TABLE IF NOT EXISTS media (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL,
            category TEXT NOT NULL, media_type TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0,
            modified_at INTEGER, fingerprint TEXT, updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_media_category ON media(category);
        CREATE TABLE IF NOT EXISTS priority_queue (
            position INTEGER PRIMARY KEY, media_id TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS playback_history (
            media_id TEXT PRIMARY KEY, played_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS app_state (
            key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL
        );"
    ).map_err(|e| format!("Falha ao preparar schema SQLite: {e}"))?;
    if verify_integrity {
        let integrity: String = connection.query_row("PRAGMA quick_check", [], |row| row.get(0))
            .map_err(|e| format!("Falha na verificação de integridade SQLite: {e}"))?;
        if integrity != "ok" {
            return Err(format!("SQLite quick_check retornou: {integrity}"));
        }
    }
    Ok(())
}

fn open_database() -> Result<Connection, String> {
    let path = database_path()?;
    let parent = path.parent().ok_or("Caminho do banco inválido")?;
    fs::create_dir_all(parent).map_err(|e| format!("Falha ao criar pasta do banco: {e}"))?;

    static DATABASE_INITIALIZED: std::sync::OnceLock<()> = std::sync::OnceLock::new();
    let first_open = DATABASE_INITIALIZED.get().is_none();
    let connection = Connection::open(&path).map_err(|e| format!("Falha ao abrir SQLite: {e}"))?;
    if let Err(error) = ensure_schema(&connection, first_open) {
        // O JSON legado continua sendo a cópia de recuperação do checkpoint.
        // Preservamos o arquivo danificado para diagnóstico e reconstruímos o banco.
        drop(connection);
        let quarantine = path.with_extension(format!("sqlite3.corrupt-{}", now_ms()));
        fs::rename(&path, &quarantine)
            .map_err(|e| format!("SQLite inválido ({error}); não foi possível preservar o arquivo: {e}"))?;
        let recovered = Connection::open(&path)
            .map_err(|e| format!("Falha ao recriar SQLite após corrupção: {e}"))?;
        ensure_schema(&recovered, true)?;
        recovered.pragma_update(None, "journal_mode", "WAL").map_err(|e| e.to_string())?;
        recovered.pragma_update(None, "foreign_keys", "ON").map_err(|e| e.to_string())?;
        DATABASE_INITIALIZED.set(()).ok();
        return Ok(recovered);
    }

    connection.pragma_update(None, "journal_mode", "WAL").map_err(|e| e.to_string())?;
    connection.pragma_update(None, "foreign_keys", "ON").map_err(|e| e.to_string())?;
    DATABASE_INITIALIZED.set(()).ok();
    Ok(connection)
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default().as_millis().min(i64::MAX as u128) as i64
}

fn string_field<'a>(value: &'a Value, key: &str, fallback: &'a str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or(fallback)
}

/// Atualiza o catálogo e os dados operacionais numa transação única.
pub fn sync_catalog(snapshot: Value) -> Result<(), String> {
    let connection = open_database()?;
    sync_catalog_on(&connection, snapshot)
}

fn sync_catalog_on(connection: &Connection, snapshot: Value) -> Result<(), String> {
    let transaction = connection.unchecked_transaction().map_err(|e| e.to_string())?;
    let now = now_ms();

    let items = snapshot.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
    for item in &items {
        let id = string_field(item, "id", "");
        if id.is_empty() { continue; }
        transaction.execute(
            "INSERT INTO media(id,name,path,category,media_type,size,modified_at,fingerprint,updated_at)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name,path=excluded.path,
             category=excluded.category,media_type=excluded.media_type,size=excluded.size,
             modified_at=excluded.modified_at,fingerprint=excluded.fingerprint,updated_at=excluded.updated_at",
            params![
                id,
                string_field(item, "name", ""),
                string_field(item, "path", ""),
                string_field(item, "category", "other"),
                string_field(item, "mediaType", "unknown"),
                item.get("size").and_then(Value::as_i64).unwrap_or(0),
                item.get("modifiedAt").and_then(Value::as_i64),
                string_field(item, "fingerprint", ""),
                now
            ],
        ).map_err(|e| format!("Falha ao atualizar catálogo SQLite: {e}"))?;
    }

    if snapshot.get("items").and_then(Value::as_array).is_some() {
        let ids: Vec<&str> = items.iter().filter_map(|v| v.get("id").and_then(Value::as_str)).collect();
        if ids.is_empty() {
            transaction.execute("DELETE FROM media", []).map_err(|e| e.to_string())?;
        } else {
            // Não gerar uma lista gigante de placeholders: bibliotecas maiores
            // podem ultrapassar o limite de variáveis do SQLite.
            transaction.execute_batch(
                "CREATE TEMP TABLE IF NOT EXISTS current_media_ids (id TEXT PRIMARY KEY);
                 DELETE FROM current_media_ids;"
            ).map_err(|e| e.to_string())?;
            for id in &ids {
                transaction.execute(
                    "INSERT OR IGNORE INTO current_media_ids(id) VALUES(?1)",
                    params![*id],
                ).map_err(|e| e.to_string())?;
            }
            transaction.execute(
                "DELETE FROM media WHERE id NOT IN (SELECT id FROM current_media_ids)", []
            ).map_err(|e| e.to_string())?;
        }
    }

    transaction.execute("DELETE FROM priority_queue", []).map_err(|e| e.to_string())?;
    if let Some(queue) = snapshot.get("priorityQueue").and_then(Value::as_array) {
        for (position, id) in queue.iter().filter_map(Value::as_str).enumerate() {
            transaction.execute(
                "INSERT INTO priority_queue(position,media_id) VALUES(?1,?2)",
                params![position as i64, id],
            ).map_err(|e| e.to_string())?;
        }
    }

    if let Some(history) = snapshot.get("history").and_then(Value::as_object) {
        for (id, played_at) in history {
            if let Some(timestamp) = played_at.as_i64() {
                transaction.execute(
                    "INSERT INTO playback_history(media_id,played_at) VALUES(?1,?2)
                     ON CONFLICT(media_id) DO UPDATE SET played_at=excluded.played_at",
                    params![id, timestamp],
                ).map_err(|e| e.to_string())?;
            }
        }
    }

    if let Some(state) = snapshot.get("programmingState") {
        transaction.execute(
            "INSERT INTO app_state(key,value,updated_at) VALUES('programming',?1,?2)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
            params![state.to_string(), now],
        ).map_err(|e| e.to_string())?;
    }
    transaction.execute(
        "INSERT INTO app_state(key,value,updated_at) VALUES('catalog_initialized','true',?1)
         ON CONFLICT(key) DO UPDATE SET value='true',updated_at=excluded.updated_at",
        params![now],
    ).map_err(|e| e.to_string())?;
    transaction.commit().map_err(|e| format!("Falha ao confirmar transação SQLite: {e}"))?;
    Ok(())
}

pub fn save_programming_state(state: Value) -> Result<(), String> {
    let connection = open_database()?;
    let transaction = connection.unchecked_transaction().map_err(|e| e.to_string())?;
    transaction.execute(
        "INSERT INTO app_state(key,value,updated_at) VALUES('programming',?1,?2)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
        params![state.to_string(), now_ms()],
    ).map_err(|e| format!("Falha ao salvar checkpoint SQLite: {e}"))?;

    transaction.execute("DELETE FROM priority_queue", []).map_err(|e| e.to_string())?;
    if let Some(queue) = state.get("priority_queue").and_then(Value::as_array) {
        for (position, id) in queue.iter().filter_map(Value::as_str).enumerate() {
            transaction.execute(
                "INSERT INTO priority_queue(position,media_id) VALUES(?1,?2)",
                params![position as i64, id],
            ).map_err(|e| format!("Falha ao atualizar fila prioritária SQLite: {e}"))?;
        }
    }
    if let Some(history) = state.get("last_video_played_at").and_then(Value::as_object) {
        for (id, played_at) in history {
            if let Some(timestamp) = played_at.as_i64() {
                transaction.execute(
                    "INSERT INTO playback_history(media_id,played_at) VALUES(?1,?2)
                     ON CONFLICT(media_id) DO UPDATE SET played_at=excluded.played_at",
                    params![id, timestamp],
                ).map_err(|e| format!("Falha ao atualizar histórico SQLite: {e}"))?;
            }
        }
    }
    transaction.commit().map_err(|e| format!("Falha ao confirmar checkpoint SQLite: {e}"))?;
    Ok(())
}

pub fn reset_programming_state() -> Result<(), String> {
    let connection = open_database()?;
    connection.execute_batch("DELETE FROM app_state WHERE key='programming'; DELETE FROM priority_queue;")
        .map_err(|e| format!("Falha ao limpar checkpoint SQLite: {e}"))?;
    Ok(())
}

pub fn snapshot() -> Result<Value, String> {
    let connection = open_database()?;
    snapshot_from_connection(&connection)
}

fn snapshot_from_connection(connection: &Connection) -> Result<Value, String> {
    let mut media_statement = connection.prepare(
        "SELECT id,name,path,category,media_type,size,modified_at,fingerprint FROM media ORDER BY category,name"
    ).map_err(|e| e.to_string())?;
    let media = media_statement.query_map([], |row| Ok(json!({
        "id": row.get::<_,String>(0)?, "name": row.get::<_,String>(1)?,
        "path": row.get::<_,String>(2)?, "category": row.get::<_,String>(3)?,
        "mediaType": row.get::<_,String>(4)?, "size": row.get::<_,i64>(5)?,
        "modifiedAt": row.get::<_,Option<i64>>(6)?, "fingerprint": row.get::<_,String>(7)?
    }))).map_err(|e| e.to_string())?.collect::<Result<Vec<_>,_>>().map_err(|e| e.to_string())?;

    let mut queue_statement = connection.prepare("SELECT media_id FROM priority_queue ORDER BY position")
        .map_err(|e| e.to_string())?;
    let queue = queue_statement.query_map([], |row| row.get::<_,String>(0))
        .map_err(|e| e.to_string())?.collect::<Result<Vec<_>,_>>().map_err(|e| e.to_string())?;

    let mut history_statement = connection.prepare("SELECT media_id,played_at FROM playback_history ORDER BY played_at DESC")
        .map_err(|e| e.to_string())?;
    let history_rows = history_statement.query_map([], |row| Ok((row.get::<_,String>(0)?,row.get::<_,i64>(1)?)))
        .map_err(|e| e.to_string())?;
    let mut history = serde_json::Map::new();
    for row in history_rows { let (id, played_at) = row.map_err(|e| e.to_string())?; history.insert(id, json!(played_at)); }

    let state: Option<String> = connection.query_row(
        "SELECT value FROM app_state WHERE key='programming'", [], |row| row.get(0)
    ).optional().map_err(|e| e.to_string())?;
    let catalog_initialized: Option<String> = connection.query_row(
        "SELECT value FROM app_state WHERE key='catalog_initialized'", [], |row| row.get(0)
    ).optional().map_err(|e| e.to_string())?;

    Ok(json!({
        "databasePath": database_path()?.to_string_lossy(),
        "catalogInitialized": catalog_initialized.as_deref() == Some("true"),
        "media": media,
        "priorityQueue": queue,
        "history": history,
        "programmingState": state.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
        "updatedAt": now_ms()
    }))
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_schema_is_created_and_passes_integrity_check() {
        let connection = Connection::open_in_memory().expect("SQLite in-memory");
        ensure_schema(&connection, true).expect("schema should be created and valid");
        let tables: Vec<String> = {
            let mut statement = connection.prepare(
                "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
            ).expect("schema query");
            statement.query_map([], |row| row.get(0))
                .expect("table rows")
                .collect::<Result<Vec<_>, _>>()
                .expect("table names")
        };
        assert!(tables.contains(&"media".to_string()));
        assert!(tables.contains(&"priority_queue".to_string()));
        assert!(tables.contains(&"playback_history".to_string()));
        assert!(tables.contains(&"app_state".to_string()));
    }

    #[test]
    fn catalog_sync_persists_media_queue_history_and_checkpoint() {
        let connection = Connection::open_in_memory().expect("SQLite in-memory");
        ensure_schema(&connection, true).expect("schema should be created");
        let now = now_ms();
        sync_catalog_on(&connection, json!({
            "items": [{
                "id": "media-1", "name": "new.mp4", "path": "C:/TV/new.mp4",
                "category": "academic", "mediaType": "video", "size": 1234,
                "modifiedAt": now, "fingerprint": "fp-1"
            }],
            "priorityQueue": ["media-1"],
            "history": {"old-media": now - 1000},
            "programmingState": {"priority_queue": ["media-1"]}
        })).expect("catalog transaction");

        let snapshot = snapshot_from_connection(&connection).expect("diagnostic snapshot");
        assert_eq!(snapshot["media"][0]["id"], "media-1");
        assert_eq!(snapshot["priorityQueue"][0], "media-1");
        assert_eq!(snapshot["history"]["old-media"], now - 1000);
        assert_eq!(snapshot["programmingState"]["priority_queue"][0], "media-1");
        assert_eq!(snapshot["catalogInitialized"], true);
    }

    #[test]
    fn catalog_sync_handles_more_than_one_thousand_media_rows() {
        let connection = Connection::open_in_memory().expect("SQLite in-memory");
        ensure_schema(&connection, true).expect("schema should be created");
        let items: Vec<Value> = (0..1200).map(|index| json!({
            "id": format!("media-{index}"),
            "name": format!("video-{index}.mp4"),
            "path": format!("C:/TV/video-{index}.mp4"),
            "category": "academic",
            "mediaType": "video",
            "size": 1024,
            "modifiedAt": 1000,
            "fingerprint": format!("fp-{index}")
        })).collect();
        sync_catalog_on(&connection, json!({"items": items})).expect("large catalog sync");
        let snapshot = snapshot_from_connection(&connection).expect("diagnostic snapshot");
        assert_eq!(snapshot["media"].as_array().unwrap().len(), 1200);
    }

    #[test]
    fn empty_catalog_sync_removes_stale_media_without_erasing_history() {
        let connection = Connection::open_in_memory().expect("SQLite in-memory");
        ensure_schema(&connection, true).expect("schema should be created");
        sync_catalog_on(&connection, json!({
            "items": [{"id":"old","name":"old.mp4","path":"old","category":"academic","mediaType":"video","size":1}],
            "history": {"old": 123}
        })).expect("initial sync");
        sync_catalog_on(&connection, json!({
            "items": [], "priorityQueue": [], "history": {}
        })).expect("empty sync");
        let snapshot = snapshot_from_connection(&connection).expect("diagnostic snapshot");
        assert!(snapshot["media"].as_array().unwrap().is_empty());
        assert_eq!(snapshot["history"]["old"], 123);
    }
}
