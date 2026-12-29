//! Persistência dos dados do usuário em um arquivo JSON na pasta de dados do app.

use serde_json::Value;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

pub const STATE_FILE: &str = "estado.json";

pub fn state_path(data_dir: &Path) -> PathBuf {
    data_dir.join(STATE_FILE)
}

pub fn load(data_dir: &Path) -> Option<Value> {
    let raw = fs::read_to_string(state_path(data_dir)).ok()?;
    serde_json::from_str(&raw).ok()
}

/// Grava de forma atômica (arquivo temporário + rename) para nunca deixar o JSON corrompido.
pub fn save(data_dir: &Path, value: &Value) -> std::io::Result<()> {
    fs::create_dir_all(data_dir)?;
    let tmp = data_dir.join(format!("{STATE_FILE}.tmp"));
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(serde_json::to_string_pretty(value)?.as_bytes())?;
        f.sync_all()?;
    }
    fs::rename(tmp, state_path(data_dir))
}

pub fn remove(data_dir: &Path) -> std::io::Result<()> {
    let p = state_path(data_dir);
    if p.exists() {
        fs::remove_file(p)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn salva_e_carrega() {
        let dir = std::env::temp_dir().join(format!("cofre-test-{}", std::process::id()));
        let v = serde_json::json!({"profile": {"name": "Ana"}, "cards": {}});
        save(&dir, &v).unwrap();
        assert_eq!(load(&dir).unwrap(), v);
        remove(&dir).unwrap();
        assert!(load(&dir).is_none());
        let _ = fs::remove_dir_all(dir);
    }
}
