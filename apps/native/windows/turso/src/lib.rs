use serde_json::{json, Value as Json};
use std::{
    env,
    ffi::{c_char, CStr, CString},
    fs,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::Mutex,
};
use turso::{Builder, Connection, Value};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
static CONNECTION: Mutex<Option<Connection>> = Mutex::new(None);
static ANKI_CONNECTION: Mutex<Option<Connection>> = Mutex::new(None);

fn bind(v: &Json) -> Result<Value> {
    Ok(match v {
        Json::Null => Value::Null,
        Json::String(s) => Value::Text(s.clone()),
        Json::Number(n) => match n.as_i64() {
            Some(i) => Value::Integer(i),
            None => Value::Real(n.as_f64().ok_or("invalid number")?),
        },
        _ if v["integer"].is_string() => Value::Integer(v["integer"].as_str().unwrap().parse()?),
        _ => Value::Blob(serde_json::from_value(v["blob"].clone())?),
    })
}

fn encode(v: Value) -> Json {
    match v {
        Value::Null => Json::Null,
        Value::Integer(i) if i.unsigned_abs() >= 1 << 53 => json!({"integer":i.to_string()}),
        Value::Integer(i) => json!(i),
        Value::Real(f) => json!(f),
        Value::Text(s) => json!(s),
        Value::Blob(b) => json!({"blob":b}),
    }
}

fn ensure_directory(dir: &Path) -> Result<()> {
    fs::create_dir_all(dir)?;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    if dir.symlink_metadata()?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err("invalid storage directory".into());
    }
    Ok(())
}

fn files(root: &Path, delete: Option<&[Json]>) -> Result<Json> {
    let mut entries = vec![];
    // Match keys against actual directory entries. Never join JS-supplied paths.
    for (folder, prefix) in [("sources", ""), ("covers", "thumb:")] {
        let dir = root.join(folder);
        ensure_directory(&dir)?;
        for item in fs::read_dir(dir)? {
            let item = item?;
            if !item.file_type()?.is_file() {
                continue;
            }
            let key = format!("{prefix}{}", item.file_name().to_string_lossy());
            if let Some(keys) = delete {
                if keys.iter().any(|k| k == &key) {
                    fs::remove_file(item.path())?;
                }
            } else {
                entries.push(json!({"key":key,"size":item.metadata()?.len()}));
            }
        }
    }
    Ok(json!(entries))
}

async fn run_sql(db: &Connection, kind: &str, req: &Json) -> Result<Json> {
    let sql = req["sql"].as_str().ok_or("missing SQL")?;
    let params = req["params"]
        .as_array()
        .ok_or("missing parameters")?
        .iter()
        .map(bind)
        .collect::<Result<Vec<_>>>()?;
    match kind {
        "exec" => {
            db.execute_batch(sql).await?;
            Ok(Json::Null)
        }
        "run" => {
            let changes = db.execute(sql, params).await?;
            Ok(json!({"changes":changes,"lastInsertRowid":encode(Value::Integer(db.last_insert_rowid()))}))
        }
        "all" => {
            let mut rows = db.query(sql, params).await?;
            let names = rows.column_names();
            let mut result = vec![];
            while let Some(row) = rows.next().await? {
                let mut obj = json!({});
                for (i, name) in names.iter().enumerate() {
                    obj[name] = encode(row.get_value(i)?);
                }
                result.push(obj);
            }
            Ok(Json::Array(result))
        }
        _ => Err("invalid operation".into()),
    }
}

fn valid_temp_id(id: &str) -> bool {
    !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

async fn dispatch(req: Json) -> Result<Json> {
    let mut root = PathBuf::from(env::var_os("LOCALAPPDATA").ok_or("LOCALAPPDATA")?).join("Zhiyu");
    let smoke = env::var("ZHIYU_STORAGE_SMOKE")
        .ok()
        .filter(|s| s.len() == 32 && s.bytes().all(|c| c.is_ascii_hexdigit()));
    if let Some(id) = &smoke {
        root = root.join("smoke").join(id);
    }
    ensure_directory(&root)?;
    let op = req["op"].as_str().ok_or("missing operation")?;
    if let Some(anki_op) = op.strip_prefix("anki_") {
        let mut slot = ANKI_CONNECTION.lock().map_err(|_| "anki connection failed")?;
        return match anki_op {
            "open" => {
                let temp_id = req["tempId"].as_str().ok_or("missing tempId")?;
                if !valid_temp_id(temp_id) {
                    return Err("invalid tempId".into());
                }
                let temp_dir = root.join("temp");
                ensure_directory(&temp_dir)?;
                *slot = None;
                let db = Builder::new_local(temp_dir.join(temp_id).to_str().ok_or("invalid path")?)
                    .build()
                    .await?;
                *slot = Some(db.connect()?);
                Ok(Json::Null)
            }
            "close" => {
                *slot = None;
                Ok(Json::Null)
            }
            _ => {
                let db = slot.as_ref().ok_or("anki database closed")?;
                run_sql(db, anki_op, &req).await
            }
        };
    }
    let mut slot = CONNECTION.lock().map_err(|_| "connection failed")?;
    match op {
        "smoke" => return Ok(json!(smoke.is_some())),
        "open" => {
            let name = match req["test"].as_u64() {
                Some(id) if smoke.is_some() => format!("contract-{}-{id}.db", std::process::id()),
                Some(_) => return Err("test disabled".into()),
                None => "zhiyu.db".into(),
            };
            let db = Builder::new_local(root.join(name).to_str().ok_or("invalid path")?)
                .build()
                .await?;
            *slot = Some(db.connect()?);
            return Ok(Json::Null);
        }
        "close" => {
            *slot = None;
            return Ok(Json::Null);
        }
        "files" => return files(&root, None),
        "delete" => return files(&root, Some(req["keys"].as_array().ok_or("missing keys")?)),
        "size" => {
            let mut size = 0;
            for name in ["zhiyu.db", "zhiyu.db-wal", "zhiyu.db-shm"] {
                let path = root.join(name);
                if path.try_exists()? {
                    size += path.metadata()?.len();
                }
            }
            return Ok(json!(size));
        }
        _ => {}
    }
    let db = slot.as_ref().ok_or("database closed")?;
    run_sql(db, op, &req).await
}

fn request(input: &CStr) -> Result<Json> {
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    rt.block_on(dispatch(serde_json::from_slice(input.to_bytes())?))
}

// The module supplies a NUL-terminated UTF-8 request and releases the response once.
#[no_mangle]
pub unsafe extern "C" fn zhiyu_request(input: *const c_char) -> *mut c_char {
    let response = match std::panic::catch_unwind(|| request(CStr::from_ptr(input))) {
        Ok(Ok(value)) => json!({"value":value}),
        Ok(Err(e)) => json!({"error":e.to_string()}),
        Err(_) => json!({"error":"Turso engine failure"}),
    };
    CString::new(response.to_string()).unwrap().into_raw()
}

#[no_mangle]
pub unsafe extern "C" fn zhiyu_free(response: *mut c_char) {
    drop(CString::from_raw(response));
}
