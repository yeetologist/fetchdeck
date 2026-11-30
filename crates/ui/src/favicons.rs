//! Disk-cached hoster favicon fetching and colored monogram fallbacks.

use std::collections::HashMap;
use std::net::IpAddr;
use std::path::Path;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use gpui_kit::component::{Icon, IconName};
use gpui_kit::{AnyElement, Image, ImageFormat, IntoElement, ParentElement, Styled, div, img, px};

const MAX_FAVICON_BYTES: usize = 256 * 1024;
const FETCH_TIMEOUT: Duration = Duration::from_secs(6);
const PNG_MAGIC: &[u8] = b"\x89PNG\r\n\x1a\n";
const CACHE_EXTS: [&str; 5] = ["png", "jpg", "webp", "gif", "bmp"];
const BADGE_PALETTE: [u32; 8] = [
    0x0025_63eb, // blue
    0x007c_3aed, // violet
    0x0005_9669, // emerald
    0x00d9_7706, // amber
    0x00dc_2626, // red
    0x0008_91b2, // cyan
    0x00db_2777, // pink
    0x004f_46e5, // indigo
];

#[derive(Clone)]
pub enum FaviconEntry {
    Loading,
    Loaded(Arc<Image>),
    Missing,
}

pub type FaviconMap = Arc<RwLock<HashMap<String, FaviconEntry>>>;

#[must_use]
pub fn new_favicon_map() -> FaviconMap {
    Arc::new(RwLock::new(HashMap::new()))
}

/// Normalizes a domain for favicon lookup and cache filenames; rejects IPs, localhost, and invalid names.
#[must_use]
pub fn normalize_host(host: &str) -> Option<String> {
    let trimmed = host.trim().to_ascii_lowercase();
    let stripped = trimmed.strip_prefix("www.").unwrap_or(&trimmed);
    if stripped.is_empty()
        || stripped == "localhost"
        || !stripped.contains('.')
        || stripped.contains("..")
        || stripped.starts_with('.')
        || stripped.ends_with('.')
        || stripped.parse::<IpAddr>().is_ok()
        || !stripped
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-'))
    {
        return None;
    }
    Some(stripped.to_owned())
}

/// Decodes raster favicon bytes (PNG/JPEG/WebP/GIF/BMP, or PNG embedded inside ICO). Rejects SVG.
#[must_use]
pub fn decode_favicon(bytes: &[u8]) -> Option<(ImageFormat, Vec<u8>)> {
    if bytes.is_empty() || bytes.len() > MAX_FAVICON_BYTES {
        return None;
    }
    if bytes.starts_with(PNG_MAGIC) {
        return Some((ImageFormat::Png, bytes.to_vec()));
    }
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Some((ImageFormat::Jpeg, bytes.to_vec()));
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some((ImageFormat::Webp, bytes.to_vec()));
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some((ImageFormat::Gif, bytes.to_vec()));
    }
    if bytes.starts_with(b"BM") {
        return Some((ImageFormat::Bmp, bytes.to_vec()));
    }
    extract_ico_png(bytes).map(|png| (ImageFormat::Png, png))
}

fn extract_ico_png(bytes: &[u8]) -> Option<Vec<u8>> {
    if bytes.len() < 6 || bytes[0] != 0 || bytes[1] != 0 || bytes[2] != 1 || bytes[3] != 0 {
        return None;
    }
    let count = usize::from(u16::from_le_bytes([bytes[4], bytes[5]]));
    let mut best: Option<&[u8]> = None;
    for i in 0..count {
        let dir_start = 6usize.checked_add(i.checked_mul(16)?)?;
        let dir_end = dir_start.checked_add(16)?;
        let entry = bytes.get(dir_start..dir_end)?;
        let size = usize::try_from(u32::from_le_bytes([
            entry[8], entry[9], entry[10], entry[11],
        ]))
        .ok()?;
        let offset = usize::try_from(u32::from_le_bytes([
            entry[12], entry[13], entry[14], entry[15],
        ]))
        .ok()?;
        let end = offset.checked_add(size)?;
        let payload = bytes.get(offset..end)?;
        if payload.starts_with(PNG_MAGIC) && best.is_none_or(|cur| payload.len() > cur.len()) {
            best = Some(payload);
        }
    }
    best.map(ToOwned::to_owned)
}

const fn ext_for(format: ImageFormat) -> &'static str {
    match format {
        ImageFormat::Png => "png",
        ImageFormat::Jpeg => "jpg",
        ImageFormat::Webp => "webp",
        ImageFormat::Gif => "gif",
        ImageFormat::Bmp => "bmp",
        ImageFormat::Svg => "svg",
        ImageFormat::Tiff => "tiff",
        ImageFormat::Ico => "ico",
        ImageFormat::Pnm => "pnm",
    }
}

/// Loads a cached favicon from `cache_dir`, or fetches directly with Google PNG fallback.
pub async fn fetch_favicon(
    client: &reqwest::Client,
    cache_dir: Option<&Path>,
    host: &str,
) -> Option<Arc<Image>> {
    if let Some(dir) = cache_dir {
        for ext in CACHE_EXTS {
            let path = dir.join(format!("{host}.{ext}"));
            if let Ok(bytes) = tokio::fs::read(&path).await
                && let Some((format, data)) = decode_favicon(&bytes)
            {
                return Some(Arc::new(Image::from_bytes(format, data)));
            }
        }
    }
    let urls = [
        format!("https://{host}/favicon.ico"),
        format!("https://www.google.com/s2/favicons?domain={host}&sz=32"),
    ];
    for url in urls {
        let Ok(resp) = client.get(&url).timeout(FETCH_TIMEOUT).send().await else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let Ok(bytes) = resp.bytes().await else {
            continue;
        };
        if let Some((format, data)) = decode_favicon(&bytes) {
            if let Some(dir) = cache_dir
                && tokio::fs::create_dir_all(dir).await.is_ok()
            {
                let path = dir.join(format!("{host}.{}", ext_for(format)));
                let _ = tokio::fs::write(&path, &data).await;
            }
            return Some(Arc::new(Image::from_bytes(format, data)));
        }
    }
    None
}

/// Renders a 16×16 hoster favicon, or a colored monogram badge while loading / when unavailable.
#[must_use]
pub fn host_icon(host: &str, favicons: &FaviconMap) -> AnyElement {
    if let Some(norm) = normalize_host(host)
        && let Ok(map) = favicons.read()
        && let Some(FaviconEntry::Loaded(image)) = map.get(&norm)
    {
        return img(Arc::clone(image))
            .size(px(16.))
            .rounded(px(2.))
            .flex_shrink_0()
            .into_any_element();
    }
    let clean = host
        .trim()
        .strip_prefix("www.")
        .unwrap_or_else(|| host.trim());
    let Some(ch) = clean.chars().find(char::is_ascii_alphanumeric) else {
        return Icon::new(IconName::Globe)
            .size(px(16.))
            .flex_shrink_0()
            .into_any_element();
    };
    let hash = clean.bytes().fold(5381usize, |acc, b| {
        acc.wrapping_mul(33)
            .wrapping_add(usize::from(b.to_ascii_lowercase()))
    });
    let color = BADGE_PALETTE[hash % BADGE_PALETTE.len()];
    div()
        .size(px(16.))
        .rounded(px(3.))
        .flex()
        .items_center()
        .justify_center()
        .flex_shrink_0()
        .bg(gpui_kit::rgb(color))
        .text_color(gpui_kit::white())
        .text_xs()
        .child(ch.to_ascii_uppercase().to_string())
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_host_filters_invalid_and_strips_www() {
        assert_eq!(
            normalize_host("  WWW.Bunkr.CR "),
            Some("bunkr.cr".to_owned())
        );
        assert_eq!(normalize_host("gofile.io"), Some("gofile.io".to_owned()));
        assert_eq!(normalize_host("localhost"), None);
        assert_eq!(normalize_host("127.0.0.1"), None);
        assert_eq!(normalize_host("../evil.com"), None);
        assert_eq!(normalize_host(""), None);
    }

    #[test]
    fn decode_favicon_handles_png_ico_png_and_rejects_svg() {
        let mut png = PNG_MAGIC.to_vec();
        png.extend_from_slice(&[0u8; 16]);
        let (fmt, decoded) = decode_favicon(&png).expect("png");
        assert_eq!(fmt, ImageFormat::Png);
        assert_eq!(decoded, png);

        // Minimal ICO wrapping the PNG at offset 22.
        let mut ico = vec![0, 0, 1, 0, 1, 0];
        let mut entry = [0u8; 16];
        let size = u32::try_from(png.len()).expect("len");
        entry[8..12].copy_from_slice(&size.to_le_bytes());
        entry[12..16].copy_from_slice(&22u32.to_le_bytes());
        ico.extend_from_slice(&entry);
        ico.extend_from_slice(&png);
        let (fmt, decoded) = decode_favicon(&ico).expect("ico with png");
        assert_eq!(fmt, ImageFormat::Png);
        assert_eq!(decoded, png);

        assert!(decode_favicon(b"<svg xmlns='http://www.w3.org/2000/svg'/>").is_none());
        assert!(decode_favicon(&[]).is_none());
    }
}
