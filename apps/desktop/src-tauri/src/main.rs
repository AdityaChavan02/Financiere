// Financiere for Windows: one window around the local engine.
//
// On start the window shows a short loading page while the engine (Node + the same API and screens as the
// server version, with its database inside, PGlite) starts with the data folder %APPDATA%\Financiere. When the
// engine prints "FINANCIERE_READY <address>", the window opens that address. When the app exits, the engine's
// input is closed so it saves and stops; it is killed only if it has not stopped after a few seconds.
// Only one copy runs at a time: a second start brings the first window forward (two copies must never open the
// same database).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::OpenOptions;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use base64::Engine as _;
use minisign_verify::{PublicKey, Signature};
use sha2::{Digest, Sha256};
use tauri::{Manager, RunEvent, Url};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_updater::UpdaterExt;

/// The same key pair that signs updates (one secret to protect, not several). Public, so embedding it is fine.
const PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDBDMERBNDVDMjgyQjlBNEMKUldSTW1pc29YS1FOREYvd3FaQ1AyV1JCbTFSRWhGLzJ1YS9IWUlhWFhML1lnTzFZK2ZLUXlrUWMK";

fn sha256_hex(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

/// True if `sig_path` (a `tauri signer sign` output file: base64 of a minisign signature) verifies against
/// `data` under the embedded public key.
fn verify_signed(data: &[u8], sig_path: &Path) -> bool {
    let Ok(outer) = std::fs::read_to_string(sig_path) else { return false };
    let Ok(sig_text) = base64::engine::general_purpose::STANDARD.decode(outer.trim()) else { return false };
    let Ok(sig_text) = String::from_utf8(sig_text) else { return false };
    // the configured key is base64 of the whole two-line key file, not of the key line alone
    let Ok(pk_text) = base64::engine::general_purpose::STANDARD.decode(PUBKEY) else { return false };
    let Ok(pk_text) = String::from_utf8(pk_text) else { return false };
    let Ok(pk) = PublicKey::decode(&pk_text) else { return false };
    let Ok(sig) = Signature::decode(&sig_text) else { return false };
    pk.verify(data, &sig, false).is_ok()
}

/// Every file under `dir` (recursively), as paths relative to `dir` with forward slashes, except the integrity
/// manifest itself — must list files in exactly the same way `scripts/sign-integrity.mjs` does, or a legitimate
/// build would fail its own check.
fn list_files(dir: &Path, base: &Path, out: &mut Vec<String>) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        let rel = path.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
        if rel == "integrity.json" || rel == "integrity.json.sig" {
            continue;
        }
        if path.is_dir() {
            list_files(&path, base, out)?;
        } else {
            out.push(rel);
        }
    }
    Ok(())
}

/// The same root hash `scripts/sign-integrity.mjs` computed at release time, recomputed now over the files
/// actually on disk. A mismatch means a file changed since the release was signed.
fn hash_tree(root: &Path) -> std::io::Result<String> {
    let mut files = Vec::new();
    list_files(root, root, &mut files)?;
    files.sort();
    let mut combined = String::new();
    for rel in &files {
        combined.push_str(rel);
        combined.push('\n');
        combined.push_str(&sha256_hex(&std::fs::read(root.join(rel))?));
        combined.push('\n');
    }
    Ok(sha256_hex(combined.as_bytes()))
}

/// Refuses to start on anything but an exact, signed release build: the signature proves the manifest came
/// from the signing key, and the recomputed hash proves the files on disk are what that manifest described.
fn verify_integrity(resources: &Path) -> Result<(), String> {
    let manifest = std::fs::read(resources.join("integrity.json")).map_err(|_| "its integrity manifest is missing".to_string())?;
    if !verify_signed(&manifest, &resources.join("integrity.json.sig")) {
        return Err("its integrity manifest's signature does not check out".into());
    }
    let expected = serde_json::from_slice::<serde_json::Value>(&manifest)
        .ok()
        .and_then(|v| v.get("hash").and_then(|h| h.as_str()).map(str::to_string))
        .ok_or("its integrity manifest is malformed")?;
    let actual = hash_tree(resources).map_err(|e| e.to_string())?;
    if actual != expected {
        return Err("its files do not match what was published".into());
    }
    Ok(())
}

/// The signed licence says who it is for and, optionally, until when and for how many people. A licence written before
/// these fields existed has neither and never expires, so nothing already issued stops working.
#[derive(Debug, PartialEq)]
struct License {
    holder: String,
    /// days since 1970-01-01 of the last day the licence is valid, or None for a licence that does not expire
    expires_on: Option<i64>,
    /// the licence carries an expiry that could not be read: treated as expired, never as "no expiry"
    bad_expiry: bool,
    seats: Option<u32>,
}

/// Days since 1970-01-01 for a calendar date (the standard civil-from-days inverse), so no date library is needed.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = (if y >= 0 { y } else { y - 399 }) / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// "2027-01-31" or "2027-01-31T10:00:00Z" (only the date counts); anything else, or a day that does not exist, is None.
fn parse_day(text: &str) -> Option<i64> {
    let date = text.get(..10)?;
    let mut parts = date.split('-');
    let (y, m, d) = (parts.next()?.parse::<i64>().ok()?, parts.next()?.parse::<i64>().ok()?, parts.next()?.parse::<i64>().ok()?);
    if parts.next().is_some() || !(1..=12).contains(&m) || !(1..=31).contains(&d) || !(1970..=9999).contains(&y) {
        return None;
    }
    let days = days_from_civil(y, m, d);
    // reject 31 February and the like: the date must round-trip
    let back = days_from_civil(y, m, 1) + d - 1;
    (back == days && days_from_civil(if m == 12 { y + 1 } else { y }, if m == 12 { 1 } else { m + 1 }, 1) > days).then_some(days)
}

fn parse_license(bytes: &[u8]) -> Option<License> {
    let v: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    let holder = v.get("holder")?.as_str()?.to_string();
    let (expires_on, bad_expiry) = match v.get("expiresAt") {
        None | Some(serde_json::Value::Null) => (None, false),
        Some(e) => match e.as_str().and_then(parse_day) {
            Some(day) => (Some(day), false),
            None => (None, true),
        },
    };
    let seats = v.get("seats").and_then(|n| n.as_u64()).and_then(|n| u32::try_from(n).ok()).filter(|n| *n >= 1);
    Some(License { holder, expires_on, bad_expiry, seats })
}

/// Fourteen days before the end the person is warned; fourteen days after, the app still opens with a reminder.
const WARN_DAYS: i64 = 14;
const GRACE_DAYS: i64 = 14;

#[derive(Debug, PartialEq)]
enum LicenseState {
    Valid,
    ExpiringSoon { days_left: i64 },
    Grace { days_over: i64 },
    Expired,
}

fn license_state(l: &License, today: i64) -> LicenseState {
    if l.bad_expiry {
        return LicenseState::Expired;
    }
    match l.expires_on {
        None => LicenseState::Valid,
        Some(end) if today <= end - WARN_DAYS - 1 => LicenseState::Valid,
        Some(end) if today <= end => LicenseState::ExpiringSoon { days_left: end - today },
        Some(end) if today - end <= GRACE_DAYS => LicenseState::Grace { days_over: today - end },
        Some(_) => LicenseState::Expired,
    }
}

fn today_days() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| (d.as_secs() / 86_400) as i64)
        .unwrap_or(0)
}

/// What the app window is told, as JSON, when the engine starts: nothing but the state and the dates it needs.
fn license_status_json(l: &License, today: i64) -> String {
    let (state, days) = match license_state(l, today) {
        LicenseState::Valid => ("valid", l.expires_on.map(|e| e - today)),
        LicenseState::ExpiringSoon { days_left } => ("expiring", Some(days_left)),
        LicenseState::Grace { days_over } => ("grace", Some(-days_over)),
        LicenseState::Expired => ("expired", None),
    };
    serde_json::json!({ "state": state, "daysLeft": days, "seats": l.seats, "holder": l.holder }).to_string()
}

fn read_license(data_dir: &Path) -> Option<License> {
    parse_license(&std::fs::read(data_dir.join("license.lic")).ok()?)
}

/// Signed, and not past its grace period. A licence that does not check out, or has expired for good, is not a
/// licence; the person is then asked for a real one. A signed file that is not the JSON form (the oldest licences)
/// has no dates to check, so the signature alone decides, exactly as before.
fn verify_license(data_dir: &Path) -> bool {
    match std::fs::read(data_dir.join("license.lic")) {
        Ok(bytes) => {
            verify_signed(&bytes, &data_dir.join("license.lic.sig"))
                && parse_license(&bytes).map_or(true, |l| license_state(&l, today_days()) != LicenseState::Expired)
        }
        Err(_) => false,
    }
}

/// Copies the licence an installer carries (a `.lic` and its `.lic.sig`) into the data folder and checks it exactly
/// like a chosen file. A licence that does not verify is removed again, so nothing unchecked is left behind and the
/// person is asked for a real one.
fn install_bundled_license(bundled: &Path, data_dir: &Path) -> bool {
    let (lic, sig) = (bundled.join("license.lic"), bundled.join("license.lic.sig"));
    if !lic.exists() || !sig.exists() || std::fs::create_dir_all(data_dir).is_err() {
        return false;
    }
    let (to_lic, to_sig) = (data_dir.join("license.lic"), data_dir.join("license.lic.sig"));
    if std::fs::copy(&sig, &to_sig).is_ok() && std::fs::copy(&lic, &to_lic).is_ok() && verify_license(data_dir) {
        return true;
    }
    let _ = std::fs::remove_file(to_lic);
    let _ = std::fs::remove_file(to_sig);
    false
}

/// Blocks (this runs during setup, before the window is interactive) until a valid licence sits in the data
/// folder, or the person gives up. A `.lic` file is paired with a `.lic.sig` right next to it — both are copied
/// in; the pair alone is checked, never contacting anything.
fn ensure_licensed(app: &tauri::AppHandle, data_dir: &Path) -> bool {
    if verify_license(data_dir) {
        return true;
    }
    // An installer built for a named person carries that person's licence in its own `license` folder. It is copied
    // in and checked exactly like a chosen file, so a changed or unsigned licence is still refused.
    if let Ok(dir) = app.path().resource_dir() {
        if install_bundled_license(&dir.join("license"), data_dir) {
            return true;
        }
    }
    loop {
        let proceed = app
            .dialog()
            .message("This copy of Financiere needs a licence file to run. Choose the .lic file you received when you bought it.")
            .title("Licence needed")
            .buttons(MessageDialogButtons::OkCancelCustom("Choose licence file…".into(), "Quit".into()))
            .blocking_show();
        if !proceed {
            return false;
        }
        let Some(chosen) = app.dialog().file().add_filter("Financiere licence", &["lic"]).blocking_pick_file() else {
            continue;
        };
        let Ok(chosen_path) = chosen.into_path() else { continue };
        let mut sig_source = chosen_path.clone().into_os_string();
        sig_source.push(".sig");
        if std::fs::copy(PathBuf::from(sig_source), data_dir.join("license.lic.sig")).is_err()
            || std::fs::copy(&chosen_path, data_dir.join("license.lic")).is_err()
        {
            app.dialog()
                .message("That doesn't look like a licence file — its .sig file should sit right next to it.")
                .title("Not a licence file")
                .blocking_show();
            continue;
        }
        if verify_license(data_dir) {
            return true;
        }
        app.dialog()
            .message("That licence file doesn't check out. Use the files exactly as you received them.")
            .title("Invalid licence")
            .blocking_show();
    }
}

/// Checked a few seconds after launch (so it never competes with the engine for startup time): if an update is
/// signed and newer, ask in a native dialog (nothing reaches the webview, which has zero permissions), then
/// download, install, and restart. Silent on any failure (offline is the common case) — this is a background
/// check, not something to interrupt startup over.
async fn check_for_update(app: tauri::AppHandle) {
    tokio::time::sleep(Duration::from_secs(5)).await;
    let updater = match app.updater() {
        Ok(u) => u,
        Err(_) => return,
    };
    let Ok(Some(update)) = updater.check().await else { return };
    let notes = update.body.clone().unwrap_or_default();
    let message = format!("Financiere {} is ready to install.\n\n{}", update.version, notes);
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .message(message)
        .title("Update available")
        .buttons(MessageDialogButtons::OkCancelCustom("Update now".into(), "Later".into()))
        .show(move |confirmed| {
            let _ = tx.send(confirmed);
        });
    if rx.await.unwrap_or(false) {
        if update.download_and_install(|_, _| {}, || {}).await.is_ok() {
            app.request_restart();
        }
    }
}

struct Engine(Mutex<Option<Child>>);

fn log_line(path: &std::path::Path, line: &str) {
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{line}");
    }
}

/// Paths from Tauri on Windows can come in the long form `\\?\C:\...`, which Node cannot start a script from;
/// return the plain form. Network paths (`\\?\UNC\...`) are left as they are.
fn plain_path(p: std::path::PathBuf) -> std::path::PathBuf {
    let s = p.to_string_lossy().to_string();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with(r"UNC\") => std::path::PathBuf::from(rest),
        _ => p,
    }
}

fn show_failure(app: &tauri::AppHandle, message: &str) {
    if let Some(w) = app.get_webview_window("main") {
        let text = message.replace('\\', "\\\\").replace('\'', "\\'");
        let _ = w.eval(&format!(
            "(function(){{var s=document.getElementById('status');if(s)s.textContent='Financiere could not start.';\
             var e=document.getElementById('error');if(e){{e.style.display='block';e.textContent='{text}';}}}})()"
        ));
    }
}

#[cfg(test)]
mod integrity_tests {
    use super::{
        device_key_in, hash_tree, install_bundled_license, license_state, license_status_json, parse_day, parse_license,
        random_hex, verify_license, verify_signed, License, LicenseState,
    };

    fn lic(expires: &str) -> License {
        parse_license(format!(r#"{{"holder":"Asha","expiresAt":"{expires}"}}"#).as_bytes()).unwrap()
    }
    fn day(d: &str) -> i64 {
        parse_day(d).unwrap()
    }

    #[test]
    fn days_are_counted_from_1970() {
        assert_eq!(day("1970-01-01"), 0);
        assert_eq!(day("1970-01-02"), 1);
        assert_eq!(day("2000-03-01") - day("2000-02-28"), 2); // 2000 was a leap year
        assert_eq!(day("2100-03-01") - day("2100-02-28"), 1); // 2100 is not
        assert_eq!(day("2027-01-31T10:00:00Z"), day("2027-01-31"));
    }

    #[test]
    fn days_that_do_not_exist_or_are_not_dates_are_refused() {
        for bad in ["2027-02-30", "2027-13-01", "2027-00-10", "2027-04-31", "tomorrow", "", "2027/01/31", "27-01-31", "1969-12-31"] {
            assert_eq!(parse_day(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_licence_without_an_expiry_never_expires_and_older_ones_still_work() {
        let old = parse_license(br#"{"holder":"Asha","issuedAt":"2026-01-01T00:00:00Z"}"#).unwrap();
        assert_eq!(license_state(&old, day("2090-01-01")), LicenseState::Valid);
        assert_eq!(old.seats, None);
    }

    #[test]
    fn the_life_of_a_licence_with_an_end_date() {
        let l = lic("2027-01-31");
        let end = day("2027-01-31");
        assert_eq!(license_state(&l, end - 40), LicenseState::Valid);
        assert_eq!(license_state(&l, end - 15), LicenseState::Valid);
        assert_eq!(license_state(&l, end - 14), LicenseState::ExpiringSoon { days_left: 14 });
        assert_eq!(license_state(&l, end), LicenseState::ExpiringSoon { days_left: 0 }, "the last day still counts");
        assert_eq!(license_state(&l, end + 1), LicenseState::Grace { days_over: 1 });
        assert_eq!(license_state(&l, end + 14), LicenseState::Grace { days_over: 14 });
        assert_eq!(license_state(&l, end + 15), LicenseState::Expired);
    }

    #[test]
    fn an_end_date_that_cannot_be_read_fails_closed() {
        let bad = parse_license(br#"{"holder":"Asha","expiresAt":"soon"}"#).unwrap();
        assert_eq!(license_state(&bad, 0), LicenseState::Expired);
        let wrong_type = parse_license(br#"{"holder":"Asha","expiresAt":20270131}"#).unwrap();
        assert_eq!(license_state(&wrong_type, 0), LicenseState::Expired);
    }

    #[test]
    fn seats_must_be_a_whole_number_of_at_least_one() {
        let seats = |s: &str| parse_license(format!(r#"{{"holder":"A","seats":{s}}}"#).as_bytes()).unwrap().seats;
        assert_eq!(seats("4"), Some(4));
        assert_eq!(seats("0"), None);
        assert_eq!(seats("-2"), None);
        assert_eq!(seats("2.5"), None);
        assert_eq!(seats("\"4\""), None);
    }

    #[test]
    fn a_file_that_is_not_a_licence_is_not_read() {
        assert!(parse_license(b"not json").is_none());
        assert!(parse_license(br#"{"issuedAt":"2026-01-01"}"#).is_none(), "no holder");
        assert!(parse_license(br#"{"holder":5}"#).is_none());
    }

    #[test]
    fn what_the_window_is_told() {
        let l = lic("2027-01-31");
        let end = day("2027-01-31");
        let j = |t: i64| serde_json::from_str::<serde_json::Value>(&license_status_json(&l, t)).unwrap();
        assert_eq!(j(end - 100)["state"], "valid");
        assert_eq!(j(end - 5)["state"], "expiring");
        assert_eq!(j(end - 5)["daysLeft"], 5);
        assert_eq!(j(end + 3)["state"], "grace");
        assert_eq!(j(end + 3)["daysLeft"], -3);
        assert_eq!(j(end + 30)["state"], "expired");
    }

    #[test]
    fn a_signed_file_with_no_dates_still_verifies_as_before() {
        let dir = std::env::temp_dir().join(format!("financiere-exp-{}", random_hex(6).unwrap()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::copy(fixture("signed.txt"), dir.join("license.lic")).unwrap();
        std::fs::copy(fixture("signed.txt.sig"), dir.join("license.lic.sig")).unwrap();
        assert!(verify_license(&dir), "the signature alone decides for a file without dates");
        // the same signature over other bytes is refused, whatever the dates inside say
        std::fs::write(dir.join("license.lic"), br#"{"holder":"Asha","expiresAt":"2099-01-01"}"#).unwrap();
        assert!(!verify_license(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    use std::fs::{create_dir, write};
    use std::path::PathBuf;

    fn fixture(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join(name)
    }

    #[test]
    fn random_values_are_the_right_length_and_never_repeat() {
        let (a, b) = (random_hex(32).unwrap(), random_hex(32).unwrap());
        assert_eq!(a.len(), 64);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    /// Uses the real Windows Credential Manager, under a throwaway name that is removed afterwards.
    #[test]
    fn the_device_key_is_made_once_and_then_read_back_from_the_credential_store() {
        let name = format!("test-{}", std::process::id());
        let first = device_key_in(&name).expect("the credential store should accept a new key");
        assert_eq!(first.len(), 64);
        assert_eq!(device_key_in(&name).unwrap(), first, "the second read must return the stored key");
        keyring::Entry::new("Financiere", &name).unwrap().delete_credential().unwrap();
    }

    /// A scratch folder that is removed afterwards, one per test name.
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("financiere-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_licence_carried_by_the_installer_is_installed_and_verified_without_asking() {
        // the fixture is a real file signed with the release key, standing in for a signed licence
        let (bundled, data) = (scratch("lic-ok-bundled"), scratch("lic-ok-data").join("Financiere"));
        std::fs::copy(fixture("signed.txt"), bundled.join("license.lic")).unwrap();
        std::fs::copy(fixture("signed.txt.sig"), bundled.join("license.lic.sig")).unwrap();
        assert!(install_bundled_license(&bundled, &data));
        assert!(verify_license(&data), "what was copied in must verify");
    }

    #[test]
    fn a_changed_bundled_licence_is_refused_and_leaves_nothing_behind() {
        let (bundled, data) = (scratch("lic-bad-bundled"), scratch("lic-bad-data"));
        write(bundled.join("license.lic"), b"not what was signed").unwrap();
        std::fs::copy(fixture("signed.txt.sig"), bundled.join("license.lic.sig")).unwrap();
        assert!(!install_bundled_license(&bundled, &data));
        assert!(!data.join("license.lic").exists() && !data.join("license.lic.sig").exists());
        assert!(!verify_license(&data));
    }

    #[test]
    fn an_installer_without_a_licence_installs_nothing() {
        let (bundled, data) = (scratch("lic-none-bundled"), scratch("lic-none-data"));
        write(bundled.join("README.txt"), b"No licence is bundled in this installer.").unwrap();
        assert!(!install_bundled_license(&bundled, &data));
    }

    #[test]
    fn a_real_signature_from_the_release_key_verifies_and_any_change_does_not() {
        let data = std::fs::read(fixture("signed.txt")).unwrap();
        let sig = fixture("signed.txt.sig");
        assert!(verify_signed(&data, &sig), "the embedded public key must accept a signature made with the release key");
        let mut changed = data.clone();
        changed[0] ^= 1;
        assert!(!verify_signed(&changed, &sig), "one changed byte must fail");
        assert!(!verify_signed(&data, &fixture("does-not-exist.sig")), "a missing signature must fail");
    }

    #[test]
    fn same_files_same_hash_one_byte_different_hash_and_manifest_excluded() {
        let dir = std::env::temp_dir().join(format!("financiere-hash-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        create_dir(&dir).unwrap();
        create_dir(dir.join("sub")).unwrap();
        write(dir.join("a.txt"), b"hello").unwrap();
        write(dir.join("sub").join("b.txt"), b"world").unwrap();

        let first = hash_tree(&dir).unwrap();
        assert_eq!(first, hash_tree(&dir).unwrap(), "hashing the same tree twice must agree");

        // the manifest files themselves must never affect the hash they describe
        write(dir.join("integrity.json"), b"{\"hash\":\"whatever\"}").unwrap();
        write(dir.join("integrity.json.sig"), b"not real").unwrap();
        assert_eq!(first, hash_tree(&dir).unwrap(), "the manifest and its signature are excluded");

        write(dir.join("a.txt"), b"HELLO").unwrap();
        assert_ne!(first, hash_tree(&dir).unwrap(), "changing a covered file must change the hash");

        std::fs::remove_dir_all(&dir).unwrap();
    }
}

fn stop_engine(app: &tauri::AppHandle) {
    let child = app.state::<Engine>().0.lock().ok().and_then(|mut g| g.take());
    if let Some(mut child) = child {
        drop(child.stdin.take()); // the engine stops cleanly when its input closes
        let deadline = Instant::now() + Duration::from_secs(8);
        while Instant::now() < deadline {
            if let Ok(Some(_)) = child.try_wait() {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = child.kill();
    }
}

fn random_hex(bytes: usize) -> Option<String> {
    let mut b = vec![0u8; bytes];
    getrandom::fill(&mut b).ok()?;
    Some(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// The key that seals the "remember me" file. It lives only in the Windows Credential Manager (protected for this
/// Windows user), is made on first use, and is never written anywhere else. `None` switches the feature off for this
/// launch (for example when the credential store is locked): the person simply signs in with the password.
fn device_key() -> Option<String> {
    device_key_in("remember-me-device-key")
}

fn device_key_in(name: &str) -> Option<String> {
    let entry = keyring::Entry::new("Financiere", name).ok()?;
    match entry.get_password() {
        Ok(k) if k.len() == 64 && k.bytes().all(|b| b.is_ascii_hexdigit()) => Some(k.to_lowercase()),
        Ok(_) | Err(keyring::Error::NoEntry) => {
            let k = random_hex(32)?;
            entry.set_password(&k).ok()?;
            Some(k)
        }
        Err(_) => None,
    }
}

/// Starts the engine and wires its output to the window. Runs on a background thread after the start-up checks, so
/// the window is never frozen behind a dialog.
fn start_engine(handle: tauri::AppHandle, resources: PathBuf, data: PathBuf, log: PathBuf) {
    let mut cmd = Command::new(resources.join("node.exe"));
    cmd.arg(resources.join("engine.mjs"))
        .env("FINANCIERE_DATA", &data)
        .env("FINANCIERE_RESOURCES", &resources)
        .env("FINANCIERE_WATCH_STDIN", "1")
        .current_dir(&resources)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // the key and a one-time launch nonce go to the engine through its environment (not the command line); only
    // this window ever learns the nonce, so nothing else can use the remembered sign-in
    // the licence's state (valid, expiring, in its grace days) goes to the engine the same way, so the window can warn
    if let Some(l) = read_license(&data) {
        cmd.env("FINANCIERE_LICENSE_STATUS", license_status_json(&l, today_days()));
    }
    let launch_nonce = match (device_key(), random_hex(24)) {
        (Some(key), Some(nonce)) => {
            cmd.env("FINANCIERE_DEVICE_KEY", key).env("FINANCIERE_LAUNCH_NONCE", &nonce);
            Some(nonce)
        }
        _ => None,
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console window behind the app
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            log_line(&log, &format!("could not start the engine: {e}"));
            show_failure(&handle, &format!("The engine could not be started ({e}). Reinstalling usually fixes this."));
            return;
        }
    };
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    handle.state::<Engine>().0.lock().unwrap().replace(child);

    let ready = Arc::new(AtomicBool::new(false));
    if let Some(err) = stderr {
        let log = log.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(err).lines().map_while(Result::ok) {
                log_line(&log, &line);
            }
        });
    }
    if let Some(out) = stdout {
        let log = log.clone();
        let ready = ready.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if let Some(address) = line.strip_prefix("FINANCIERE_READY ") {
                    ready.store(true, Ordering::SeqCst);
                    let target = match &launch_nonce {
                        Some(n) => format!("{}/api/desktop/resume?nonce={n}", address.trim().trim_end_matches('/')),
                        None => address.trim().to_string(),
                    };
                    if let (Some(w), Ok(url)) = (handle.get_webview_window("main"), Url::parse(&target)) {
                        let _ = w.navigate(url);
                    }
                } else {
                    log_line(&log, &line);
                }
            }
            if !ready.load(Ordering::SeqCst) {
                show_failure(
                    &handle,
                    "The engine stopped while starting. Details are in %APPDATA%\\Financiere\\engine.log.",
                );
            }
        });
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(Engine(Mutex::new(None)))
        .setup(|app| {
            tauri::async_runtime::spawn(check_for_update(app.handle().clone()));
            let resources = plain_path(app.path().resource_dir()?.join("engine"));
            let data = plain_path(app.path().data_dir()?.join("Financiere"));
            std::fs::create_dir_all(&data)?;
            let log = data.join("engine.log");
            log_line(&log, "---- starting");
            let handle = app.handle().clone();

            // Everything that can show a dialog or take a moment happens off the main thread, so the window opens at
            // once on its loading page instead of showing "not responding" behind a prompt.
            std::thread::spawn(move || {
                // Skipped in dev builds: `cargo tauri dev` never produces a signed resources/engine, and a
                // developer running their own build needs no licence. A packaged release always has both.
                #[cfg(not(debug_assertions))]
                {
                    if let Err(reason) = verify_integrity(&resources) {
                        log_line(&log, &format!("integrity check failed: {reason}"));
                        handle
                            .dialog()
                            .message(format!("This copy of Financiere does not match what was published: {reason}.

Reinstall it from the official download."))
                            .title("Financiere cannot start")
                            .blocking_show();
                        handle.exit(1);
                        return;
                    }
                    if !ensure_licensed(&handle, &data) {
                        handle.exit(0);
                        return;
                    }
                }
                start_engine(handle, resources, data, log);
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Financiere")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                stop_engine(app);
            }
        });
}
