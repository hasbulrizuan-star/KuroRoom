use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RawPreviewResult {
    pub path: String,
    pub ok: bool,
    pub mode: String,
    pub size_bytes: usize,
    pub output_preview_path: Option<String>,
    pub error: Option<String>,
}

/// Instant header-first RAW embedded preview extractor in native Rust.
/// Uses zero-copy seeks for Fujifilm .RAF and scans only bounded preview headers.
pub fn extract_single_raw_preview(raw_path: &str, cache_dir: &str) -> RawPreviewResult {
    let p = Path::new(raw_path);
    let mut file = match File::open(p) {
        Ok(f) => f,
        Err(e) => {
            return RawPreviewResult {
                path: raw_path.to_string(),
                ok: false,
                mode: "error".into(),
                size_bytes: 0,
                output_preview_path: None,
                error: Some(e.to_string()),
            }
        }
    };

    let file_len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut head = vec![0u8; file_len.min(262_144) as usize];
    if file.read_exact(&mut head).is_err() && head.is_empty() {
        return RawPreviewResult {
            path: raw_path.to_string(),
            ok: false,
            mode: "error".into(),
            size_bytes: 0,
            output_preview_path: None,
            error: Some("Unable to read header".into()),
        };
    }

    let mut jpeg_slice: Option<(Vec<u8>, &'static str)> = None;

    // 1. Fujifilm .RAF instant header jump (0x54 offset, 0x58 length BE)
    if head.len() > 0x60 && &head[0..15] == b"FUJIFILMCCD-RAW" {
        let j_off = u32::from_be_bytes([head[0x54], head[0x55], head[0x56], head[0x57]]) as u64;
        let j_len = u32::from_be_bytes([head[0x58], head[0x59], head[0x5a], head[0x5b]]) as usize;
        if j_off > 0 && j_len > 4096 && j_off + j_len as u64 <= file_len {
            if file.seek(SeekFrom::Start(j_off)).is_ok() {
                let mut buf = vec![0u8; j_len];
                if file.read_exact(&mut buf).is_ok() {
                    jpeg_slice = Some((buf, "raf-jpeg"));
                }
            }
        }
    }

    // 2. Bounded fast scan of first 12 MB for largest SOI..EOI JPEG stream
    if jpeg_slice.is_none() {
        let scan_len = file_len.min(12 * 1024 * 1024) as usize;
        let mut buf = vec![0u8; scan_len];
        if file.seek(SeekFrom::Start(0)).is_ok() {
            let n = file.read(&mut buf).unwrap_or(0);
            buf.truncate(n);
            if let Some((start, end)) = find_largest_jpeg(&buf) {
                jpeg_slice = Some((buf[start..end].to_vec(), "scanned-jpeg"));
            }
        }
    }

    match jpeg_slice {
        Some((bytes, mode)) => {
            let stem = p
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("preview");
            let out_dir = Path::new(cache_dir);
            let _ = std::fs::create_dir_all(out_dir);
            let out_path = out_dir.join(format!("{}_preview.jpg", stem));
            match std::fs::write(&out_path, &bytes) {
                Ok(_) => RawPreviewResult {
                    path: raw_path.to_string(),
                    ok: true,
                    mode: mode.into(),
                    size_bytes: bytes.len(),
                    output_preview_path: Some(out_path.to_string_lossy().to_string()),
                    error: None,
                },
                Err(e) => RawPreviewResult {
                    path: raw_path.to_string(),
                    ok: false,
                    mode: "write-error".into(),
                    size_bytes: 0,
                    output_preview_path: None,
                    error: Some(e.to_string()),
                },
            }
        }
        None => RawPreviewResult {
            path: raw_path.to_string(),
            ok: false,
            mode: "none".into(),
            size_bytes: 0,
            output_preview_path: None,
            error: Some("No embedded JPEG preview found in header".into()),
        },
    }
}

fn is_displayable_jpeg(bytes: &[u8], start: usize) -> (bool, bool) {
    if start + 4 > bytes.len() || bytes[start] != 0xff || bytes[start + 1] != 0xd8 {
        return (false, false);
    }
    let limit = (start + 65_536).min(bytes.len().saturating_sub(1));
    let mut i = start + 2;
    let mut has_jfif_or_exif = false;
    let mut adobe_rgb_raw = false;
    let mut sof_ok = false;

    while i < limit {
        if bytes[i] != 0xff {
            return (false, false);
        }
        while i < limit && bytes[i] == 0xff {
            i += 1;
        }
        if i >= limit {
            return (false, false);
        }
        let marker = bytes[i];
        i += 1;
        if marker == 0x00 || marker == 0x01 || (0xd0..=0xd7).contains(&marker) {
            continue;
        }
        if marker == 0xd9 || marker == 0xda {
            break;
        }
        if i + 2 > limit {
            return (false, false);
        }
        let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
        if seg_len < 2 || i + seg_len > bytes.len() {
            return (false, false);
        }
        if marker == 0xe0 && seg_len >= 6 && &bytes[i + 2..i + 6] == b"JFIF" {
            has_jfif_or_exif = true;
        } else if marker == 0xe1 && seg_len >= 6 && &bytes[i + 2..i + 6] == b"Exif" {
            has_jfif_or_exif = true;
        } else if marker == 0xee && seg_len >= 14 && &bytes[i + 2..i + 7] == b"Adobe" {
            if bytes[i + 13] == 0 {
                adobe_rgb_raw = true;
            }
        } else if matches!(
            marker,
            0xc3 | 0xc5 | 0xc6 | 0xc7 | 0xc9 | 0xca | 0xcb | 0xcd | 0xce | 0xcf
        ) {
            return (false, false);
        } else if matches!(marker, 0xc0 | 0xc1 | 0xc2) {
            if seg_len < 11 {
                return (false, false);
            }
            let precision = bytes[i + 2];
            let h = u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]);
            let w = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]);
            let comps = bytes[i + 7];
            if precision != 8 || comps != 3 || w < 160 || h < 120 {
                return (false, false);
            }
            sof_ok = true;
        }
        i += seg_len;
    }

    (sof_ok && !adobe_rgb_raw, has_jfif_or_exif)
}

fn find_largest_jpeg(bytes: &[u8]) -> Option<(usize, usize)> {
    let mut best: Option<(usize, usize, bool)> = None;
    let mut i = 0;
    let len = bytes.len();

    while i + 4 < len {
        if bytes[i] == 0xff
            && bytes[i + 1] == 0xd8
            && bytes[i + 2] == 0xff
            && matches!(bytes[i + 3], 0xe0 | 0xe1 | 0xdb | 0xc0 | 0xc2)
        {
            let (ok, has_hdr) = is_displayable_jpeg(bytes, i);
            if !ok {
                i += 4;
                continue;
            }
            if let Some(end) = find_jpeg_end(bytes, i) {
                let sz = end - i;
                if sz >= 16_384 {
                    let replace = match best {
                        None => true,
                        Some((bs, be, bh)) => {
                            if has_hdr != bh {
                                has_hdr
                            } else {
                                sz > be - bs
                            }
                        }
                    };
                    if replace {
                        best = Some((i, end, has_hdr));
                    }
                }
                i = end;
                continue;
            }
            i += 4;
            continue;
        }
        i += 1;
    }
    best.map(|(s, e, _)| (s, e))
}

fn find_jpeg_end(bytes: &[u8], start: usize) -> Option<usize> {
    let len = bytes.len();
    let mut i = start + 2;
    while i + 1 < len {
        if bytes[i] != 0xff {
            i += 1;
            continue;
        }
        while i < len && bytes[i] == 0xff {
            i += 1;
        }
        if i >= len {
            return None;
        }
        let marker = bytes[i];
        i += 1;
        if marker == 0x00 || marker == 0x01 || (0xd0..=0xd7).contains(&marker) {
            continue;
        }
        if marker == 0xd9 {
            return Some(i);
        }
        if marker == 0xda {
            if i + 2 > len {
                return None;
            }
            let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
            let mut s = i + seg_len;
            while s + 1 < len {
                if bytes[s] == 0xff && bytes[s + 1] == 0xd9 {
                    return Some(s + 2);
                }
                s += 1;
            }
            return None;
        }
        if i + 2 > len {
            return None;
        }
        let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
        if seg_len < 2 {
            return None;
        }
        i += seg_len;
    }
    None
}

/// Parallel batch RAW preview extraction using all available CPU cores via rayon.
pub fn extract_raw_batch_parallel(paths: Vec<String>, cache_dir: String) -> Vec<RawPreviewResult> {
    paths
        .par_iter()
        .map(|p| extract_single_raw_preview(p, &cache_dir))
        .collect()
}
