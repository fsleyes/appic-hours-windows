//! Batch-add clients: parse pasted rows / CSV / XLSX into validated client records.
//! Forgiving on input (loose headers, case-insensitive values, aliases, numeric ages),
//! strict on output.

use crate::day;
use crate::error::{Error, Result};
use crate::model::{ClientInput, ClientKind};
use crate::repo::Repo;
use crate::vocab;
use crate::xlsx::{self, swift_double, CellValue, Rows};
use chrono::NaiveDate;
use regex::Regex;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::sync::LazyLock;

pub const FIELDS: [(&str, &str); 9] = [
    ("code", "Client ID / Pseudonym"),
    ("site", "Clinical Setting"),
    ("age_group", "Client Age"),
    ("race", "Race / Ethnicity"),
    ("gender", "Gender"),
    ("orientation", "Sexual Orientation"),
    ("disabilities", "Disabilities (separate with ;)"),
    ("opened_on", "Case Opened (YYYY-MM-DD)"),
    ("notes", "Notes"),
];
const IGNORE: &str = "_ignore";

// Ordered (prefix matching walks this in order).
const HEADER_ALIASES: [(&str, &str); 48] = [
    ("clientidpseudonym", "code"), ("clientid", "code"), ("id", "code"), ("code", "code"),
    ("client", "code"), ("pseudonym", "code"), ("initials", "code"), ("clientcode", "code"),
    ("clinicalsetting", "site"), ("site", "site"), ("setting", "site"), ("clinic", "site"),
    ("clientage", "age_group"), ("age", "age_group"), ("agegroup", "age_group"), ("ageband", "age_group"),
    ("raceethnicity", "race"), ("race", "race"), ("ethnicity", "race"),
    ("gender", "gender"), ("genderidentity", "gender"),
    ("sexualorientation", "orientation"), ("orientation", "orientation"),
    ("disabilitytype", "disabilities"), ("disability", "disabilities"),
    ("disabilities", "disabilities"), ("disabilitiesseparatewith", "disabilities"),
    ("caseopened", "opened_on"), ("caseopenedyyyymmdd", "opened_on"), ("opened", "opened_on"),
    ("openedon", "opened_on"), ("intake", "opened_on"), ("intakedate", "opened_on"),
    ("startdate", "opened_on"),
    ("notes", "notes"), ("note", "notes"),
    // client type (not a grid column — comes from an imported file or the sheet default)
    ("clienttype", "kind"), ("type", "kind"), ("kind", "kind"), ("therapyorassessment", "kind"),
    // case closed (not a grid column): a date, or yes/no
    ("closedon", "closed"), ("caseclosed", "closed"), ("closeddate", "closed"), ("dateclosed", "closed"),
    ("closed", "closed"),
    ("hasdisability", IGNORE), ("degreeauto", IGNORE), ("degree", IGNORE),
];

fn value_alias(field: &str, low: &str) -> Option<&'static str> {
    use vocab::{DISABILITIES as D, RACES as R};
    let v = match field {
        "race" => match low {
            "black" | "african american" | "african" => R[0],
            "asian" | "asian american" | "pacific islander" | "aapi" => R[1],
            "latino" | "latina" | "latinx" | "latine" | "hispanic" | "latino/a" => R[2],
            "native american" | "american indian" | "alaska native" | "indigenous" => R[3],
            "white" | "caucasian" | "european" => R[4],
            "biracial" | "multiracial" | "mixed" | "multi" => R[5],
            _ => return None,
        },
        "gender" => match low {
            "m" | "man" | "boy" | "cis man" => "Male",
            "f" | "woman" | "girl" | "cis woman" => "Female",
            "trans" | "transgender" | "trans man" | "trans woman" => "Transgender",
            "nonbinary" | "non-binary" | "nb" | "genderqueer" => "Other",
            _ => return None,
        },
        "orientation" => match low {
            "straight" | "hetero" | "het" => "Heterosexual",
            "bi" => "Bisexual",
            "queer" | "pansexual" | "pan" | "asexual" | "ace" => "Other",
            _ => return None,
        },
        "age_group" => match low {
            "adult" | "adults" => "18-64 years old",
            "older adult" | "older adults" | "senior" => "65+ years old",
            "adolescent" | "adolescents" | "teen" | "teenager" => "13-17 years old",
            "child" | "children" | "school age" => "6-12 years old",
            "preschool" => "3-5 years old",
            "infant" | "toddler" => "0-2 years old",
            "unknown" | "?" => "Unknown age",
            _ => return None,
        },
        "disabilities" => match low {
            "physical" | "orthopedic" => D[0],
            "blind" | "visually impaired" | "visual" => D[1],
            "deaf" | "hard of hearing" | "hearing" => D[2],
            "learning" | "cognitive" | "ld" => D[3],
            "developmental" | "dd" => D[4],
            "smi" | "serious mental illness" => D[5],
            _ => return None,
        },
        _ => return None,
    };
    Some(v)
}

fn canonical(field: &str) -> &'static [&'static str] {
    match field {
        "race" => &vocab::RACES, "gender" => &vocab::GENDERS, "orientation" => &vocab::ORIENTATIONS,
        "age_group" => &vocab::CLIENT_AGES, "disabilities" => &vocab::DISABILITIES, _ => &[],
    }
}

const NONE_WORDS: [&str; 7] = ["", "none", "no", "n/a", "na", "-", "nil"];

/// Swift's `.whitespaces`: spaces and tabs, not newlines.
fn trim_ws(s: &str) -> &str { s.trim_matches(|c: char| c.is_whitespace() && c != '\n' && c != '\r') }

#[derive(Debug, Clone, Default, Serialize)]
pub struct ParsedRow {
    pub raw: BTreeMap<String, String>,
    /// normalised; disabilities joined with "; "
    pub values: BTreeMap<String, String>,
    pub disabilities: Vec<String>,
    pub errors: BTreeMap<String, String>,
    pub ok: bool,
}

// MARK: headers

fn norm_header(h: &str) -> String { h.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect() }

pub fn map_headers(row: &[String]) -> Vec<Option<String>> {
    row.iter().map(|h| {
        let n = norm_header(h);
        if let Some((_, f)) = HEADER_ALIASES.iter().find(|(k, _)| *k == n) { return Some(f.to_string()); }
        HEADER_ALIASES.iter().find(|(k, _)| k.len() > 3 && n.starts_with(k)).map(|(_, v)| v.to_string())
    }).collect()
}

pub fn looks_like_header(row: &[String]) -> bool {
    let mapped = map_headers(row).into_iter().flatten().count();
    mapped >= 2 || (row.len() == 1 && mapped > 0)
}

// MARK: values

fn match_value(field: &str, raw: &str) -> Option<String> {
    let low = trim_ws(raw).to_lowercase();
    let canon = canonical(field);
    if let Some(c) = canon.iter().find(|c| c.to_lowercase() == low) { return Some(c.to_string()); }
    if let Some(a) = value_alias(field, &low) { return Some(a.into()); }
    let n = low.chars().count();
    if n >= 2 {
        let hits: Vec<_> = canon.iter().filter(|c| c.to_lowercase().starts_with(&low)).collect();
        if hits.len() == 1 { return Some(hits[0].to_string()); }
    }
    if n >= 4 {
        let hits: Vec<_> = canon.iter().filter(|c| c.to_lowercase().contains(&low)).collect();
        if hits.len() == 1 { return Some(hits[0].to_string()); }
    }
    None
}

pub fn age_from_number(n: f64) -> &'static str {
    if n < 3.0 { "0-2 years old" } else if n < 6.0 { "3-5 years old" } else if n < 13.0 { "6-12 years old" }
    else if n < 18.0 { "13-17 years old" } else if n < 65.0 { "18-64 years old" } else { "65+ years old" }
}

macro_rules! re { ($name:ident, $pat:expr) => { static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pat).unwrap()); } }
re!(RE_NUMBER, r"^\d+(\.\d+)?$");
re!(RE_RANGE, r"(?i)^(\d+)\s*[-–]\s*(\d+)(\s*(years?( old)?|yrs?|y/?o))?$");
re!(RE_PLUS, r"(?i)^(\d+)\s*\+(\s*(years?( old)?|yrs?))?$");
re!(RE_ISO, r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})( \d{1,2}:\d{2}:\d{2})?$");
re!(RE_US4, r"^(\d{1,2})/(\d{1,2})/(\d{4})$");
re!(RE_US2, r"^(\d{1,2})/(\d{1,2})/(\d{2})$");
re!(RE_US_NO_YEAR, r"^(\d{1,2})/(\d{1,2})$");
re!(RE_LETTER, r"[A-Za-z]");

pub fn parse_age(raw: &str) -> Option<String> {
    let s = trim_ws(raw);
    if RE_NUMBER.is_match(s) { if let Ok(n) = s.parse::<f64>() { return Some(age_from_number(n).into()); } }
    if let Some(m) = RE_RANGE.captures(s) {
        let cand = format!("{}-{} years old", &m[1], &m[2]);
        if vocab::CLIENT_AGES.contains(&cand.as_str()) { return Some(cand); }
    }
    if let Some(m) = RE_PLUS.captures(s) {
        let cand = format!("{}+ years old", &m[1]);
        if vocab::CLIENT_AGES.contains(&cand.as_str()) { return Some(cand); }
    }
    match_value("age_group", s)
}

fn ymd(y: &str, m: &str, d: &str) -> Option<String> {
    day::iso_ymd(y.parse().ok()?, m.parse().ok()?, d.parse().ok()?)
}

/// ISO date from common formats, or None.
pub fn parse_date(raw: &str, default_year: Option<i32>) -> Option<String> {
    let s = trim_ws(raw);
    if let Some(m) = RE_ISO.captures(s) { return ymd(&m[1], &m[2], &m[3]); }
    if let Some(m) = RE_US4.captures(s) { return ymd(&m[3], &m[1], &m[2]); }
    if let Some(m) = RE_US2.captures(s) {
        let yy: i32 = m[3].parse().ok()?;
        return ymd(&(if yy < 69 { 2000 + yy } else { 1900 + yy }).to_string(), &m[1], &m[2]);
    }
    if let (Some(y), Some(m)) = (default_year, RE_US_NO_YEAR.captures(s)) { return ymd(&y.to_string(), &m[1], &m[2]); }
    // "Nov 6, 2026", "November 6 2026", "6 Nov 2026"
    for fmt in ["%b %d, %Y", "%b %d %Y", "%B %d, %Y", "%B %d %Y", "%d %b %Y", "%d %B %Y"] {
        if let Ok(d) = NaiveDate::parse_from_str(s, fmt) { return Some(day::iso(d)); }
    }
    None
}

pub fn cell_string(v: &Option<CellValue>) -> String {
    match v {
        None => String::new(),
        Some(CellValue::Number(d)) => if *d == d.round() && d.abs() < 1e15 { format!("{}", *d as i64) } else { swift_double(*d) },
        Some(CellValue::Text(s)) => s.trim().to_string(),
    }
}

/// "therapy", "t", "intervention" → therapy; "assessment", "a", "testing", "eval" → assessment.
pub fn parse_kind(raw: &str) -> Option<ClientKind> {
    let s = trim_ws(raw).to_lowercase();
    if ["therapy", "t", "tx", "intervention", "therapy client", "counseling", "psychotherapy"].contains(&s.as_str()) { return Some(ClientKind::Therapy); }
    if ["assessment", "a", "assess", "testing", "eval", "evaluation", "assessment client"].contains(&s.as_str()) { return Some(ClientKind::Assessment); }
    if s.starts_with("ther") { return Some(ClientKind::Therapy); }
    if s.starts_with("assess") { return Some(ClientKind::Assessment); }
    None
}

// MARK: parse

/// Parse a table (first row may be a header). Blank rows are dropped.
pub fn parse_rows(input: &Rows, repo: Option<&Repo>, default_site: Option<&str>, has_header: Option<bool>,
                  default_kind: ClientKind) -> Vec<ParsedRow> {
    let mut rows: Vec<&Vec<Option<CellValue>>> = input.iter().filter(|r| r.iter().any(|c| !cell_string(c).is_empty())).collect();
    if rows.is_empty() { return vec![]; }
    let first: Vec<String> = rows[0].iter().map(cell_string).collect();
    let header = has_header.unwrap_or_else(|| looks_like_header(&first));
    let colmap: Vec<Option<String>> = if header {
        rows.remove(0);
        map_headers(&first)
    } else {
        let width = rows.iter().map(|r| r.len()).max().unwrap_or(0);
        FIELDS.iter().take(width).map(|(k, _)| Some(k.to_string())).collect()
    };
    let sites = repo.and_then(|r| r.sites(false).ok()).unwrap_or_default();
    let mut site_names: HashMap<String, String> = HashMap::new();
    for s in &sites { site_names.entry(s.name.to_lowercase()).or_insert_with(|| s.name.clone()); }
    let existing = repo.and_then(|r| r.existing_client_codes().ok()).unwrap_or_default();
    let mut seen_codes: HashMap<String, usize> = HashMap::new();

    let mut out = vec![];
    for (idx, r) in rows.iter().enumerate() {
        let mut raw: BTreeMap<String, String> = BTreeMap::new();
        let mut opened_serial = None;
        for (f, v) in colmap.iter().zip(r.iter()) {
            let Some(f) = f else { continue };
            if f == IGNORE { continue; }
            let s = cell_string(v);
            if f == "opened_on" { if let Some(CellValue::Number(d)) = v { opened_serial = Some(*d); } }
            if !s.is_empty() && raw.get(f).is_none_or(|x| x.is_empty()) { raw.insert(f.clone(), s); }
        }
        let mut p = ParsedRow { raw: raw.clone(), ..Default::default() };
        fill(&mut p, &raw, opened_serial, repo.is_some(), &site_names, &existing, &mut seen_codes, default_site, idx + 1);
        p.values.entry("kind".into()).or_insert_with(|| default_kind.raw().into());
        p.ok = p.errors.is_empty();
        out.push(p);
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn fill(p: &mut ParsedRow, raw: &BTreeMap<String, String>, opened_serial: Option<f64>, has_repo: bool,
        site_names: &HashMap<String, String>, existing: &HashSet<String>, seen_codes: &mut HashMap<String, usize>,
        default_site: Option<&str>, idx: usize) {
    let get = |k: &str| raw.get(k).cloned().unwrap_or_default();
    let code = get("code");
    if code.is_empty() {
        p.errors.insert("code".into(), "Client ID is required.".into());
    } else if existing.contains(&code.to_lowercase()) {
        p.errors.insert("code".into(), format!("{code} already exists."));
    } else if let Some(first) = seen_codes.get(&code.to_lowercase()) {
        p.errors.insert("code".into(), format!("Duplicate of row {first}."));
    } else {
        seen_codes.insert(code.to_lowercase(), idx);
    }
    p.values.insert("code".into(), code);

    let mut site = raw.get("site").cloned().or_else(|| default_site.map(String::from)).unwrap_or_default();
    if site.is_empty() {
        p.errors.insert("site".into(), "Site is required.".into());
    } else if has_repo {
        let low = site.to_lowercase();
        let mut name = site_names.get(&low).cloned();
        if name.is_none() {
            let hits: Vec<&String> = site_names.iter().filter(|(k, _)| k.starts_with(&low)).map(|(_, v)| v).collect();
            if hits.len() == 1 { name = Some(hits[0].clone()); }
        }
        if name.is_none() { p.errors.insert("site".into(), format!("No site named '{site}' (add it in Setup first).")); }
        if let Some(n) = name { site = n; }
    }
    p.values.insert("site".into(), site);

    let age_raw = get("age_group");
    let age = if age_raw.is_empty() { None } else { parse_age(&age_raw) };
    if age_raw.is_empty() {
        p.errors.insert("age_group".into(), "Age is required (use 'Unknown' if needed).".into());
    } else if age.is_none() {
        p.errors.insert("age_group".into(), format!("Unrecognised age '{age_raw}'."));
    }
    p.values.insert("age_group".into(), age.unwrap_or(age_raw));

    for f in ["race", "gender", "orientation"] {
        let v = get(f);
        let low = v.to_lowercase();
        if v.is_empty() || (NONE_WORDS.contains(&low.as_str()) && low != "no") { continue; }
        let m = match_value(f, &v);
        if m.is_none() { p.errors.insert(f.into(), format!("Unrecognised value '{v}'.")); }
        p.values.insert(f.into(), m.unwrap_or(v));
    }

    let dis_raw = get("disabilities");
    let mut dis = vec![];
    if !NONE_WORDS.contains(&dis_raw.to_lowercase().as_str()) {
        for part in dis_raw.split([';', ',', '|', '/', '\n']) {
            let s = trim_ws(part);
            if s.is_empty() || NONE_WORDS.contains(&s.to_lowercase().as_str()) { continue; }
            match match_value("disabilities", s) {
                Some(m) => dis.push(m),
                None => { p.errors.insert("disabilities".into(), format!("Unrecognised disability '{s}'.")); }
            }
        }
    }
    p.values.insert("disabilities".into(), dis.join("; "));
    p.disabilities = dis;

    let append_code_err = |p: &mut ParsedRow, msg: String| {
        let prev = p.errors.get("code").map(|e| format!("{e} ")).unwrap_or_default();
        p.errors.insert("code".into(), prev + &msg);
    };
    if let Some(serial) = opened_serial.filter(|s| *s > 1.0) {
        p.values.insert("opened_on".into(), day::from_excel_serial(serial));
    } else if let Some(o) = raw.get("opened_on").filter(|o| !o.is_empty()) {
        match parse_date(o, None) {
            Some(d) => { p.values.insert("opened_on".into(), d); }
            None => { p.errors.insert("opened_on".into(), format!("Unrecognised date '{o}'.")); }
        }
    }
    if let Some(n) = raw.get("notes").filter(|n| !n.is_empty()) { p.values.insert("notes".into(), n.clone()); }
    if let Some(c) = raw.get("closed").filter(|c| !c.is_empty()) {
        let low = c.to_lowercase();
        if let Some(d) = parse_date(c, None) {
            p.values.insert("closed".into(), "1".into());
            p.values.insert("closed_on".into(), d);
        } else if ["yes", "y", "true", "x", "closed", "1"].contains(&low.as_str()) {
            p.values.insert("closed".into(), "1".into());
        } else if !["no", "n", "false", "open", "0"].contains(&low.as_str()) {
            append_code_err(p, format!("Unrecognised closed value '{c}' (use a date, or yes/no)."));
        }
    }
    if let Some(k) = raw.get("kind").filter(|k| !k.is_empty()) {
        match parse_kind(k) {
            Some(kind) => { p.values.insert("kind".into(), kind.raw().into()); }
            None => append_code_err(p, format!("Unrecognised client type '{k}' (use Therapy or Assessment).")),
        }
    }
}

fn text_rows(text: &str, delim: char) -> Rows {
    xlsx::csv_parse(text, delim).into_iter().map(|r| r.into_iter().map(|s| Some(CellValue::Text(s))).collect()).collect()
}

/// Parse clipboard text (tab-separated from Excel/Sheets, or CSV).
pub fn parse_text(text: &str, repo: Option<&Repo>, default_site: Option<&str>) -> Vec<ParsedRow> {
    let delim = if text.contains('\t') { '\t' } else { ',' };
    parse_rows(&text_rows(text, delim), repo, default_site, None, ClientKind::Therapy)
}

/// Windows-1252 for the bytes that aren't Latin-1 (Excel on Windows saves CSV this way).
const CP1252: [char; 32] = ['€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8D}', 'Ž', '\u{8F}',
    '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9D}', 'ž', 'Ÿ'];

pub fn decode_text(bytes: Vec<u8>) -> String {
    match String::from_utf8(bytes) {
        Ok(s) => s,
        Err(e) => e.into_bytes().into_iter().map(|b| if (0x80..0xA0).contains(&b) { CP1252[(b - 0x80) as usize] } else { b as char }).collect(),
    }
}

pub fn read_file(path: &Path) -> Result<Rows> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if ext == "xlsx" || ext == "xlsm" { return xlsx::read_rows(path); }
    if ext == "xls" || ext == "numbers" {
        return Err(Error::validation("Save the spreadsheet as .xlsx or .csv first, then import that file."));
    }
    let text = decode_text(std::fs::read(path)?);
    let text = text.strip_prefix('\u{FEFF}').unwrap_or(&text);
    let sample: String = text.chars().take(4096).collect();
    let delim = if sample.matches('\t').count() > sample.matches(',').count() { '\t' } else { ',' };
    Ok(text_rows(text, delim))
}

pub fn to_client_inputs(repo: &Repo, parsed: &[ParsedRow]) -> Result<Vec<ClientInput>> {
    parsed.iter().map(|p| {
        if !p.errors.is_empty() { return Err(Error::validation("Fix the highlighted rows first.")); }
        let v = |k: &str| p.values.get(k).cloned();
        Ok(ClientInput {
            code: v("code").unwrap_or_default(), site_id: repo.site_id_named(&v("site").unwrap_or_default()),
            age_group: v("age_group").unwrap_or_default(), race: v("race"), gender: v("gender"),
            orientation: v("orientation"), disabilities: p.disabilities.clone(), notes: v("notes"),
            opened_on: v("opened_on"), kind: v("kind").and_then(|k| ClientKind::from_raw(&k)).unwrap_or(ClientKind::Therapy),
        })
    }).collect()
}

pub fn template_csv() -> String {
    let h: Vec<&str> = FIELDS.iter().map(|(_, h)| *h).collect();
    xlsx::csv_line(&h) + "\n"
}

// MARK: batch sessions

/// Dates from free text: one per line or separated by commas/semicolons.
/// Returns (dates, unparsed tokens). Year-less "11/3" uses `default_year`.
pub fn parse_date_list(text: &str, default_year: i32) -> (Vec<String>, Vec<String>) {
    let mut dates = vec![];
    let mut bad = vec![];
    let tokens = text.split(['\n', ';', '\t']).flat_map(|line| {
        // allow comma separation, but not inside "Nov 6, 2026"
        if RE_LETTER.is_match(line) { vec![line] } else { line.split(',').collect() }
    });
    for t in tokens {
        let s = trim_ws(t).trim_matches('\r');
        if s.is_empty() { continue; }
        match parse_date(s, Some(default_year)) { Some(d) => dates.push(d), None => bad.push(s.to_string()) }
    }
    (dates, bad)
}

/// `count` dates, `every_days` apart, starting at `start`.
pub fn repeating_dates(start: &str, count: i64, every_days: i64) -> Vec<String> {
    (0..count.max(0)).map(|i| day::add(start, i * every_days)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dates_and_ages() {
        assert_eq!(parse_date("2026-11-6", None).as_deref(), Some("2026-11-06"));
        assert_eq!(parse_date("11/6/26", None).as_deref(), Some("2026-11-06"));
        assert_eq!(parse_date("Nov 6, 2026", None).as_deref(), Some("2026-11-06"));
        assert_eq!(parse_date("November 6 2026", None).as_deref(), Some("2026-11-06"));
        assert_eq!(parse_date("6 Nov 2026", None).as_deref(), Some("2026-11-06"));
        assert_eq!(parse_date("11/6", Some(2027)).as_deref(), Some("2027-11-06"));
        assert_eq!(parse_date("2026-02-30", None), None);
        assert_eq!(parse_age("34").as_deref(), Some("18-64 years old"));
        assert_eq!(parse_age("13-17").as_deref(), Some("13-17 years old"));
        assert_eq!(parse_age("65+ yrs").as_deref(), Some("65+ years old"));
        assert_eq!(parse_age("teen").as_deref(), Some("13-17 years old"));
        let (d, bad) = parse_date_list("11/3, 11/10\nNov 17, 2026; nope", 2026);
        assert_eq!(d, vec!["2026-11-03", "2026-11-10", "2026-11-17"]);
        assert_eq!(bad, vec!["nope"]);
    }
}
