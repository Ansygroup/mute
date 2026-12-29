//! Update-manifest verifier: the policy half of Mute's desktop updater,
//! re-expressed as a pure, fail-closed check behind a stable interface.
//!
//! What this mirrors (read from desktop/main/updates.mjs on the local
//! snapshot, base 7afdf68; NOT re-verified against fresh main):
//! strict `x.y.z` versions with no leading zeros, candidate strictly newer
//! than current, lowercase-hex sha256 + positive safe-integer byte counts,
//! 40-hex source commit, per-platform file names and signing modes, and
//! Linux updates coming only from the pinned public release (no custom
//! source URL). Nothing here fetches anything: the caller still owns
//! transport, TLS, and the pinned repository. This module decides whether
//! already-fetched metadata, and optionally the downloaded file, match.
//!
//! Trust position, plainly: metadata/policy checks here can enforce now.
//! The file-hash check uses hand-rolled SHA-256 (see sha256.rs) and is a
//! defence-in-depth second check beside the existing digest comparison,
//! never the sole root of trust, until a vetted SHA-256 replaces it.

use crate::sha256::{ct_eq, parse_hex, Sha256};
use std::fs::File;
use std::io::Read;
use std::path::Path;

/// Hard cap on a single update artifact. Mute desktop artifacts are far
/// below this; the cap exists so a hostile manifest cannot make the
/// verifier stream unbounded data. Caller may pass a smaller cap.
pub const MAX_ARTIFACT_BYTES: u64 = 4 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Platform {
    LinuxX64,
    LinuxX64Rpm,
    Win32X64,
    DarwinArm64,
    DarwinX64,
}

impl Platform {
    pub fn parse(text: &str) -> Option<Platform> {
        Some(match text {
            "linux-x64" => Platform::LinuxX64,
            "linux-x64-rpm" => Platform::LinuxX64Rpm,
            "win32-x64" => Platform::Win32X64,
            "darwin-arm64" => Platform::DarwinArm64,
            "darwin-x64" => Platform::DarwinX64,
            _ => return None,
        })
    }
    pub fn as_str(&self) -> &'static str {
        match self {
            Platform::LinuxX64 => "linux-x64",
            Platform::LinuxX64Rpm => "linux-x64-rpm",
            Platform::Win32X64 => "win32-x64",
            Platform::DarwinArm64 => "darwin-arm64",
            Platform::DarwinX64 => "darwin-x64",
        }
    }
    /// Signing modes the manifest may declare for this platform, mirroring
    /// updates.mjs: Linux declares none (integrity is the pinned release +
    /// digest), Windows `unsigned|artifact-signing`, macOS
    /// `self-signed|developer-id`. A mode that does not belong to the
    /// platform is rejected, not ignored.
    fn signing_modes(&self) -> &'static [&'static str] {
        match self {
            Platform::LinuxX64 | Platform::LinuxX64Rpm => &["none"],
            Platform::Win32X64 => &["unsigned", "artifact-signing"],
            Platform::DarwinArm64 | Platform::DarwinX64 => &["self-signed", "developer-id"],
        }
    }
}

/// Strict `x.y.z`: decimal, no leading zeros, no sign, no prerelease/build
/// suffix, each part fits u32. Same shape as updates.mjs `versionPattern`,
/// plus the safe-integer guard.
pub fn parse_version(text: &str) -> Option<[u32; 3]> {
    let mut parts = [0u32; 3];
    let mut count = 0;
    for piece in text.split('.') {
        if count >= 3 || piece.is_empty() || piece.len() > 10 {
            return None;
        }
        if piece.len() > 1 && piece.starts_with('0') {
            return None;
        }
        if !piece.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        parts[count] = piece.parse::<u32>().ok()?;
        count += 1;
    }
    if count != 3 {
        return None;
    }
    Some(parts)
}

#[derive(Debug, Clone)]
pub struct Manifest<'a> {
    pub current_version: &'a str,
    pub version: &'a str,
    pub platform: Platform,
    /// Artifact file name as published, e.g. `mute-Setup-x64.exe`.
    pub file: &'a str,
    pub bytes: u64,
    pub sha256_hex: &'a str,
    /// 40-hex source commit the release was built from.
    pub source_hex: &'a str,
    pub signing: &'a str,
    /// Digest of the artifact already installed, if known. Same version
    /// with a different digest is a replay/republish and is rejected even
    /// though the version check alone would also reject it; the distinct
    /// reason makes the event auditable.
    pub installed_sha256_hex: Option<&'a str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reject {
    BadCurrentVersion,
    BadVersion,
    NotNewer,
    SameVersionDifferentDigest,
    BadFileName,
    BadBytes,
    BadDigest,
    BadSource,
    BadSigningMode,
    FileMissing,
    FileNotRegular,
    FileSizeMismatch,
    FileDigestMismatch,
    FileUnreadable,
}

impl Reject {
    pub fn reason(&self) -> &'static str {
        match self {
            Reject::BadCurrentVersion => "bad-current-version",
            Reject::BadVersion => "bad-version",
            Reject::NotNewer => "not-newer",
            Reject::SameVersionDifferentDigest => "same-version-different-digest",
            Reject::BadFileName => "bad-file-name",
            Reject::BadBytes => "bad-bytes",
            Reject::BadDigest => "bad-digest",
            Reject::BadSource => "bad-source",
            Reject::BadSigningMode => "bad-signing-mode",
            Reject::FileMissing => "file-missing",
            Reject::FileNotRegular => "file-not-regular",
            Reject::FileSizeMismatch => "file-size-mismatch",
            Reject::FileDigestMismatch => "file-digest-mismatch",
            Reject::FileUnreadable => "file-unreadable",
        }
    }
}

/// File names are bare names from a fixed shape: no separators, no `..`,
/// no leading dot/dash, bounded length, conservative charset. The exact
/// expected name per platform stays the caller's check (it knows which
/// artifact slot it is verifying); this stops path escape if a name is
/// ever joined onto a directory.
fn file_name_ok(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && !name.starts_with('.')
        && !name.starts_with('-')
        && !name.contains("..")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_' | b'+'))
}

/// Verify manifest metadata only. Returns the parsed digest on success so
/// the caller can hand it to `verify_file` without re-parsing.
pub fn verify_manifest(m: &Manifest) -> Result<[u8; 32], Reject> {
    let current = parse_version(m.current_version).ok_or(Reject::BadCurrentVersion)?;
    let version = parse_version(m.version).ok_or(Reject::BadVersion)?;
    let digest = parse_hex::<32>(m.sha256_hex).ok_or(Reject::BadDigest)?;
    if version == current {
        if let Some(installed) = m.installed_sha256_hex {
            let installed = parse_hex::<32>(installed).ok_or(Reject::BadDigest)?;
            if !ct_eq(&installed, &digest) {
                return Err(Reject::SameVersionDifferentDigest);
            }
        }
        return Err(Reject::NotNewer);
    }
    if version < current {
        return Err(Reject::NotNewer);
    }
    if !file_name_ok(m.file) {
        return Err(Reject::BadFileName);
    }
    if m.bytes == 0 || m.bytes > MAX_ARTIFACT_BYTES {
        return Err(Reject::BadBytes);
    }
    if parse_hex::<20>(m.source_hex).is_none() {
        return Err(Reject::BadSource);
    }
    if !m.platform.signing_modes().contains(&m.signing) {
        return Err(Reject::BadSigningMode);
    }
    Ok(digest)
}

/// Stream a downloaded artifact and check size + digest. Fail-closed on
/// every error. Linux-first notes: symlinks are refused via
/// `symlink_metadata` before opening, and the opened file must be a
/// regular file whose length still matches after hashing. There is a
/// residual TOCTOU window between the symlink check and open that std
/// cannot close without O_NOFOLLOW (no libc crate by design); the digest
/// check bounds the damage to "the bytes hashed are the bytes checked",
/// and the caller must install from the same path it verified, promptly.
pub fn verify_file(path: &Path, expected_bytes: u64, expected: &[u8; 32]) -> Result<(), Reject> {
    let link_meta = std::fs::symlink_metadata(path).map_err(|_| Reject::FileMissing)?;
    if link_meta.file_type().is_symlink() || !link_meta.is_file() {
        return Err(Reject::FileNotRegular);
    }
    if link_meta.len() != expected_bytes {
        return Err(Reject::FileSizeMismatch);
    }
    let mut file = File::open(path).map_err(|_| Reject::FileUnreadable)?;
    let meta = file.metadata().map_err(|_| Reject::FileUnreadable)?;
    if !meta.is_file() || meta.len() != expected_bytes {
        return Err(Reject::FileSizeMismatch);
    }
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total: u64 = 0;
    loop {
        let n = file.read(&mut buf).map_err(|_| Reject::FileUnreadable)?;
        if n == 0 {
            break;
        }
        total = total
            .checked_add(n as u64)
            .ok_or(Reject::FileSizeMismatch)?;
        if total > expected_bytes {
            return Err(Reject::FileSizeMismatch);
        }
        hasher.update(&buf[..n]);
    }
    if total != expected_bytes {
        return Err(Reject::FileSizeMismatch);
    }
    if !ct_eq(&hasher.finalize(), expected) {
        return Err(Reject::FileDigestMismatch);
    }
    Ok(())
}
