# Cofre & Nuvem

App de desktop para estudar **DevOps** e **Cibersegurança**: plano de estudos guiado, artigos,
questionários com perguntas de entrevista, flashcards com repetição espaçada (estilo Anki),
calendário de estudos e lembretes.

Feito com [Tauri 2](https://tauri.app): a parte nativa em **Rust** e a interface em HTML/CSS/JS.

## Estrutura
```
ui/                    interface (HTML/CSS/JS) e conteúdo das trilhas (content-*.js)
src-tauri/src/
  lib.rs               comandos, bandeja do sistema, janela, início automático
  srs.rs               algoritmo de repetição espaçada (SM-2)
  reminders.rs         lembretes em segundo plano (flashcards do dia, dias sem estudar)
  storage.rs           gravação atômica dos dados (estado.json)
  github.rs            consulta ao perfil público do GitHub
  migrate.rs           importa os dados da versão anterior (TrilhaTech/Electron)
.github/workflows/     gera instaladores de Linux, Windows e macOS no GitHub Actions
```

## Desenvolvimento (Linux)
```bash
sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev
npm install
npm run dev                         # abre o app com recarga automática
cd src-tauri && cargo test          # testes do Rust
```

## Gerar instaladores
- **Linux (nesta máquina):** `npm run build` → `src-tauri/target/release/bundle/` (`.deb`, `.rpm`, `.AppImage`)
- **Windows e macOS:** pelo GitHub Actions. Suba o projeto para o GitHub e crie uma tag:
  ```bash
  git tag v1.0.0 && git push origin v1.0.0
  ```
  O workflow `Release` cria um rascunho de Release com `.exe` (Windows), `.dmg` (macOS universal) e os pacotes Linux.

Os instaladores não são assinados digitalmente: no Windows, clique em "Mais informações → Executar mesmo assim";
no macOS, clique com o botão direito no app → "Abrir" na primeira execução.

## Onde ficam os dados
`estado.json` na pasta de dados do app:
- Linux: `~/.local/share/dev.cofrenuvem.desktop/`
- Windows: `%APPDATA%\dev.cofrenuvem.desktop\`
- macOS: `~/Library/Application Support/dev.cofrenuvem.desktop/`
