//! Port allocation. Java servers use TCP from 25565 upward. A port is "free" only if no
//! server of ours has it and nothing else on this PC is listening on it.
use std::net::{Ipv4Addr, SocketAddrV4, TcpListener};

pub const JAVA_START: u16 = 25565;

/// True if we can bind the TCP port on all interfaces right now.
pub fn tcp_free(port: u16) -> bool {
    TcpListener::bind(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, port)).is_ok()
        && TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port)).is_ok()
}

/// First port ≥ `start` not in `taken` and passing `is_free`.
pub fn next_free(start: u16, taken: &[u16], is_free: impl Fn(u16) -> bool) -> Option<u16> {
    (start..=u16::MAX).find(|p| !taken.contains(p) && is_free(*p))
}

pub fn next_java_port(taken: &[u16]) -> Option<u16> {
    next_free(JAVA_START, taken, tcp_free)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_taken_and_busy() {
        assert_eq!(next_free(25565, &[], |_| true), Some(25565));
        assert_eq!(next_free(25565, &[25565, 25566], |_| true), Some(25567));
        assert_eq!(next_free(25565, &[25565], |p| p != 25566), Some(25567));
        assert_eq!(next_free(u16::MAX, &[u16::MAX], |_| true), None);
    }

    #[test]
    fn detects_real_listener() {
        let l = TcpListener::bind("0.0.0.0:0").unwrap();
        let p = l.local_addr().unwrap().port();
        assert!(!tcp_free(p));
        assert_ne!(next_free(p, &[], tcp_free), Some(p));
    }
}
