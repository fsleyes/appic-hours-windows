//! Calendar dates are stored as ISO "YYYY-MM-DD" strings, in the computer's local time zone.

use chrono::{Datelike, Local, NaiveDate};

pub fn parse(iso: &str) -> Option<NaiveDate> {
    let head: String = iso.chars().take(10).collect();
    let parts: Vec<i64> = head.split('-').filter_map(|p| p.parse().ok()).collect();
    if parts.len() != 3 { return None; }
    NaiveDate::from_ymd_opt(i32::try_from(parts[0]).ok()?, u32::try_from(parts[1]).ok()?, u32::try_from(parts[2]).ok()?)
}

pub fn iso(d: NaiveDate) -> String { format!("{:04}-{:02}-{:02}", d.year(), d.month(), d.day()) }

pub fn iso_ymd(year: i32, month: u32, day: u32) -> Option<String> {
    NaiveDate::from_ymd_opt(year, month, day).map(iso)
}

pub fn is_valid(s: &str) -> bool { parse(s).is_some() }

pub fn today() -> String { iso(Local::now().date_naive()) }

pub fn add(s: &str, days: i64) -> String {
    match parse(s).and_then(|d| d.checked_add_signed(chrono::Duration::days(days))) {
        Some(d) => iso(d),
        None => s.to_string(),
    }
}

/// Monday = 0 … Sunday = 6
pub fn weekday(s: &str) -> i64 {
    parse(s).map(|d| d.weekday().num_days_from_monday() as i64).unwrap_or(0)
}

/// Whole days from `a` to `b` (b - a).
pub fn between(a: &str, b: &str) -> i64 {
    match (parse(a), parse(b)) {
        (Some(x), Some(y)) => (y - x).num_days(),
        _ => 0,
    }
}

pub fn year(s: &str) -> i32 { s.get(0..4).and_then(|y| y.parse().ok()).unwrap_or(2000) }
pub fn month(s: &str) -> u32 { s.get(5..7).and_then(|m| m.parse().ok()).unwrap_or(1) }
pub fn day_of_month(s: &str) -> u32 { parse(s).map(|d| d.day()).unwrap_or(1) }

/// Excel serial day number (1900 date system).
pub fn excel_serial(s: &str) -> f64 { between("1899-12-30", s) as f64 }

pub fn from_excel_serial(n: f64) -> String { add("1899-12-30", n.trunc() as i64) }

/// "Thu Nov 06"
pub fn short(s: &str) -> String {
    match parse(s) { Some(d) => d.format("%a %b %d").to_string(), None => s.to_string() }
}

/// "Nov 6, 2026"
pub fn medium(s: &str) -> String {
    match parse(s) { Some(d) => format!("{} {}, {}", d.format("%b"), d.day(), d.year()), None => s.to_string() }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn basics() {
        assert_eq!(weekday("2026-11-09"), 0);
        assert_eq!(weekday("2026-11-08"), 6);
        assert_eq!(add("2026-12-31", 1), "2027-01-01");
        assert_eq!(between("2026-09-30", "2026-11-01"), 32);
        assert_eq!(short("2026-11-06"), "Fri Nov 06");
        assert_eq!(medium("2026-11-06"), "Nov 6, 2026");
        assert!(!is_valid("2026-02-30") && is_valid("2026-2-3"));
        assert_eq!(excel_serial("2026-09-01"), 46266.0);
        assert_eq!(from_excel_serial(46266.0), "2026-09-01");
    }
}
