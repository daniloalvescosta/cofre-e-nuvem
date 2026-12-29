//! Lembretes em segundo plano: roda mesmo com a janela fechada (app na bandeja).

use crate::srs::{fmt, parse};
use chrono::NaiveDate;
use serde_json::Value;

#[derive(Debug, PartialEq)]
pub struct Status {
    pub due_cards: usize,
    pub idle_days: i64,
}

fn has_activity(day: &Value) -> bool {
    ["lessons", "reviews", "quizzes", "reads"].iter().any(|k| day.get(*k).and_then(Value::as_i64).unwrap_or(0) > 0)
}

/// Calcula quantos flashcards vencem hoje e há quantos dias a pessoa não estuda.
pub fn status(state: &Value, today: NaiveDate) -> Option<Status> {
    let active = state.get("activeTrack")?.as_str()?;
    let track = state.get("tracks")?.get(active)?;
    let t = fmt(today);

    let due_cards = state.get("cards").and_then(Value::as_object)
        .map(|cards| cards.values().filter(|c| c.get("due").and_then(Value::as_str).map(|d| d <= t.as_str()).unwrap_or(false)).count())
        .unwrap_or(0);

    let last = state.get("studyDays").and_then(Value::as_object)
        .and_then(|days| days.iter().filter(|(_, v)| has_activity(v)).map(|(k, _)| k.clone()).max());
    let reference = last.or_else(|| track.get("startDate").and_then(Value::as_str).map(String::from))?;
    let idle_days = (today - parse(&reference)?).num_days();

    Some(Status { due_cards, idle_days })
}

pub fn notifications_enabled(state: &Value) -> bool {
    state.pointer("/settings/notifications").and_then(Value::as_bool).unwrap_or(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn conta_cartoes_e_dias_parado() {
        let s = json!({
            "activeTrack": "devops",
            "tracks": {"devops": {"startDate": "2026-12-01"}},
            "cards": {"a": {"due": "2026-12-18"}, "b": {"due": "2026-12-10"}, "c": {"due": "2026-12-25"}},
            "studyDays": {"2026-12-14": {"reviews": 3}, "2026-12-16": {"lessons": 0}}
        });
        let today = NaiveDate::from_ymd_opt(2026, 12, 18).unwrap();
        assert_eq!(status(&s, today), Some(Status { due_cards: 2, idle_days: 4 }));
    }

    #[test]
    fn sem_estudo_usa_data_de_inicio() {
        let s = json!({"activeTrack": "cyber", "tracks": {"cyber": {"startDate": "2026-12-15"}}, "cards": {}, "studyDays": {}});
        let today = NaiveDate::from_ymd_opt(2026, 12, 18).unwrap();
        assert_eq!(status(&s, today).unwrap().idle_days, 3);
    }

    #[test]
    fn sem_trilha_nao_notifica() {
        assert!(status(&json!({"profile": null}), NaiveDate::from_ymd_opt(2026, 1, 1).unwrap()).is_none());
    }
}
