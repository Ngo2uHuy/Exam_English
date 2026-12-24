//! Ảnh cho tin VOA và bìa sách Gutenberg: trích URL từ RSS/HTML và proxy có danh sách host cho phép.

use super::{FetchError, VOA_PUBLIC, allowed, fetch_within, is_wire_credit, remove_blocks};
use crate::{
    api::{ApiError, AppState},
    auth::CurrentUser,
    config::Config,
    youtube::{clip, strip_tags, unescape},
};
use axum::{
    extract::{Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::time::Duration;

const VOA_IMAGE_HOSTS: [&str; 1] = ["gdb.voanews.com"];
const COVER_HOSTS: [&str; 1] = ["www.gutenberg.org"];
const GUTENBERG_PUBLIC: &str = "https://www.gutenberg.org";
const MAX_IMAGE_BYTES: usize = 2 * 1024 * 1024;
const IMAGE_TIMEOUT: Duration = Duration::from_secs(5);

/// Base URLs overridden away from the public sites (test stubs); the public VOA site itself is not an image host.
fn stub_bases(config: &Config) -> Vec<&str> {
    [
        (config.voa_base.as_str(), VOA_PUBLIC),
        (config.gutenberg_base.as_str(), GUTENBERG_PUBLIC),
    ]
    .into_iter()
    .filter(|(base, public)| base != public)
    .map(|(base, _)| base)
    .collect()
}

/// Query strings are refused so one upstream file cannot fill the disk cache under endless keys.
pub(super) fn proxyable(config: &Config, raw: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(raw) else {
        return false;
    };
    url.query().is_none()
        && url.fragment().is_none()
        && (allowed(&url, &VOA_IMAGE_HOSTS, &stub_bases(config))
            || (allowed(&url, &COVER_HOSTS, &[]) && url.path().starts_with("/cache/epub/")))
}

pub(super) fn cover_url(config: &Config, id: &str) -> String {
    format!(
        "{}/cache/epub/{id}/pg{id}.cover.medium.jpg",
        config.gutenberg_base
    )
}

fn sniff(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() > 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

#[derive(Deserialize)]
pub(super) struct ImageQuery {
    u: String,
}

pub(super) async fn image(
    State(s): State<AppState>,
    CurrentUser(_): CurrentUser,
    Query(q): Query<ImageQuery>,
) -> Result<Response, ApiError> {
    let url = reqwest::Url::parse(&q.u)
        .ok()
        .filter(|_| proxyable(&s.config, &q.u))
        .ok_or_else(|| ApiError::bad_request("Địa chỉ ảnh không được phép"))?;
    let key: String = Sha256::digest(url.as_str().as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let path = s.config.image_dir.join(&key);
    if let Ok(bytes) = tokio::fs::read(&path).await
        && let Some(kind) = sniff(&bytes)
    {
        return Ok(reply(kind, bytes));
    }
    let failed = || ApiError(StatusCode::BAD_GATEWAY, "Không tải được ảnh".into());
    let bases = stub_bases(&s.config);
    let fetch = fetch_within(
        &s,
        url,
        &[VOA_IMAGE_HOSTS[0], COVER_HOSTS[0]],
        &bases,
        MAX_IMAGE_BYTES,
        IMAGE_TIMEOUT,
    );
    let bytes = match tokio::time::timeout(IMAGE_TIMEOUT, fetch).await {
        Ok(Ok(bytes)) => bytes,
        Ok(Err(FetchError::Status(404))) => return Err(ApiError::not_found()),
        _ => return Err(failed()),
    };
    let kind = sniff(&bytes).ok_or_else(failed)?;
    // Write then rename so a concurrent reader never sees half a file; a full disk only loses the cache.
    let nanos = std::time::UNIX_EPOCH.elapsed().map_or(0, |d| d.as_nanos());
    let part = s.config.image_dir.join(format!("{key}.{nanos}.part"));
    let saved = async {
        tokio::fs::create_dir_all(&s.config.image_dir).await?;
        tokio::fs::write(&part, &bytes).await?;
        tokio::fs::rename(&part, &path).await
    };
    if saved.await.is_err() {
        tracing::warn!("reading image could not be cached");
        let _ = tokio::fs::remove_file(&part).await;
    }
    Ok(reply(kind, bytes))
}

fn reply(kind: &'static str, bytes: Vec<u8>) -> Response {
    (
        [
            (header::CONTENT_TYPE, kind),
            (header::CACHE_CONTROL, "private, max-age=604800"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    )
        .into_response()
}

// ---------------------------------------------------------------- extraction

#[derive(Debug, Clone, PartialEq)]
pub(super) struct Picture {
    pub url: String,
    pub alt: String,
    pub caption: String,
}

impl Picture {
    pub fn json(&self, kind: &str) -> Value {
        let mut v = json!({"type":kind,"url":self.url,"alt":self.alt});
        if !self.caption.is_empty() {
            v["caption"] = json!(self.caption);
        }
        v
    }

    /// VOA serves one photo under several `_w<width>_…` suffixes.
    pub fn same_photo(&self, url: &str) -> bool {
        let stem = |u: &str| u.rsplit_once("_w").map_or(u, |(s, _)| s).to_string();
        stem(&self.url) == stem(url)
    }
}

/// `name="…"` inside one tag; the leading space keeps `src` from matching `data-src`.
fn attr(tag: &str, name: &str) -> Option<String> {
    let at = tag.find(&format!(" {name}=\""))? + name.len() + 3;
    Some(unescape(&tag[at..at + tag[at..].find('"')?]))
}

fn tags<'a>(html: &'a str, open: &'a str) -> impl Iterator<Item = &'a str> {
    html.match_indices(open)
        .map(|(i, _)| &html[i..i + html[i..].find('>').unwrap_or(0)])
}

fn web_url(raw: &str) -> Option<String> {
    let url = reqwest::Url::parse(raw.trim()).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.to_string())
}

pub(super) fn rss_image(item: &str) -> Option<String> {
    ["<enclosure ", "<media:content ", "<media:thumbnail "]
        .into_iter()
        .find_map(|open| {
            tags(item, open).find_map(|tag| {
                let kind = attr(tag, "type");
                let image = match &kind {
                    Some(t) => t.starts_with("image/"),
                    None => {
                        open != "<enclosure "
                            && attr(tag, "medium").is_none_or(|medium| medium == "image")
                    }
                };
                image.then(|| web_url(&attr(tag, "url")?)).flatten()
            })
        })
}

pub(super) fn og_image(html: &str) -> Option<String> {
    html.match_indices("<meta ").find_map(|(i, _)| {
        let tag = &html[i..i + html[i..].find('>')?];
        (attr(tag, "property")? == "og:image")
            .then(|| web_url(&attr(tag, "content")?))
            .flatten()
    })
}

/// Agency photos are not public domain even when the article text is.
fn third_party(text: &str) -> bool {
    is_wire_credit(text)
        || text
            .split(|c: char| !c.is_alphanumeric())
            .any(|w| matches!(w, "AP" | "AFP" | "Getty"))
}

fn figure(block: &str) -> Option<Picture> {
    let tag = tags(block, "<img ").next()?;
    let raw = attr(tag, "data-src").or_else(|| attr(tag, "src"))?;
    // Inline images are embedded as 250px thumbnails.
    let url = web_url(&raw.replace("_w250_", "_w650_"))?;
    let alt = attr(tag, "alt").unwrap_or_default();
    let caption = block
        .find("<figcaption")
        .and_then(|i| {
            let rest = &block[i..];
            let body = &rest[rest.find('>')? + 1..];
            Some(&body[..body.find("</figcaption>")?])
        })
        .map(|c| {
            unescape(&strip_tags(c))
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default();
    // "Quiz - …" figures are the thumbnail of an embedded quiz, not an illustration.
    if alt.starts_with("Quiz - ") || third_party(&alt) || third_party(&caption) {
        return None;
    }
    Some(Picture {
        url,
        alt: clip(&alt, 200),
        caption: clip(&caption, 300),
    })
}

/// Replaces every `<figure>` with a marker paragraph so its position survives the text extraction.
pub(super) fn mark_figures(html: &str) -> (String, Vec<Picture>) {
    let (mut out, mut found, mut rest) = (String::with_capacity(html.len()), vec![], html);
    while let Some(start) = rest.find("<figure") {
        let Some(end) = rest[start..].find("</figure>") else {
            break;
        };
        let end = start + end + "</figure>".len();
        out.push_str(&rest[..start]);
        if let Some(picture) = figure(&remove_blocks(&rest[start..end], "script")) {
            out.push_str(&format!("<p data-figure=\"{}\"></p>", found.len()));
            found.push(picture);
        }
        rest = &rest[end..];
    }
    out.push_str(rest);
    (out, found)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> Config {
        let mut c = Config::from_env();
        c.voa_base = VOA_PUBLIC.into();
        c.gutenberg_base = GUTENBERG_PUBLIC.into();
        c
    }

    #[test]
    fn only_image_hosts_over_https_are_proxied() {
        let c = config();
        for ok in [
            "https://gdb.voanews.com/a_w800_h450.jpg",
            "https://www.gutenberg.org/cache/epub/11/pg11.cover.medium.jpg",
        ] {
            assert!(proxyable(&c, ok), "{ok}");
        }
        for bad in [
            "http://gdb.voanews.com/a.jpg",
            "https://gdb.voanews.com.evil.example/a.jpg",
            "https://user@gdb.voanews.com/a.jpg",
            "https://gdb.voanews.com:8443/a.jpg",
            "https://gdb.voanews.com/a.jpg?n=1",
            "https://learningenglish.voanews.com/logo.png",
            "https://www.gutenberg.org/ebooks/11",
            "https://gutendex.com/cache/epub/1.jpg",
            "http://127.0.0.1:80/a.jpg",
            "file:///etc/passwd",
            "/relative.jpg",
        ] {
            assert!(!proxyable(&c, bad), "{bad}");
        }
    }

    #[test]
    fn magic_bytes_decide_the_type() {
        assert_eq!(sniff(&[0xff, 0xd8, 0xff, 0xe0]), Some("image/jpeg"));
        assert_eq!(sniff(b"\x89PNG\r\n\x1a\nxx"), Some("image/png"));
        assert_eq!(sniff(b"GIF89a.."), Some("image/gif"));
        assert_eq!(sniff(b"RIFF0000WEBPVP8 "), Some("image/webp"));
        for bad in [&b"<html>"[..], b"<svg xmlns=", b"RIFF0000WAVEfmt ", b""] {
            assert_eq!(sniff(bad), None);
        }
    }

    #[test]
    fn rss_and_page_images_are_found() {
        let item = r#"<enclosure url="https://gdb.voanews.com/a.mp3" type="audio/mpeg"/><media:thumbnail url="https://gdb.voanews.com/t.jpg"/>"#;
        assert_eq!(
            rss_image(item).as_deref(),
            Some("https://gdb.voanews.com/t.jpg")
        );
        let item =
            r#"<enclosure url="https://gdb.voanews.com/e.jpg" length="0" type="image/jpeg"/>"#;
        assert_eq!(
            rss_image(item).as_deref(),
            Some("https://gdb.voanews.com/e.jpg")
        );
        assert_eq!(rss_image("<title>x</title>"), None);
        let html = r#"<meta content="x" property="og:site_name"></meta><meta content="https://gdb.voanews.com/og.jpg" property="og:image"></meta>"#;
        assert_eq!(
            og_image(html).as_deref(),
            Some("https://gdb.voanews.com/og.jpg")
        );
    }

    #[test]
    fn figures_keep_captions_and_drop_agency_or_quiz_images() {
        let html = concat!(
            r#"a<figure><img data-src="https://gdb.voanews.com/x_w250_r1.jpg" alt="Plane"/><figcaption><p>The <b>first</b> plane</p></figcaption></figure>b"#,
            r#"<figure><img src="https://gdb.voanews.com/y.jpg" alt=""/><figcaption>AP Photo</figcaption></figure>"#,
            r#"<figure><img src="https://gdb.voanews.com/z.jpg" alt="Quiz - Plane"/></figure>"#,
            r#"<figure><figcaption>no image</figcaption></figure>c"#
        );
        let (out, found) = mark_figures(html);
        assert_eq!(out, r#"a<p data-figure="0"></p>bc"#);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].url, "https://gdb.voanews.com/x_w650_r1.jpg");
        assert_eq!(found[0].caption, "The first plane");
        assert!(found[0].same_photo("https://gdb.voanews.com/x_w1200_h630.jpg"));
    }
}
