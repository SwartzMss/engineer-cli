use chrono::Local;
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Manager, WebviewWindow};
use tokio::{process::Command, time::timeout};

pub const DESKTOP_PACKAGE: &str = "@swartzmss/engineer-assistant-win32-x64";

static UPDATING: AtomicBool = AtomicBool::new(false);

fn check_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("请在主窗口操作".into())
    }
}

fn npm_program() -> &'static str {
    #[cfg(windows)]
    {
        "npm.cmd"
    }
    #[cfg(not(windows))]
    {
        "npm"
    }
}

fn valid_registry(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 512
        || !(trimmed.starts_with("https://") || trimmed.starts_with("http://"))
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
        || trimmed.contains('@')
    {
        return None;
    }
    Some(trimmed.to_owned())
}

fn parse_saved_registry(content: &str) -> Option<String> {
    let parsed: Value = serde_json::from_str(content).ok()?;
    parsed["registry"].as_str().and_then(valid_registry)
}

fn saved_registry() -> Option<String> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)?;
    let path = home.join(".engineer-cli").join("auto-update.json");
    let raw = fs::read_to_string(path).ok()?;
    parse_saved_registry(&raw)
}

#[derive(Debug, PartialEq, Eq)]
struct Semver {
    major: u64,
    minor: u64,
    patch: u64,
    pre: Option<String>,
}

fn parse_semver(raw: &str) -> Option<Semver> {
    let clean = raw.trim().trim_start_matches('v');
    let (core, pre) = match clean.split_once('-') {
        Some((c, p)) if !p.is_empty() => (c, Some(p.to_owned())),
        Some(_) => return None,
        None => (clean, None),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some(Semver {
        major,
        minor,
        patch,
        pre,
    })
}

pub(crate) fn is_newer_version(current: &str, latest: &str) -> bool {
    let (Some(cur), Some(lat)) = (parse_semver(current), parse_semver(latest)) else {
        return false;
    };
    let core_cmp = (lat.major, lat.minor, lat.patch).cmp(&(cur.major, cur.minor, cur.patch));
    if core_cmp != std::cmp::Ordering::Equal {
        return core_cmp == std::cmp::Ordering::Greater;
    }
    match (&cur.pre, &lat.pre) {
        (Some(_), None) => true,
        (None, Some(_)) => false,
        (Some(a), Some(b)) => b > a,
        (None, None) => false,
    }
}

fn old_binary_path(exe: &Path) -> PathBuf {
    let mut os = exe.as_os_str().to_os_string();
    os.push(".old");
    PathBuf::from(os)
}

fn staged_new_path(exe: &Path) -> PathBuf {
    let mut os = exe.as_os_str().to_os_string();
    os.push(".new");
    PathBuf::from(os)
}

pub(crate) fn cleanup_old_binary_at(exe: &Path) {
    let old = old_binary_path(exe);
    if old.is_file() {
        let _ = fs::remove_file(old);
    }
    let staged = staged_new_path(exe);
    if staged.is_file() {
        let _ = fs::remove_file(staged);
    }
}

pub fn cleanup_old_binary() {
    if let Ok(exe) = std::env::current_exe() {
        cleanup_old_binary_at(&exe);
    }
}

fn validate_windows_pe(path: &Path) -> Result<(), String> {
    let meta = fs::metadata(path).map_err(|_| "更新包中缺少可执行文件")?;
    if meta.len() < 64 {
        return Err("更新包可执行文件异常（体积过小）".into());
    }
    let mut file = fs::File::open(path).map_err(|_| "无法读取下载的可执行文件")?;
    let mut magic = [0u8; 2];
    file.read_exact(&mut magic)
        .map_err(|_| "无法校验可执行文件头")?;
    if &magic != b"MZ" {
        return Err("更新包内容校验失败：非有效的 Windows 可执行文件".into());
    }
    Ok(())
}

pub(crate) fn replace_binary_atomically(current_exe: &Path, new_exe: &Path) -> Result<(), String> {
    validate_windows_pe(new_exe)?;
    let staged = staged_new_path(current_exe);
    let backup = old_binary_path(current_exe);

    let _ = fs::remove_file(&staged);
    fs::copy(new_exe, &staged).map_err(|e| format!("无法写入新版本文件到当前程序目录：{e}"))?;

    if backup.exists() {
        let _ = fs::remove_file(&backup);
    }
    if let Err(e) = fs::rename(current_exe, &backup) {
        let _ = fs::remove_file(&staged);
        return Err(format!("无法备份当前程序文件（请确认目录可写）：{e}"));
    }
    if let Err(e) = fs::rename(&staged, current_exe) {
        let _ = fs::rename(&backup, current_exe);
        let _ = fs::remove_file(&staged);
        return Err(format!("替换新版程序失败，已自动回滚：{e}"));
    }
    Ok(())
}

async fn run_npm(args: &[String], timeout_secs: u64) -> Result<std::process::Output, String> {
    let mut cmd = Command::new(npm_program());
    cmd.args(args).env("CI", "1").kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    timeout(Duration::from_secs(timeout_secs), cmd.output())
        .await
        .map_err(|_| "连接 npm 更新源超时，请检查网络或切换更新源。".to_owned())?
        .map_err(|_| "无法调用 npm，请确认本机已安装 Node.js 与 npm。".to_owned())
}

async fn fetch_remote_metadata(registry: Option<&str>) -> Result<Value, String> {
    let mut args = vec![
        "view".to_owned(),
        DESKTOP_PACKAGE.to_owned(),
        "--json".to_owned(),
    ];
    if let Some(reg) = registry {
        args.push(format!("--registry={reg}"));
    }
    let output = run_npm(&args, 20).await?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let combined = format!("{stdout}\n{stderr}");
        if combined.contains("E404") || combined.contains("404 Not Found") {
            return Err(format!(
                "当前 npm 源尚未发布桌面端包 {DESKTOP_PACKAGE}（可用 npm run desktop:pack-release 打包发布）"
            ));
        }
        return Err("无法从 npm 源检查桌面端版本，请检查网络与更新源配置。".into());
    }
    let parsed: Value =
        serde_json::from_slice(&output.stdout).map_err(|_| "npm 源返回的版本信息格式异常")?;
    if !parsed["version"].is_string() {
        return Err("无法读取桌面端最新版本号".into());
    }
    Ok(parsed)
}

async fn compute_file_sha256(path: &Path) -> Result<String, String> {
    let script = r#"const fs=require('fs'),c=require('crypto');const h=c.createHash('sha256');h.update(fs.readFileSync(process.argv[1]));process.stdout.write(h.digest('hex'));"#;
    let mut cmd = Command::new("node.exe");
    cmd.arg("-e").arg(script).arg(path).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let out = timeout(Duration::from_secs(15), cmd.output())
        .await
        .map_err(|_| "校验安装包哈希超时".to_owned())?
        .map_err(|_| "无法调用 Node.js 校验安装包".to_owned())?;
    if !out.status.success() {
        return Err("计算安装包 SHA-256 失败".into());
    }
    Ok(String::from_utf8_lossy(&out.stdout)
        .trim()
        .to_ascii_lowercase())
}

fn valid_sha256_hex(raw: &str) -> bool {
    raw.len() == 64 && raw.bytes().all(|b| b.is_ascii_hexdigit())
}

#[tauri::command]
pub async fn check_desktop_update(window: WebviewWindow, app: AppHandle) -> Result<Value, String> {
    check_main(&window)?;
    let current = app.package_info().version.to_string();
    let registry = saved_registry();
    let meta = fetch_remote_metadata(registry.as_deref()).await?;
    let latest = meta["version"].as_str().unwrap_or("").trim().to_owned();
    let available = is_newer_version(&current, &latest);
    let notes = meta["engineerAssistant"]["notes"]
        .as_str()
        .or_else(|| meta["description"].as_str())
        .unwrap_or("")
        .trim()
        .to_owned();
    let sha256 = meta["engineerAssistant"]["sha256"]
        .as_str()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| valid_sha256_hex(s));

    Ok(json!({
        "currentVersion": current,
        "latestVersion": latest,
        "updateAvailable": available,
        "packageName": DESKTOP_PACKAGE,
        "registry": registry,
        "notes": notes,
        "sha256": sha256,
    }))
}

#[tauri::command]
pub async fn install_desktop_update(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<Value, String> {
    check_main(&window)?;
    if UPDATING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("正在执行桌面端升级，请稍候…".into());
    }
    struct Guard;
    impl Drop for Guard {
        fn drop(&mut self) {
            UPDATING.store(false, Ordering::SeqCst);
        }
    }
    let _guard = Guard;

    let current = app.package_info().version.to_string();
    let registry = saved_registry();
    let meta = fetch_remote_metadata(registry.as_deref()).await?;
    let latest = meta["version"].as_str().unwrap_or("").trim().to_owned();
    if !is_newer_version(&current, &latest) {
        return Err(format!("当前已是最新版本 v{current}"));
    }
    let expected_sha256 = meta["engineerAssistant"]["sha256"]
        .as_str()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| valid_sha256_hex(s));

    let base_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "无法定位应用数据目录")?;
    let staging = base_dir.join(format!(
        "update-staging-{}",
        Local::now().timestamp_millis()
    ));
    fs::create_dir_all(&staging).map_err(|e| format!("无法创建升级临时目录：{e}"))?;

    let result = async {
        let spec = format!("{DESKTOP_PACKAGE}@{latest}");
        let mut pack_args = vec![
            "pack".to_owned(),
            spec,
            "--pack-destination".to_owned(),
            staging.to_string_lossy().into_owned(),
        ];
        if let Some(ref reg) = registry {
            pack_args.push(format!("--registry={reg}"));
        }
        let pack_out = run_npm(&pack_args, 90).await?;
        if !pack_out.status.success() {
            return Err("下载桌面端更新包失败，请检查 npm 源和网络。".into());
        }

        let tarball = fs::read_dir(&staging)
            .map_err(|_| "无法读取升级临时目录")?
            .flatten()
            .map(|e| e.path())
            .find(|p| {
                p.extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case("tgz"))
            })
            .ok_or("未找到下载完成的 .tgz 更新包")?;

        let mut tar_cmd = Command::new("tar.exe");
        tar_cmd
            .arg("-xzf")
            .arg(&tarball)
            .arg("-C")
            .arg(&staging)
            .kill_on_drop(true);
        #[cfg(windows)]
        tar_cmd.creation_flags(0x08000000);
        let tar_out = timeout(Duration::from_secs(30), tar_cmd.output())
            .await
            .map_err(|_| "解压更新包超时".to_owned())?
            .map_err(|_| "无法调用系统 tar.exe 解压更新包".to_owned())?;
        if !tar_out.status.success() {
            return Err("解压桌面端更新包失败".into());
        }

        let extracted_exe = staging
            .join("package")
            .join("bin")
            .join("engineer-assistant.exe");
        if !extracted_exe.is_file() {
            return Err("更新包中缺少 bin/engineer-assistant.exe".into());
        }
        validate_windows_pe(&extracted_exe)?;
        if fs::metadata(&extracted_exe).map(|m| m.len()).unwrap_or(0) < 512 * 1024 {
            return Err("更新包可执行文件体积异常，已中止替换".into());
        }

        if let Some(ref expected) = expected_sha256 {
            let actual = compute_file_sha256(&extracted_exe).await?;
            if actual != *expected {
                return Err("更新包 SHA-256 校验不匹配，已拒绝安装".into());
            }
        }

        let current_exe =
            std::env::current_exe().map_err(|e| format!("无法定位当前程序路径：{e}"))?;
        replace_binary_atomically(&current_exe, &extracted_exe)?;

        app.state::<crate::chat::Chat>().cancel();
        std::process::Command::new(&current_exe)
            .spawn()
            .map_err(|e| format!("新版程序替换成功，但自动重启失败（请手动重新打开）：{e}"))?;

        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(250)).await;
            handle.exit(0);
        });

        Ok(json!({
            "installedVersion": latest,
            "restarting": true,
        }))
    }
    .await;

    let _ = fs::remove_dir_all(&staging);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions_accurately() {
        assert!(is_newer_version("0.1.0", "0.2.0"));
        assert!(is_newer_version("0.1.9", "0.1.10"));
        assert!(is_newer_version("0.1.0-beta.1", "0.1.0"));
        assert!(is_newer_version("v0.1.0", "v0.1.1"));
        assert!(!is_newer_version("0.2.0", "0.2.0"));
        assert!(!is_newer_version("0.2.0", "0.1.9"));
        assert!(!is_newer_version("0.1.0", "0.1.0-beta.1"));
        assert!(!is_newer_version("0.1.0", "not-a-version"));
    }

    #[test]
    fn parses_saved_registry_safely() {
        assert_eq!(
            parse_saved_registry(r#"{"mode":"check","registry":"https://npm.internal.local/"}"#),
            Some("https://npm.internal.local/".into())
        );
        assert_eq!(
            parse_saved_registry(r#"{"mode":"check","registry":""}"#),
            None
        );
        assert_eq!(
            parse_saved_registry(r#"{"mode":"check","registry":"https://user:pass@evil.com"}"#),
            None
        );
        assert_eq!(
            parse_saved_registry(r#"{"mode":"check","registry":"file:///etc/passwd"}"#),
            None
        );
    }

    #[test]
    fn atomic_replace_swaps_pe_and_cleans_up_old() {
        let dir = std::env::temp_dir().join(format!(
            "engineer-updater-test-{}",
            Local::now().timestamp_nanos_opt().unwrap_or(1)
        ));
        fs::create_dir_all(&dir).unwrap();
        let current = dir.join("engineer-assistant.exe");
        let new_bin = dir.join("incoming.exe");
        let bad_bin = dir.join("bad.exe");

        let mut old_bytes = b"MZ".to_vec();
        old_bytes.extend_from_slice(&[1u8; 128]);
        let mut new_bytes = b"MZ".to_vec();
        new_bytes.extend_from_slice(&[2u8; 128]);

        fs::write(&current, &old_bytes).unwrap();
        fs::write(&new_bin, &new_bytes).unwrap();
        fs::write(
            &bad_bin,
            b"not-a-pe-binary-at-all-pad-pad-pad-pad-pad-pad-pad-pad-pad-pad-pad",
        )
        .unwrap();

        assert!(replace_binary_atomically(&current, &bad_bin).is_err());
        assert_eq!(fs::read(&current).unwrap(), old_bytes);

        replace_binary_atomically(&current, &new_bin).unwrap();
        assert_eq!(fs::read(&current).unwrap(), new_bytes);
        assert_eq!(fs::read(old_binary_path(&current)).unwrap(), old_bytes);

        cleanup_old_binary_at(&current);
        assert!(!old_binary_path(&current).exists());
        assert!(!staged_new_path(&current).exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
