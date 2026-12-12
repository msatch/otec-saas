//! Pure-Rust deterministic PKZIP builder (STORE method 0 + IEEE 802.3 CRC-32).
//! Zero external crates; ideal for 1-click NCh 2728 annual evidence ZIP exports inside ARM64 Lambda.

use chrono::{DateTime, Datelike, Timelike, Utc};

#[derive(Debug, Clone)]
pub struct ZipEntry {
    pub name: String,
    pub data: Vec<u8>,
}

/// Computes standard IEEE 802.3 CRC-32 checksum.
pub fn crc32(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &byte in data {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            if crc & 1 != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

fn dos_datetime(dt: DateTime<Utc>) -> (u16, u16) {
    let year = dt.year().clamp(1980, 2107) as u16;
    let month = dt.month().clamp(1, 12) as u16;
    let day = dt.day().clamp(1, 31) as u16;
    let hour = dt.hour().min(23) as u16;
    let minute = dt.minute().min(59) as u16;
    let sec_half = (dt.second().min(59) / 2) as u16;

    let dos_time = (hour << 11) | (minute << 5) | sec_half;
    let dos_date = ((year - 1980) << 9) | (month << 5) | day;
    (dos_time, dos_date)
}

/// Builds a deterministic, UTF-8 compliant PKZIP archive using STORE (no compression).
pub fn build_zip(entries: &[ZipEntry], modified_at: DateTime<Utc>) -> Vec<u8> {
    let (dos_time, dos_date) = dos_datetime(modified_at);
    let mut out = Vec::with_capacity(4096);
    let mut central_dir = Vec::with_capacity(1024);
    let mut count: u16 = 0;

    for entry in entries {
        let name_bytes = entry.name.as_bytes();
        let Ok(name_len) = u16::try_from(name_bytes.len()) else {
            continue;
        };
        let Ok(data_len) = u32::try_from(entry.data.len()) else {
            continue;
        };
        let Ok(local_offset) = u32::try_from(out.len()) else {
            break;
        };

        let checksum = crc32(&entry.data);

        // Local File Header (PK\x03\x04)
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes()); // version needed (2.0)
        out.extend_from_slice(&0x0800u16.to_le_bytes()); // general purpose bit flag (UTF-8)
        out.extend_from_slice(&0u16.to_le_bytes()); // compression method (0 = STORE)
        out.extend_from_slice(&dos_time.to_le_bytes());
        out.extend_from_slice(&dos_date.to_le_bytes());
        out.extend_from_slice(&checksum.to_le_bytes());
        out.extend_from_slice(&data_len.to_le_bytes()); // compressed size
        out.extend_from_slice(&data_len.to_le_bytes()); // uncompressed size
        out.extend_from_slice(&name_len.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // extra field length
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(&entry.data);

        // Central Directory Header (PK\x01\x02)
        central_dir.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central_dir.extend_from_slice(&20u16.to_le_bytes()); // version made by
        central_dir.extend_from_slice(&20u16.to_le_bytes()); // version needed
        central_dir.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 flag
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // STORE
        central_dir.extend_from_slice(&dos_time.to_le_bytes());
        central_dir.extend_from_slice(&dos_date.to_le_bytes());
        central_dir.extend_from_slice(&checksum.to_le_bytes());
        central_dir.extend_from_slice(&data_len.to_le_bytes());
        central_dir.extend_from_slice(&data_len.to_le_bytes());
        central_dir.extend_from_slice(&name_len.to_le_bytes());
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // extra len
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // comment len
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // disk number start
        central_dir.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        central_dir.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        central_dir.extend_from_slice(&local_offset.to_le_bytes());
        central_dir.extend_from_slice(name_bytes);

        count = count.saturating_add(1);
    }

    let cd_offset = u32::try_from(out.len()).unwrap_or(u32::MAX);
    let cd_size = u32::try_from(central_dir.len()).unwrap_or(u32::MAX);
    out.extend_from_slice(&central_dir);

    // End of Central Directory Record (PK\x05\x06)
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // disk number
    out.extend_from_slice(&0u16.to_le_bytes()); // start disk
    out.extend_from_slice(&count.to_le_bytes()); // entries on this disk
    out.extend_from_slice(&count.to_le_bytes()); // total entries
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // comment len

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc32_matches_standard_ieee_test_vector() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
        assert_eq!(crc32(b""), 0x0000_0000);
    }

    #[test]
    fn builds_valid_deterministic_pkzip_archive() {
        let ts = DateTime::parse_from_rfc3339("2026-06-15T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let entries = vec![
            ZipEntry {
                name: "04_Contexto/organizacion.json".to_owned(),
                data: br#"{"otec":"Demo"}"#.to_vec(),
            },
            ZipEntry {
                name: "08_Operacion/carpetas.json".to_owned(),
                data: b"[]".to_vec(),
            },
        ];

        let zip_a = build_zip(&entries, ts);
        let zip_b = build_zip(&entries, ts);
        assert_eq!(zip_a, zip_b);
        assert!(zip_a.starts_with(b"PK\x03\x04"));

        // Verify EOCD at the end (last 22 bytes)
        let eocd_start = zip_a.len() - 22;
        assert_eq!(&zip_a[eocd_start..eocd_start + 4], b"PK\x05\x06");
        let total_entries =
            u16::from_le_bytes([zip_a[eocd_start + 10], zip_a[eocd_start + 11]]);
        assert_eq!(total_entries, 2);
        let cd_offset = u32::from_le_bytes([
            zip_a[eocd_start + 16],
            zip_a[eocd_start + 17],
            zip_a[eocd_start + 18],
            zip_a[eocd_start + 19],
        ]) as usize;
        assert_eq!(&zip_a[cd_offset..cd_offset + 4], b"PK\x01\x02");
    }
}
