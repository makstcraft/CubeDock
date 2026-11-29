//! HTTP: one client with a descriptive User-Agent, JSON responses cached on disk,
//! and verified downloads with progress and cancel.
use crate::error::{AppError, Result};
use crate::fsx::atomic_write;
use futures_util::StreamExt;
use sha1::Digest;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

pub const USER_AGENT: &str = concat!(
    "CubeDock/", env!("CARGO_PKG_VERSION"),
    " (Windows desktop app for hosting Minecraft servers)"
);

#[derive(Clone)]
pub struct Http {
    client: reqwest::Client,
    cache_dir: PathBuf,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Hash<'a> {
    Sha1(&'a str),
    Sha256(&'a str),
    /// Modrinth publishes sha512 (and sha1) for every file.
    Sha512(&'a str),
    /// Only Purpur's API and Jenkins (BuildTools) fingerprints publish md5. Weaker, but it is
    /// what the official source offers, and the download is over HTTPS.
    Md5(&'a str),
}

impl Hash<'_> {
    pub fn expected(&self) -> &str {
        match self { Hash::Sha1(e) | Hash::Sha256(e) | Hash::Sha512(e) | Hash::Md5(e) => e }
    }
}

/// Streaming hasher matching a `Hash` kind.
pub enum Hasher { Sha1(sha1::Sha1), Sha256(sha2::Sha256), Sha512(sha2::Sha512), Md5(md5::Md5) }

impl Hasher {
    pub fn new(h: Hash<'_>) -> Self {
        match h {
            Hash::Sha1(_) => Hasher::Sha1(sha1::Sha1::new()),
            Hash::Sha256(_) => Hasher::Sha256(sha2::Sha256::new()),
            Hash::Sha512(_) => Hasher::Sha512(sha2::Sha512::new()),
            Hash::Md5(_) => Hasher::Md5(md5::Md5::new()),
        }
    }
    pub fn update(&mut self, b: &[u8]) {
        match self { Hasher::Sha1(h) => h.update(b), Hasher::Sha256(h) => h.update(b), Hasher::Sha512(h) => h.update(b), Hasher::Md5(h) => h.update(b) }
    }
    pub fn hex(self) -> String {
        match self {
            Hasher::Sha1(h) => hex::encode(h.finalize()),
            Hasher::Sha256(h) => hex::encode(h.finalize()),
            Hasher::Sha512(h) => hex::encode(h.finalize()),
            Hasher::Md5(h) => hex::encode(h.finalize()),
        }
    }
}

pub fn sha256_file(path: &Path) -> Result<String> {
    let b = std::fs::read(path)?;
    Ok(hex::encode(sha2::Sha256::digest(&b)))
}

impl Http {
    pub fn new(cache_dir: PathBuf) -> Result<Self> {
        let client = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(60))
            .build()
            .map_err(|e| AppError::Other(e.to_string()))?;
        Ok(Self { client, cache_dir })
    }

    fn service(url: &str) -> String {
        reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_else(|| url.into())
    }

    /// GET JSON. Fresh cache (younger than `max_age`) is used without a request.
    /// If the request fails, a stale cache is used rather than failing.
    pub async fn get_json(&self, url: &str, max_age: Duration) -> Result<serde_json::Value> {
        let key = hex::encode(sha2::Sha256::digest(url.as_bytes()));
        let cpath = self.cache_dir.join("http").join(format!("{key}.json"));
        let fresh = std::fs::metadata(&cpath)
            .and_then(|m| m.modified())
            .map(|t| SystemTime::now().duration_since(t).unwrap_or_default() < max_age)
            .unwrap_or(false);
        if fresh {
            if let Ok(b) = std::fs::read(&cpath) {
                if let Ok(v) = serde_json::from_slice(&b) {
                    return Ok(v);
                }
            }
        }
        match self.fetch_json(url).await {
            Ok((v, raw)) => {
                let _ = atomic_write(&cpath, &raw);
                Ok(v)
            }
            Err(e) => match std::fs::read(&cpath).ok().and_then(|b| serde_json::from_slice(&b).ok()) {
                Some(v) => {
                    log::warn!("using cached response for {} after error: {e}", Self::service(url));
                    Ok(v)
                }
                None => Err(e),
            },
        }
    }

    /// GET JSON with no disk cache (for values that must not be stored, like the public IP).
    pub async fn get_json_uncached(&self, url: &str) -> Result<serde_json::Value> {
        Ok(self.fetch_json(url).await?.0)
    }

    async fn fetch_json(&self, url: &str) -> Result<(serde_json::Value, Vec<u8>)> {
        let net = |d: String| AppError::Network { service: Self::service(url), detail: d };
        let r = self.client.get(url).send().await.map_err(|e| net(e.to_string()))?;
        if r.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
            return Err(net("too many requests; try again in a minute".into()));
        }
        if !r.status().is_success() {
            return Err(net(format!("HTTP {}", r.status())));
        }
        let b = r.bytes().await.map_err(|e| net(e.to_string()))?.to_vec();
        let v = serde_json::from_slice(&b).map_err(|e| net(format!("unexpected response: {e}")))?;
        Ok((v, b))
    }

    /// Download `url` to `dest`, verifying `hash`. Writes to `dest.part` first and only renames
    /// after the hash matches, so a failed or cancelled download never leaves a usable-looking file.
    pub async fn download(
        &self,
        url: &str,
        dest: &Path,
        hash: Hash<'_>,
        cancel: &CancellationToken,
        mut progress: impl FnMut(u64, Option<u64>),
    ) -> Result<()> {
        let net = |d: String| AppError::Network { service: Self::service(url), detail: d };
        if let Some(p) = dest.parent() {
            tokio::fs::create_dir_all(p).await?;
        }
        let part = dest.with_extension("part");
        let r = or_cancel(cancel, async { self.client.get(url).send().await.map_err(|e| net(e.to_string())) }).await?;
        if !r.status().is_success() {
            return Err(net(format!("HTTP {}", r.status())));
        }
        let total = r.content_length();
        let mut f = tokio::fs::File::create(&part).await?;
        let mut stream = r.bytes_stream();
        let mut done = 0u64;
        let mut hasher = Hasher::new(hash);
        let res: Result<()> = async {
            loop {
                tokio::select! {
                    biased;
                    _ = cancel.cancelled() => return Err(AppError::Cancelled),
                    chunk = stream.next() => match chunk {
                        None => break,
                        Some(Err(e)) => return Err(net(e.to_string())),
                        Some(Ok(c)) => {
                            hasher.update(&c);
                            f.write_all(&c).await?;
                            done += c.len() as u64;
                            progress(done, total);
                        }
                    }
                }
            }
            f.flush().await?;
            f.sync_all().await?;
            Ok(())
        }
        .await;
        drop(f);
        if let Err(e) = res {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(e);
        }
        let (expected, actual) = (hash.expected(), hasher.hex());
        if !expected.eq_ignore_ascii_case(&actual) {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(AppError::Checksum { expected: expected.to_string(), actual });
        }
        tokio::fs::rename(&part, dest).await?;
        Ok(())
    }
}

/// Hash a file already on disk (used for the shared download cache).
pub fn file_matches(path: &Path, hash: Hash<'_>) -> bool {
    let Ok(b) = std::fs::read(path) else { return false };
    let mut h = Hasher::new(hash);
    h.update(&b);
    h.hex().eq_ignore_ascii_case(hash.expected())
}

impl Http {
    /// GET a small text file (e.g. a Maven `.sha256` next to an artifact). Not cached.
    pub async fn get_text(&self, url: &str) -> Result<String> {
        let net = |d: String| AppError::Network { service: Self::service(url), detail: d };
        let r = self.client.get(url).send().await.map_err(|e| net(e.to_string()))?;
        if !r.status().is_success() {
            return Err(net(format!("HTTP {}", r.status())));
        }
        let b = r.bytes().await.map_err(|e| net(e.to_string()))?;
        if b.len() > 4 * 1024 * 1024 { return Err(net("answer too large".into())); }
        Ok(String::from_utf8_lossy(&b).into_owned())
    }

    /// GET a small binary file (icons), refusing anything over `max` bytes. Not cached here.
    pub async fn get_bytes(&self, url: &str, max: usize) -> Result<Vec<u8>> {
        let net = |d: String| AppError::Network { service: Self::service(url), detail: d };
        let r = self.client.get(url).timeout(std::time::Duration::from_secs(20)).send().await.map_err(|e| net(e.to_string()))?;
        if !r.status().is_success() { return Err(net(format!("HTTP {}", r.status()))); }
        if r.content_length().is_some_and(|n| n as usize > max) { return Err(net("file too large".into())); }
        let mut out = Vec::new();
        let mut s = r.bytes_stream();
        while let Some(c) = s.next().await {
            let c = c.map_err(|e| net(e.to_string()))?;
            out.extend_from_slice(&c);
            if out.len() > max { return Err(net("file too large".into())); }
        }
        Ok(out)
    }

    /// POST JSON and read JSON (Modrinth's hash lookups). Not cached.
    /// POST JSON and return the status and, for 429, the seconds to wait (Retry-After).
    /// The URL is never logged or put into errors (webhook URLs are secrets).
    pub async fn post_status(&self, url: &str, body: &serde_json::Value) -> Result<(u16, Option<f64>)> {
        let r = self.client.post(url).json(body).timeout(std::time::Duration::from_secs(15)).send().await
            .map_err(|e| AppError::Network { service: Self::service(url), detail: if e.is_timeout() { "timed out".into() } else { "couldn't connect".into() } })?;
        let wait = r.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok());
        Ok((r.status().as_u16(), wait))
    }

    pub async fn post_json(&self, url: &str, body: &serde_json::Value) -> Result<serde_json::Value> {
        let net = |d: String| AppError::Network { service: Self::service(url), detail: d };
        let r = self.client.post(url).json(body).send().await.map_err(|e| net(e.to_string()))?;
        if r.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
            return Err(net("too many requests; try again in a minute".into()));
        }
        if !r.status().is_success() {
            return Err(net(format!("HTTP {}", r.status())));
        }
        r.json().await.map_err(|e| net(e.to_string()))
    }
}

/// Run `f`, but return `Cancelled` as soon as `cancel` fires. Only for steps that leave nothing
/// half-written behind when dropped (network requests, reads).
pub async fn or_cancel<T>(cancel: &CancellationToken, f: impl std::future::Future<Output = Result<T>>) -> Result<T> {
    tokio::select! {
        biased;
        _ = cancel.cancelled() => Err(AppError::Cancelled),
        r = f => r,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_hash_check() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("f");
        std::fs::write(&p, b"abc").unwrap();
        assert!(file_matches(&p, Hash::Sha1("a9993e364706816aba3e25717850c26c9cd0d89d")));
        assert!(file_matches(&p, Hash::Sha256("BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD")));
        assert!(!file_matches(&p, Hash::Sha256("00")));
        assert!(!file_matches(&d.path().join("missing"), Hash::Sha1("x")));
    }

    /// Serves one fixed body over a local socket so download verification is tested for real.
    async fn serve(body: &'static [u8], truncate: bool) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut buf = [0u8; 1024];
            let _ = s.read(&mut buf).await;
            let len = body.len();
            let sent = if truncate { &body[..len / 2] } else { body };
            let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n");
            let _ = s.write_all(head.as_bytes()).await;
            let _ = s.write_all(sent).await;
        });
        format!("http://{addr}/f")
    }

    #[tokio::test]
    async fn download_verifies() {
        let d = tempfile::tempdir().unwrap();
        let http = Http::new(d.path().join("c")).unwrap();
        let tok = CancellationToken::new();
        let good = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

        let url = serve(b"abc", false).await;
        let dest = d.path().join("ok.bin");
        http.download(&url, &dest, Hash::Sha256(good), &tok, |_, _| {}).await.unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"abc");

        let url = serve(b"abc", false).await;
        let bad = d.path().join("bad.bin");
        let e = http.download(&url, &bad, Hash::Sha256("00ff"), &tok, |_, _| {}).await.unwrap_err();
        assert!(matches!(e, AppError::Checksum { .. }));
        assert!(!bad.exists() && !bad.with_extension("part").exists());

        let url = serve(b"abcdefgh", true).await;
        let tr = d.path().join("trunc.bin");
        assert!(http.download(&url, &tr, Hash::Sha256(good), &tok, |_, _| {}).await.is_err());
        assert!(!tr.exists());

        let url = serve(b"abc", false).await;
        let c = CancellationToken::new();
        c.cancel();
        let cx = d.path().join("cx.bin");
        let e = http.download(&url, &cx, Hash::Sha256(good), &c, |_, _| {}).await.unwrap_err();
        assert!(matches!(e, AppError::Cancelled));
        assert!(!cx.exists());
    }
}

