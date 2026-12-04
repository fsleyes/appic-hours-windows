//! Fixtures shared by the self-tests and the `selftest seed` command (same data as the Mac app's SelfTest).
#![allow(dead_code)]

use tracker_core::aapi::{Line, Summary};
use tracker_core::model::{ClientInput, EntryInput};
use tracker_core::vocab::HourCategory;
use tracker_core::{schema, Repo};

pub struct World {
    pub repo: Repo,
    pub d_site: i64, pub m_site: i64, pub sup: i64,
    pub a: i64, pub b: i64, pub old: i64, pub m: i64, pub never: i64,
    pub grp: i64, pub fam: i64, pub wisc: i64, pub scid: i64,
}

pub fn client(code: &str, site: i64, age: &str, race: Option<&str>, gender: Option<&str>) -> ClientInput {
    ClientInput { race: race.map(String::from), gender: gender.map(String::from), ..ClientInput::new(code, site, age) }
}

pub fn make_world() -> World {
    let repo = Repo::new(schema::open(":memory:").unwrap());
    let d = repo.add_site("Dept Clinic", "Department Clinic", "Doctoral", Some("2026-06-01"), None, None).unwrap();
    let mm = repo.add_site("Old MA Site", "Community Mental Health Center", "Terminal Masters", None, None, None).unwrap();
    let sup = repo.add_supervisor("Dr. Example", "Licensed Psychologist", Some(d)).unwrap();
    let mut ca = client("AA", d, "18-64 years old", Some("European Origin/White"), Some("Female"));
    ca.orientation = Some("Heterosexual".into());
    ca.disabilities = vec!["Serious Mental Illness".into(), "Learning/Cognitive Disability".into()];
    let a = repo.add_client(&ca).unwrap();
    let b = repo.add_client(&client("BB", d, "13-17 years old", Some("Latino-a/Hispanic"), Some("Male"))).unwrap();
    let old = repo.add_client(&client("CC", d, "65+ years old", None, Some("Female"))).unwrap();
    let m = repo.add_client(&client("MM", mm, "6-12 years old", None, Some("Male"))).unwrap();
    let never = repo.add_client(&client("ZZ", d, "18-64 years old", None, Some("Male"))).unwrap();
    let grp = repo.add_group("DBT Group", "Group Therapy", Some(d), Some("18+ years old"), None).unwrap();
    let fam = repo.add_group("Fam 1", "Family Therapy", Some(d), None, None).unwrap();
    let wisc = repo.add_instrument("WISC-V").unwrap();
    let scid = repo.add_instrument("SCID-5").unwrap();
    World { repo, d_site: d, m_site: mm, sup, a, b, old, m, never, grp, fam, wisc, scid }
}

#[derive(Default, Clone)]
pub struct Opt { pub client: Option<i64>, pub group: Option<i64>, pub sup: Option<i64>, pub purpose: Option<&'static str>,
                 pub inst: Vec<i64>, pub modality: Option<&'static str>, pub specify: Option<&'static str> }

pub fn e(date: &str, site: i64, cat: HourCategory, act: &str, min: i64, o: Opt) -> EntryInput {
    let mut x = EntryInput::new(date, Some(site), cat, act, min);
    x.client_id = o.client; x.group_id = o.group; x.supervisor_id = o.sup;
    x.purpose = o.purpose.map(String::from); x.instrument_ids = o.inst;
    if let Some(m) = o.modality { x.modality = m.into(); }
    x.specify = o.specify.map(String::from);
    x
}
pub fn c(id: i64) -> Opt { Opt { client: Some(id), ..Default::default() } }
pub fn g(id: i64) -> Opt { Opt { group: Some(id), ..Default::default() } }
pub fn s(id: i64) -> Opt { Opt { sup: Some(id), ..Default::default() } }
pub fn none() -> Opt { Opt::default() }

pub use HourCategory::{Assessment as A, Intervention as I, Supervision as S, Support as P};

pub fn logged() -> World {
    let w = make_world();
    let (r, d) = (&w.repo, w.d_site);
    for day in ["2026-09-01", "2026-09-08", "2026-09-15"] { r.add_entry(&e(day, d, I, "Individual Therapy", 60, c(w.a))).unwrap(); }
    r.add_entry(&e("2026-09-02", d, I, "Individual Therapy", 45, Opt { modality: Some("Telehealth (video)"), ..c(w.b) })).unwrap();
    r.add_entry(&e("2026-09-03", d, I, "Career Counseling", 60, c(w.old))).unwrap();
    for day in ["2026-09-04", "2026-09-11"] { r.add_entry(&e(day, d, I, "Group Counseling", 90, g(w.grp))).unwrap(); }
    r.add_entry(&e("2026-09-05", d, I, "Family Therapy", 60, g(w.fam))).unwrap();
    r.add_entry(&e("2026-09-06", w.m_site, I, "Individual Therapy", 60, c(w.m))).unwrap();
    r.add_entry(&e("2026-09-07", d, A, "Psychodiagnostic", 120, Opt { purpose: Some("Clinical"), inst: vec![w.wisc], ..c(w.b) })).unwrap();
    r.add_entry(&e("2026-09-14", d, A, "Psychodiagnostic", 60, Opt { purpose: Some("Clinical"), inst: vec![w.wisc, w.scid], ..c(w.b) })).unwrap();
    r.add_entry(&e("2026-09-08", d, A, "Psychodiagnostic", 60, Opt { purpose: Some("Research"), inst: vec![w.scid], ..c(w.a) })).unwrap();
    r.add_report(Some(w.b), "2026-09-20", "Integrated Report", "Clinical", None, &[w.wisc, w.scid]).unwrap();
    r.add_entry(&e("2026-09-09", d, S, "Individual Supervision", 60, s(w.sup))).unwrap();
    r.add_entry(&e("2026-09-09", d, P, "Clinical Writing/Progress Notes", 30, none())).unwrap();
    r.add_entry(&e("2026-11-01", d, P, "Chart Review", 30, none())).unwrap();
    w
}

pub fn line<'a>(s: &'a Summary, section: &str, label: &str) -> &'a Line {
    s.sections.iter().chain(std::iter::once(&s.demographics)).filter(|sec| sec.title.starts_with(section))
        .find_map(|sec| sec.lines.iter().find(|l| l.label == label))
        .unwrap_or_else(|| panic!("no line {section} / {label}"))
}

pub fn hours(l: &Line, col: &str) -> Option<f64> { l.cells.get(col).and_then(|c| c.hours) }
pub fn count(l: &Line, col: &str) -> Option<i64> { l.cells.get(col).and_then(|c| c.count) }
