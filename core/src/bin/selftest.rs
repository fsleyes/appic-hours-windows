//! Developer tool (mirrors the Mac app's SelfTest commands):
//!   selftest seed DB              fill a database with fictional demo data
//!   selftest seed-rich DB         edge cases: demographics, reports, specify notes, odd characters
//!   selftest export DB OUT [ASOF] export a database to Excel
//!   selftest semesters DB         print semesters for a database
//!   selftest xlsxdiff A B         compare two .xlsx files part by part
//! The tests themselves are `cargo test`.

use std::process::exit;
use tracker_core::model::{ClientInput, EntryInput};
use tracker_core::vocab::{self, HourCategory};
use tracker_core::{aapi, day, export, schema, semester, zip, Repo};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let r = match args.get(1).map(String::as_str) {
        Some("seed") if args.len() >= 3 => seed(&args[2]),
        Some("seed-rich") if args.len() >= 3 => seed_rich(&args[2]),
        Some("export") if args.len() >= 4 => {
            let repo = Repo::open(&args[2]).unwrap();
            let as_of = args.get(4).cloned().unwrap_or_else(day::today);
            export::workbook(&repo, std::path::Path::new(&args[3]), &as_of).map(|_| println!("exported {}", args[3]))
        }
        Some("semesters") if args.len() >= 3 => {
            let repo = Repo::open(&args[2]).unwrap();
            for s in semester::semesters(&repo, None).unwrap() {
                println!("{:<12} {} – {}  {:<16} {} sessions, {} h", s.name, s.start, s.end.as_deref().unwrap_or("onward   "),
                         s.supervisor_name.as_deref().unwrap_or("—"), s.sessions, aapi::fmt(s.minutes as f64 / 60.0));
            }
            Ok(())
        }
        Some("xlsxdiff") if args.len() >= 4 => exit(xlsxdiff(&args[2], &args[3])),
        _ => { eprintln!("usage: selftest seed DB | export DB OUT [ASOF] | semesters DB | xlsxdiff A B"); exit(2) }
    };
    if let Err(e) = r { eprintln!("error: {e}"); exit(1); }
}

fn xlsxdiff(a: &str, b: &str) -> i32 {
    let (ba, bb) = (std::fs::read(a).unwrap(), std::fs::read(b).unwrap());
    if ba == bb { println!("identical ({} bytes)", ba.len()); return 0; }
    let (za, zb) = (zip::read(&ba).unwrap(), zip::read(&bb).unwrap());
    let mut names: Vec<&String> = za.keys().chain(zb.keys()).collect();
    names.sort();
    names.dedup();
    let mut diffs = 0;
    for n in names {
        match (za.get(n), zb.get(n)) {
            (Some(x), Some(y)) if x == y => {}
            (Some(x), Some(y)) => {
                diffs += 1;
                let (sx, sy) = (String::from_utf8_lossy(x), String::from_utf8_lossy(y));
                let i = sx.bytes().zip(sy.bytes()).position(|(p, q)| p != q).unwrap_or(sx.len().min(sy.len()));
                let lo = i.saturating_sub(120);
                println!("✗ {n} differs at byte {i}:\n  A: …{}…\n  B: …{}…", &sx[lo..(i + 120).min(sx.len())], &sy[lo..(i + 120).min(sy.len())]);
            }
            (x, _) => { diffs += 1; println!("✗ {n} only in {}", if x.is_some() { "A" } else { "B" }); }
        }
    }
    if diffs == 0 { println!("same contents (zip framing differs)"); 0 } else { 1 }
}

#[derive(Default)]
struct O { client: Option<i64>, group: Option<i64>, sup: Option<i64>, purpose: Option<&'static str>, inst: Vec<i64>, modality: Option<&'static str> }

fn e(date: &str, site: i64, cat: HourCategory, act: &str, min: i64, o: O) -> EntryInput {
    let mut x = EntryInput::new(date, Some(site), cat, act, min);
    x.client_id = o.client; x.group_id = o.group; x.supervisor_id = o.sup;
    x.purpose = o.purpose.map(String::from); x.instrument_ids = o.inst;
    if let Some(m) = o.modality { x.modality = m.into(); }
    x
}

/// The same fictional demo data as the Mac app's `SelfTest seed`.
fn seed(path: &str) -> tracker_core::Result<()> {
    use HourCategory::*;
    let r = Repo::open(path)?;
    let today = day::today();
    let d = r.add_site("University Training Clinic", "Department Clinic", "Doctoral", Some(&day::add(&today, -150)), None, None)?;
    let cmhc = r.add_site("Riverside CMHC", "Community Mental Health Center", "Doctoral", Some(&day::add(&today, -60)), None, None)?;
    let sup = r.add_supervisor("Dr. Rivera", vocab::SUPERVISOR_TYPES[0], Some(d))?;
    let sup2 = r.add_supervisor("Dr. Okafor", vocab::SUPERVISOR_TYPES[0], Some(cmhc))?;
    let specs: [(&str, i64, &str, Option<&str>, Option<&str>); 7] = [
        ("AB", d, "18-64 years old", Some("Female"), Some("European Origin/White")),
        ("CJ", d, "18-64 years old", Some("Male"), Some("African American/Black/African Origin")),
        ("DK", d, "13-17 years old", Some("Female"), Some("Latino-a/Hispanic")),
        ("EM", cmhc, "18-64 years old", Some("Other"), Some("Biracial/Multiracial")),
        ("FT", cmhc, "65+ years old", Some("Male"), Some("Asian American/Asian Origin/Pacific Islander")),
        ("GR", d, "6-12 years old", Some("Male"), None),
        ("HS", cmhc, "18-64 years old", Some("Female"), Some("European Origin/White")),
    ];
    let mut ids = vec![];
    for (code, site, age, g, race) in specs {
        ids.push(r.add_client(&ClientInput { race: race.map(String::from), gender: g.map(String::from), ..ClientInput::new(code, site, age) })?);
    }
    let grp = r.add_group("DBT Skills Group", "Group Therapy", Some(d), Some("18+ years old"), None)?;
    let wisc = r.add_instrument("WISC-V")?;
    let wais = r.add_instrument("WAIS-IV")?;
    r.add_instrument("PAI")?;
    r.add_instrument("SCID-5")?;
    for w in 0..14i64 {
        let monday = day::add(&today, -day::weekday(&today) - 7 * w);
        for (i, cid) in ids.iter().enumerate() {
            let i = i as i64;
            if (w + i) % 5 == 0 || (i == 4 && w < 3) { continue; }
            let date = day::add(&monday, i % 5);
            if date > today { continue; }
            r.add_entry(&e(&date, if i == 3 || i == 4 || i == 6 { cmhc } else { d }, Intervention, "Individual Therapy",
                           if i == 2 { 45 } else { 50 }, O { client: Some(*cid), modality: Some(if i == 6 { "Telehealth (video)" } else { "In person" }), ..Default::default() }))?;
        }
        let sd = day::add(&monday, 1);
        if sd <= today {
            r.add_entry(&e(&sd, d, Supervision, "Individual Supervision", 60, O { sup: Some(sup), ..Default::default() }))?;
            r.add_entry(&e(&sd, d, Support, "Clinical Writing/Progress Notes", 120, O::default()))?;
            if w % 2 == 0 { r.add_entry(&e(&day::add(&sd, 1), cmhc, Supervision, "Group Supervision", 90, O { sup: Some(sup2), ..Default::default() }))?; }
        }
    }
    // the DBT group's 13 weekly sessions, batch-added in one go
    let this_thursday = day::add(&today, 3 - day::weekday(&today));
    let last_thursday = if this_thursday <= today { this_thursday } else { day::add(&this_thursday, -7) };
    r.add_entries_bulk(&(0..13).map(|k| e(&day::add(&last_thursday, -7 * k), d, Intervention, "Group Counseling", 90, O { group: Some(grp), ..Default::default() })).collect::<Vec<_>>())?;
    let assess = |o: i64, min: i64, who: i64, kind: &str, inst: i64| e(&day::add(&today, o), d, Assessment, kind, min,
        O { client: Some(who), purpose: Some("Clinical"), inst: vec![inst], ..Default::default() });
    r.add_entry(&assess(-40, 180, ids[5], "Psychodiagnostic", wisc))?;
    r.add_entry(&assess(-33, 120, ids[5], "Psychodiagnostic", wisc))?;
    r.add_entry(&assess(-20, 150, ids[1], "Neuropsychological", wais))?;
    r.add_report(Some(ids[5]), &day::add(&today, -25), "Integrated Report", "Clinical", None, &[wisc])?;
    r.add_slot(day::weekday(&today), Some(d), "Individual Therapy", 50, Intervention, vocab::DEFAULT_MODALITY, Some(ids[0]), None, None, None, Some(&day::add(&today, -15)), None)?;
    r.add_slot((day::weekday(&today) + 6) % 7, Some(d), "Group Counseling", 90, Intervention, vocab::DEFAULT_MODALITY, None, Some(grp), None, None, Some(&day::add(&today, -10)), None)?;
    r.close_client(ids[4], Some(&day::add(&today, -21)), Some("Goals met"))?;
    // planned: 3 future sessions for AB, and one planned session whose date has now passed
    r.add_entries_bulk(&[7, 14, 21].map(|k| e(&day::add(&today, k), d, Intervention, "Individual Therapy", 50, O { client: Some(ids[0]), ..Default::default() })))?;
    let due = r.add_entry(&e(&day::add(&today, 5), cmhc, Intervention, "Intake Interview/Structured Interview", 90, O { client: Some(ids[3]), ..Default::default() }))?;
    r.run("UPDATE entry SET date=? WHERE id=?", &[&day::add(&today, -2), &due])?;
    let y = day::year(&today);
    let terms: Vec<(String, String)> = [y - 1, y].iter().flat_map(|yr| ["Spring", "Summer", "Fall"].map(|s| semester::typical_term(s, *yr))).collect();
    semester::add_semesters(&r, &terms)?;
    let _ = schema::user_version(&r.conn)?;
    println!("seeded {path}");
    Ok(())
}

/// Every sheet and section non-empty, with characters that need escaping.
fn seed_rich(path: &str) -> tracker_core::Result<()> {
    use HourCategory::*;
    let r = Repo::open(path)?;
    let d = r.add_site("Dept & \"Clinic\" <1>", "Department Clinic", "Doctoral", Some("2026-06-01"), None, Some("notes"))?;
    let m = r.add_site("Old MA Site", "Community Mental Health Center", "Terminal Masters", Some("2024-09-01"), Some("2025-05-01"), None)?;
    let sup = r.add_supervisor("Dr. Ñoño", vocab::SUPERVISOR_TYPES[0], Some(d))?;
    let sup2 = r.add_supervisor("Pat Allied", vocab::SUPERVISOR_TYPES[1], None)?;
    let mut a = ClientInput::new("AA", d, "18-64 years old");
    a.race = Some(vocab::RACES[4].into()); a.gender = Some("Female".into()); a.orientation = Some("Bisexual".into());
    a.disabilities = vec![vocab::DISABILITIES[5].into(), vocab::DISABILITIES[3].into()];
    a.notes = Some("line1\nline2\ttab".into()); a.opened_on = Some("2026-06-03".into());
    let a = r.add_client(&a)?;
    let b = r.add_client(&ClientInput { gender: Some("Male".into()), race: Some(vocab::RACES[2].into()), ..ClientInput::new("BB", d, "13-17 years old") })?;
    let u = r.add_client(&ClientInput::new("UU", d, "Unknown age"))?;
    let mm = r.add_client(&ClientInput { gender: Some("Male".into()), ..ClientInput::new("MM", m, "6-12 years old") })?;
    let late = r.add_client(&ClientInput { opened_on: Some("2026-10-20".into()), ..ClientInput::new("LATE", d, "65+ years old") })?;
    let grp = r.add_group("DBT Group", "Group Therapy", Some(d), Some("18+ years old"), None)?;
    let fam = r.add_group("Fam 1", "Family Therapy", Some(d), None, None)?;
    let cpl = r.add_group("Couple ☺", "Couples Therapy", Some(d), None, None)?;
    let wisc = r.add_instrument("WISC-V")?;
    let scid = r.add_instrument("SCID-5")?;
    let o = |c: Option<i64>, g: Option<i64>| O { client: c, group: g, ..Default::default() };
    for (i, dt) in ["2026-09-01", "2026-09-08", "2026-09-15", "2026-10-06"].iter().enumerate() {
        r.add_entry(&e(dt, d, Intervention, "Individual Therapy", 50 + i as i64, O { modality: Some(vocab::MODALITIES[i % 3]), ..o(Some(a), None) }))?;
    }
    r.add_entry(&e("2026-09-02", d, Intervention, "Career Counseling", 61, o(Some(b), None)))?;
    r.add_entry(&e("2026-09-03", d, Intervention, "Group Counseling", 90, o(None, Some(grp))))?;
    r.add_entry(&e("2026-09-04", d, Intervention, "Family Therapy", 75, o(None, Some(fam))))?;
    r.add_entry(&e("2026-09-05", d, Intervention, "Couples Therapy", 50, o(None, Some(cpl))))?;
    r.add_entry(&e("2025-02-01", m, Intervention, "Individual Therapy", 45, o(Some(mm), None)))?;
    let mut sp = e("2026-09-06", d, Intervention, "Other Interventions (specify)", 30, o(Some(a), None));
    sp.specify = Some("Crisis walk-in <urgent> & \"follow-up\"".into());
    r.add_entry(&sp)?;
    let mut sp2 = e("2026-09-07", d, Intervention, "School Counseling - Other (specify)", 40, o(Some(u), None));
    sp2.specify = Some("Classroom obs".into()); sp2.note = Some("note é".into());
    r.add_entry(&sp2)?;
    r.add_entry(&e("2026-09-09", d, Assessment, "Psychodiagnostic", 125, O { purpose: Some("Clinical"), inst: vec![wisc, scid], ..o(Some(b), None) }))?;
    r.add_entry(&e("2026-09-10", d, Assessment, "Neuropsychological", 60, O { purpose: Some("Research"), inst: vec![scid], ..o(Some(u), None) }))?;
    r.add_entry(&e("2026-10-25", d, Assessment, "Other", 60, O { purpose: Some("Clinical"), ..o(Some(late), None) }))?;
    r.add_report(Some(b), "2026-09-20", "Integrated Report", "Clinical", Some("rep & note"), &[wisc, scid])?;
    r.add_report(Some(u), "2026-09-21", "Standard Report", "Research", None, &[scid])?;
    r.add_entry(&e("2026-09-11", d, Supervision, "Individual Supervision", 60, O { sup: Some(sup), ..Default::default() }))?;
    r.add_entry(&e("2026-09-12", d, Supervision, "Group Supervision", 90, O { sup: Some(sup2), ..Default::default() }))?;
    for (i, act) in vocab::SUPPORT_ACTIVITIES.iter().enumerate().take(5) {
        r.add_entry(&e(&day::add("2026-09-13", i as i64), d, Support, act, 20 + 7 * i as i64, O::default()))?;
    }
    r.close_client(mm, Some("2025-03-01"), Some("Moved"))?;
    r.close_client(a, Some("2026-11-15"), Some("Goals met"))?;
    r.close_group(fam, Some("2026-09-30"), None)?;
    r.add_entry(&e(&day::add(&day::today(), 30), d, Intervention, "Individual Therapy", 50, o(Some(b), None)))?;
    r.set_meta("internship_start", Some("2027-07-01"))?;
    semester::add_semesters(&r, &semester::PRESETS[0].semesters.iter().map(|(n, s)| (n.to_string(), s.to_string())).collect::<Vec<_>>())?;
    println!("seeded {path}");
    Ok(())
}
