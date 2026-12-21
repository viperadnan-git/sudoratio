//! Silence-after-handshake. Read peer's BEP-3 handshake, send ours, then drain reads but
//! never write. Peer disconnects us at libtorrent `peer_timeout` (120s) →
//! `errors::timed_out_inactivity` (organic-idle bucket), not the 10s `handshake_timeout`
//! "dead client" bucket. Refs: libtorrent `src/peer_connection.cpp:4953`, `src/settings_pack.cpp`.

use std::io;
use std::sync::Arc;
use std::time::Duration;

use tokio::net::TcpStream;
use tokio::time::timeout;

use super::handshake::{Handshake, HANDSHAKE_LEN};
use super::mse::Conn;
use crate::state::Engine;
use crate::torrent::TorrentId;

/// 8s — under libtorrent's 10s `handshake_timeout`, with margin for slow peers.
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(8);
/// 180s — past `peer_timeout=120s`, so the peer disconnects us first.
const IDLE_CAP: Duration = Duration::from_secs(180);

pub async fn handle_connection(stream: TcpStream, engine: Arc<Engine>) -> io::Result<()> {
    let _ = stream.set_nodelay(true);

    let (mut conn, peer_hs) = timeout(HANDSHAKE_TIMEOUT, async {
        let mut conn = Conn::accept(stream, |is_wanted| {
            let found = engine.torrents.iter().find(|t| is_wanted(&t.key().0));
            found.map(|t| t.key().0)
        })
        .await?;
        let mut hs_buf = [0u8; HANDSHAKE_LEN];
        conn.read_exact(&mut hs_buf).await?;
        Ok::<_, io::Error>((conn, Handshake::decode(&hs_buf)?))
    })
    .await
    .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "handshake timeout"))??;

    let tid = TorrentId(peer_hs.info_hash);
    if !engine.torrents.contains_key(&tid) {
        return Ok(());
    }

    let Some(our_peer_id) = engine.resolve_inbound_peer_id(&peer_hs.info_hash).await else {
        return Ok(());
    };
    let our_hs = Handshake::new(peer_hs.info_hash, our_peer_id);
    conn.write_all(&our_hs.encode()).await?;

    // Drain reads (avoid TCP backpressure) but never write again.
    let _ = timeout(IDLE_CAP, conn.drain()).await;
    Ok(())
}
