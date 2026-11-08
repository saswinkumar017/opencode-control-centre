use crate::store::{app_data_dir, sanitize_token};
use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

#[cfg(windows)]
const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn find_on_path(exe: &str) -> Option<PathBuf> {
    let paths = env::var_os("PATH")?;
    for dir in env::split_paths(&paths) {
        let candidate = dir.join(exe);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    // Windows apps execution alias lives outside PATH in some setups
    #[cfg(windows)]
    {
        if let Some(local) = dirs::data_local_dir() {
            let alias = local.join("Microsoft").join("WindowsApps").join(exe);
            if alias.is_file() {
                return Some(alias);
            }
        }
    }
    None
}

fn wt_available() -> bool {
    find_on_path(if cfg!(windows) { "wt.exe" } else { "wt" }).is_some()
}

fn windows_terminal_cmd(folder: &str, launcher: &PathBuf) -> Option<Command> {
    let wt = find_on_path("wt.exe")?;
    let mut c = Command::new(wt);
    c.args(["new-tab", "-d", folder, "cmd.exe", "/k"]);
    c.arg(launcher);
    Some(c)
}

/// Write a small launcher script into app data and return its path.
fn write_launcher(tag: &str, folder: &str, binary: &str, kind: &str, args: &str) -> Result<PathBuf, String> {
    let dir = app_data_dir().join("launchers");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let name = format!("launch-{}-{}.cmd", sanitize_token(tag), stamp);
    let path = dir.join(&name);

    let invoke = match kind {
        "ps1" => format!(
            "powershell -NoProfile -ExecutionPolicy Bypass -Command \"& '{}' {}\"",
            binary, args
        ),
        _ => format!("call \"{}\" {}", binary, args),
    };
    let content = format!(
        "@echo off\r\ntitle OpenCode — {}\r\ncd /d \"{}\"\r\n{}\r\n",
        PathBuf::from(folder)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| folder.to_string()),
        folder,
        invoke.trim_end()
    );
    fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(path)
}

#[cfg(windows)]
fn spawn_in_new_console(launcher: &PathBuf) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let mut c = Command::new("cmd.exe");
    c.args(["/c"]).arg(launcher);
    c.creation_flags(CREATE_NEW_CONSOLE);
    c.spawn().map_err(|e| format!("Failed to open console: {}", e))?;
    Ok(())
}

#[cfg(not(windows))]
fn spawn_in_new_console(launcher: &PathBuf) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    // Convert to a shell script
    let sh_path = launcher.with_extension("sh");
    let cmd = fs::read_to_string(launcher).map_err(|e| e.to_string())?;
    let script = cmd
        .replace("@echo off", "")
        .replace("cd /d \"", "cd \"")
        .replace("call \"", "exec \"");
    fs::write(&sh_path, format!("#!/bin/sh\n{}\n", script)).map_err(|e| e.to_string())?;
    let mut perms = fs::metadata(&sh_path).map_err(|e| e.to_string())?.permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&sh_path, perms).map_err(|e| e.to_string())?;

    let terminals: Vec<(&str, Vec<&str>)> = vec![
        ("gnome-terminal", vec!["--", "sh"]),
        ("konsole", vec!["-e", "sh"]),
        ("xfce4-terminal", vec!["-e"]),
        ("kitty", vec![]),
        ("alacritty", vec!["-e"]),
        ("x-terminal-emulator", vec!["-e", "sh"]),
        ("xterm", vec!["-e", "sh"]),
    ];
    for (term, prefix) in terminals {
        if let Some(found) = find_on_path(term) {
            let mut c = Command::new(found);
            c.args(&prefix);
            c.arg(&sh_path);
            match c.spawn() {
                Ok(_) => return Ok(()),
                Err(_) => continue,
            }
        }
    }
    Err("No supported terminal emulator found (tried gnome-terminal, konsole, kitty, alacritty, xterm)".into())
}

/// Launch `binary` (a detected opencode shim) inside the requested terminal.
pub fn launch_opencode(binary: &str, kind: &str, folder: &str, args: &str, terminal: &str) -> Result<(), String> {
    let folder_path = PathBuf::from(folder);
    if !folder_path.is_dir() {
        return Err(format!("Folder does not exist: {}", folder));
    }
    let folder = folder_path.to_string_lossy().to_string();
    let tag = folder_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "project".to_string());
    let args = args.trim();

    #[cfg(target_os = "macos")]
    {
        // macOS: drive Terminal.app via osascript
        let command = match kind {
            "ps1" => format!("cd '{}'; {} -- {}", folder, binary, args),
            _ => format!("cd '{}'; '{}' {}", folder, binary, args),
        };
        let _ = command;
        let script = format!(
            "tell application \"Terminal\" to do script \"cd {} && {} {}\"",
            shell_escape(&folder),
            shell_escape(binary),
            args
        );
        let mut c = Command::new("osascript");
        c.args(["-e", &script]);
        c.spawn().map_err(|e| format!("Failed to launch Terminal: {}", e))?;
        return Ok(());
    }

    let launcher = write_launcher(&tag, &folder, binary, kind, args)?;

    let choice = terminal.to_ascii_lowercase();
    let use_wt = choice == "wt" || (choice == "auto" && wt_available());

    if use_wt {
        if let Some(mut cmd) = windows_terminal_cmd(&folder, &launcher) {
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(CREATE_NO_WINDOW);
            }
            cmd.spawn()
                .map_err(|e| format!("Failed to launch Windows Terminal: {}", e))?;
            return Ok(());
        }
        // wt chosen but missing: fall through to console host
    }
    if choice == "powershell" {
        // PowerShell host: rewrite launcher to .ps1
        let ps = launcher.with_extension("ps1");
        let invoke = match kind {
            "ps1" => format!("& '{}' {}", binary, args),
            _ => format!("& '{}' {}", binary, args),
        };
        let content = format!("Set-Location -LiteralPath '{}'\r\n{}\r\n", folder, invoke.trim_end());
        fs::write(&ps, content).map_err(|e| e.to_string())?;
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let mut c = Command::new("powershell.exe");
            c.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]).arg(&ps);
            c.creation_flags(CREATE_NEW_CONSOLE);
            c.spawn().map_err(|e| e.to_string())?;
            return Ok(());
        }
    }
    spawn_in_new_console(&launcher)
}

#[cfg(target_os = "macos")]
fn shell_escape(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

/// Open a plain terminal at `folder` (no opencode).
pub fn launch_terminal(folder: &str, terminal: &str) -> Result<(), String> {
    let folder_path = PathBuf::from(folder);
    if !folder_path.is_dir() {
        return Err(format!("Folder does not exist: {}", folder));
    }
    let folder = folder_path.to_string_lossy().to_string();
    let choice = terminal.to_ascii_lowercase();

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        if (choice == "wt" || choice == "auto") && wt_available() {
            if let Some(wt) = find_on_path("wt.exe") {
                let mut c = Command::new(wt);
                c.args(["new-tab", "-d", &folder]);
                c.creation_flags(CREATE_NO_WINDOW);
                c.spawn().map_err(|e| e.to_string())?;
                return Ok(());
            }
        }
        if choice == "powershell" {
            let mut c = Command::new("powershell.exe");
            c.args([
                "-NoLogo",
                "-NoExit",
                "-Command",
                &format!("Set-Location -LiteralPath '{}'", folder),
            ]);
            c.creation_flags(CREATE_NEW_CONSOLE);
            c.spawn().map_err(|e| e.to_string())?;
            return Ok(());
        }
        let mut c = Command::new("cmd.exe");
        c.args(["/k", &format!("cd /d \"{}\"", folder)]);
        c.creation_flags(CREATE_NEW_CONSOLE);
        c.spawn().map_err(|e| e.to_string())?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let script = format!(
            "tell application \"Terminal\" to do script \"cd {}\"",
            shell_escape(&folder)
        );
        Command::new("osascript")
            .args(["-e", &script])
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = choice;
        let terminals: Vec<(&str, Vec<&str>)> = vec![
            ("gnome-terminal", vec!["--working-directory"]),
            ("konsole", vec!["--workdir"]),
            ("xfce4-terminal", vec!["--working-directory"]),
            ("kitty", vec!["--directory"]),
            ("alacritty", vec!["--working-directory"]),
        ];
        for (term, prefix) in terminals {
            if let Some(found) = find_on_path(term) {
                let mut c = Command::new(found);
                c.args(&prefix).arg(&folder);
                match c.spawn() {
                    Ok(_) => return Ok(()),
                    Err(_) => continue,
                }
            }
        }
        Err("No supported terminal emulator found".into())
    }
}

/// Open a file or folder with the OS default handler.
pub fn open_with_os(path: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        Command::new("explorer.exe")
            .arg(path)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(path).spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open").arg(path).spawn().map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// Create a desktop shortcut that opens `folder` directly in the given
/// opencode installation. Windows: .cmd · Linux/macOS: .desktop/shell
pub fn create_desktop_shortcut(binary: &str, kind: &str, folder: &str, version_id: &str) -> Result<String, String> {
    let folder_path = PathBuf::from(folder);
    if !folder_path.is_dir() {
        return Err(format!("Folder does not exist: {}", folder));
    }
    let name = folder_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "project".to_string());
    let desktop = dirs::desktop_dir()
        .or_else(|| dirs::home_dir().map(|h| h.join("Desktop")))
        .ok_or_else(|| "Could not locate the Desktop folder".to_string())?;
    fs::create_dir_all(&desktop).map_err(|e| e.to_string())?;

    #[cfg(windows)]
    {
        let base = format!("OpenCode · {} · {}", name, version_id);
        let mut candidate = desktop.join(format!("{}.cmd", base));
        let mut n = 2;
        while candidate.exists() {
            candidate = desktop.join(format!("{} ({}).cmd", base, n));
            n += 1;
        }
        let invoke = match kind {
            "ps1" => format!(
                "powershell -NoProfile -ExecutionPolicy Bypass -Command \"& '{}'\"",
                binary
            ),
            _ => format!("call \"{}\"", binary),
        };
        let content = format!(
            "@echo off\r\ntitle OpenCode — {}\r\ncd /d \"{}\"\r\n{}\r\n",
            name,
            folder_path.to_string_lossy(),
            invoke
        );
        fs::write(&candidate, content).map_err(|e| e.to_string())?;
        Ok(candidate.to_string_lossy().to_string())
    }
    #[cfg(not(windows))]
    {
        let base = format!("opencode-{}-{}", sanitize_token(&name), sanitize_token(version_id));
        let mut candidate = desktop.join(format!("{}.desktop", base));
        let mut n = 2;
        while candidate.exists() {
            candidate = desktop.join(format!("{}-{}.desktop", base, n));
            n += 1;
        }
        let content = format!(
            "[Desktop Entry]\nType=Application\nName=OpenCode · {} ({})\nExec=sh -c 'cd \"{}\" && exec \"{}\"'\nTerminal=true\nCategories=Development;\n",
            name,
            version_id,
            folder_path.to_string_lossy(),
            binary
        );
        fs::write(&candidate, content).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = fs::metadata(&candidate).map_err(|e| e.to_string())?.permissions();
            perms.set_mode(0o755);
            fs::set_permissions(&candidate, perms).map_err(|e| e.to_string())?;
        }
        Ok(candidate.to_string_lossy().to_string())
    }
}
