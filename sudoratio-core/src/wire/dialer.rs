//! Outbound silence-after-handshake. Same wire shape as `peer.rs`, just initiating side.

use std::io;
use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use tokio::net::TcpStream;
use tokio::time::timeout;

use super::handshake::{Handshake, HANDSHAKE_LEN};
use super::mse::Conn;
use crate::state::Engine;
use crate::torrent::TorrentId;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(8);
const IDLE_CAP: Duration = Duration::from_secs(180);

pub fn spawn_dials(engine: Arc<Engine>, info_hash: [u8; 20], peers: Vec<SocketAddr>) {
    let cfg = engine.config.load();
    if !cfg.outbound_dial_enabled {
        return;
    }
    // A direct connection would show peers the address that the proxy hides.
    let tid = TorrentId(info_hash);
    let policy = engine.torrents.get(&tid).map(|e| e.policy_snapshot());
    if policy.is_none_or(|p| p.proxy.is_some()) {
        return;
    }
    let allow_loopback = cfg.outbound_dial_allow_loopback;
    let take_n = cfg.outbound_dial_max_per_announce;
    drop(cfg);
    let our_port = engine.listening_port.load(Ordering::Relaxed);

    let candidates: Vec<SocketAddr> = peers
        .into_iter()
        .filter(|a| !a.ip().is_unspecified() && a.port() != 0)
        .filter(|a| allow_loopback || !a.ip().is_loopback())
        .filter(|a| !(our_port != 0 && a.port() == our_port && a.ip().is_loopback()))
        .take(take_n)
        .collect();

    for addr in candidates {
        let engine = engine.clone();
        tokio::spawn(async move {
            let Ok(Ok(permit)) = timeout(
                Duration::from_secs(1),
                engine.dial_global_sem.clone().acquire_owned(),
            )
            .await
            else {
                return;
            };
            if let Err(e) = dial_one(&engine, addr, info_hash).await {
                tracing::trace!(%addr, error = %e, "outbound dial ended");
            }
            drop(permit);
        });
    }
}

/// Tries an encrypted handshake first, as libtorrent does, then a plaintext one.
async fn dial_one(engine: &Arc<Engine>, addr: SocketAddr, info_hash: [u8; 20]) -> io::Result<()> {
    let ours = engine
        .handshake(&info_hash)
        .ok_or_else(|| io::Error::other("no active profile"))?;

    let stream = connect(addr).await?;
    let conn = match exchange(stream, &ours, true).await {
        Ok(conn) => conn,
        Err(_) => exchange(connect(addr).await?, &ours, false).await?,
    };
    let _ = timeout(IDLE_CAP, conn.drain()).await;
    Ok(())
}

async fn connect(addr: SocketAddr) -> io::Result<TcpStream> {
    let stream = timeout(CONNECT_TIMEOUT, TcpStream::connect(addr))
        .await
        .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "connect timeout"))??;
    let _ = stream.set_nodelay(true);
    Ok(stream)
}

async fn exchange(
    stream: TcpStream,
    ours: &Handshake,
    encrypt: bool,
) -> io::Result<Conn<TcpStream>> {
    timeout(HANDSHAKE_TIMEOUT, async {
        let mut conn = if encrypt {
            Conn::connect(stream, &ours.info_hash).await?
        } else {
            Conn::plaintext(stream)
        };
        conn.write_all(&ours.encode()).await?;
        let mut buf = [0u8; HANDSHAKE_LEN];
        conn.read_exact(&mut buf).await?;
        if Handshake::decode(&buf)?.info_hash != ours.info_hash {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "wrong torrent"));
        }
        Ok(conn)
    })
    .await
    .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "handshake timeout"))?
}

#[cfg(test)]
mod tests {
    use tokio::net::TcpListener;

    use super::super::handshake::DEFAULT_RESERVED;
    use super::*;

    const HASH: [u8; 20] = [7; 20];

    fn handshake(id: u8) -> Handshake {
        Handshake::new(DEFAULT_RESERVED, HASH, [id; 20])
    }

    async fn dial(listener: &TcpListener, encrypt: bool) -> io::Result<Conn<TcpStream>> {
        let stream = connect(listener.local_addr().unwrap()).await?;
        exchange(stream, &handshake(1), encrypt).await
    }

    #[tokio::test]
    async fn exchanges_handshakes_encrypted_and_plain() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        for encrypt in [true, false] {
            let peer = async {
                let (stream, _) = listener.accept().await.unwrap();
                let mut conn = Conn::accept(stream, |is| is(&HASH).then_some(HASH))
                    .await
                    .unwrap();
                let mut buf = [0; HANDSHAKE_LEN];
                conn.read_exact(&mut buf).await.unwrap();
                conn.write_all(&handshake(2).encode()).await.unwrap();
                Handshake::decode(&buf).unwrap().peer_id
            };
            let (dialled, seen) = tokio::join!(dial(&listener, encrypt), peer);
            assert!(dialled.is_ok());
            assert_eq!(seen, [1; 20]);
        }
    }

    #[tokio::test]
    async fn dial_falls_back_to_plaintext() {
        let engine = Engine::new(Default::default(), None).await.unwrap();
        let torrent = crate::scheduler::slots::tests::meta("a", HASH[0]);
        engine.add_torrent_metainfo(torrent).await.unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let peer = async {
            // Refuses the encrypted attempt, then takes the plaintext one.
            drop(listener.accept().await.unwrap());
            let (stream, _) = listener.accept().await.unwrap();
            let mut conn = Conn::plaintext(stream);
            let mut buf = [0; HANDSHAKE_LEN];
            conn.read_exact(&mut buf).await.unwrap();
            conn.write_all(&handshake(2).encode()).await.unwrap();
            Handshake::decode(&buf).unwrap()
        };
        let (dialled, seen) = tokio::join!(dial_one(&engine, addr, HASH), peer);
        dialled.unwrap();
        assert_eq!(seen.info_hash, HASH);
        // From the default client's profile.
        assert_eq!(seen.reserved, [0, 0, 0, 0, 0, 0x10, 0, 5]);
    }
}
