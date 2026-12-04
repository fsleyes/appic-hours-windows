//! A look back at one recap week: Saturday through Friday, opening once Friday 11:59 PM has passed.

use crate::day;
use crate::error::Result;
use crate::model::{col_int, col_str};
use crate::repo::Repo;
use crate::vocab::HourCategory;
use rusqlite::ToSql;
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct InstrumentCount { pub name: String, pub count: i64 }

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekRecap {
    pub start: String,                       // Saturday
    pub end: String,                         // Friday
    pub minutes: i64,
    pub sessions: i64,
    pub by_category: BTreeMap<String, i64>,
    pub by_day: BTreeMap<String, i64>,       // date → minutes, every day of the week present
    pub people: i64,
    pub new_people: Vec<String>,
    pub instruments: Vec<InstrumentCount>,
    pub average_minutes: Option<i64>,
    pub total_before: i64, pub total_after: i64,
    pub direct_before: i64, pub direct_after: i64,
    pub days: Vec<String>,
    pub total_milestones: Vec<i64>,
    pub direct_milestones: Vec<i64>,
}

impl WeekRecap {
    pub fn is_empty(&self) -> bool { self.sessions == 0 }
}

/// Every multiple of `step_hours` crossed during the week, for `before`→`after` minutes.
pub fn milestones(before: i64, after: i64, step_hours: i64) -> Vec<i64> {
    let step = step_hours * 60;
    if after <= before || step <= 0 { return vec![]; }
    let mut out = vec![];
    let mut m = (before / step + 1) * step;
    while m <= after { out.push(m / 60); m += step; }
    out
}

/// The Friday of the most recent recap week that has fully ended (strictly before `today`).
pub fn last_completed_friday(today: &str) -> String {
    let back = (day::weekday(today) - 4 + 7) % 7;      // Friday = 4
    day::add(today, if back == 0 { -7 } else { -back })
}

pub fn week_recap(repo: &Repo, friday: &str) -> Result<WeekRecap> {
    let start = day::add(friday, -6);
    let rows = repo.query("SELECT date, category, minutes, client_id, group_id FROM entry
        WHERE planned=0 AND date BETWEEN ? AND ?", &[&start, &friday],
        |r| (col_str(r, "date"), col_str(r, "category"), col_int(r, "minutes").unwrap_or(0), col_int(r, "client_id"), col_int(r, "group_id")))?;
    let mut by_cat = BTreeMap::new();
    let mut by_day = BTreeMap::new();
    let mut people = HashSet::new();
    let mut minutes = 0;
    for d in 0..7 { by_day.insert(day::add(&start, d), 0); }
    for (date, cat, m, c, g) in &rows {
        minutes += m;
        if let Some(c) = cat.as_deref().and_then(HourCategory::from_raw) { *by_cat.entry(c.raw().to_string()).or_insert(0) += m; }
        if let Some(d) = date { *by_day.entry(d.clone()).or_insert(0) += m; }
        if let Some(c) = c { people.insert(format!("c{c}")); }
        if let Some(g) = g { people.insert(format!("g{g}")); }
    }
    let new_people: Vec<String> = repo.query("
        SELECT name FROM (
          SELECT c.code AS name, MIN(e.date) AS first FROM entry e JOIN client c ON c.id=e.client_id
          WHERE e.planned=0 GROUP BY c.id
          UNION ALL
          SELECT g.name, MIN(e.date) FROM entry e JOIN client_group g ON g.id=e.group_id
          WHERE e.planned=0 GROUP BY g.id)
        WHERE first BETWEEN ? AND ? ORDER BY first, name", &[&start, &friday], |r| col_str(r, "name"))?
        .into_iter().flatten().collect();
    let instruments = repo.query("
        SELECT i.name AS name, COUNT(*) AS n FROM entry e
        JOIN entry_instrument ei ON ei.entry_id=e.id JOIN instrument i ON i.id=ei.instrument_id
        WHERE e.planned=0 AND e.date BETWEEN ? AND ? GROUP BY i.id ORDER BY n DESC, i.name", &[&start, &friday],
        |r| InstrumentCount { name: col_str(r, "name").unwrap_or_default(), count: col_int(r, "n").unwrap_or(0) })?;

    let sum = |where_sql: &str, args: &[&dyn ToSql]| -> Result<i64> {
        Ok(repo.one(&format!("SELECT COALESCE(SUM(minutes),0) AS m FROM entry WHERE planned=0 AND {where_sql}"), args,
            |r| col_int(r, "m").unwrap_or(0))?.unwrap_or(0))
    };
    let direct = "category IN ('intervention','assessment')";
    let total_before = sum("date < ?", &[&start])?;
    let total_after = sum("date <= ?", &[&friday])?;
    let direct_before = sum(&format!("date < ? AND {direct}"), &[&start])?;
    let direct_after = sum(&format!("date <= ? AND {direct}"), &[&friday])?;

    // Average over the (up to) 8 weeks before this one, counting only weeks after logging began.
    let mut average = None;
    if let Some(first) = repo.one("SELECT MIN(date) AS d FROM entry WHERE planned=0", &[], |r| col_str(r, "d"))?.flatten() {
        if first < start {
            let weeks = ((day::between(&first, &start) + 6) / 7).clamp(1, 8);
            average = Some(sum("date >= ? AND date < ?", &[&day::add(&start, -7 * weeks), &start])? / weeks);
        }
    }
    Ok(WeekRecap {
        days: (0..7).map(|d| day::add(&start, d)).collect(),
        total_milestones: milestones(total_before, total_after, 50),
        direct_milestones: milestones(direct_before, direct_after, 50),
        start, end: friday.into(), minutes, sessions: rows.len() as i64, by_category: by_cat, by_day,
        people: people.len() as i64, new_people, instruments, average_minutes: average,
        total_before, total_after, direct_before, direct_after,
    })
}

/// Friday of the earliest recap week holding a logged session (for paging back), if any.
pub fn first_recap_friday(repo: &Repo) -> Option<String> {
    let first = repo.one("SELECT MIN(date) AS d FROM entry WHERE planned=0", &[], |r| col_str(r, "d")).ok()??.clone()?;
    Some(day::add(&first, (4 - day::weekday(&first) + 7) % 7))
}
