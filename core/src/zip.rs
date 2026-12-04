//! Just enough ZIP to write .xlsx files (stored entries) and read them (stored/deflate).

use crate::error::{Error, Result};
use std::collections::HashMap;

fn crc_table() -> [u32; 256] {
    let mut t = [0u32; 256];
    for (i, slot) in t.iter_mut().enumerate() {
        let mut c = i as u32;
        for _ in 0..8 { c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 }; }
        *slot = c;
    }
    t
}

pub fn crc32(data: &[u8]) -> u32 {
    let t = crc_table();
    let mut c: u32 = 0xFFFF_FFFF;
    for &b in data { c = t[((c ^ b as u32) & 0xFF) as usize] ^ (c >> 8); }
    c ^ 0xFFFF_FFFF
}

fn le16(out: &mut Vec<u8>, v: usize) { out.extend_from_slice(&(v as u16).to_le_bytes()); }
fn le32(out: &mut Vec<u8>, v: u32) { out.extend_from_slice(&v.to_le_bytes()); }

/// Store-only archive (no compression) — Excel, Numbers and LibreOffice read these fine.
pub fn write(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out = vec![];
    let mut central = vec![];
    // 2026-01-01 00:00 in DOS format
    let dos_time = 0usize;
    let dos_date = ((2026 - 1980) << 9) | (1 << 5) | 1;
    for (name, data) in files {
        let n = name.as_bytes();
        let crc = crc32(data);
        let offset = out.len() as u32;
        le32(&mut out, 0x0403_4B50); le16(&mut out, 20); le16(&mut out, 0x0800); le16(&mut out, 0);
        le16(&mut out, dos_time); le16(&mut out, dos_date); le32(&mut out, crc);
        le32(&mut out, data.len() as u32); le32(&mut out, data.len() as u32);
        le16(&mut out, n.len()); le16(&mut out, 0);
        out.extend_from_slice(n); out.extend_from_slice(data);

        le32(&mut central, 0x0201_4B50); le16(&mut central, 20); le16(&mut central, 20); le16(&mut central, 0x0800); le16(&mut central, 0);
        le16(&mut central, dos_time); le16(&mut central, dos_date); le32(&mut central, crc);
        le32(&mut central, data.len() as u32); le32(&mut central, data.len() as u32);
        le16(&mut central, n.len()); le16(&mut central, 0); le16(&mut central, 0); le16(&mut central, 0); le16(&mut central, 0);
        le32(&mut central, 0); le32(&mut central, offset);
        central.extend_from_slice(n);
    }
    let cd_offset = out.len() as u32;
    let cd_len = central.len() as u32;
    out.extend_from_slice(&central);
    le32(&mut out, 0x0605_4B50); le16(&mut out, 0); le16(&mut out, 0);
    le16(&mut out, files.len()); le16(&mut out, files.len()); le32(&mut out, cd_len); le32(&mut out, cd_offset); le16(&mut out, 0);
    out
}

/// name → contents, for stored and deflated entries.
pub fn read(bytes: &[u8]) -> Result<HashMap<String, Vec<u8>>> {
    let u16_at = |o: usize| -> usize { bytes.get(o..o + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize).unwrap_or(0) };
    let u32_at = |o: usize| -> usize { u16_at(o) | (u16_at(o + 2) << 16) };
    if bytes.len() < 22 { return Err(Error::other("Not a zip file")); }
    let mut eocd = None;
    let lowest = bytes.len().saturating_sub(65_557);
    let mut i = bytes.len() - 22;
    loop {
        if u32_at(i) == 0x0605_4B50 { eocd = Some(i); break; }
        if i == lowest || i == 0 { break; }
        i -= 1;
    }
    let Some(eocd) = eocd else { return Err(Error::other("Not a zip/xlsx file")) };
    let count = u16_at(eocd + 10);
    let mut p = u32_at(eocd + 16);
    let mut out = HashMap::new();
    for _ in 0..count {
        if p + 46 > bytes.len() || u32_at(p) != 0x0201_4B50 { break; }
        let method = u16_at(p + 10);
        let csize = u32_at(p + 20);
        let usize_ = u32_at(p + 24);
        let (nlen, elen, clen) = (u16_at(p + 28), u16_at(p + 30), u16_at(p + 32));
        let local = u32_at(p + 42);
        let Some(name_bytes) = bytes.get(p + 46..p + 46 + nlen) else { break };
        let name = String::from_utf8_lossy(name_bytes).into_owned();
        p += 46 + nlen + elen + clen;
        let start = local + 30 + u16_at(local + 26) + u16_at(local + 28);
        let Some(comp) = bytes.get(start..start + csize) else { continue };
        match method {
            0 => { out.insert(name, comp.to_vec()); }
            8 => {
                let data = if usize_ == 0 { vec![] } else {
                    miniz_oxide::inflate::decompress_to_vec(comp).map_err(|_| Error::other("Couldn't decompress the file"))?
                };
                out.insert(name, data);
            }
            _ => continue,
        }
    }
    Ok(out)
}
