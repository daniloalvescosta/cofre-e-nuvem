//! Consulta o perfil público de um usuário no GitHub (sem login).

use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub struct Profile {
    pub login: String,
    pub name: Option<String>,
    pub avatar_url: String,
    pub html_url: String,
    pub public_repos: u32,
    pub bio: Option<String>,
}

pub fn valid_username(u: &str) -> bool {
    !u.is_empty()
        && u.len() <= 39
        && u.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        && !u.starts_with('-')
}

pub async fn fetch(username: &str) -> Result<Profile, String> {
    let username = username.trim().trim_start_matches('@');
    if !valid_username(username) {
        return Err("Nome de usuário do GitHub inválido.".into());
    }
    let res = reqwest::Client::new()
        .get(format!("https://api.github.com/users/{username}"))
        .header("User-Agent", "cofre-e-nuvem-desktop")
        .header("Accept", "application/vnd.github+json")
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "Sem conexão com o GitHub. Verifique sua internet.".to_string())?;
    match res.status().as_u16() {
        200 => res.json::<Profile>().await.map_err(|_| "Resposta inesperada do GitHub.".into()),
        404 => Err("Usuário não encontrado no GitHub.".into()),
        403 | 429 => Err("Limite de consultas do GitHub atingido. Tente em alguns minutos.".into()),
        s => Err(format!("Erro ao consultar o GitHub ({s}).")),
    }
}

#[cfg(test)]
mod tests {
    use super::valid_username;

    #[test]
    fn valida_nomes() {
        assert!(valid_username("octocat"));
        assert!(valid_username("dev-ops-1"));
        assert!(!valid_username(""));
        assert!(!valid_username("-abc"));
        assert!(!valid_username("a/b"));
        assert!(!valid_username(&"a".repeat(40)));
    }
}
