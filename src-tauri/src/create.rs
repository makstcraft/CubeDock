//! The "Create server" job: folder, Java, server jar, checksum, eula.txt and settings, icon,
//! then a real first start that generates the world and stops again.
use crate::error::{AppError, Result};
use crate::fsx::{atomic_write, slug};
use crate::http::file_matches;
use crate::process::Status;
use crate::sources::{Kind, Resolved};
use crate::state::AppState;
use crate::store::{self, Instance, ServerRef};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRequest {
    pub name: String,
    pub icon_id: String,
    /// 64×64 PNG bytes made by the UI from the chosen glyph or uploaded picture.
    pub icon_png: Vec<u8>,
    pub custom_icon: bool,
    pub software: String,
    pub version: String,
    pub ram_mb: u32,
    pub max_players: u32,
    pub join_method: String,
    pub template: String,
    pub settings: Vec<(String, String)>,
    pub eula_accepted: bool,
    pub first_start: bool,
    /// Absolute path of the .jar the user chose (software "Custom JAR" only).
    #[serde(default)]
    pub custom_jar: Option<String>,
    /// Modrinth slugs from the template the user kept (checked again during setup).
    #[serde(default)]
    pub extras: Vec<String>,
    /// The uploaded picture the icon was cropped from, kept so it can be cropped again.
    #[serde(default)]
    pub icon_original: Option<Vec<u8>>,
}

pub const ICON_ORIGINAL_MAX: usize = 15 * 1024 * 1024;

/// File extension for an uploaded picture, from its first bytes. SVG and others are refused.
pub fn image_kind(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) { Some("png") }
    else if b.starts_with(&[0xff, 0xd8, 0xff]) { Some("jpg") }
    else if b.starts_with(b"GIF8") { Some("gif") }
    else if b.len() > 12 && b.starts_with(b"RIFF") && &b[8..12] == b"WEBP" { Some("webp") }
    else if b.starts_with(b"BM") { Some("bmp") }
    else { None }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub job_id: String,
    pub step: usize,
    pub steps: Vec<String>,
    pub done: Option<u64>,
    pub total: Option<u64>,
    pub note: Option<String>,
}

pub const S_DISK: &str = "Checking disk space and folder";
pub const S_SETTINGS: &str = "Writing eula.txt and settings";

pub fn steps(r: Option<&Resolved>, sw: &str, ver: &str, java: u32, extras: usize, first_start: bool) -> Vec<String> {
    let jdk = r.is_some_and(|r| r.needs_jdk);
    let mut s = vec![S_DISK.to_string(), format!("Downloading Java {java} {}", if jdk { "development kit (JDK)" } else { "runtime" })];
    match r.map(|r| &r.kind) {
        None => s.push("Copying your server file".into()),
        Some(Kind::Jar) => { s.push(format!("Downloading {sw} {ver}")); s.push("Verifying file checksum".into()); }
        Some(Kind::Fabric { .. } | Kind::Quilt { .. }) => {
            s.push(format!("Downloading Minecraft {ver} and the {sw} installer"));
            s.push("Verifying file checksums".into());
            s.push(format!("Running the {sw} installer"));
        }
        Some(Kind::Forge | Kind::NeoForge) => {
            s.push(format!("Downloading the {sw} installer"));
            s.push("Verifying file checksum".into());
            s.push(format!("Running the {sw} installer (downloads Minecraft and libraries)"));
        }
        Some(Kind::BuildTools { .. }) => {
            s.push("Downloading BuildTools".into());
            s.push("Verifying file checksum".into());
            s.push(format!("Building {sw} {ver} with BuildTools (often 5–15 minutes)"));
        }
    }
    s.push(S_SETTINGS.into());
    if extras > 0 { s.push(format!("Installing {extras} {}", if crate::modrinth::is_mod_loader(sw) { "mod(s)" } else { "plugin(s)" })); }
    if first_start { s.push(if sw == "Velocity" { "First start: creating velocity.toml".into() } else { "First start: generating world".into() }); }
    s
}

pub fn validate(req: &CreateRequest, total_mb: u64) -> Result<()> {
    let name = req.name.trim();
    if name.is_empty() || name.chars().count() > 40 || name.chars().any(|c| c.is_control()) {
        return Err(AppError::Invalid("Server names are 1–40 characters.".into()));
    }
    if !crate::sources::SOFTWARE.contains(&req.software.as_str()) {
        return Err(AppError::Invalid(format!("{} isn't supported by this app.", req.software)));
    }
    if (req.software == "Custom JAR") != req.custom_jar.is_some() {
        return Err(AppError::Invalid("Choose the server .jar file for a custom server.".into()));
    }
    if req.software != "Custom JAR" && !crate::sources::valid_version(&req.version) {
        return Err(AppError::Invalid("That version name isn't valid.".into()));
    }
    if req.extras.len() > 10 || req.extras.iter().any(|s| s.is_empty() || s.len() > 64 || !s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')) {
        return Err(AppError::Invalid("Bad plugin or mod list.".into()));
    }
    if !req.extras.is_empty() && crate::modrinth::loaders_for(&req.software).is_none() {
        return Err(AppError::Invalid(format!("{} can't load plugins or mods.", req.software)));
    }
    if req.ram_mb < 512 || (req.ram_mb as u64) > total_mb.max(1024) {
        return Err(AppError::Invalid("Memory must be between 0.5 GB and this PC's total memory.".into()));
    }
    if !(1..=1000).contains(&req.max_players) {
        return Err(AppError::Invalid("Player limit must be 1–1000.".into()));
    }
    if !req.eula_accepted {
        return Err(AppError::Invalid("You need to agree to the Minecraft EULA first.".into()));
    }
    if req.icon_id.len() > 32 || !req.icon_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(AppError::Invalid("Bad icon id.".into()));
    }
    check_icon(&req.icon_png)?;
    if let Some(o) = &req.icon_original {
        if o.len() > ICON_ORIGINAL_MAX || image_kind(o).is_none() {
            return Err(AppError::Invalid("The original icon picture must be a PNG, JPEG, GIF, WebP or BMP under 15 MB.".into()));
        }
    }
    for (k, v) in &req.settings {
        if !crate::props::ALLOWED_KEYS.contains(&k.as_str()) || v.len() > 64 || v.contains(['\n', '\r']) {
            return Err(AppError::Invalid(format!("Setting {k} can't be set here.")));
        }
    }
    Ok(())
}

/// Minecraft needs server-icon.png to be exactly 64×64. Decode it to be sure.
pub fn check_icon(b: &[u8]) -> Result<()> {
    if b.len() > 256 * 1024 {
        return Err(AppError::Invalid("Icon file is too large.".into()));
    }
    let d = png::Decoder::new(std::io::Cursor::new(b));
    let r = d.read_info().map_err(|_| AppError::Invalid("Icon isn't a valid PNG.".into()))?;
    let i = r.info();
    if i.width != 64 || i.height != 64 {
        return Err(AppError::Invalid("Icon must be 64×64 pixels.".into()));
    }
    Ok(())
}

pub fn free_bytes(dir: &Path) -> Option<u64> {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    let d = crate::fsx::dunce_canon(dir).ok()?;
    disks.list().iter().filter(|x| d.starts_with(x.mount_point())).max_by_key(|x| x.mount_point().as_os_str().len()).map(|x| x.available_space())
}

/// Run the job. On any failure or cancel, the half-made server is removed and unregistered.
pub async fn run(
    st: Arc<AppState>,
    job_id: String,
    req: CreateRequest,
    cancel: CancellationToken,
    emit: impl Fn(Progress) + Send + Sync + 'static,
) -> Result<String> {
    let total_mb = crate::platform::memory().total_mb;
    validate(&req, total_mb)?;
    let custom = match &req.custom_jar {
        Some(p) => Some(crate::installers::check_custom_jar(Path::new(p))?),
        None => None,
    };
    let resolved = match &custom { Some(_) => None, None => Some(crate::http::or_cancel(&cancel, crate::sources::resolve(&st.http, &req.software, &req.version)).await?) };
    let java_major = match (&custom, &resolved) {
        (Some(c), _) => crate::installers::available_java(c.java_major),
        (_, Some(r)) => r.java_major,
        _ => unreachable!(),
    };
    let version = if custom.is_some() { "Unknown".to_string() } else { req.version.clone() };
    let steps = steps(resolved.as_ref(), &req.software, &version, java_major, req.extras.len(), req.first_start);
    let p = |step: usize, done: Option<u64>, total: Option<u64>, note: Option<String>| {
        emit(Progress { job_id: job_id.clone(), step, steps: steps.clone(), done, total, note })
    };

    // 0: folder and disk space.
    p(0, None, None, None);
    let base = { let d = st.data.lock().unwrap(); store::servers_dir(&st.paths, &d.settings) };
    std::fs::create_dir_all(&base)?;
    let extra_need: u64 = match resolved.as_ref().map(|r| &r.kind) {
        Some(Kind::BuildTools { .. }) => 2_500_000_000,
        Some(Kind::Forge | Kind::NeoForge) => 1_000_000_000,
        _ => 0,
    };
    let need = resolved.as_ref().and_then(|r| r.size).or(custom.as_ref().map(|c| c.size)).unwrap_or(60_000_000) + 250_000_000 + 1_000_000_000 + extra_need;
    if let Some(free) = free_bytes(&base) {
        if free < need {
            return Err(AppError::Other(format!("Not enough disk space: about {} GB needed, {} GB free.", need / 1_000_000_000 + 1, free / 1_000_000_000)));
        }
    }
    let dir = store::new_server_dir(&base, &slug(&req.name))?;
    std::fs::create_dir_all(&dir)?;
    let taken: Vec<u16> = registered_ports(&st);
    let port = crate::ports::next_java_port(&taken).ok_or_else(|| AppError::Other("No free network port found.".into()))?;
    let id = uuid::Uuid::new_v4().to_string();
    let mut inst = Instance {
        schema: store::SCHEMA, id: id.clone(), name: req.name.trim().to_string(), icon_id: req.icon_id.clone(), custom_icon: req.custom_icon,
        software: req.software.clone(), mc_version: version.clone(), build: resolved.as_ref().and_then(|r| r.build), java_major,
        runtime_id: None, ram_mb: req.ram_mb, max_players: req.max_players, java_port: port, eula_accepted_at: None,
        created_at: time::OffsetDateTime::now_utc().format(&time::format_description::well_known::Rfc3339).unwrap_or_default(),
        join_method: req.join_method.clone(), template: req.template.clone(), motd: req.name.trim().to_string(),
        jvm_flags: resolved.as_ref().map(|r| r.jvm_flags.clone()).unwrap_or_default(), installing: true, backup: Default::default(), sleep: Default::default(), notify: Default::default(), user_started: false,
        launch: None, build_label: resolved.as_ref().and_then(|r| r.build_label.clone()), custom_jar_sha256: custom.as_ref().map(|c| c.sha256.clone()),
    };
    store::save_instance(&dir, &inst)?;
    { st.data.lock().unwrap().servers.push(ServerRef { id: id.clone(), dir: dir.to_string_lossy().into() }); }
    st.save()?;

    let result = async {
        // 1: Java (a JDK for BuildTools).
        let mut k = 1usize;
        p(k, None, None, None);
        let needs_jdk = resolved.as_ref().is_some_and(|r| r.needs_jdk);
        let rt = crate::java::ensure_image(&st.http, &st.paths.runtimes(), java_major, needs_jdk, &cancel, |jp| match jp {
            crate::java::JavaProgress::Download(d, t) => p(1, Some(d), t, None),
            crate::java::JavaProgress::Extract(a, b) => p(1, Some(a as u64), Some(b as u64), Some("Unpacking".into())),
        }).await?;
        inst.runtime_id = Some(rt.id.clone());
        let java = std::path::PathBuf::from(&rt.java);
        k += 1;

        k = install_software(&st, &id, &dir, &req.software, &version, req.custom_jar.as_deref(), resolved.as_ref(), &java, &mut inst, &cancel, k, &p).await?;

        // eula.txt (only because the user ticked "I agree"), settings, icon.
        p(k, None, None, None);
        if cancel.is_cancelled() { return Err(AppError::Cancelled); }
        let now = time::OffsetDateTime::now_utc().format(&time::format_description::well_known::Rfc3339).unwrap_or_default();
        atomic_write(&dir.join("eula.txt"), format!(
            "#By changing the setting below to TRUE you are indicating your agreement to our EULA (https://aka.ms/MinecraftEULA).\n#Accepted by the user in CubeDock on {now}\neula=true\n").as_bytes())?;
        inst.eula_accepted_at = Some(now);
        let mut pairs: Vec<(&str, String)> = vec![
            ("server-port", port.to_string()),
            ("max-players", req.max_players.to_string()),
            ("motd", inst.motd.clone()),
            ("online-mode", "true".into()),
            ("enable-rcon", "false".into()),
            ("management-server-enabled", "false".into()),
        ];
        for (key, v) in crate::templates::settings(&req.template) { pairs.push((key, v.to_string())); }
        for (key, v) in &req.settings { pairs.push((key.as_str(), v.clone())); }
        // Velocity is a proxy: no server.properties (its port is passed on the command line).
        if req.software != "Velocity" {
            let existing = std::fs::read_to_string(dir.join("server.properties")).unwrap_or_default();
            atomic_write(&dir.join("server.properties"), crate::props::set_values(&existing, &pairs).as_bytes())?;
        }
        atomic_write(&dir.join("server-icon.png"), &req.icon_png)?;
        if let Some(o) = &req.icon_original {
            let kind = image_kind(o).unwrap_or("png");
            std::fs::create_dir_all(dir.join(".si"))?;
            atomic_write(&dir.join(".si").join(format!("icon-original.{kind}")), o)?;
        }
        store::save_instance(&dir, &inst)?;
        k += 1;

        // Template plugins/mods, checked again against Modrinth now, with their dependencies.
        if !req.extras.is_empty() {
            let total = Some(req.extras.len() as u64);
            for (done, slug) in req.extras.iter().enumerate() {
                let done = Some(done as u64);
                if cancel.is_cancelled() { return Err(AppError::Cancelled); }
                p(k, done, total, Some(format!("Checking {slug} on Modrinth")));
                let have = crate::modrinth::load_records(&dir).items;
                let plan = match crate::http::or_cancel(&cancel, crate::modrinth::plan(&st.http, &req.software, &version, slug, &have)).await {
                    // Already pulled in as another item's dependency.
                    Err(AppError::Busy(_)) => continue,
                    r => r?,
                };
                for pick in &plan {
                    p(k, done, total, Some(format!("Installing {} {}", pick.title, pick.version_number)));
                    crate::modrinth::install_pick(&st.http, &st.paths.cache(), &dir, &req.software, pick, &cancel).await?;
                }
            }
            k += 1;
        }
        inst.installing = false;
        store::save_instance(&dir, &inst)?;

        // Real first start, wait for "Done", then stop and save.
        if req.first_start {
            p(k, None, None, Some("Starting the server for the first time. This can take a few minutes.".into()));
            let spec = st.launch_spec(&dir, &inst)?;
            st.procs.start(&id, spec).await?;
            let deadline = tokio::time::Instant::now() + Duration::from_secs(15 * 60);
            loop {
                let s = st.procs.snapshot(&id).await;
                match s.status {
                    Status::Running => break,
                    Status::Crashed => return Err(AppError::Other(format!("The server stopped during its first start: {}", s.crash.unwrap_or_default()))),
                    _ => {}
                }
                if cancel.is_cancelled() {
                    let _ = st.procs.force_stop(&id).await;
                    return Err(AppError::Cancelled);
                }
                if tokio::time::Instant::now() > deadline {
                    let _ = st.procs.force_stop(&id).await;
                    return Err(AppError::Other("The first start took longer than 15 minutes.".into()));
                }
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
            p(k, None, None, Some(if req.software == "Velocity" { "Proxy started. Stopping it again.".into() } else { "World generated. Saving and stopping.".into() }));
            st.procs.stop(&id, None).await?;
            if !st.procs.wait_all_stopped_one(&id, Duration::from_secs(120)).await {
                let _ = st.procs.force_stop(&id).await;
            }
        }
        Ok::<(), AppError>(())
    }.await;

    if let Err(e) = result {
        // Clean up everything this job made for the server. Shared Java and jar caches stay.
        let _ = st.procs.force_stop(&id).await;
        let _ = st.procs.wait_all_stopped_one(&id, Duration::from_secs(10)).await;
        // Windows (antivirus, a just-ended installer) can hold files for a moment: retry.
        // The folder was made by this job, so removing it can't touch anything else.
        for _ in 0..40 {
            if std::fs::remove_dir_all(&dir).is_ok() || !dir.exists() { break; }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        { st.data.lock().unwrap().servers.retain(|s| s.id != id); }
        let _ = st.save();
        return Err(e);
    }
    Ok(id)
}

/// Put the software into `dir`: copy a custom JAR, or download (verified) and, for loaders and
/// BuildTools, run the official installer. Sets `inst.launch` when the start command differs.
/// Never writes eula.txt. Returns the next step index.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn install_software(
    st: &AppState, id: &str, dir: &Path, software: &str, version: &str, custom_jar: Option<&str>, resolved: Option<&Resolved>,
    java: &Path, inst: &mut Instance, cancel: &CancellationToken, mut k: usize,
    p: &(dyn Fn(usize, Option<u64>, Option<u64>, Option<String>) + Send + Sync),
) -> Result<usize> {
    match (custom_jar, resolved) {
        (Some(src), _) => {
            p(k, None, None, None);
            std::fs::copy(src, dir.join("server.jar"))?;
            let now = crate::http::sha256_file(&dir.join("server.jar"))?;
            if Some(&now) != inst.custom_jar_sha256.as_ref() {
                return Err(AppError::Other("Your .jar file changed while it was being copied. Try again.".into()));
            }
            k += 1;
        }
        (None, Some(r)) => {
            // Download (into the shared cache, verified), then verify again before use.
            p(k, None, r.size, None);
            let cached = fetch(st, r, cancel, |d, t| p(k, Some(d), t, None)).await?;
            let vanilla = match &r.kind {
                Kind::Fabric { vanilla, .. } | Kind::Quilt { vanilla, .. } => Some(fetch(st, vanilla, cancel, |d, t| p(k, Some(d), t, Some("Minecraft server".into()))).await?),
                _ => None,
            };
            k += 1;
            p(k, None, None, None);
            let (h, key) = r.hash().ok_or_else(|| AppError::Other("No checksum published for this file; refusing to install it.".into()))?;
            if !file_matches(&cached, h) { return Err(AppError::Checksum { expected: key, actual: "(changed on disk)".into() }); }
            if let (Some(vp), Kind::Fabric { vanilla: v, .. } | Kind::Quilt { vanilla: v, .. }) = (&vanilla, &r.kind) {
                let (vh, vk) = v.hash().ok_or_else(|| AppError::Other("Mojang published no checksum for this server.".into()))?;
                if !file_matches(vp, vh) { return Err(AppError::Checksum { expected: vk, actual: "(changed on disk)".into() }); }
            }
            k += 1;
            let log = dir.join("logs").join("install.log");
            let mut note = |l: &str| { let s: String = l.chars().take(140).collect(); if !s.trim().is_empty() { p(k, None, None, Some(s)); } };
            match &r.kind {
                Kind::Jar => { std::fs::copy(&cached, dir.join("server.jar"))?; }
                Kind::Fabric { loader, .. } | Kind::Quilt { loader, .. } => {
                    p(k, None, None, None);
                    std::fs::copy(vanilla.as_ref().unwrap(), dir.join("server.jar"))?;
                    let fabric = matches!(r.kind, Kind::Fabric { .. });
                    let args = if fabric { crate::installers::fabric_args(&cached, dir, version, loader) } else { crate::installers::quilt_args(&cached, version, loader) };
                    crate::installers::run_java(java, &args, dir, &log, Duration::from_secs(20 * 60), cancel, &mut note).await?;
                    let launcher = if fabric { "fabric-server-launch.jar" } else { "quilt-server-launch.jar" };
                    if !dir.join(launcher).is_file() {
                        return Err(AppError::Other(format!("The {} installer finished but didn't create {launcher}. Its log is in logs\\install.log.", software)));
                    }
                    inst.launch = Some(vec!["-jar".into(), launcher.into(), "nogui".into()]);
                }
                Kind::Forge | Kind::NeoForge => {
                    p(k, None, None, None);
                    let work = crate::installers::temp_dir(&st.paths.cache(), id);
                    std::fs::create_dir_all(&work)?;
                    let inst_jar = work.join(&r.file_name);
                    std::fs::copy(&cached, &inst_jar)?;
                    let res = crate::installers::run_java(java, &crate::installers::forge_args(&inst_jar, dir), &work, &log, Duration::from_secs(30 * 60), cancel, &mut note).await;
                    let _ = std::fs::remove_dir_all(&work);
                    res?;
                    let bat = std::fs::read_to_string(dir.join("run.bat")).map_err(|_| AppError::Other(format!("The {} installer finished but didn't create run.bat. Its log is in logs\\install.log.", software)))?;
                    let tail = crate::installers::parse_run_bat(&bat).ok_or_else(|| AppError::Other(format!("The {} installer made a start script this app doesn't understand, so the server can't be started safely.", software)))?;
                    inst.launch = Some(tail);
                }
                Kind::BuildTools { target } => {
                    p(k, None, None, Some("BuildTools downloads Minecraft and source code, then compiles it. This takes a while.".into()));
                    let work = st.paths.cache().join("buildtools").join("work");
                    let out = st.paths.cache().join("buildtools").join(format!("out-{id}"));
                    std::fs::create_dir_all(&work)?;
                    std::fs::create_dir_all(&out)?;
                    let bt_log = dir.join("logs").join("buildtools.log");
                    let mut stage = "Starting BuildTools";
                    let res = crate::installers::run_java(java, &crate::installers::buildtools_args(&cached, version, target, &out), &work, &bt_log, Duration::from_secs(60 * 60), cancel, |l| {
                        if let Some(s) = crate::installers::buildtools_stage(l) { stage = s; }
                        let s: String = l.chars().take(120).collect();
                        p(k, None, None, Some(format!("{stage} · {s}")));
                    }).await;
                    let built = out.join(format!("{target}-{version}.jar"));
                    let copied = res.and_then(|_| if built.is_file() { std::fs::copy(&built, dir.join("server.jar")).map_err(Into::into) } else {
                        Err(AppError::Other(format!("BuildTools finished but didn't produce {target}-{version}.jar. Its log is in logs\\buildtools.log.")))
                    });
                    let _ = std::fs::remove_dir_all(&out);
                    copied?;
                }
            }
            if !matches!(r.kind, Kind::Jar) { k += 1; }
        }
        _ => unreachable!(),
    }
    Ok(k)
}

/// Download a resolved file into the shared cache (named by its hash), verified on the way.
async fn fetch(st: &AppState, r: &Resolved, cancel: &CancellationToken, progress: impl FnMut(u64, Option<u64>)) -> Result<std::path::PathBuf> {
    let (hash, key) = r.hash().ok_or_else(|| AppError::Other("No checksum published for this file; refusing to install it.".into()))?;
    let ext = if r.file_name.ends_with(".jar") { "jar" } else { "bin" };
    let cached = st.paths.cache().join("jars").join(format!("{}-{}.{ext}", r.file_name.trim_end_matches(".jar").to_lowercase(), key));
    if !file_matches(&cached, hash) {
        st.http.download(&r.url, &cached, hash, cancel, progress).await?;
    }
    Ok(cached)
}

pub fn registered_ports(st: &AppState) -> Vec<u16> {
    let dirs: Vec<String> = st.data.lock().unwrap().servers.iter().map(|s| s.dir.clone()).collect();
    dirs.iter().filter_map(|d| store::load_instance(Path::new(d)).ok()).map(|i| i.java_port).collect()
}

/// After an app crash during setup, a server may be left half-made. Remove those folders
/// (we created them, and they were never started by the user) and unregister them.
pub fn cleanup_unfinished(st: &AppState) {
    let refs: Vec<ServerRef> = st.data.lock().unwrap().servers.clone();
    let mut changed = false;
    for r in refs {
        let dir = Path::new(&r.dir);
        let gone = !dir.exists();
        let unfinished = store::load_instance(dir).map(|i| i.installing).unwrap_or(false);
        if gone || unfinished {
            if unfinished {
                log::warn!("removing unfinished setup {}", r.id);
                let _ = trash::delete(dir);
            }
            st.data.lock().unwrap().servers.retain(|s| s.id != r.id);
            changed = true;
        }
    }
    if changed { let _ = st.save(); }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn icon(w: u32, h: u32) -> Vec<u8> {
        let mut b = vec![];
        {
            let mut e = png::Encoder::new(&mut b, w, h);
            e.set_color(png::ColorType::Rgba);
            e.set_depth(png::BitDepth::Eight);
            e.write_header().unwrap().write_image_data(&vec![0u8; (w * h * 4) as usize]).unwrap();
        }
        b
    }

    fn req() -> CreateRequest {
        CreateRequest { name: "My World".into(), icon_id: "oak".into(), icon_png: icon(64, 64), custom_icon: false, software: "Paper".into(), version: "26.3".into(), ram_mb: 4096, max_players: 10, join_method: "lan".into(), template: "blank".into(), settings: vec![("difficulty".into(), "normal".into())], eula_accepted: true, first_start: false, custom_jar: None, extras: vec![], icon_original: None }
    }

    #[test]
    fn validation() {
        assert!(validate(&req(), 32_000).is_ok());
        assert!(validate(&CreateRequest { eula_accepted: false, ..req() }, 32_000).is_err(), "EULA required");
        assert!(validate(&CreateRequest { icon_png: icon(32, 32), ..req() }, 32_000).is_err());
        assert!(validate(&CreateRequest { ram_mb: 64_000, ..req() }, 32_000).is_err());
        assert!(validate(&CreateRequest { software: "Bukkit2".into(), ..req() }, 32_000).is_err());
        assert!(validate(&CreateRequest { software: "Forge".into(), ..req() }, 32_000).is_ok());
        assert!(validate(&CreateRequest { software: "Custom JAR".into(), ..req() }, 32_000).is_err(), "custom needs a file");
        assert!(validate(&CreateRequest { extras: vec!["../x".into()], ..req() }, 32_000).is_err());
        assert!(validate(&CreateRequest { icon_original: Some(b"<svg onload=x>".to_vec()), ..req() }, 32_000).is_err(), "svg refused");
        assert!(validate(&CreateRequest { icon_original: Some(vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0]), ..req() }, 32_000).is_ok());
        assert!(validate(&CreateRequest { software: "Vanilla".into(), extras: vec!["chunky".into()], ..req() }, 32_000).is_err(), "Vanilla loads no plugins");
        assert!(validate(&CreateRequest { settings: vec![("enable-rcon".into(), "true".into())], ..req() }, 32_000).is_err(), "RCON can't be turned on");
        assert!(validate(&CreateRequest { name: " ".into(), ..req() }, 32_000).is_err());
    }
}
