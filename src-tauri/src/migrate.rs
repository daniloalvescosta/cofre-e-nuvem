//! Importa os dados da versão anterior (TrilhaTech, feita em Electron).
//! O Electron guardava o estado no localStorage do Chromium (LevelDB). Os registros
//! recentes ficam nos arquivos `.log` sem compressão; procuramos a última gravação
//! da chave e decodificamos o valor (prefixo 0x01 = Latin-1, 0x00 = UTF-16LE).

use serde_json::Value;
use std::fs;
use std::path::PathBuf;

const OLD_KEY: &[u8] = b"trilhatech-state-v1";

fn old_leveldb_dir() -> Option<PathBuf> {
    // Linux: ~/.config ; Windows: %APPDATA% ; macOS: ~/Library/Application Support
    Some(dirs::config_dir()?.join("TrilhaTech").join("Local Storage").join("leveldb"))
}

fn read_varint(buf: &[u8]) -> Option<(usize, usize)> {
    let mut result = 0usize;
    for (i, b) in buf.iter().take(5).enumerate() {
        result |= ((b & 0x7f) as usize) << (7 * i);
        if b & 0x80 == 0 {
            return Some((result, i + 1));
        }
    }
    None
}

/// Extrai o último valor gravado da chave a partir do conteúdo bruto de um arquivo `.log`.
pub fn extract_from_log(data: &[u8]) -> Option<Value> {
    let mut best = None;
    let mut start = 0;
    while let Some(pos) = find(&data[start..], OLD_KEY) {
        let after = start + pos + OLD_KEY.len();
        if let Some((len, n)) = read_varint(&data[after..]) {
            let begin = after + n;
            if len > 1 && begin + len <= data.len() {
                let raw = &data[begin..begin + len];
                let text = match raw[0] {
                    1 => Some(raw[1..].iter().map(|&b| b as char).collect::<String>()),
                    0 => {
                        let u16s: Vec<u16> = raw[1..].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
                        String::from_utf16(&u16s).ok()
                    }
                    _ => None,
                };
                if let Some(v) = text.and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
                    if v.get("profile").is_some() {
                        best = Some(v);
                    }
                }
            }
        }
        start = after;
    }
    best
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

pub fn import_old_state() -> Option<Value> {
    let dir = old_leveldb_dir()?;
    let mut logs: Vec<_> = fs::read_dir(dir).ok()?.filter_map(|e| e.ok()).map(|e| e.path())
        .filter(|p| p.extension().map(|x| x == "log").unwrap_or(false)).collect();
    logs.sort(); // arquivos mais novos têm número maior
    logs.iter().rev().find_map(|p| fs::read(p).ok().and_then(|d| extract_from_log(&d)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(json: &str, latin1: bool) -> Vec<u8> {
        let mut v = b"\x00\x00_file://\x00\x01".to_vec();
        v.extend_from_slice(OLD_KEY);
        let body: Vec<u8> = if latin1 {
            let mut b = vec![1u8];
            b.extend(json.chars().map(|c| c as u8));
            b
        } else {
            let mut b = vec![0u8];
            b.extend(json.encode_utf16().flat_map(|u| u.to_le_bytes()));
            b
        };
        let mut len = body.len();
        loop {
            let byte = (len & 0x7f) as u8;
            len >>= 7;
            if len == 0 { v.push(byte); break; }
            v.push(byte | 0x80);
        }
        v.extend(body);
        v
    }

    #[test]
    fn le_ultimo_valor_latin1_com_acento() {
        let mut data = record(r#"{"profile":{"name":"Antigo"}}"#, true);
        data.extend(record(r#"{"profile":{"name":"João"},"tracks":{}}"#, true));
        let v = extract_from_log(&data).unwrap();
        assert_eq!(v["profile"]["name"], "João");
    }

    #[test]
    fn le_valor_utf16() {
        let data = record(r#"{"profile":{"name":"Zoë 🚀"}}"#, false);
        assert_eq!(extract_from_log(&data).unwrap()["profile"]["name"], "Zoë 🚀");
    }

    #[test]
    fn ignora_lixo() {
        assert!(extract_from_log(b"nada aqui trilhatech-state-v1\xff\xff").is_none());
    }
}
