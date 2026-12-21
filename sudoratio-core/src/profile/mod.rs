//! Client profiles: **client_doc** reads and resolves the TOML files, **edit** changes one version
//! of a file, **peer_id** and **key** generate identities, and **refresh** decides how long they last.

pub mod bundled;
mod client_doc;
pub(crate) mod codec;
pub(crate) mod edit;
mod key;
mod peer_id;
pub(crate) mod refresh;
pub(crate) mod schema;

pub use bundled::BUNDLED_CLIENTS;
pub use client_doc::{parse_client_doc, ClientDoc, VersionSettings};
pub use key::generate_key;
pub use peer_id::{generate_peer_id, PeerId, PEER_ID_LEN};
pub use schema::{
    Case, ClientProfileSpec, KeyRandom, KeySpec, PeerIdRandom, PeerIdSpec, Renew, Scrape,
    UrlEncoding,
};
