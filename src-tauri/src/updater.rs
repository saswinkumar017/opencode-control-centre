use std::cmp::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use semver::{Prerelease, Version};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

const CHANNEL: &str = "stable";
const DOWNLOAD_HOST: &str = "github.com";
const DOWNLOAD_PATH_PREFIX: &str = "/saswinkumar017/opencode-control-centre/releases/download/";
const RELEASES_LATEST_URL: &str = "https://github.com/saswinkumar017/opencode-control-centre/releases/latest";
const RELEASES_TAG_PREFIX: &str = "https://github.com/saswinkumar017/opencode-control-centre/releases/tag/v";
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    #[default]
    Idle,
    Checking,
    Available,
    Downloading,
    Ready,
    Installing,
    UpToDate,
    Error,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum StableDecision {
    Update,
    UpToDate,
    DowngradeRefused,
    PrereleaseRefused,
}

/// Stable releases are the only releases this channel will ever install.
/// Prereleases are rejected before version ordering so a newer beta can never
/// enter the stable update path.
fn stable_decision(current: &Version, remote: &Version) -> StableDecision {
    if remote.pre != Prerelease::EMPTY {
        return StableDecision::PrereleaseRefused;
    }
    match remote.cmp(current) {
        Ordering::Greater => StableDecision::Update,
        Ordering::Equal => StableDecision::UpToDate,
        Ordering::Less => StableDecision::DowngradeRefused,
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    date: Option<String>,
    notes: Option<String>,
    release_url: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateError {
    code: String,
    message: String,
    next_step: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    phase: Phase,
    current_version: String,
    channel: String,
    checked_at: Option<u64>,
    last_attempt_at: Option<u64>,
    update: Option<UpdateInfo>,
    progress: Option<Progress>,
    error: Option<UpdateError>,
}

#[derive(Default)]
struct Inner {
    phase: Phase,
    checked_at: Option<u64>,
    last_attempt_at: Option<u64>,
    update: Option<Update>,
    bytes: Option<Vec<u8>>,
    progress: Option<Progress>,
    error: Option<UpdateError>,
}

#[derive(Clone, Default)]
pub struct UpdaterState {
    inner: Arc<Mutex<Inner>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn update_error(code: &str, message: &str, next_step: &str) -> UpdateError {
    UpdateError {
        code: code.to_string(),
        message: message.to_string(),
        next_step: next_step.to_string(),
    }
}

fn current_version() -> Result<Version, UpdateError> {
    Version::parse(env!("CARGO_PKG_VERSION")).map_err(|_| {
        update_error(
            "invalid_app_version",
            "This build has an invalid version number, so updates are disabled.",
            "Install the latest release manually from the Releases page.",
        )
    })
}

fn update_info(update: &Update) -> UpdateInfo {
    let version = update.version.trim_start_matches('v').to_string();
    let date = update
        .raw_json
        .get("pub_date")
        .and_then(|value| value.as_str())
        .map(ToOwned::to_owned);
    UpdateInfo {
        release_url: format!("{RELEASES_TAG_PREFIX}{version}"),
        version,
        date,
        notes: update.body.clone(),
    }
}

impl Inner {
    fn snapshot(&self) -> Snapshot {
        Snapshot {
            phase: self.phase,
            current_version: env!("CARGO_PKG_VERSION").to_string(),
            channel: CHANNEL.to_string(),
            checked_at: self.checked_at,
            last_attempt_at: self.last_attempt_at,
            update: self.update.as_ref().map(update_info),
            progress: self.progress.clone(),
            error: self.error.clone(),
        }
    }

    fn reset_for_check(&mut self) {
        self.phase = Phase::Checking;
        self.checked_at = None;
        self.last_attempt_at = Some(now_ms());
        self.update = None;
        self.bytes = None;
        self.progress = None;
        self.error = None;
    }

    fn set_up_to_date(&mut self) -> Snapshot {
        self.phase = Phase::UpToDate;
        self.checked_at = Some(now_ms());
        self.update = None;
        self.bytes = None;
        self.progress = None;
        self.error = None;
        self.snapshot()
    }

    fn fail(&mut self, error: UpdateError) -> Snapshot {
        self.phase = Phase::Error;
        self.checked_at = None;
        self.update = None;
        self.bytes = None;
        self.progress = None;
        self.error = Some(error);
        self.snapshot()
    }
}

fn fail_locked(inner: &Arc<Mutex<Inner>>, error: UpdateError) -> Snapshot {
    let Ok(mut guard) = inner.lock() else {
        return offline_error_snapshot(error);
    };
    guard.fail(error)
}

fn offline_error_snapshot(error: UpdateError) -> Snapshot {
    Snapshot {
        phase: Phase::Error,
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        channel: CHANNEL.to_string(),
        checked_at: None,
        last_attempt_at: None,
        update: None,
        progress: None,
        error: Some(error),
    }
}

fn validate_download_url(url: &Url) -> Result<(), UpdateError> {
    let trusted = url.scheme() == "https"
        && url.host_str() == Some(DOWNLOAD_HOST)
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && url.path().starts_with(DOWNLOAD_PATH_PREFIX);
    if trusted {
        Ok(())
    } else {
        Err(update_error(
            "untrusted_download_url",
            "The update manifest's download link is not a trusted GitHub HTTPS release URL, so it was refused.",
            "Try again later, or download the installer from the Releases page.",
        ))
    }
}

fn validate_update(current: &Version, update: &Update) -> Result<(), UpdateError> {
    let remote = Version::parse(update.version.trim_start_matches('v')).map_err(|_| {
        update_error(
            "manifest_invalid",
            "The update manifest advertised an invalid version number, so it was refused.",
            "Try again later, or download the installer from the Releases page.",
        )
    })?;
    match stable_decision(current, &remote) {
        StableDecision::Update => {}
        StableDecision::PrereleaseRefused => {
            return Err(update_error(
                "prerelease_refused",
                &format!("The stable channel advertised prerelease v{remote}. Stable updates refuse prereleases."),
                "Wait for a stable release, or open the Releases page to install a build manually.",
            ));
        }
        StableDecision::DowngradeRefused => {
            return Err(update_error(
                "downgrade_refused",
                &format!(
                    "The update manifest advertised older version v{remote} than the installed v{current}. Downgrades are refused."
                ),
                "Keep the current version, or open the Releases page to check for a newer stable release.",
            ));
        }
        StableDecision::UpToDate => {
            return Err(update_error(
                "not_newer",
                &format!("The update manifest advertised v{remote}, which is not newer than the installed v{current}."),
                "Try again later, or open the Releases page to check for a new release.",
            ));
        }
    }
    validate_download_url(&update.download_url)?;
    if update.signature.trim().is_empty() {
        return Err(update_error(
            "signature_missing",
            "The update manifest did not include a signature, so the update was refused.",
            "Try again later, or download the installer from the Releases page.",
        ));
    }
    Ok(())
}

fn is_signature_error(err: &tauri_plugin_updater::Error) -> bool {
    use tauri_plugin_updater::Error as E;
    matches!(
        err,
        E::Minisign(_) | E::SignatureUtf8(_) | E::Base64(_) | E::MissingSignedVersion | E::SignedVersionMismatch { .. }
    )
}

fn signature_error() -> UpdateError {
    update_error(
        "signature_rejected",
        "The downloaded update failed signature verification and was discarded. Nothing was installed.",
        "Try again, or download the installer from the Releases page.",
    )
}

fn map_check_error(err: &tauri_plugin_updater::Error) -> UpdateError {
    use tauri_plugin_updater::Error as E;
    match err {
        E::ReleaseNotFound => update_error(
            "release_manifest_missing",
            "No published update manifest was found at the stable release endpoint (for example HTTP 404 or an invalid response). This does not mean you are up to date.",
            "Check your internet connection and try again, or open the Releases page to download an installer manually.",
        ),
        E::Reqwest(_) => update_error(
            "network_error",
            "Could not reach GitHub Releases, or GitHub returned a response that could not be read.",
            "Check your internet connection and try again.",
        ),
        E::Serialization(_) | E::InvalidHeaderName(_) | E::InvalidHeaderValue(_) => update_error(
            "manifest_invalid",
            "GitHub returned an update manifest that this app could not read.",
            "Try again later, or download the installer from the Releases page.",
        ),
        E::TargetNotFound(_) | E::TargetsNotFound(_) => update_error(
            "manifest_platform_missing",
            "The update manifest does not include a download for this Windows x64 build.",
            "Open the Releases page to download an installer manually.",
        ),
        E::InsecureTransportProtocol => update_error(
            "insecure_endpoint",
            "The update endpoint is not HTTPS, so the check was refused.",
            "Download the installer manually from the Releases page.",
        ),
        E::EmptyEndpoints => update_error(
            "updater_misconfigured",
            "This build has no update endpoint configured, so updates cannot be checked.",
            "Download the installer manually from the Releases page.",
        ),
        _ => update_error(
            "check_failed",
            "The update check failed before anything was downloaded or installed.",
            "Try again, or open the Releases page to download an installer manually.",
        ),
    }
}

fn map_download_error(err: &tauri_plugin_updater::Error) -> UpdateError {
    use tauri_plugin_updater::Error as E;
    if is_signature_error(err) {
        return signature_error();
    }
    match err {
        E::Network(_) | E::Reqwest(_) => update_error(
            "download_failed",
            "The update download failed before the installer could be verified.",
            "Check your internet connection and try again.",
        ),
        _ => update_error(
            "download_failed",
            "The update could not be downloaded or verified, so nothing was installed.",
            "Try again, or download the installer from the Releases page.",
        ),
    }
}

fn map_install_error(err: &tauri_plugin_updater::Error) -> UpdateError {
    if is_signature_error(err) {
        return signature_error();
    }
    update_error(
        "install_failed",
        "The update could not be started, so nothing was changed.",
        "Try again, or download the installer from the Releases page.",
    )
}

#[tauri::command]
pub fn updater_state(state: State<'_, UpdaterState>) -> Result<Snapshot, String> {
    let guard = state
        .inner
        .lock()
        .map_err(|_| "Updater state is unavailable".to_string())?;
    Ok(guard.snapshot())
}

#[tauri::command]
pub async fn check_for_updates(app: AppHandle, state: State<'_, UpdaterState>) -> Result<Snapshot, String> {
    let inner = state.inner.clone();
    let current = match current_version() {
        Ok(version) => version,
        Err(err) => return Ok(fail_locked(&inner, err)),
    };

    {
        let mut guard = inner.lock().map_err(|_| "Updater state is unavailable".to_string())?;
        if matches!(guard.phase, Phase::Checking | Phase::Downloading | Phase::Installing) {
            return Ok(guard.snapshot());
        }
        guard.reset_for_check();
    }

    // The plugin's comparator both enforces the stable/newer rule and records
    // the manifest version, which lets us distinguish "up to date" from a
    // missing manifest or a refused prerelease/downgrade.
    let observed: Arc<Mutex<Option<Version>>> = Arc::new(Mutex::new(None));
    let observed_for_cmp = observed.clone();
    let current_for_cmp = current.clone();
    let updater = app
        .updater_builder()
        .timeout(CHECK_TIMEOUT)
        .configure_client(|client| client.https_only(true))
        .version_comparator(move |_plugin_current, release| {
            let remote = release.version;
            let decision = stable_decision(&current_for_cmp, &remote);
            if let Ok(mut slot) = observed_for_cmp.lock() {
                *slot = Some(remote);
            }
            decision == StableDecision::Update
        })
        .build();
    let updater = match updater {
        Ok(updater) => updater,
        Err(err) => return Ok(fail_locked(&inner, map_check_error(&err))),
    };

    match updater.check().await {
        Ok(Some(mut update)) => {
            if let Err(err) = validate_update(&current, &update) {
                return Ok(fail_locked(&inner, err));
            }
            update.timeout = Some(DOWNLOAD_TIMEOUT);
            let mut guard = inner.lock().map_err(|_| "Updater state is unavailable".to_string())?;
            guard.phase = Phase::Available;
            guard.checked_at = Some(now_ms());
            guard.update = Some(update);
            guard.bytes = None;
            guard.progress = None;
            guard.error = None;
            Ok(guard.snapshot())
        }
        Ok(None) => {
            let observed_version = observed.lock().ok().and_then(|slot| slot.clone());
            let Some(remote) = observed_version else {
                // HTTP 204 No Content is a successful "no update" answer.
                let mut guard = inner.lock().map_err(|_| "Updater state is unavailable".to_string())?;
                return Ok(guard.set_up_to_date());
            };
            match stable_decision(&current, &remote) {
                StableDecision::UpToDate => {
                    let mut guard = inner
                        .lock()
                        .map_err(|_| "Updater state is unavailable".to_string())?;
                    Ok(guard.set_up_to_date())
                }
                StableDecision::PrereleaseRefused => Ok(fail_locked(
                    &inner,
                    update_error(
                        "prerelease_refused",
                        &format!(
                            "The stable channel advertised prerelease v{remote}. Stable updates refuse prereleases."
                        ),
                        "Wait for a stable release, or open the Releases page to install a build manually.",
                    ),
                )),
                StableDecision::DowngradeRefused => Ok(fail_locked(
                    &inner,
                    update_error(
                        "downgrade_refused",
                        &format!(
                            "The update manifest advertised older version v{remote} than the installed v{current}. Downgrades are refused."
                        ),
                        "Keep the current version, or open the Releases page to check for a newer stable release.",
                    ),
                )),
                StableDecision::Update => Ok(fail_locked(
                    &inner,
                    update_error(
                        "check_failed",
                        "The updater could not select the advertised update.",
                        "Try again, or open the Releases page to download an installer manually.",
                    ),
                )),
            }
        }
        Err(err) => Ok(fail_locked(&inner, map_check_error(&err))),
    }
}

#[tauri::command]
pub async fn download_update(app: AppHandle, state: State<'_, UpdaterState>) -> Result<Snapshot, String> {
    let inner = state.inner.clone();
    let current = match current_version() {
        Ok(version) => version,
        Err(err) => return Ok(fail_locked(&inner, err)),
    };

    let update = {
        let mut guard = inner.lock().map_err(|_| "Updater state is unavailable".to_string())?;
        if guard.phase != Phase::Available {
            return Ok(guard.snapshot());
        }
        let Some(update) = guard.update.clone() else {
            return Ok(guard.fail(update_error(
                "update_unavailable",
                "No checked update is waiting to be downloaded.",
                "Check for updates again.",
            )));
        };
        if let Err(err) = validate_update(&current, &update) {
            return Ok(guard.fail(err));
        }
        guard.phase = Phase::Downloading;
        guard.bytes = None;
        guard.progress = Some(Progress::default());
        guard.error = None;
        update
    };

    let progress_state = inner.clone();
    let progress_app = app.clone();
    let mut downloaded = 0u64;
    let mut total: Option<u64> = None;
    let result = update
        .download(
            |chunk_length, content_length| {
                downloaded = downloaded.saturating_add(chunk_length as u64);
                if total.is_none() {
                    total = content_length;
                }
                let progress = Progress {
                    downloaded_bytes: downloaded,
                    total_bytes: total,
                };
                if let Ok(mut guard) = progress_state.lock() {
                    guard.progress = Some(progress.clone());
                }
                let _ = progress_app.emit("updater-progress", progress);
            },
            || {},
        )
        .await;

    let bytes = match result {
        Ok(bytes) => bytes,
        Err(err) => return Ok(fail_locked(&inner, map_download_error(&err))),
    };
    if let Err(err) = update.verify(&bytes) {
        return Ok(fail_locked(&inner, map_download_error(&err)));
    }

    let mut guard = inner.lock().map_err(|_| "Updater state is unavailable".to_string())?;
    guard.phase = Phase::Ready;
    guard.progress = Some(Progress {
        downloaded_bytes: bytes.len() as u64,
        total_bytes: Some(bytes.len() as u64),
    });
    guard.bytes = Some(bytes);
    guard.error = None;
    Ok(guard.snapshot())
}

#[tauri::command]
pub fn install_update(state: State<'_, UpdaterState>) -> Result<Snapshot, String> {
    let inner = state.inner.clone();
    let current = match current_version() {
        Ok(version) => version,
        Err(err) => return Ok(fail_locked(&inner, err)),
    };

    let (update, bytes) = {
        let mut guard = inner.lock().map_err(|_| "Updater state is unavailable".to_string())?;
        if guard.phase != Phase::Ready {
            return Ok(guard.snapshot());
        }
        let (Some(update), Some(bytes)) = (guard.update.clone(), guard.bytes.clone()) else {
            return Ok(guard.fail(update_error(
                "update_not_ready",
                "No verified update is ready to install.",
                "Check for updates again.",
            )));
        };
        if let Err(err) = validate_update(&current, &update) {
            return Ok(guard.fail(err));
        }
        guard.phase = Phase::Installing;
        guard.error = None;
        (update, bytes)
    };

    if let Err(err) = update.install(&bytes) {
        return Ok(fail_locked(&inner, map_install_error(&err)));
    }

    // On Windows a successful install launches the NSIS installer and exits
    // this process. Keep the snapshot valid in case the runtime returns first.
    let guard = inner.lock().map_err(|_| "Updater state is unavailable".to_string())?;
    Ok(guard.snapshot())
}

#[tauri::command]
pub fn open_update_release(state: State<'_, UpdaterState>) -> Result<(), String> {
    let url = {
        let guard = state
            .inner
            .lock()
            .map_err(|_| "Updater state is unavailable".to_string())?;
        guard
            .update
            .as_ref()
            .map(|update| update_info(update).release_url)
            .unwrap_or_else(|| RELEASES_LATEST_URL.to_string())
    };
    crate::launch::open_with_os(&url)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn version(value: &str) -> Version {
        Version::parse(value).expect("valid test version")
    }

    #[test]
    fn newer_stable_release_is_an_update() {
        assert_eq!(
            stable_decision(&version("1.4.0"), &version("1.5.0")),
            StableDecision::Update
        );
    }

    #[test]
    fn equal_release_is_up_to_date() {
        assert_eq!(
            stable_decision(&version("1.4.0"), &version("1.4.0")),
            StableDecision::UpToDate
        );
    }

    #[test]
    fn older_stable_release_is_refused_as_downgrade() {
        assert_eq!(
            stable_decision(&version("1.4.0"), &version("1.3.9")),
            StableDecision::DowngradeRefused
        );
    }

    #[test]
    fn prerelease_is_refused_even_when_numerically_newer() {
        assert_eq!(
            stable_decision(&version("1.4.0"), &version("1.5.0-beta.1")),
            StableDecision::PrereleaseRefused
        );
        assert_eq!(
            stable_decision(&version("1.4.0"), &version("1.4.0-rc.1")),
            StableDecision::PrereleaseRefused
        );
    }

    #[test]
    fn download_url_must_be_trusted_github_https_release_url() {
        let valid = Url::parse(
            "https://github.com/saswinkumar017/opencode-control-centre/releases/download/v1.4.0/OpenCode.Control.Centre_1.4.0_x64-setup.exe",
        )
        .unwrap();
        assert!(validate_download_url(&valid).is_ok());

        for invalid in [
            "http://github.com/saswinkumar017/opencode-control-centre/releases/download/v1.4.0/app.exe",
            "https://evil.example/saswinkumar017/opencode-control-centre/releases/download/v1.4.0/app.exe",
            "https://github.com/other/repo/releases/download/v1.4.0/app.exe",
            "https://github.com:8443/saswinkumar017/opencode-control-centre/releases/download/v1.4.0/app.exe",
            "https://user:pass@github.com/saswinkumar017/opencode-control-centre/releases/download/v1.4.0/app.exe",
        ] {
            let url = Url::parse(invalid).unwrap();
            assert!(validate_download_url(&url).is_err(), "expected rejection for {invalid}");
        }
    }

    #[test]
    fn missing_manifest_is_an_error_not_up_to_date() {
        let mapped = map_check_error(&tauri_plugin_updater::Error::ReleaseNotFound);
        assert_eq!(mapped.code, "release_manifest_missing");
        assert!(mapped.message.contains("does not mean you are up to date"));
    }

    #[test]
    fn network_check_error_is_mapped_without_echoing_details() {
        let mapped = map_check_error(&tauri_plugin_updater::Error::Network(
            "https://example.invalid/secret".to_string(),
        ));
        assert_eq!(mapped.code, "check_failed");
        assert!(!mapped.message.contains("example.invalid"));
    }

    #[test]
    fn phase_serializes_as_snake_case_for_frontend_contract() {
        let json = serde_json::to_string(&Phase::UpToDate).unwrap();
        assert_eq!(json, "\"up_to_date\"");
    }

    #[test]
    fn failed_or_restarted_checks_discard_pending_bytes_and_progress() {
        let mut inner = Inner {
            phase: Phase::Ready,
            checked_at: Some(10),
            update: None,
            bytes: Some(vec![1, 2, 3]),
            progress: Some(Progress {
                downloaded_bytes: 3,
                total_bytes: Some(3),
            }),
            error: None,
            ..Inner::default()
        };
        let snap = inner.fail(update_error("sig", "rejected", "try again"));
        assert_eq!(snap.phase, Phase::Error);
        assert_eq!(snap.checked_at, None);
        assert!(inner.bytes.is_none());
        assert!(inner.progress.is_none());
        assert!(inner.error.is_some());

        let mut inner = Inner {
            phase: Phase::Error,
            checked_at: Some(10),
            update: None,
            bytes: Some(vec![9]),
            progress: Some(Progress::default()),
            error: Some(update_error("old", "old", "old")),
            ..Inner::default()
        };
        inner.reset_for_check();
        assert_eq!(inner.phase, Phase::Checking);
        assert!(inner.checked_at.is_none());
        assert!(inner.bytes.is_none());
        assert!(inner.progress.is_none());
        assert!(inner.error.is_none());
    }

    #[test]
    fn static_release_manifest_matches_updater_plugin_schema() {
        let manifest = serde_json::json!({
            "version": "1.5.0",
            "notes": "Plain text release notes\nsecond line",
            "pub_date": "2026-12-16T10:00:00Z",
            "platforms": {
                "windows-x86_64": {
                    "signature": "c2lnbmF0dXJl",
                    "url": "https://github.com/saswinkumar017/opencode-control-centre/releases/download/v1.5.0/OpenCode.Control.Centre_1.5.0_x64-setup.exe"
                }
            }
        });
        let release: tauri_plugin_updater::RemoteRelease = serde_json::from_value(manifest).unwrap();
        assert_eq!(release.version, version("1.5.0"));
        assert_eq!(release.notes.as_deref(), Some("Plain text release notes\nsecond line"));
        assert!(release.pub_date.is_some());
        let target = "windows-x86_64";
        assert_eq!(release.signature(target).unwrap(), "c2lnbmF0dXJl");
        assert_eq!(
            release.download_url(target).unwrap().as_str(),
            "https://github.com/saswinkumar017/opencode-control-centre/releases/download/v1.5.0/OpenCode.Control.Centre_1.5.0_x64-setup.exe"
        );
    }

    #[test]
    fn updater_path_never_references_local_user_data_stores() {
        let source = include_str!("updater.rs")
            .split("#[cfg(test)]")
            .next()
            .expect("production updater module");
        for forbidden in [
            concat!("store", ".json"),
            concat!("store", ".lock"),
            concat!("index", ".json"),
            concat!("workspace-", "index.json"),
            "backups",
            "agents-backups",
            "recycle",
            "agentmemory",
            "project_links",
            "APPDATA",
            "app_data_dir",
            "crate::store",
            "AppState",
            "std::fs",
            "std::path",
            "OpenOptions",
            "File::",
            "fs::",
            "create_dir",
            "remove_file",
            "temp_dir",
        ] {
            assert!(
                !source.contains(forbidden),
                "updater code must not reference local data store marker: {forbidden}"
            );
        }
    }

    #[test]
    fn bundled_updater_config_is_stable_signed_https() {
        let raw: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(raw["bundle"]["createUpdaterArtifacts"], true);
        assert_eq!(raw["bundle"]["windows"]["allowDowngrades"], false);
        assert_eq!(raw["bundle"]["windows"]["nsis"]["installMode"], "currentUser");
        let config: tauri_plugin_updater::Config = serde_json::from_value(raw["plugins"]["updater"].clone()).unwrap();
        assert_eq!(config.endpoints.len(), 1);
        assert_eq!(
            config.endpoints[0].as_str(),
            "https://github.com/saswinkumar017/opencode-control-centre/releases/latest/download/latest.json"
        );
        assert!(!config.dangerous_insecure_transport_protocol);
        assert!(!config.dangerous_accept_invalid_certs);
        assert!(!config.dangerous_accept_invalid_hostnames);
        assert!(config.require_signed_version);
        assert!(!config.allow_downgrades);
        assert!(!config.pubkey.trim().is_empty());
        let windows = config.windows.expect("windows updater config");
        assert!(windows.installer_args.is_empty());
        assert!(format!("{:?}", windows.install_mode).contains("Passive"));
    }
}
