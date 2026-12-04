//! A tiny .xlsx writer (inline strings, 7 styles) and reader (for batch-importing clients), plus CSV.
//! The writer's output is byte-for-byte what the Mac app writes.

use crate::aapi;
use crate::day;
use crate::error::{Error, Result};
use crate::zip;
use std::collections::BTreeMap;
use std::path::Path;

// MARK: - Writer

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum XStyle { Normal = 0, Header, Section, Total, Date, Title, Bold }

#[derive(Debug, Clone, PartialEq)]
pub enum XValue { Text(String), Number(f64), Date(String), Empty }

/// Swift's `String(Double)` / `"\(double)"`: shortest round-trip digits, always with a decimal
/// point, exponent form outside 1e-4 ..< 1e16.
pub fn swift_double(n: f64) -> String {
    if n.is_nan() { return "nan".into(); }
    if n.is_infinite() { return if n > 0.0 { "inf".into() } else { "-inf".into() }; }
    let a = n.abs();
    if a != 0.0 && !(1e-4..1e16).contains(&a) {
        let s = format!("{n:e}");                         // "1.5e-5", "1e20"
        let (m, e) = s.split_once('e').unwrap_or((&s, "0"));
        let exp: i32 = e.parse().unwrap_or(0);
        return format!("{m}e{}{:02}", if exp < 0 { '-' } else { '+' }, exp.abs());
    }
    format!("{n:?}")                                       // Debug always keeps ".0"
}

/// How a number cell is written: whole numbers without a decimal point.
pub fn number_text(n: f64) -> String {
    if n == n.round() && n.abs() < 1e15 { format!("{}", n as i64) } else { swift_double(n) }
}

pub struct XSheet {
    pub name: String,
    cells: BTreeMap<u32, BTreeMap<u32, (XValue, XStyle)>>,
    widths: BTreeMap<u32, f64>,
    /// first unfrozen cell, e.g. (2,1) = "A2"
    pub freeze: Option<(u32, u32)>,
    pub auto_filter: Option<String>,
    pub max_row: u32,
}

impl XSheet {
    fn new(name: &str) -> XSheet {
        XSheet { name: name.into(), cells: BTreeMap::new(), widths: BTreeMap::new(), freeze: None, auto_filter: None, max_row: 0 }
    }

    pub fn set(&mut self, r: u32, c: u32, v: XValue, style: XStyle) {
        self.cells.entry(r).or_default().insert(c, (v, style));
        self.max_row = self.max_row.max(r);
    }

    pub fn style(&mut self, r: u32, c: u32, style: XStyle) {
        let v = self.cells.get(&r).and_then(|row| row.get(&c)).map(|x| x.0.clone()).unwrap_or(XValue::Empty);
        self.set(r, c, v, style);
    }

    pub fn append(&mut self, values: Vec<XValue>, style: XStyle) {
        let r = self.max_row + 1;
        let empty = values.is_empty();
        for (i, v) in values.into_iter().enumerate() { self.set(r, i as u32 + 1, v, style); }
        if empty { self.max_row = r; }
    }

    pub fn width(&mut self, col: u32, w: f64) { self.widths.insert(col, w); }

    /// Size columns to their longest value.
    pub fn autosize(&mut self, cap: f64, fixed: &[(u32, f64)]) {
        let mut max_len: BTreeMap<u32, usize> = BTreeMap::new();
        for cols in self.cells.values() {
            for (c, (v, _)) in cols {
                let len = match v {
                    XValue::Text(s) => s.chars().count(),
                    XValue::Number(n) => aapi::fmt(*n).chars().count(),
                    XValue::Date(_) => 10,
                    XValue::Empty => 0,
                };
                let e = max_len.entry(*c).or_insert(0);
                *e = (*e).max(len);
            }
        }
        for (c, l) in max_len {
            let w = fixed.iter().find(|(fc, _)| *fc == c).map(|(_, w)| *w).unwrap_or(l as f64);
            self.widths.insert(c, cap.min((8f64).max(w + 2.0)));
        }
    }

    pub fn col_name(mut c: u32) -> String {
        let mut s = String::new();
        while c > 0 {
            let r = (c - 1) % 26;
            s.insert(0, (b'A' + r as u8) as char);
            c = (c - 1) / 26;
        }
        s
    }

    pub fn esc(s: &str) -> String {
        let mut out = String::with_capacity(s.len());
        for ch in s.chars() {
            match ch {
                '&' => out.push_str("&amp;"),
                '<' => out.push_str("&lt;"),
                '>' => out.push_str("&gt;"),
                '"' => out.push_str("&quot;"),
                c if (c as u32) < 0x20 && c != '\t' && c != '\n' && c != '\r' => {}
                c => out.push(c),
            }
        }
        out
    }

    fn xml(&self) -> String {
        let mut x = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#);
        x += r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">"#;
        x += "<sheetViews><sheetView workbookViewId=\"0\">";
        if let Some((row, col)) = self.freeze {
            let rf = format!("{}{}", Self::col_name(col), row);
            let (xs, ys) = (col as i64 - 1, row as i64 - 1);
            let pane = if xs > 0 && ys > 0 { "bottomRight" } else if ys > 0 { "bottomLeft" } else { "topRight" };
            x += "<pane";
            if xs > 0 { x += &format!(" xSplit=\"{xs}\""); }
            if ys > 0 { x += &format!(" ySplit=\"{ys}\""); }
            x += &format!(" topLeftCell=\"{rf}\" activePane=\"{pane}\" state=\"frozen\"/>");
            x += &format!("<selection pane=\"{pane}\" activeCell=\"{rf}\" sqref=\"{rf}\"/>");
        }
        x += "</sheetView></sheetViews>";
        if !self.widths.is_empty() {
            x += "<cols>";
            for (c, w) in &self.widths {
                x += &format!("<col min=\"{c}\" max=\"{c}\" width=\"{}\" customWidth=\"1\"/>", swift_double(*w));
            }
            x += "</cols>";
        }
        x += "<sheetData>";
        for (r, cols) in &self.cells {
            x += &format!("<row r=\"{r}\">");
            for (c, (v, st)) in cols {
                let rf = format!("{}{}", Self::col_name(*c), r);
                let s = if *st == XStyle::Normal { String::new() } else { format!(" s=\"{}\"", *st as u8) };
                match v {
                    XValue::Text(t) => x += &format!("<c r=\"{rf}\"{s} t=\"inlineStr\"><is><t xml:space=\"preserve\">{}</t></is></c>", Self::esc(t)),
                    XValue::Number(n) => x += &format!("<c r=\"{rf}\"{s}><v>{}</v></c>", number_text(*n)),
                    XValue::Date(iso) => x += &format!("<c r=\"{rf}\" s=\"{}\"><v>{}</v></c>", XStyle::Date as u8, day::excel_serial(iso) as i64),
                    XValue::Empty => x += &format!("<c r=\"{rf}\"{s}/>"),
                }
            }
            x += "</row>";
        }
        x += "</sheetData>";
        if let Some(af) = &self.auto_filter { x += &format!("<autoFilter ref=\"{af}\"/>"); }
        x += "</worksheet>";
        x
    }
}

#[derive(Default)]
pub struct XWorkbook { pub sheets: Vec<XSheet> }

const STYLES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>
<fonts count="4">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="14"/><name val="Calibri"/></font>
</fonts>
<fills count="5">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF1F3864"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFD9E1F2"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="2" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>"#;

impl XWorkbook {
    pub fn new() -> Self { Self::default() }

    pub fn add(&mut self, name: &str) -> &mut XSheet {
        let n: String = name.chars().take(31).collect();
        self.sheets.push(XSheet::new(&n));
        self.sheets.last_mut().unwrap()
    }

    pub fn data(&self) -> Vec<u8> {
        let mut files: Vec<(String, Vec<u8>)> = vec![];
        let mut ct = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>"#);
        for i in 0..self.sheets.len() {
            ct += &format!("<Override PartName=\"/xl/worksheets/sheet{}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>", i + 1);
        }
        ct += "</Types>";
        files.push(("[Content_Types].xml".into(), ct.into_bytes()));
        files.push(("_rels/.rels".into(), r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#.as_bytes().to_vec()));

        let mut wb = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>"#);
        let mut rels = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#);
        for (i, s) in self.sheets.iter().enumerate() {
            wb += &format!("<sheet name=\"{}\" sheetId=\"{}\" r:id=\"rId{}\"/>", XSheet::esc(&s.name), i + 1, i + 1);
            rels += &format!("<Relationship Id=\"rId{}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{}.xml\"/>", i + 1, i + 1);
        }
        wb += "</sheets></workbook>";
        rels += &format!("<Relationship Id=\"rId{}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>", self.sheets.len() + 1);
        files.push(("xl/workbook.xml".into(), wb.into_bytes()));
        files.push(("xl/_rels/workbook.xml.rels".into(), rels.into_bytes()));
        files.push(("xl/styles.xml".into(), STYLES.as_bytes().to_vec()));
        for (i, s) in self.sheets.iter().enumerate() {
            files.push((format!("xl/worksheets/sheet{}.xml", i + 1), s.xml().into_bytes()));
        }
        zip::write(&files)
    }

    /// Writes atomically (temp file + rename), creating the folder if needed.
    pub fn save(&self, path: &Path) -> Result<()> {
        if let Some(dir) = path.parent() { std::fs::create_dir_all(dir)?; }
        let tmp = path.with_extension("xlsx.tmp");
        std::fs::write(&tmp, self.data())?;
        std::fs::rename(&tmp, path).inspect_err(|_| { let _ = std::fs::remove_file(&tmp); })?;
        Ok(())
    }
}

// MARK: - Reader (for batch-importing clients)

#[derive(Debug, Clone, PartialEq)]
pub enum CellValue { Text(String), Number(f64) }

pub type Rows = Vec<Vec<Option<CellValue>>>;

fn xml_doc(bytes: &[u8]) -> Option<roxmltree::Document<'_>> {
    let s = std::str::from_utf8(bytes).ok()?;
    let s = s.strip_prefix('\u{FEFF}').unwrap_or(s);
    roxmltree::Document::parse_with_options(s, roxmltree::ParsingOptions { allow_dtd: true, ..Default::default() }).ok()
}

/// Rows of the "Clients" sheet if present, else the first sheet.
pub fn read_rows(path: &Path) -> Result<Rows> { rows_from_bytes(&std::fs::read(path)?) }

pub fn rows_from_bytes(bytes: &[u8]) -> Result<Rows> {
    let files = zip::read(bytes)?;
    let not_excel = || Error::other("That doesn't look like an Excel workbook.");
    let wb_bytes = files.get("xl/workbook.xml").ok_or_else(not_excel)?;
    let wb = xml_doc(wb_bytes).ok_or_else(not_excel)?;
    let sheets: Vec<(Option<String>, Option<String>)> = wb.descendants().filter(|n| n.has_tag_name("sheet") || n.tag_name().name() == "sheet")
        .map(|n| {
            let rid = n.attributes().find(|a| a.name() == "id" && a.namespace().is_some()).map(|a| a.value().to_string());
            (n.attribute("name").map(String::from), rid)
        }).collect();
    let rels: Vec<(String, String)> = files.get("xl/_rels/workbook.xml.rels").and_then(|b| xml_doc(b)).map(|d| {
        d.descendants().filter(|n| n.tag_name().name() == "Relationship")
            .map(|n| (n.attribute("Id").unwrap_or("").to_string(), n.attribute("Target").unwrap_or("").to_string())).collect()
    }).unwrap_or_default();
    let pick = sheets.iter().find(|s| s.0.as_deref() == Some("Clients")).or(sheets.first());
    let mut path = "xl/worksheets/sheet1.xml".to_string();
    if let Some((_, Some(rid))) = pick {
        if let Some((_, t)) = rels.iter().find(|(id, _)| id == rid) {
            path = match t.strip_prefix('/') { Some(rest) => rest.to_string(), None => format!("xl/{t}") };
        }
    }
    let shared = files.get("xl/sharedStrings.xml").map(|b| shared_strings(b)).unwrap_or_default();
    let sheet = files.get(&path).ok_or_else(|| Error::other("Couldn't find the worksheet."))?;
    Ok(parse_sheet(sheet, &shared))
}

fn shared_strings(bytes: &[u8]) -> Vec<String> {
    let Some(doc) = xml_doc(bytes) else { return vec![] };
    doc.descendants().filter(|n| n.tag_name().name() == "si").map(|si| {
        si.descendants().filter(|n| n.tag_name().name() == "t").filter_map(|t| t.text()).collect::<String>()
    }).collect()
}

fn split_ref(r: &str) -> (usize, usize) {
    let mut col = 0usize;
    let mut row = String::new();
    for ch in r.chars() {
        if ch.is_ascii_uppercase() { col = col * 26 + (ch as usize - 64); } else { row.push(ch); }
    }
    (row.parse().unwrap_or(0), col)
}

fn parse_sheet(bytes: &[u8], shared: &[String]) -> Rows {
    let Some(doc) = xml_doc(bytes) else { return vec![] };
    let mut rows: BTreeMap<usize, BTreeMap<usize, CellValue>> = BTreeMap::new();
    for c in doc.descendants().filter(|n| n.tag_name().name() == "c") {
        let (r, col) = split_ref(c.attribute("r").unwrap_or(""));
        let text: String = c.descendants().filter(|n| matches!(n.tag_name().name(), "v" | "t"))
            .flat_map(|n| n.children().filter(|t| t.is_text()).map(|t| t.text().unwrap_or("").to_string())).collect();
        if r == 0 || col == 0 || text.is_empty() { continue; }
        let v = match c.attribute("t").unwrap_or("n") {
            "s" => CellValue::Text(text.trim().parse::<usize>().ok().and_then(|i| shared.get(i).cloned()).unwrap_or_default()),
            "inlineStr" | "str" | "d" => CellValue::Text(text),
            "b" => CellValue::Text(if text == "1" { "TRUE".into() } else { "FALSE".into() }),
            _ => match text.trim().parse::<f64>() { Ok(n) => CellValue::Number(n), Err(_) => CellValue::Text(text) },
        };
        rows.entry(r).or_default().insert(col, v);
    }
    let Some(&max_row) = rows.keys().max() else { return vec![] };
    (1..=max_row).map(|r| {
        let cols = rows.remove(&r).unwrap_or_default();
        let max_c = cols.keys().max().copied().unwrap_or(0);
        let mut cols = cols;
        (1..=max_c).map(|c| cols.remove(&c)).collect()
    }).collect()
}

// MARK: - CSV

/// RFC-4180-ish parser (quotes, embedded delimiters/newlines).
pub fn csv_parse(text: &str, delimiter: char) -> Vec<Vec<String>> {
    let text = text.replace("\r\n", "\n");
    let mut rows = vec![];
    let mut row: Vec<String> = vec![];
    let mut field = String::new();
    let mut in_quotes = false;
    let mut it = text.chars().peekable();
    while let Some(ch) = it.next() {
        if in_quotes {
            if ch == '"' {
                if it.peek() == Some(&'"') { it.next(); field.push('"'); } else { in_quotes = false; }
            } else { field.push(ch); }
        } else if ch == '"' && field.is_empty() {
            in_quotes = true;
        } else if ch == delimiter {
            row.push(std::mem::take(&mut field));
        } else if ch == '\n' || ch == '\r' {
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
        } else {
            field.push(ch);
        }
    }
    if !field.is_empty() || !row.is_empty() { row.push(field); rows.push(row); }
    rows
}

pub fn csv_line(fields: &[&str]) -> String {
    fields.iter().map(|f| {
        if f.contains([',', '"', '\n']) { format!("\"{}\"", f.replace('"', "\"\"")) } else { f.to_string() }
    }).collect::<Vec<_>>().join(",")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn numbers_and_names() {
        assert_eq!(swift_double(12.0), "12.0");
        assert_eq!(swift_double(0.83), "0.83");
        assert_eq!(swift_double(1e20), "1e+20");
        assert_eq!(swift_double(1.5e-5), "1.5e-05");
        assert_eq!(number_text(3.0), "3");
        assert_eq!(number_text(2.25), "2.25");
        assert_eq!(XSheet::col_name(1), "A");
        assert_eq!(XSheet::col_name(27), "AA");
        assert_eq!(XSheet::esc("a<b>&\"\u{1}c"), "a&lt;b&gt;&amp;&quot;c");
        assert_eq!(csv_parse("a,\"b,\"\"c\"\"\"\n1,2", ','), vec![vec!["a", "b,\"c\""], vec!["1", "2"]]);
        assert_eq!(csv_line(&["a", "b,c", "say \"hi\""]), "a,\"b,c\",\"say \"\"hi\"\"\"");
    }
    #[test]
    fn round_trip() {
        let mut wb = XWorkbook::new();
        let s = wb.add("Clients");
        s.set(1, 1, XValue::Text("Client ID".into()), XStyle::Header);
        s.set(2, 1, XValue::Text("AB".into()), XStyle::Normal);
        s.set(2, 2, XValue::Number(42.0), XStyle::Normal);
        let rows = rows_from_bytes(&wb.data()).unwrap();
        assert_eq!(rows, vec![vec![Some(CellValue::Text("Client ID".into()))],
                              vec![Some(CellValue::Text("AB".into())), Some(CellValue::Number(42.0))]]);
    }
}
