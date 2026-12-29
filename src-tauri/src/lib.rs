mod github;
mod migrate;
mod reminders;
mod srs;
mod storage;

use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_notification::NotificationExt;

const TRAY_ID: &str = "principal";
const REMINDER_EVERY: Duration = Duration::from_secs(30 * 60);

struct AppState {
    data_dir: PathBuf,
    minimize_to_tray: AtomicBool,
    /// Datas (AAAA-MM-DD) do último aviso de cada tipo, para não repetir no mesmo dia.
    notified: Mutex<(Option<String>, Option<String>)>,
}

#[derive(Serialize)]
struct Loaded {
    state: Option<Value>,
    imported: bool,
}

// ---------------------------------------------------------------- comandos

#[tauri::command]
fn load_state(app: AppHandle, st: State<AppState>) -> Loaded {
    if let Some(v) = storage::load(&st.data_dir) {
        apply_settings(&app, &st, &v);
        return Loaded { state: Some(v), imported: false };
    }
    // Primeira execução: tenta trazer os dados da versão anterior (TrilhaTech).
    match migrate::import_old_state() {
        Some(v) => {
            let _ = storage::save(&st.data_dir, &v);
            apply_settings(&app, &st, &v);
            Loaded { state: Some(v), imported: true }
        }
        None => Loaded { state: None, imported: false },
    }
}

#[tauri::command]
fn save_state(app: AppHandle, st: State<AppState>, state: Value) -> Result<(), String> {
    storage::save(&st.data_dir, &state).map_err(|e| format!("Não foi possível salvar: {e}"))?;
    apply_settings(&app, &st, &state);
    Ok(())
}

#[tauri::command]
fn reset_state(st: State<AppState>) -> Result<(), String> {
    storage::remove(&st.data_dir).map_err(|e| e.to_string())
}

#[tauri::command]
fn srs_new_card() -> srs::Card {
    srs::Card::new_on(srs::today())
}

#[tauri::command]
fn srs_rate(card: srs::Card, rating: u8) -> srs::Card {
    srs::next_on(&card, rating, srs::today())
}

#[tauri::command]
fn srs_labels(card: srs::Card) -> Vec<String> {
    (1..=4).map(|r| srs::label(&card, r)).collect()
}

#[tauri::command]
async fn github_user(username: String) -> Result<github::Profile, String> {
    github::fetch(&username).await
}

#[tauri::command]
fn open_link(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Link inválido".into());
    }
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> bool {
    let al = app.autolaunch();
    let _ = if enabled { al.enable() } else { al.disable() };
    al.is_enabled().unwrap_or(false)
}

#[tauri::command]
fn test_notification(app: AppHandle) {
    notify(&app, "Cofre & Nuvem", "As notificações estão funcionando! 🎉");
    check_reminders(&app, true);
}

// ---------------------------------------------------------------- auxiliares

fn apply_settings(app: &AppHandle, st: &AppState, v: &Value) {
    let tray = v.pointer("/settings/minimizeToTray").and_then(Value::as_bool).unwrap_or(true);
    st.minimize_to_tray.store(tray, Ordering::Relaxed);
    if let (Some(t), Some(s)) = (app.tray_by_id(TRAY_ID), reminders::status(v, srs::today())) {
        let tip = match s.due_cards {
            0 => "Cofre & Nuvem — revisões em dia".to_string(),
            1 => "Cofre & Nuvem — 1 flashcard para hoje".to_string(),
            n => format!("Cofre & Nuvem — {n} flashcards para hoje"),
        };
        let _ = t.set_tooltip(Some(tip));
    }
}

fn notify(app: &AppHandle, title: &str, body: &str) {
    let _ = app.notification().builder().title(title).body(body).show();
}

fn check_reminders(app: &AppHandle, force: bool) {
    let st = app.state::<AppState>();
    let Some(state) = storage::load(&st.data_dir) else { return };
    if !reminders::notifications_enabled(&state) {
        return;
    }
    let Some(s) = reminders::status(&state, srs::today()) else { return };
    let today = srs::fmt(srs::today());
    let mut notified = st.notified.lock().unwrap();
    if s.due_cards > 0 && (force || notified.0.as_deref() != Some(&today)) {
        let body = if s.due_cards == 1 {
            "Você tem 1 flashcard disponível para revisão.".to_string()
        } else {
            format!("Você tem {} flashcards disponíveis para revisão.", s.due_cards)
        };
        notify(app, "📚 Flashcards para revisar hoje", &body);
        notified.0 = Some(today.clone());
    }
    if s.idle_days >= 2 && (force || notified.1.as_deref() != Some(&today)) {
        notify(app, "⏰ Que tal voltar aos estudos?",
            &format!("Faz {} dias que você não estuda. Uma lição ou 10 flashcards já marcam o dia!", s.idle_days));
        notified.1 = Some(today);
    }
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "abrir", "Abrir Cofre & Nuvem", true, None::<&str>)?;
    let review = MenuItem::with_id(app, "revisar", "Revisar flashcards", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "sair", "Sair", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &review, &sep, &quit])?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(app.default_window_icon().cloned().expect("ícone do app"))
        .tooltip("Cofre & Nuvem")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "abrir" => show_main(app),
            "revisar" => {
                show_main(app);
                let _ = app.emit("navigate", "flashcards");
            }
            "sair" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

// ---------------------------------------------------------------- início

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .setup(|app| {
            let data_dir = app.path().app_data_dir().expect("pasta de dados do app");
            app.manage(AppState {
                data_dir,
                minimize_to_tray: AtomicBool::new(true),
                notified: Mutex::new((None, None)),
            });

            // A bandeja é opcional: alguns ambientes Linux não têm suporte.
            let has_tray = build_tray(app.handle()).is_ok();
            if !has_tray {
                app.state::<AppState>().minimize_to_tray.store(false, Ordering::Relaxed);
            }

            let hidden = std::env::args().any(|a| a == "--hidden") && has_tray;
            if !hidden {
                show_main(app.handle());
            }

            // Lembretes periódicos, independentes da janela estar aberta.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(8));
                loop {
                    check_reminders(&handle, false);
                    std::thread::sleep(REMINDER_EVERY);
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                if app.state::<AppState>().minimize_to_tray.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    app.exit(0);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            reset_state,
            srs_new_card,
            srs_rate,
            srs_labels,
            github_user,
            open_link,
            get_autostart,
            set_autostart,
            test_notification,
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Cofre & Nuvem");
}
