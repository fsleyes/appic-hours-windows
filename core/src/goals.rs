//! Hour goals for the APPIC application deadline, and projections toward them.

use crate::aapi;
use crate::day;
use crate::error::{Error, Result};
use crate::repo::{EntryFilter, Repo};
use crate::vocab::HourCategory;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Metric { Intervention, Assessment, Direct, Supervision, Support, Total }

impl Metric {
    pub const ALL: [Metric; 6] = [Metric::Intervention, Metric::Assessment, Metric::Direct, Metric::Supervision, Metric::Support, Metric::Total];
    pub fn raw(self) -> &'static str {
        match self {
            Metric::Intervention => "intervention", Metric::Assessment => "assessment", Metric::Direct => "direct",
            Metric::Supervision => "supervision", Metric::Support => "support", Metric::Total => "total",
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Metric::Intervention => "Intervention", Metric::Assessment => "Assessment", Metric::Direct => "Direct contact",
            Metric::Supervision => "Supervision", Metric::Support => "Support", Metric::Total => "Total",
        }
    }
    pub fn from_raw(s: &str) -> Option<Metric> { Metric::ALL.into_iter().find(|m| m.raw() == s) }
    pub fn categories(self) -> Vec<HourCategory> {
        match self {
            Metric::Intervention => vec![HourCategory::Intervention],
            Metric::Assessment => vec![HourCategory::Assessment],
            Metric::Direct => vec![HourCategory::Intervention, HourCategory::Assessment],
            Metric::Supervision => vec![HourCategory::Supervision],
            Metric::Support => vec![HourCategory::Support],
            Metric::Total => HourCategory::ALL.to_vec(),
        }
    }
    fn meta_key(self) -> String { format!("goal_{}", self.raw()) }
}

// MARK: settings (stored in the meta table)

pub fn deadline(repo: &Repo, today: &str) -> String {
    if let Some(v) = repo.meta("appic_deadline") { if day::is_valid(&v) { return v; } }
    // Default: Nov 1 of this year, or next year once it has passed.
    let y = day::year(today);
    let this_year = format!("{y:04}-11-01");
    if today <= this_year.as_str() { this_year } else { format!("{:04}-11-01", y + 1) }
}

pub fn set_deadline(repo: &Repo, iso: &str) -> Result<()> { repo.set_meta("appic_deadline", Some(iso)) }

pub fn goal(repo: &Repo, m: Metric) -> Option<f64> {
    repo.meta(&m.meta_key()).and_then(|v| v.parse::<f64>().ok()).filter(|v| *v > 0.0)
}

pub fn set_goal(repo: &Repo, m: Metric, hours: Option<f64>) -> Result<()> {
    if hours.is_some_and(|h| h < 0.0) { return Err(Error::Validation("A goal can't be negative.".into())); }
    let v = hours.filter(|h| *h > 0.0).map(aapi::fmt);
    repo.set_meta(&m.meta_key(), v.as_deref())
}

pub fn pace_weeks(repo: &Repo) -> i64 {
    repo.meta("goal_pace_weeks").and_then(|v| v.parse::<i64>().ok()).map(|w| w.max(1)).unwrap_or(8)
}

pub fn set_pace_weeks(repo: &Repo, weeks: i64) -> Result<()> {
    repo.set_meta("goal_pace_weeks", Some(&weeks.max(1).to_string()))
}

// MARK: projection

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PointKind { Actual, Projected, Needed }

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Point { pub kind: PointKind, pub date: String, pub hours: f64 }

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Projection {
    pub metric: Metric,
    pub label: String,
    pub goal: f64,
    pub deadline: String,
    pub as_of: String,
    pub current: f64,
    pub remaining: f64,
    pub weeks_left: f64,
    pub needed_per_week: Option<f64>,
    pub pace_per_week: f64,
    pub pace_weeks: i64,
    pub projected: f64,
    pub planned_before_deadline: f64,
    pub projected_hit_date: Option<String>,
    pub points: Vec<Point>,
    pub is_met: bool,
    pub on_track: bool,
    pub shortfall: f64,
    pub progress: f64,
}

pub fn projection(repo: &Repo, metric: Metric, goal: f64, deadline: &str, as_of: &str, pace_weeks: i64) -> Result<Projection> {
    let cats = metric.categories();
    let counted: Vec<_> = repo.entries(&EntryFilter::until(as_of))?.into_iter()
        .filter(|e| !e.planned && cats.contains(&e.category)).map(|e| aapi::credited_entry(&e)).collect();
    let current = aapi::round2(counted.iter().map(|e| e.minutes).sum::<i64>() as f64 / 60.0);

    // Pace: average per week over the last `pace_weeks` (or since the first session if sooner).
    let first = counted.iter().map(|e| e.date.clone()).min().unwrap_or_else(|| as_of.to_string());
    let window_start = std::cmp::max(first.clone(), day::add(as_of, -7 * pace_weeks + 1));
    let window_weeks = ((day::between(&window_start, as_of) + 1) as f64 / 7.0).max(1.0);
    let recent: i64 = counted.iter().filter(|e| e.date >= window_start).map(|e| e.minutes).sum();
    let pace = recent as f64 / 60.0 / window_weeks;

    let weeks_left = (day::between(as_of, deadline) as f64 / 7.0).max(0.0);
    let remaining = (goal - current).max(0.0);
    let projected = current + pace * weeks_left;
    let needed = if remaining > 0.0 && weeks_left > 0.0 { Some(remaining / weeks_left) } else { None };
    let hit_date = if remaining == 0.0 { None }
        else if pace > 0.0 { Some(day::add(as_of, (remaining / pace * 7.0).ceil() as i64)) } else { None };

    let planned: i64 = repo.entries(&EntryFilter::range(&day::add(as_of, 1), deadline))?.into_iter()
        .filter(|e| e.planned && cats.contains(&e.category)).map(|e| e.minutes).sum();

    // Chart: cumulative actual (weekly), projection at current pace, and the needed path.
    let mut pts = vec![];
    let chart_start = std::cmp::max(first, day::add(as_of, -7 * 52));
    let before: i64 = counted.iter().filter(|e| e.date < chart_start).map(|e| e.minutes).sum();
    let mut cum = before as f64 / 60.0;
    let mut ws = day::add(&chart_start, -day::weekday(&chart_start));
    while ws.as_str() <= as_of {
        let we = std::cmp::min(day::add(&ws, 6), as_of.to_string());
        cum += counted.iter().filter(|e| e.date >= ws && e.date <= we && e.date >= chart_start).map(|e| e.minutes).sum::<i64>() as f64 / 60.0;
        pts.push(Point { kind: PointKind::Actual, date: we, hours: aapi::round2(cum) });
        ws = day::add(&ws, 7);
    }
    if weeks_left > 0.0 {
        let mut d = as_of.to_string();
        while d.as_str() < deadline {
            let w = day::between(as_of, &d) as f64 / 7.0;
            pts.push(Point { kind: PointKind::Projected, date: d.clone(), hours: aapi::round2(current + pace * w) });
            d = day::add(&d, 7);
        }
        pts.push(Point { kind: PointKind::Projected, date: deadline.into(), hours: aapi::round2(projected) });
        if remaining > 0.0 {
            pts.push(Point { kind: PointKind::Needed, date: as_of.into(), hours: current });
            pts.push(Point { kind: PointKind::Needed, date: deadline.into(), hours: goal });
        }
    }

    let projected_r = aapi::round2(projected);
    let is_met = current >= goal;
    Ok(Projection {
        metric, label: metric.label().into(), goal, deadline: deadline.into(), as_of: as_of.into(), current,
        remaining: aapi::round2(remaining), weeks_left: (weeks_left * 10.0).round() / 10.0,
        needed_per_week: needed.map(aapi::round2), pace_per_week: aapi::round2(pace), pace_weeks,
        projected: projected_r, planned_before_deadline: aapi::round2(planned as f64 / 60.0),
        projected_hit_date: hit_date, points: pts,
        is_met, on_track: is_met || projected_r >= goal, shortfall: (goal - projected_r).max(0.0),
        progress: if goal > 0.0 { (current / goal).min(1.0) } else { 0.0 },
    })
}

/// Projections for every metric that has a goal set.
pub fn all(repo: &Repo, as_of: &str) -> Result<Vec<Projection>> {
    let dl = deadline(repo, as_of);
    let pw = pace_weeks(repo);
    let mut out = vec![];
    for m in Metric::ALL {
        if let Some(g) = goal(repo, m) { out.push(projection(repo, m, g, &dl, as_of, pw)?); }
    }
    Ok(out)
}
