use rfd::{MessageButtons, MessageDialog, MessageDialogResult, MessageLevel};
use serde_json::Value;
use std::{
    env,
    ffi::{CString, c_char, c_void},
    fs::{self, File, TryLockError},
    io::{BufRead, BufReader, Write},
    os::unix::fs::DirBuilderExt,
    path::{Path, PathBuf},
    process::{self, ChildStdin, Command, Stdio},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
};
use tauri::{
    AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent,
    menu::{Menu, MenuItem},
    webview::{NewWindowResponse, PermissionResponse},
};

unsafe extern "C" {
    fn connectWindow(view: *mut c_void, link: *const c_char, isolated: bool);
    fn showInstance(pid: i32);
    fn postNotice(json: *const c_char);
}

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

struct Server {
    input: Mutex<ChildStdin>,
    quitting: AtomicBool,
}

impl Server {
    fn send(&self, command: &str) {
        let _ = writeln!(self.input.lock().unwrap(), "{command}");
    }

    fn quit(&self) {
        if !self.quitting.swap(true, Ordering::SeqCst) {
            self.send("quit");
        }
    }
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn open(app: &AppHandle, link: &str) -> Result<()> {
    let url = Url::parse(link)?;
    if url.scheme() != "http" || url.host_str() != Some("127.0.0.1") || url.port().is_none() {
        return Err("The server didn't give a local address.".into());
    }
    let isolated = env::var_os("LAUNCHPAD_USER_DATA").is_some();
    let origin = url.origin();
    let window =
        WebviewWindowBuilder::new(app, "main", WebviewUrl::External("about:blank".parse()?))
            .title("Launchpad")
            .inner_size(1280., 860.)
            .min_inner_size(380., 480.)
            .incognito(isolated)
            .disable_drag_drop_handler()
            .on_permission_request(|_, _| PermissionResponse::Deny)
            .on_new_window(move |url, _| {
                if matches!(url.scheme(), "http" | "https") && url.origin() != origin {
                    let _ = Command::new("/usr/bin/open").arg(url.as_str()).status();
                }
                NewWindowResponse::Deny
            })
            .build()?;
    let link = CString::new(link)?;
    // The view is borrowed on the Cocoa main thread. WebKit copies the URL before returning.
    window.with_webview(move |view| unsafe {
        connectWindow(view.inner(), link.as_ptr(), isolated)
    })?;
    Ok(())
}

fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    let items = menu.items()?;
    let about = items[0].as_submenu().unwrap();
    about.insert(
        &MenuItem::with_id(app, "check", "Check for Updates…", true, None::<&str>)?,
        1,
    )?;
    let view = items[3].as_submenu().unwrap();
    for (id, label, key) in [
        ("reload", "Reload", "Cmd+R"),
        ("reset", "Actual Size", "Cmd+0"),
        ("in", "Zoom In", "Cmd+="),
        ("out", "Zoom Out", "Cmd+-"),
    ] {
        view.append(&MenuItem::with_id(app, id, label, true, Some(key))?)?;
    }
    Ok(menu)
}

fn alert(text: &str) {
    MessageDialog::new()
        .set_title("Launchpad")
        .set_description(text)
        .set_level(MessageLevel::Error)
        .show();
}

// Called off the main thread so a dialog, startup or shutdown never blocks the event loop.
fn receive(app: &AppHandle, m: &Value) -> Result<()> {
    let server = app.state::<Server>();
    if let Some(link) = m["link"].as_str() {
        open(app, link)?;
    } else if let Some(version) = m["other"].as_str() {
        let warning = if m["working"].as_u64().unwrap_or(0) > 0 {
            " Closing it interrupts work in progress."
        } else {
            ""
        };
        let choice = MessageDialog::new()
            .set_title("Another version of Launchpad is running")
            .set_description(format!(
                "Your terminal is running {version}. Close it to open {}?{warning}",
                m["version"].as_str().unwrap_or("this version")
            ))
            .set_buttons(MessageButtons::YesNoCancelCustom(
                "Show that version".into(),
                "Close it and continue".into(),
                "Quit".into(),
            ))
            .show();
        server.send(match choice {
            MessageDialogResult::Custom(s) if s == "Close it and continue" => "replace",
            MessageDialogResult::Custom(s) if s == "Show that version" => "share",
            _ => "quit",
        });
    } else if let Some(n) = m["working"].as_u64() {
        let title = if n == 1 {
            "A run is still going.".to_owned()
        } else {
            format!("{n} runs are still going.")
        };
        let choice = MessageDialog::new()
            .set_title(title)
            .set_description("Quitting interrupts work. It resumes from the current files when Launchpad reopens.")
            .set_level(MessageLevel::Warning)
            .set_buttons(MessageButtons::OkCancelCustom("Keep working".into(), "Quit anyway".into()))
            .show();
        if choice == MessageDialogResult::Custom("Quit anyway".into()) {
            server.send("confirm");
        } else {
            server.send("stay");
            server.quitting.store(false, Ordering::SeqCst);
            show(app);
        }
    } else if let Some(n) = m["badge"].as_i64() {
        if let Some(window) = app.get_webview_window("main") {
            window.set_badge_count(Some(n))?;
        }
    } else if m["notice"].is_object() {
        let notice = CString::new(m["notice"].to_string())?;
        // Cocoa decodes the JSON while the string is still borrowed.
        app.run_on_main_thread(move || unsafe { postNotice(notice.as_ptr()) })?;
    } else if let Some(text) = m["message"].as_str() {
        MessageDialog::new()
            .set_title("Launchpad")
            .set_description(text)
            .show();
    } else if let Some(text) = m["error"].as_str() {
        return Err(text.into());
    }
    Ok(())
}

fn start(app: &AppHandle, data: &Path) -> Result<()> {
    let exe = env::current_exe()?;
    let contents = exe.parent().unwrap().parent().unwrap();
    let installed = contents.ends_with("Contents");
    let (node, root) = if installed {
        (
            contents.join("Resources/node/bin/node"),
            contents.join("Resources/app"),
        )
    } else {
        (
            PathBuf::from(env::var_os("LAUNCHPAD_NODE").unwrap_or("node".into())),
            env::current_dir()?,
        )
    };
    let mut cmd = Command::new(node);
    cmd.current_dir(root)
        .env("LAUNCHPAD_DATA", data)
        .args(["--disable-warning=ExperimentalWarning", "desktop/main.mjs"]);
    if installed {
        cmd.arg(exe);
    }
    let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
    let output = child.stdout.take().unwrap();
    app.manage(Server {
        input: Mutex::new(child.stdin.take().unwrap()),
        quitting: AtomicBool::new(false),
    });
    let app = app.clone();
    thread::spawn(move || {
        for line in BufReader::new(output)
            .lines()
            .map_while(std::result::Result::ok)
        {
            let Some(json) = line.strip_prefix('\x1e') else {
                continue;
            };
            let Ok(m) = serde_json::from_str(json) else {
                continue;
            };
            if let Err(e) = receive(&app, &m) {
                let _ = child.kill();
                let _ = child.wait();
                alert(&e.to_string());
                app.exit(1);
                return;
            }
        }
        if child.wait().is_ok_and(|status| status.success()) {
            app.exit(0);
        } else {
            alert("Launchpad's server stopped unexpectedly. Reopen Launchpad to resume your work.");
            app.exit(1);
        }
    });
    Ok(())
}

fn run() -> Result<()> {
    let data = env::var_os("LAUNCHPAD_DATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| env::home_dir().unwrap().join(".launchpad"));
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&data)?;
    let data = data.canonicalize()?;
    // One window per database. A test app with its own data can run alongside the installed one.
    let path = data.join("window.pid");
    let mut lock = File::options()
        .write(true)
        .create(true)
        .truncate(false)
        .open(&path)?;
    match lock.try_lock() {
        Err(TryLockError::WouldBlock) => {
            if let Ok(pid) = fs::read_to_string(path)?.trim().parse() {
                // The native helper checks the running app's identifier before focusing it.
                unsafe {
                    showInstance(pid);
                }
            }
            return Ok(());
        }
        Err(TryLockError::Error(e)) => return Err(e.into()),
        Ok(()) => {
            lock.set_len(0)?;
            writeln!(lock, "{}", process::id())?;
        }
    }
    let zoom = Mutex::new(1.0_f64);
    tauri::Builder::default()
        .menu(menu)
        .on_menu_event(move |app, event| {
            if let Some(window) = app.get_webview_window("main") {
                let mut value = zoom.lock().unwrap();
                match event.id().as_ref() {
                    "check" => {
                        show(app);
                        app.state::<Server>().send("check");
                    }
                    "reload" => {
                        let _ = window.reload();
                    }
                    id @ ("reset" | "in" | "out") => {
                        *value = match id {
                            "in" => (*value + 0.1).min(3.),
                            "out" => (*value - 0.1).max(0.5),
                            _ => 1.,
                        };
                        let _ = window.set_zoom(*value);
                    }
                    _ => {}
                }
            }
        })
        .setup(move |app| start(app.handle(), &data))
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                window.state::<Server>().quit();
            }
        })
        .build(tauri::generate_context!())?
        .run(|app, event| match event {
            RunEvent::ExitRequested {
                api, code: None, ..
            } => {
                api.prevent_exit();
                app.state::<Server>().quit();
            }
            RunEvent::Reopen { .. } => show(app),
            _ => {}
        });
    Ok(())
}

fn main() {
    if let Err(e) = run() {
        alert(&e.to_string());
        process::exit(1);
    }
}
