//! A semester runs from its start date to the day before the next semester starts, so every
//! date belongs to exactly one. Its supervisor is the one set by hand, or else whoever you had
//! the most supervision with.

use crate::day;
use crate::error::{check, Error, Result};
use crate::model::{col_int, col_str, Entry};
use crate::repo::{iso_or_nil, Repo};
use crate::vocab::HourCategory;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Semester {
    pub id: i64,
    pub name: String,
    pub start: String,
    pub end: Option<String>,                 // None = the latest semester, open-ended
    pub supervisor_id: Option<i64>,          // chosen by hand
    pub auto_supervisor_id: Option<i64>,     // most supervision sessions in the date range
    pub supervisor_name: Option<String>,     // effective supervisor's name
    pub minutes: i64,
    pub sessions: i64,
    pub by_category: BTreeMap<String, i64>,
    pub range_text: String,
}

impl Semester {
    pub fn effective_supervisor_id(&self) -> Option<i64> { self.supervisor_id.or(self.auto_supervisor_id) }
    pub fn direct_minutes(&self) -> i64 {
        self.by_category.get("intervention").copied().unwrap_or(0) + self.by_category.get("assessment").copied().unwrap_or(0)
    }
    pub fn minutes_in(&self, c: HourCategory) -> i64 { self.by_category.get(c.raw()).copied().unwrap_or(0) }
    pub fn contains(&self, date: &str) -> bool { date >= self.start.as_str() && self.end.as_deref().is_none_or(|e| date <= e) }
    fn compute_range_text(&self) -> String {
        format!("{} – {}", day::medium(&self.start), self.end.as_deref().map(day::medium).unwrap_or_else(|| "onward".into()))
    }
}

/// Assigns sessions to semesters. By date — except a supervision session with the previous or
/// next semester's supervisor goes to that semester (handoffs often overlap by a week or two).
pub struct SemesterIndex { pub semesters: Vec<Semester> }

impl SemesterIndex {
    pub fn new(mut semesters: Vec<Semester>) -> Self {
        semesters.sort_by(|a, b| a.start.cmp(&b.start));
        SemesterIndex { semesters }
    }

    pub fn index(&self, date: &str) -> Option<usize> { self.semesters.iter().rposition(|s| s.start.as_str() <= date) }

    pub fn semester_index(&self, date: &str, category: HourCategory, supervisor_id: Option<i64>) -> Option<usize> {
        let Some(i) = self.index(date) else {
            // before the first semester: only a supervision session with its supervisor moves in
            if category == HourCategory::Supervision {
                if let (Some(s), Some(f)) = (supervisor_id, self.semesters.first()) {
                    if f.effective_supervisor_id() == Some(s) { return Some(0); }
                }
            }
            return None;
        };
        let (true, Some(s)) = (category == HourCategory::Supervision, supervisor_id) else { return Some(i) };
        let own = self.semesters[i].effective_supervisor_id();
        if own.is_none() || own == Some(s) { return Some(i); }
        if i > 0 && self.semesters[i - 1].effective_supervisor_id() == Some(s) { return Some(i - 1); }
        if i + 1 < self.semesters.len() && self.semesters[i + 1].effective_supervisor_id() == Some(s) { return Some(i + 1); }
        Some(i)
    }

    pub fn semester_for(&self, e: &Entry) -> Option<&Semester> {
        self.semester_index(&e.date, e.category, e.supervisor_id).map(|i| &self.semesters[i])
    }
}

/// `as_of` limits the counts to sessions on or before that date (the export's cutoff).
pub fn semesters(repo: &Repo, as_of: Option<&str>) -> Result<Vec<Semester>> {
    let mut list: Vec<Semester> = repo.query("SELECT id, name, start_date, supervisor_id FROM semester ORDER BY start_date", &[], |r| Semester {
        id: col_int(r, "id").unwrap_or(0), name: col_str(r, "name").unwrap_or_default(),
        start: col_str(r, "start_date").unwrap_or_default(), end: None, supervisor_id: col_int(r, "supervisor_id"),
        auto_supervisor_id: None, supervisor_name: None, minutes: 0, sessions: 0, by_category: BTreeMap::new(), range_text: String::new(),
    })?;
    for i in 0..list.len().saturating_sub(1) { list[i].end = Some(day::add(&list[i + 1].start, -1)); }
    for s in list.iter_mut() {
        let end = s.end.clone().unwrap_or_else(|| "9999-12-31".into());
        s.auto_supervisor_id = repo.one("
            SELECT supervisor_id AS s FROM entry WHERE planned=0 AND category='supervision'
            AND supervisor_id IS NOT NULL AND date >= ? AND date <= ?
            GROUP BY supervisor_id ORDER BY COUNT(*) DESC, MAX(date) DESC LIMIT 1", &[&s.start, &end], |r| col_int(r, "s"))?.flatten();
    }
    let names: HashMap<i64, String> = repo.query("SELECT id, name FROM supervisor", &[],
        |r| (col_int(r, "id").unwrap_or(0), col_str(r, "name").unwrap_or_default()))?.into_iter().collect();
    for s in list.iter_mut() {
        s.supervisor_name = s.effective_supervisor_id().and_then(|id| names.get(&id).cloned());
        s.range_text = s.compute_range_text();
    }

    let mut index = SemesterIndex::new(list);
    let cutoff = as_of.unwrap_or("9999-12-31");
    let rows = repo.query("SELECT date, category, supervisor_id, minutes FROM entry WHERE planned=0 AND date <= ?", &[&cutoff],
        |r| (col_str(r, "date").unwrap_or_default(), col_str(r, "category").unwrap_or_default(), col_int(r, "supervisor_id"), col_int(r, "minutes").unwrap_or(0)))?;
    for (date, cat, sup, m) in rows {
        let cat = HourCategory::from_raw(&cat).unwrap_or(HourCategory::Intervention);
        let Some(i) = index.semester_index(&date, cat, sup) else { continue };
        let s = &mut index.semesters[i];
        s.minutes += m;
        s.sessions += 1;
        *s.by_category.entry(cat.raw().to_string()).or_insert(0) += m;
    }
    Ok(index.semesters)
}

fn valid_semester(repo: &Repo, name: &str, start: &str, excluding: Option<i64>) -> Result<(String, String)> {
    let n = name.trim().to_string();
    check(!n.is_empty(), "Give the semester a name, like “Fall 2027”.")?;
    let Some(s) = iso_or_nil(Some(start))? else { return Err(Error::Validation("Pick a start date.".into())) };
    let clash = repo.one("SELECT name FROM semester WHERE start_date=? AND id IS NOT ?", &[&s, &excluding], |r| col_str(r, "name"))?;
    if let Some(c) = clash {
        return Err(Error::Validation(format!("{} already starts on {}.", c.unwrap_or_else(|| "Another semester".into()), day::medium(&s))));
    }
    Ok((n, s))
}

pub fn add_semester(repo: &Repo, name: &str, start: &str, supervisor_id: Option<i64>) -> Result<i64> {
    let (n, s) = valid_semester(repo, name, start, None)?;
    repo.run("INSERT INTO semester(name, start_date, supervisor_id) VALUES(?,?,?)", &[&n, &s, &supervisor_id])
}

pub fn update_semester(repo: &Repo, id: i64, name: &str, start: &str, supervisor_id: Option<i64>) -> Result<()> {
    let (n, s) = valid_semester(repo, name, start, Some(id))?;
    repo.run("UPDATE semester SET name=?, start_date=?, supervisor_id=? WHERE id=?", &[&n, &s, &supervisor_id, &id])?;
    Ok(())
}

pub fn delete_semester(repo: &Repo, id: i64) -> Result<()> { repo.run("DELETE FROM semester WHERE id=?", &[&id])?; Ok(()) }

/// Add many semesters at once (e.g. a preset), skipping any whose start date is already used.
pub fn add_semesters(repo: &Repo, list: &[(String, String)]) -> Result<i64> {
    repo.tx(|| {
        let mut n = 0;
        for (name, start) in list {
            if !repo.exists("SELECT 1 FROM semester WHERE start_date=?", &[start])? {
                add_semester(repo, name, start, None)?;
                n += 1;
            }
        }
        Ok(n)
    })
}

/// A guess for "Add Semester": the term after the latest one, or — with none yet — the term
/// you're in now.
pub fn suggested_next_semester(repo: &Repo, today: &str) -> (String, String) {
    let last = semesters(repo, None).ok().and_then(|l| l.last().cloned());
    let Some(last) = last else {
        let y = day::year(today);
        let candidates = [typical_term("Fall", y - 1), typical_term("Spring", y), typical_term("Summer", y), typical_term("Fall", y)];
        return candidates.iter().rev().find(|c| c.1.as_str() <= today).cloned().unwrap_or_else(|| candidates[0].clone());
    };
    let parts: Vec<&str> = last.name.split(' ').filter(|p| !p.is_empty()).collect();
    let year = parts.last().and_then(|p| p.parse::<i32>().ok()).unwrap_or_else(|| day::year(&last.start));
    match parts.first().map(|p| p.to_lowercase()).as_deref() {
        Some("fall") => typical_term("Spring", year + 1),
        Some("spring") => typical_term("Summer", year),
        _ => typical_term("Fall", year),
    }
}

pub fn typical_term(season: &str, year: i32) -> (String, String) {
    let (month, d) = match season { "Spring" => (1, 10), "Summer" => (5, 13), _ => (8, 22) };
    let mut s = day::iso_ymd(year, month, d).unwrap_or_else(|| format!("{year}-01-01"));
    if season != "Summer" { s = day::add(&s, (7 - day::weekday(&s)) % 7); }
    (format!("{season} {year}"), s)
}

/// Ready-made semester calendars, offered in Setup when you have no semesters yet.
pub struct Preset { pub id: &'static str, pub title: &'static str, pub semesters: &'static [(&'static str, &'static str)] }

pub const PRESETS: [Preset; 1] = [Preset {
    id: "temple",
    title: "Temple University, Fall 2024 – Summer 2027",
    // First day of full-term classes (summer = Summer I), from Temple's registrar academic calendars.
    semesters: &[("Fall 2024", "2024-08-26"), ("Spring 2025", "2025-01-13"), ("Summer 2025", "2025-05-15"),
                 ("Fall 2025", "2025-08-25"), ("Spring 2026", "2026-01-12"), ("Summer 2026", "2026-05-13"),
                 ("Fall 2026", "2026-08-24"), ("Spring 2027", "2027-01-11"), ("Summer 2027", "2027-05-12")],
}];
