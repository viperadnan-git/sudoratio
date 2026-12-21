//! Message Stream Encryption, the "protocol encryption" peers use. It hides the protocol from
//! casual inspection and is not meant to be secure.

use std::io;

use num_bigint::BigUint;
use rand::RngExt;
use sha1::{Digest, Sha1};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};

use super::handshake::{PROTOCOL, PROTOCOL_LEN};

const PRIME: &[u8] = b"FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74\
020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6\
F44C42E9A63A36210000000000090563";
const KEY_LEN: usize = 96;
const MAX_PAD: usize = 512;
const PLAINTEXT: u32 = 1;
const RC4: u32 = 2;

struct Rc4 {
    s: [u8; 256],
    i: u8,
    j: u8,
}

impl Rc4 {
    /// Discards the first 1024 bytes of keystream, as MSE requires.
    fn new(key: &[u8]) -> Self {
        let mut s: [u8; 256] = std::array::from_fn(|i| i as u8);
        let mut j = 0u8;
        for i in 0..256 {
            j = j.wrapping_add(s[i]).wrapping_add(key[i % key.len()]);
            s.swap(i, j as usize);
        }
        let mut rc4 = Self { s, i: 0, j: 0 };
        rc4.apply(&mut [0; 1024]);
        rc4
    }

    fn apply(&mut self, data: &mut [u8]) {
        for b in data {
            self.i = self.i.wrapping_add(1);
            let a = self.s[self.i as usize];
            self.j = self.j.wrapping_add(a);
            let c = self.s[self.j as usize];
            self.s.swap(self.i as usize, self.j as usize);
            *b ^= self.s[a.wrapping_add(c) as usize];
        }
    }
}

fn hash(parts: &[&[u8]]) -> [u8; 20] {
    let mut h = Sha1::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

fn bad(what: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what)
}

/// Half of a Diffie-Hellman exchange.
struct KeyPair {
    prime: BigUint,
    private: BigUint,
}

impl KeyPair {
    fn new() -> Self {
        Self {
            prime: BigUint::parse_bytes(PRIME, 16).expect("prime"),
            private: BigUint::from_bytes_be(&rand::random::<[u8; 20]>()),
        }
    }

    fn pow(&self, base: BigUint) -> [u8; KEY_LEN] {
        let n = base.modpow(&self.private, &self.prime).to_bytes_be();
        let mut out = [0; KEY_LEN];
        out[KEY_LEN - n.len()..].copy_from_slice(&n);
        out
    }

    /// Public key and random padding, the first message in both directions.
    fn hello(&self) -> Vec<u8> {
        let mut msg = self.pow(BigUint::from(2u8)).to_vec();
        let pad = rand::rng().random_range(0..=MAX_PAD);
        msg.extend((0..pad).map(|_| rand::random::<u8>()));
        msg
    }

    fn secret(&self, peer: &[u8; KEY_LEN]) -> [u8; KEY_LEN] {
        self.pow(BigUint::from_bytes_be(peer))
    }
}

/// A peer connection, encrypted or not.
pub(super) struct Conn<S> {
    /// Buffered because padding is read byte by byte. Small, as idle connections keep it.
    io: BufReader<S>,
    /// Decrypted bytes that arrived during negotiation.
    ahead: Vec<u8>,
    rx: Option<Rc4>,
    tx: Option<Rc4>,
}

impl<S: AsyncRead + AsyncWrite + Unpin> Conn<S> {
    pub(super) fn plaintext(io: S) -> Self {
        Self {
            io: BufReader::with_capacity(1024, io),
            ahead: Vec::new(),
            rx: None,
            tx: None,
        }
    }

    /// Takes a plaintext or an encrypted peer. `find` returns the info hash that satisfies the
    /// test it is given: encrypted peers send only a hash of it.
    pub(super) async fn accept(
        io: S,
        find: impl FnOnce(&dyn Fn(&[u8; 20]) -> bool) -> Option<[u8; 20]>,
    ) -> io::Result<Self> {
        let mut conn = Self::plaintext(io);
        let mut peer_key = [0; KEY_LEN];
        let (start, rest) = peer_key.split_at_mut(1 + PROTOCOL.len());
        conn.read_exact(start).await?;
        if start[0] == PROTOCOL_LEN && &start[1..] == PROTOCOL {
            conn.ahead = start.to_vec();
            return Ok(conn);
        }
        conn.read_exact(rest).await?;

        let keys = KeyPair::new();
        let secret = keys.secret(&peer_key);
        conn.write_all(&keys.hello()).await?;
        conn.skip_to(&hash(&[b"req1", &secret])).await?;

        let mut masked = [0; 20];
        conn.read_exact(&mut masked).await?;
        let mask = hash(&[b"req3", &secret]);
        let wanted: [u8; 20] = std::array::from_fn(|i| masked[i] ^ mask[i]);
        let info_hash =
            find(&|h| hash(&[b"req2", h]) == wanted).ok_or_else(|| bad("unknown torrent"))?;
        conn.rx = Some(Rc4::new(&hash(&[b"keyA", &secret, &info_hash])));
        conn.tx = Some(Rc4::new(&hash(&[b"keyB", &secret, &info_hash])));

        let mut vc = [0; 8];
        conn.read_exact(&mut vc).await?;
        if vc != [0; 8] {
            return Err(bad("bad verification constant"));
        }
        let provided = conn.read_u32().await?;
        conn.skip_pad().await?;
        let mut ahead = vec![0; conn.read_u16().await? as usize];
        conn.read_exact(&mut ahead).await?;

        let method = if provided & RC4 != 0 {
            RC4
        } else if provided & PLAINTEXT != 0 {
            PLAINTEXT
        } else {
            return Err(bad("no common encryption method"));
        };
        let mut reply = [0; 14];
        reply[8..12].copy_from_slice(&method.to_be_bytes());
        conn.write_all(&reply).await?;
        conn.use_method(method);
        conn.ahead = ahead;
        Ok(conn)
    }

    pub(super) async fn connect(io: S, info_hash: &[u8; 20]) -> io::Result<Self> {
        let mut conn = Self::plaintext(io);
        let keys = KeyPair::new();
        conn.write_all(&keys.hello()).await?;
        let mut peer_key = [0; KEY_LEN];
        conn.read_exact(&mut peer_key).await?;
        let secret = keys.secret(&peer_key);

        let (req2, req3) = (hash(&[b"req2", info_hash]), hash(&[b"req3", &secret]));
        let mut tx = Rc4::new(&hash(&[b"keyA", &secret, info_hash]));
        let mut rx = Rc4::new(&hash(&[b"keyB", &secret, info_hash]));
        // Verification constant, methods, then no padding and no early data.
        let mut offer = [0; 16];
        offer[8..12].copy_from_slice(&(PLAINTEXT | RC4).to_be_bytes());
        tx.apply(&mut offer);
        let mut msg = hash(&[b"req1", &secret]).to_vec();
        msg.extend(req2.iter().zip(req3).map(|(a, b)| a ^ b));
        msg.extend(offer);
        conn.write_all(&msg).await?;

        let mut vc = [0; 8];
        rx.apply(&mut vc);
        conn.skip_to(&vc).await?;
        conn.rx = Some(rx);
        conn.tx = Some(tx);
        let method = conn.read_u32().await?;
        conn.skip_pad().await?;
        if method != PLAINTEXT && method != RC4 {
            return Err(bad("bad encryption method"));
        }
        conn.use_method(method);
        Ok(conn)
    }

    fn use_method(&mut self, method: u32) {
        if method == PLAINTEXT {
            self.rx = None;
            self.tx = None;
        }
    }

    pub(super) async fn read_exact(&mut self, out: &mut [u8]) -> io::Result<()> {
        let n = out.len().min(self.ahead.len());
        for (o, b) in out.iter_mut().zip(self.ahead.drain(..n)) {
            *o = b;
        }
        self.io.read_exact(&mut out[n..]).await?;
        if let Some(rx) = &mut self.rx {
            rx.apply(&mut out[n..]);
        }
        Ok(())
    }

    pub(super) async fn write_all(&mut self, data: &[u8]) -> io::Result<()> {
        let mut data = data.to_vec();
        if let Some(tx) = &mut self.tx {
            tx.apply(&mut data);
        }
        self.io.write_all(&data).await
    }

    /// Reads and discards until the peer disconnects.
    pub(super) async fn drain(mut self) {
        let mut scratch = vec![0; 16 * 1024];
        while matches!(self.io.read(&mut scratch).await, Ok(n) if n > 0) {}
    }

    async fn read_u16(&mut self) -> io::Result<u16> {
        let mut b = [0; 2];
        self.read_exact(&mut b).await?;
        Ok(u16::from_be_bytes(b))
    }

    async fn read_u32(&mut self) -> io::Result<u32> {
        let mut b = [0; 4];
        self.read_exact(&mut b).await?;
        Ok(u32::from_be_bytes(b))
    }

    async fn skip_pad(&mut self) -> io::Result<()> {
        let len = self.read_u16().await? as usize;
        if len > MAX_PAD {
            return Err(bad("padding too long"));
        }
        self.read_exact(&mut [0; MAX_PAD][..len]).await
    }

    /// Skips random padding of unknown length, up to and including `marker`.
    async fn skip_to(&mut self, marker: &[u8]) -> io::Result<()> {
        let mut seen = vec![0; marker.len()];
        self.read_exact(&mut seen).await?;
        for _ in 0..MAX_PAD {
            if seen.ends_with(marker) {
                return Ok(());
            }
            let mut b = [0];
            self.read_exact(&mut b).await?;
            seen.push(b[0]);
        }
        if seen.ends_with(marker) {
            return Ok(());
        }
        Err(bad("no encrypted handshake"))
    }
}

#[cfg(test)]
mod tests {
    use tokio::io::{duplex, split, DuplexStream};

    use super::*;

    const HASH: [u8; 20] = [7; 20];

    fn find(is: &dyn Fn(&[u8; 20]) -> bool) -> Option<[u8; 20]> {
        [[1; 20], HASH].into_iter().find(|h| is(h))
    }

    /// Two ends whose bytes arrive one at a time.
    fn slow_pipe() -> (DuplexStream, DuplexStream) {
        let (a, a_far) = duplex(4096);
        let (b, b_far) = duplex(4096);
        let (mut ar, mut aw) = split(a_far);
        let (mut br, mut bw) = split(b_far);
        tokio::spawn(async move {
            while let Ok(x) = ar.read_u8().await {
                if bw.write_u8(x).await.is_err() {
                    break;
                }
            }
        });
        tokio::spawn(async move {
            while let Ok(x) = br.read_u8().await {
                if aw.write_u8(x).await.is_err() {
                    break;
                }
            }
        });
        (a, b)
    }

    #[test]
    fn rc4_matches_rfc_6229() {
        let mut stream = [0; 16];
        Rc4::new(&[1, 2, 3, 4, 5]).apply(&mut stream);
        assert_eq!(hex::encode(stream), "30abbcc7c20b01609f23ee2d5f6bb7df");
    }

    #[tokio::test]
    async fn both_directions_talk_over_split_reads() {
        for _ in 0..5 {
            let (a, b) = slow_pipe();
            let (a, b) = tokio::join!(Conn::connect(a, &HASH), Conn::accept(b, find));
            let (mut a, mut b) = (a.unwrap(), b.unwrap());
            assert!(a.tx.is_some() && b.tx.is_some(), "RC4 is preferred");
            let mut got = [0; 5];
            a.write_all(b"hello").await.unwrap();
            b.read_exact(&mut got).await.unwrap();
            assert_eq!(&got, b"hello");
            b.write_all(b"world").await.unwrap();
            a.read_exact(&mut got).await.unwrap();
            assert_eq!(&got, b"world");
        }
    }

    /// A peer that offers `methods`, with padding, and sends "early" with its offer.
    async fn offer(io: DuplexStream, methods: u32) -> io::Result<Conn<DuplexStream>> {
        let mut conn = Conn::plaintext(io);
        let keys = KeyPair::new();
        conn.write_all(&keys.hello()).await?;
        let mut peer_key = [0; KEY_LEN];
        conn.read_exact(&mut peer_key).await?;
        let secret = keys.secret(&peer_key);
        let (req2, req3) = (hash(&[b"req2", &HASH]), hash(&[b"req3", &secret]));
        conn.write_all(&hash(&[b"req1", &secret])).await?;
        let masked: Vec<u8> = req2.iter().zip(req3).map(|(a, b)| a ^ b).collect();
        conn.write_all(&masked).await?;
        conn.tx = Some(Rc4::new(&hash(&[b"keyA", &secret, &HASH])));
        let mut msg = vec![0; 8];
        msg.extend(methods.to_be_bytes());
        msg.extend(3u16.to_be_bytes());
        msg.extend([9; 3]);
        msg.extend(5u16.to_be_bytes());
        msg.extend(b"early");
        conn.write_all(&msg).await?;
        let mut rx = Rc4::new(&hash(&[b"keyB", &secret, &HASH]));
        let mut vc = [0; 8];
        rx.apply(&mut vc);
        conn.skip_to(&vc).await?;
        conn.rx = Some(rx);
        let method = conn.read_u32().await?;
        conn.skip_pad().await?;
        conn.use_method(method);
        Ok(conn)
    }

    #[tokio::test]
    async fn accept_reads_early_data_and_can_select_plaintext() {
        for (methods, encrypted) in [(PLAINTEXT, false), (RC4, true), (PLAINTEXT | RC4, true)] {
            let (a, b) = duplex(4096);
            let (a, b) = tokio::join!(offer(a, methods), Conn::accept(b, find));
            let (mut a, mut b) = (a.unwrap(), b.unwrap());
            assert_eq!(b.tx.is_some(), encrypted);
            a.write_all(b"later").await.unwrap();
            let mut got = [0; 10];
            b.read_exact(&mut got).await.unwrap();
            assert_eq!(&got, b"earlylater");
        }
        let (a, b) = duplex(4096);
        let (_, b) = tokio::join!(offer(a, 4), async {
            Conn::accept(b, find).await.map(|_| ())
        });
        assert!(b.is_err());
    }

    #[tokio::test]
    async fn plaintext_handshake_is_left_untouched() {
        let (mut a, b) = duplex(4096);
        a.write_all(b"\x13BitTorrent protocolrest").await.unwrap();
        let mut conn = Conn::accept(b, find).await.unwrap();
        let mut got = [0; 24];
        conn.read_exact(&mut got).await.unwrap();
        assert_eq!(&got, b"\x13BitTorrent protocolrest");
    }

    #[tokio::test]
    async fn garbage_and_unknown_torrents_are_refused() {
        let (mut a, b) = duplex(4096);
        a.write_all(&[0xAB; 2000]).await.unwrap();
        assert!(Conn::accept(b, find).await.is_err());

        let (a, b) = duplex(4096);
        let (a, b) = tokio::join!(Conn::connect(a, &[9; 20]), async {
            Conn::accept(b, find).await.map(|_| ())
        });
        assert!(a.is_err() && b.is_err());
    }
}
