//! Windows-specific pieces behind small functions so the rest of the code stays portable.
//! Only Windows 10/11 is supported for now.
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryInfo {
    pub total_mb: u64,
    pub available_mb: u64,
}

pub fn memory() -> MemoryInfo {
    let mut s = sysinfo::System::new();
    s.refresh_memory();
    MemoryInfo { total_mb: s.total_memory() / 1_048_576, available_mb: s.available_memory() / 1_048_576 }
}

/// Process start time in seconds since the epoch, used to tell a leftover server process from
/// an unrelated process that later reused the same PID.
pub fn process_start_time(pid: u32) -> Option<u64> {
    let mut s = sysinfo::System::new();
    let p = sysinfo::Pid::from_u32(pid);
    s.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[p]), true);
    s.process(p).map(|x| x.start_time())
}

pub fn process_name(pid: u32) -> Option<String> {
    let mut s = sysinfo::System::new();
    let p = sysinfo::Pid::from_u32(pid);
    s.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[p]), true);
    s.process(p).map(|x| x.name().to_string_lossy().to_string())
}

pub fn kill_pid(pid: u32) -> bool {
    let mut s = sysinfo::System::new();
    let p = sysinfo::Pid::from_u32(pid);
    s.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[p]), true);
    s.process(p).map(|x| x.kill()).unwrap_or(false)
}

/// Windows Job Object with KILL_ON_JOB_CLOSE. Every server process is assigned to it, so if the
/// app exits or crashes, Windows ends the servers too: no orphaned java.exe.
#[cfg(windows)]
pub mod job {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::*;
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

    pub struct Job(HANDLE);
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        pub fn new() -> windows::core::Result<Self> {
            unsafe {
                let h = CreateJobObjectW(None, None)?;
                let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(
                    h,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const _,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                )?;
                Ok(Job(h))
            }
        }
        pub fn assign(&self, pid: u32) -> windows::core::Result<()> {
            unsafe {
                let p = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid)?;
                let r = AssignProcessToJobObject(self.0, p);
                let _ = CloseHandle(p);
                r
            }
        }
    }
    impl Drop for Job {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

#[cfg(not(windows))]
pub mod job {
    pub struct Job;
    impl Job {
        pub fn new() -> Result<Self, String> { Ok(Job) }
        pub fn assign(&self, _pid: u32) -> Result<(), String> { Ok(()) }
    }
}

/// CREATE_NO_WINDOW so java.exe doesn't open a console window.
#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Keep Windows from going to sleep while something important runs (reversible: the request
/// ends when the last holder is dropped, or when the app exits). The display may still turn off.
pub mod awake {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static HOLDERS: AtomicUsize = AtomicUsize::new(0);

    pub struct Hold;
    impl Drop for Hold { fn drop(&mut self) { HOLDERS.fetch_sub(1, Ordering::SeqCst); } }

    pub fn hold() -> Hold {
        if HOLDERS.fetch_add(1, Ordering::SeqCst) == 0 {
            std::thread::spawn(|| {
                while HOLDERS.load(Ordering::SeqCst) > 0 {
                    // Resets the system idle timer; no permanent setting is changed.
                    #[cfg(windows)]
                    unsafe { windows::Win32::System::Power::SetThreadExecutionState(windows::Win32::System::Power::ES_SYSTEM_REQUIRED); }
                    std::thread::sleep(std::time::Duration::from_secs(30));
                }
            });
        }
        Hold
    }
    pub fn active() -> bool { HOLDERS.load(Ordering::SeqCst) > 0 }
}

/// Windows sign-out and shutdown. Without this, Windows ends the app and the Job Object ends every
/// server without a save. `active()` says whether servers run; `stop_all()` stops them safely and
/// returns when done (or after its own timeout). While it runs, Windows shows our reason on its
/// "apps are preventing shutdown" screen, where the owner can still choose to shut down anyway.
#[cfg(windows)]
pub mod session_end {
    use std::sync::OnceLock;
    use windows::core::w;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::Shutdown::{ShutdownBlockReasonCreate, ShutdownBlockReasonDestroy};
    use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{WM_ENDSESSION, WM_QUERYENDSESSION};

    type Hooks = (Box<dyn Fn() -> bool + Send + Sync>, Box<dyn Fn() + Send + Sync>);
    static HOOKS: OnceLock<Hooks> = OnceLock::new();

    pub fn install(hwnd: isize, active: impl Fn() -> bool + Send + Sync + 'static, stop_all: impl Fn() + Send + Sync + 'static) {
        if HOOKS.set((Box::new(active), Box::new(stop_all))).is_err() { return; }
        unsafe { let _ = SetWindowSubclass(HWND(hwnd as _), Some(proc_), 0x5153, 0); }
    }

    unsafe extern "system" fn proc_(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM, _id: usize, _data: usize) -> LRESULT {
        if let Some((active, stop_all)) = HOOKS.get() {
            if msg == WM_QUERYENDSESSION && active() {
                let _ = ShutdownBlockReasonCreate(hwnd, w!("Saving and stopping Minecraft servers…"));
                return LRESULT(1); // allow; the work happens in WM_ENDSESSION once it's certain
            }
            if msg == WM_ENDSESSION {
                if w.0 != 0 && active() { stop_all(); }
                let _ = ShutdownBlockReasonDestroy(hwnd);
                if w.0 != 0 { return LRESULT(0); }
            }
        }
        DefSubclassProc(hwnd, msg, w, l)
    }
}
