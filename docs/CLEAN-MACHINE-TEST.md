# Clean-machine and upgrade test (G-P0 c)

Status: **written, not yet run.** It needs an installer (not built: no installer until the owner says so) and a second Windows machine or a fresh VM (owner item J3). `apps/desktop/scripts/clean-machine-check.ps1` automates the checks marked (script); the rest are looked at by a person.

What is already proven without an installer: `cargo test` in `apps/desktop/src-tauri` (16 pass: licence state and expiry, signature check, installer-carried licence installed, changed licence refused, integrity manifest), desktop `vitest` (14), the engine's migrations on PGlite (`apps/desktop/test`). What only the installed build can show: the native dialogs, WebView2 microphone permission, Credential Manager, the integrity check against real installed files.

## A. Clean machine (no earlier copy, no Node, no Rust, no Postgres)

1. Windows 11 with only updates installed. Copy the installer and the customer's `license.lic` + `license.lic.sig` (or confirm the installer carries them).
2. Run the installer. Expect: no admin prompt beyond the installer's own; Start-menu entry; no antivirus block (record SmartScreen text if shown). (script) `clean-machine-check.ps1 -Phase install` checks the install folder and that `node.exe` is the bundled one.
3. First start with the licence present: no licence dialog; the window opens to the register screen within 15 s (record the time). (script) `-Phase running` checks `engine.log` has `FINANCIERE_READY` and `http://127.0.0.1:38417/api/health` answers.
4. First start **without** a licence: the "Choose licence file" dialog appears; choosing a wrong file shows the refusal; choosing the right pair starts the app. (by hand)
5. Tamper check: close the app, change one byte in any file under `resources\engine`, start again: the app refuses to start and says why. Restore the file (reinstall) afterwards. (by hand)
6. Register, add a transaction, import a statement, scan a bill, set language to Hindi. Close and reopen: the data is still there. (by hand)
7. Microphone: open the voice pill; the WebView2 permission prompt appears once; speech is transcribed. (by hand)
8. Uninstall: the program is removed; `%APPDATA%\Financiere` is kept (the person's money data) and the uninstaller says so. (by hand; record what it says)

## B. Upgrade over old data

1. Install the previous release, register, add data (a statement import, a goal, a document), note totals on the home screen.
2. Install the new release over it. Expect: a backup of the database is made before migrations (`%APPDATA%\Financiere` backup folder), the app starts, the same totals show, the licence is still valid.
3. (script) `-Phase after-upgrade` lists the backup folder and checks `engine.log` for a migration error.
4. Roll-forward failure drill: copy the backup back over the database, start the old release: it opens.

## C. What to record

Installer size, install time, first-start time, SmartScreen/antivirus messages, every dialog's exact wording, any line in `engine.log` marked error. Put the result in `audit_reports/MASTER-STATUS-2026-10-29.md` with the date and the machine.
