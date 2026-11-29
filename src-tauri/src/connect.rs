//! Phase 4 slice A: the addresses friends use to join (This PC, same network, public IPv4).
//! Nothing here changes the firewall, router or DNS. The public IP is looked up only when the
//! user opens the "Over the internet" option, kept in memory only (never written to disk or logs).

use crate::error::{AppError, Result};
use crate::state::AppState;
use serde::Serialize;
use std::net::{Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::State;

type St<'a> = State<'a, Arc<AppState>>;

/// The service that tells us our public IPv4. Named in the UI.
pub const PUBLIC_IP_SERVICE: &str = "ipify.org";
const PUBLIC_IP_URL: &str = "https://api.ipify.org?format=json";
const CACHE_FOR: Duration = Duration::from_secs(10 * 60);
/// A manual "Check again" is allowed at most this often, to be polite to the service.
const MIN_REFRESH: Duration = Duration::from_secs(30);

static PUBLIC: Mutex<Option<(Ipv4Addr, Instant, u64)>> = Mutex::new(None);

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Lan {
    pub ip: Option<String>,
    /// Plain-English reason when the address may not work for others on the network.
    pub note: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectInfo {
    port: u16,
    software: String,
    version: String,
    lan: Lan,
    /// `server-ip` from server.properties, when set: the server then listens only on that address.
    bound_ip: Option<String>,
    /// Some(problem) when `server-ip` stops other devices joining.
    bind_problem: Option<String>,
    online_mode: bool,
    /// Mods players must also install (Modrinth says the client needs them).
    mods_required: Vec<String>,
    /// Mods whose client need is unknown (added from a file, or Modrinth doesn't say).
    mods_unknown: Vec<String>,
    mod_loader: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicIp { ip: String, service: &'static str, checked_at: u64 }

pub fn is_private(ip: Ipv4Addr) -> bool { ip.is_private() }
/// 100.64.0.0/10, the shared range internet providers use for carrier-grade NAT.
pub fn is_shared_cgnat(ip: Ipv4Addr) -> bool { let o = ip.octets(); o[0] == 100 && (64..128).contains(&o[1]) }

/// Decide what to show for the LAN address found from the routing table.
pub fn classify_lan(ip: Option<Ipv4Addr>) -> Lan {
    match ip {
        None => Lan { ip: None, note: Some("This PC doesn't seem to be connected to a network.".into()) },
        Some(ip) if ip.is_loopback() || ip.is_unspecified() || ip.is_link_local() =>
            Lan { ip: None, note: Some("This PC doesn't have a usable home network address right now.".into()) },
        Some(ip) if is_private(ip) => Lan { ip: Some(ip.to_string()), note: None },
        Some(ip) if is_shared_cgnat(ip) => Lan { ip: Some(ip.to_string()), note: Some("This address looks like a VPN or a mobile connection. Other devices at home may not reach it. Turn off the VPN and check again.".into()) },
        Some(ip) => Lan { ip: Some(ip.to_string()), note: Some("This isn't a usual home network address. A VPN may be on, or the PC is connected straight to the internet.".into()) },
    }
}

/// The IPv4 address Windows would use to reach the internet. A UDP "connect" only picks a
/// route; no packet is sent.
fn route_ipv4() -> Option<Ipv4Addr> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("1.1.1.1:53").ok()?;
    match s.local_addr().ok()? { SocketAddr::V4(a) => Some(*a.ip()), _ => None }
}

/// What `server-ip` means for joining from other devices.
pub fn bind_problem(bound: Option<&str>, lan: Option<&str>) -> Option<String> {
    let b = bound?.trim();
    if b.is_empty() || b == "0.0.0.0" { return None; }
    if b == "127.0.0.1" || b.eq_ignore_ascii_case("localhost") {
        return Some("server-ip is set to this PC only (127.0.0.1), so other devices can't join. Clear server-ip in the Server settings tab to fix it.".into());
    }
    if Some(b) != lan {
        return Some(format!("server-ip is set to {b}, which isn't this PC's current network address. Other devices may not reach the server. Clear server-ip in the Server settings tab to fix it."));
    }
    None
}

pub fn parse_public(v: &serde_json::Value) -> Result<Ipv4Addr> {
    let s = v.get("ip").and_then(|x| x.as_str()).ok_or_else(|| AppError::Network { service: PUBLIC_IP_SERVICE.into(), detail: "unexpected response".into() })?;
    let ip: Ipv4Addr = s.trim().parse().map_err(|_| AppError::Network { service: PUBLIC_IP_SERVICE.into(), detail: "no IPv4 address in the answer (your connection may be IPv6 only)".into() })?;
    if ip.is_private() || ip.is_loopback() || ip.is_unspecified() || ip.is_link_local() || is_shared_cgnat(ip) {
        return Err(AppError::Network { service: PUBLIC_IP_SERVICE.into(), detail: "the answer wasn't a public address".into() });
    }
    Ok(ip)
}

#[tauri::command]
pub async fn connect_info(st: St<'_>, id: String) -> Result<ConnectInfo> {
    let (dir, inst) = st.instance(&id)?;
    let props = std::fs::read_to_string(dir.join("server.properties")).map(|t| crate::properties::parse(&t)).unwrap_or_default();
    let get = |k: &str| props.iter().find(|(a, _)| a == k).map(|(_, v)| v.clone());
    let lan = classify_lan(route_ipv4());
    let bound = get("server-ip").filter(|v| !v.trim().is_empty());
    let bind_problem = bind_problem(bound.as_deref(), lan.ip.as_deref());
    let online_mode = get("online-mode").map(|v| v.trim() != "false").unwrap_or(true);
    let sw = inst.software.to_lowercase();
    let mod_loader = ["fabric", "forge", "neoforge", "quilt"].contains(&sw.as_str());
    let (mut mods_required, mut mods_unknown) = (vec![], vec![]);
    if mod_loader {
        for r in crate::modrinth::load_records(&dir).items {
            let on = crate::modrinth::file_on_disk(&dir, &inst.software, &r.file_name).map(|(_, on)| on).unwrap_or(false);
            if !on { continue; }
            match r.client_side.as_str() {
                "required" => mods_required.push(r.title),
                "optional" | "unsupported" => {}
                _ => mods_unknown.push(r.title),
            }
        }
    }
    Ok(ConnectInfo { port: inst.java_port, software: inst.software, version: inst.mc_version, lan, bound_ip: bound, bind_problem, online_mode, mods_required, mods_unknown, mod_loader })
}

#[tauri::command]
pub async fn connect_public_ip(st: St<'_>, refresh: bool) -> Result<PublicIp> {
    let cached = *PUBLIC.lock().unwrap();
    if let Some((ip, at, ts)) = cached {
        let age = at.elapsed();
        if age < CACHE_FOR && (!refresh || age < MIN_REFRESH) {
            return Ok(PublicIp { ip: ip.to_string(), service: PUBLIC_IP_SERVICE, checked_at: ts });
        }
    }
    let v = st.http.get_json_uncached(PUBLIC_IP_URL).await?;
    let ip = parse_public(&v)?;
    let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    *PUBLIC.lock().unwrap() = Some((ip, Instant::now(), ts));
    Ok(PublicIp { ip: ip.to_string(), service: PUBLIC_IP_SERVICE, checked_at: ts })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn lan_classification() {
        assert_eq!(classify_lan(Some("192.168.1.20".parse().unwrap())), Lan { ip: Some("192.168.1.20".into()), note: None });
        assert!(classify_lan(Some("10.0.0.5".parse().unwrap())).note.is_none());
        assert!(classify_lan(Some("172.20.1.1".parse().unwrap())).note.is_none());
        assert!(classify_lan(None).ip.is_none());
        assert!(classify_lan(Some("127.0.0.1".parse().unwrap())).ip.is_none());
        assert!(classify_lan(Some("169.254.3.4".parse().unwrap())).ip.is_none());
        assert!(classify_lan(Some("100.72.14.9".parse().unwrap())).note.is_some());
        assert!(classify_lan(Some("203.0.113.42".parse().unwrap())).note.is_some());
    }

    #[test]
    fn cgnat_range() {
        assert!(is_shared_cgnat("100.64.0.1".parse().unwrap()));
        assert!(is_shared_cgnat("100.127.255.254".parse().unwrap()));
        assert!(!is_shared_cgnat("100.128.0.1".parse().unwrap()));
        assert!(!is_shared_cgnat("100.63.0.1".parse().unwrap()));
    }

    #[test]
    fn server_ip_binding() {
        assert_eq!(bind_problem(None, Some("192.168.1.2")), None);
        assert_eq!(bind_problem(Some(""), Some("192.168.1.2")), None);
        assert_eq!(bind_problem(Some("0.0.0.0"), None), None);
        assert_eq!(bind_problem(Some("192.168.1.2"), Some("192.168.1.2")), None);
        assert!(bind_problem(Some("127.0.0.1"), Some("192.168.1.2")).unwrap().contains("this PC only"));
        assert!(bind_problem(Some("localhost"), None).is_some());
        assert!(bind_problem(Some("192.168.1.9"), Some("192.168.1.2")).unwrap().contains("192.168.1.9"));
    }

    #[test]
    fn public_ip_answer() {
        assert_eq!(parse_public(&json!({"ip": "203.0.113.42"})).unwrap(), Ipv4Addr::new(203, 0, 113, 42));
        assert!(parse_public(&json!({"ip": "2001:db8::1"})).is_err());
        assert!(parse_public(&json!({"ip": "192.168.0.1"})).is_err());
        assert!(parse_public(&json!({"ip": "100.70.0.1"})).is_err());
        assert!(parse_public(&json!({"nope": 1})).is_err());
        assert!(parse_public(&json!({"ip": "<script>"})).is_err());
    }
}
