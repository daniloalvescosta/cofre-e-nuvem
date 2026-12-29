//! Repetição espaçada no estilo Anki (variação do algoritmo SM-2).
//! Notas: 1 = Errei, 2 = Difícil, 3 = Bom, 4 = Fácil.

use chrono::{Duration, Local, NaiveDate};
use serde::{Deserialize, Serialize};

pub const DATE_FMT: &str = "%Y-%m-%d";

pub fn today() -> NaiveDate {
    Local::now().date_naive()
}

pub fn fmt(d: NaiveDate) -> String {
    d.format(DATE_FMT).to_string()
}

pub fn parse(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s, DATE_FMT).ok()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Card {
    pub ease: f64,
    pub interval: i64,
    pub reps: i64,
    pub lapses: i64,
    pub due: String,
    pub added: String,
    #[serde(default)]
    pub last: Option<String>,
}

impl Card {
    pub fn new_on(day: NaiveDate) -> Self {
        Card { ease: 2.5, interval: 0, reps: 0, lapses: 0, due: fmt(day), added: fmt(day), last: None }
    }
}

/// Calcula o próximo estado do cartão a partir da nota dada no dia `day`.
pub fn next_on(card: &Card, rating: u8, day: NaiveDate) -> Card {
    let mut c = card.clone();
    c.last = Some(fmt(day));
    if rating <= 1 {
        c.lapses += 1;
        c.reps = 0;
        c.interval = 0;
        c.ease = (c.ease - 0.2).max(1.3);
        c.due = fmt(day);
        return c;
    }
    let interval = match rating {
        2 => {
            c.ease = (c.ease - 0.15).max(1.3);
            if c.reps == 0 { 1 } else { (c.interval + 1).max((c.interval as f64 * 1.2).round() as i64) }
        }
        3 => match c.reps {
            0 => 1,
            1 => 3,
            _ => (c.interval as f64 * c.ease).round() as i64,
        },
        _ => {
            let v = if c.reps == 0 { 4 } else { (c.interval.max(1) as f64 * c.ease * 1.3).round() as i64 };
            c.ease += 0.15;
            v
        }
    };
    c.interval = interval.clamp(1, 3650);
    c.reps += 1;
    c.due = fmt(day + Duration::days(c.interval));
    c
}

/// Texto exibido em cada botão de nota ("1 dia", "3 dias", "2 mês(es)"...).
pub fn label(card: &Card, rating: u8) -> String {
    if rating <= 1 {
        return "< 10 min".into();
    }
    let d = next_on(card, rating, today()).interval;
    match d {
        1 => "1 dia".into(),
        d if d < 30 => format!("{d} dias"),
        d if d < 365 => format!("{} mês(es)", (d as f64 / 30.0).round() as i64),
        d => format!("{:.1} ano(s)", d as f64 / 365.0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, 18).unwrap()
    }

    #[test]
    fn novo_cartao_bom_vai_para_amanha_depois_3_dias() {
        let c = Card::new_on(day());
        let c1 = next_on(&c, 3, day());
        assert_eq!((c1.interval, c1.due.as_str()), (1, "2026-12-19"));
        let c2 = next_on(&c1, 3, day());
        assert_eq!(c2.interval, 3);
        let c3 = next_on(&c2, 3, day());
        assert_eq!(c3.interval, 8); // 3 * 2.5 = 7.5 -> 8
    }

    #[test]
    fn errei_zera_e_reduz_facilidade() {
        let c = next_on(&next_on(&Card::new_on(day()), 3, day()), 3, day());
        let e = next_on(&c, 1, day());
        assert_eq!((e.reps, e.interval, e.lapses), (0, 0, 1));
        assert!((e.ease - 2.3).abs() < 1e-9);
        assert_eq!(e.due, "2026-12-18");
    }

    #[test]
    fn facil_aumenta_intervalo_e_facilidade() {
        let c = next_on(&Card::new_on(day()), 4, day());
        assert_eq!(c.interval, 4);
        assert!((c.ease - 2.65).abs() < 1e-9);
    }

    #[test]
    fn facilidade_nunca_abaixo_de_1_3() {
        let mut c = Card::new_on(day());
        for _ in 0..20 {
            c = next_on(&c, 1, day());
        }
        assert!((c.ease - 1.3).abs() < 1e-9);
    }
}
