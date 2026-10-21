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
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Manager, RunEvent, Url};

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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .manage(Engine(Mutex::new(None)))
        .setup(|app| {
            let resources = plain_path(app.path().resource_dir()?.join("engine"));
            let data = plain_path(app.path().data_dir()?.join("Financiere"));
            std::fs::create_dir_all(&data)?;
            let log = data.join("engine.log");
            log_line(&log, "---- starting");

            let mut cmd = Command::new(resources.join("node.exe"));
            cmd.arg(resources.join("engine.mjs"))
                .env("FINANCIERE_DATA", &data)
                .env("FINANCIERE_RESOURCES", &resources)
                .env("FINANCIERE_WATCH_STDIN", "1")
                .current_dir(&resources)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console window behind the app
            }
            let handle = app.handle().clone();
            let mut child = match cmd.spawn() {
                Ok(c) => c,
                Err(e) => {
                    log_line(&log, &format!("could not start the engine: {e}"));
                    show_failure(&handle, &format!("The engine could not be started ({e}). Reinstalling usually fixes this."));
                    return Ok(());
                }
            };
            let stdout = child.stdout.take();
            let stderr = child.stderr.take();
            app.state::<Engine>().0.lock().unwrap().replace(child);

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
                            if let (Some(w), Ok(url)) = (handle.get_webview_window("main"), Url::parse(address.trim())) {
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
