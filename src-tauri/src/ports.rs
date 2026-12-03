//! Port allocation. Java servers use TCP from 25565 upward. A port is "free" only if no
//! server of ours has it and nothing else on this PC is listening on it.
use std::net::{Ipv4Addr, SocketAddrV4};

pub const JAVA_START: u16 = 25565;

/// True if we can bind the TCP port on all interfaces right now.
///
/// The socket is only bound, never put into listening state: a listening socket on all
/// interfaces makes Windows Firewall ask whether CubeDock may accept connections, which it
/// never needs to. A bind alone still fails when another program has the port.
pub fn tcp_free(port: u16) -> bool {
    bind_only(Ipv4Addr::UNSPECIFIED, port) && bind_only(Ipv4Addr::LOCALHOST, port)
}

fn bind_only(ip: Ipv4Addr, port: u16) -> bool {
    use socket2::{Domain, Protocol, Socket, Type};
    let Ok(s) = Socket::new(Domain::IPV4, Type::STREAM, Some(Protocol::TCP)) else { return false };
    s.bind(&SocketAddrV4::new(ip, port).into()).is_ok()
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
        // Loopback only, so the test program never triggers a firewall prompt.
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let p = l.local_addr().unwrap().port();
        assert!(!tcp_free(p));
        assert_ne!(next_free(p, &[], tcp_free), Some(p));
    }

    #[test]
    fn detects_socket_bound_on_all_interfaces() {
        // Bound but not listening: same port conflict as a server on 0.0.0.0, no firewall prompt.
        use socket2::{Domain, Protocol, Socket, Type};
        let s = Socket::new(Domain::IPV4, Type::STREAM, Some(Protocol::TCP)).unwrap();
        s.bind(&SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, 0).into()).unwrap();
        let p = s.local_addr().unwrap().as_socket_ipv4().unwrap().port();
        assert!(!tcp_free(p));
    }

    #[test]
    fn free_port_is_free() {
        let p = { let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap(); l.local_addr().unwrap().port() };
        assert!(tcp_free(p));
    }
}
