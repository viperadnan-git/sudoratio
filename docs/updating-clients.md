# Updating client profiles

How to bring the [bundled profiles](../sudoratio-core/src/profile/bundled/files) up to date with a new client release. The real client is the reference: record what it sends, record what sudoratio sends in the same situation, and explain every difference.

- [Method](#method)
- [Capturing](#capturing)
- [Current status](#current-status)
- [Automating it](#automating-it)

## Method

1. **Get the real client.** Use the project's own release, or a build that tracks it closely. Libraries that do the announcing count as part of the client: a new one can change the traffic without a new client version.
2. **Capture it** through its whole life: launch, regular announces, stop, resume, quit and relaunch. Keep the raw bytes of everything it sends, not only the parts a profile can describe.
3. **Capture it again.** What differs between two runs of the same version is random or depends on timing. Everything else is fixed behaviour.
4. **Add the version**, inheriting from the newest one, with only what the capture shows to be different. Never work out a value from the version number or the previous release.
5. **Capture sudoratio** with the new profile, using the same torrents and steps.
6. **Compare the two in full.** Start from "everything must match" and explain each difference, rather than looking for expected ones. For random values, compare how they look over many samples and when they change.
7. **Resolve every difference:**
   - A setting can express it: set it.
   - No setting can: extend the format. Don't pick the closest value.
   - It is accepted: it must be listed in [Limitations](protocol.md#limitations).
   - It can't be explained: don't add the version yet.
8. **Update [Current status](#current-status)** so it describes what you found, replacing what it said before.

Something missing from a capture is unknown, not unchanged. Capture again, or list it under Current status.

If the client can't be run, compare the source of its announce code with the previous release, and list the version as not captured.

## Capturing

This tracker prints every request as it arrives. Save it as `tracker.ts` and run `bun tracker.ts`:

```ts
const body = "d8:intervali1800e12:min intervali2e5:peers0:10:tracker id4:tid1e";
Bun.listen({
  hostname: "127.0.0.1",
  port: 6969,
  socket: {
    data(socket, data) {
      console.log(new Date().toISOString(), `\n${data}`);
      socket.end(`HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: ${body.length}\r\n\r\n${body}`);
    },
  },
});
```

- **Make it realistic.** Use a hostname, such as `http://localhost:6969/announce`; some clients treat a bare IP address differently.
- **Vary the situation.** Clients react to what a tracker returns and to a torrent's state. Change the response, and mix complete and incomplete torrents.
- **Use many torrents**, about 50. Rare values don't show up in a few.
- **Run it long enough** to include timed behaviour, at least once per client.
- **Capture the handshake too**, by connecting to the client's peer port.
- **Isolate it.** Turn off peer discovery, port forwarding and queueing.

> [!WARNING]
> Captures can contain your public IP address. Remove it before you share them.

## Current status

What the latest captures showed. It is not a list of what to check.

**Profiles that matched the running client**

| Client | Versions | Not confirmed |
| --- | --- | --- |
| Deluge | 2.0.3, 2.1.1, 2.2.0, 2.2.0_2.1.3 | 2.0.3 and 2.1.1 ran with `libtorrent` 2.0.11, not the profile's version |
| qBittorrent | 4.3.9, 4.4.5, 4.6.7, 5.2.0, 5.2.3, 5.3.1 | Handshake of 5.2.0. The 4.x builds used `libtorrent` 2.0; the profiles have the handshake of 1.2. |
| Transmission | 3.00, 4.0.5, 4.1.1, 4.1.5 | `ipv6` parameter |
| rTorrent | 0.16.11, 0.16.30, 0.16.31 | Handshake of 0.16.11 |
| BiglyBT | 4.2.0.0 | Scrapes: the client sent one for 20 stopped torrents after about 100 seconds, seen once. The profile never does. |
| µTorrent, BitTorrent | 3.6.0, 7.11.0 | Only two torrents were used |

The other profiles come from source code or older profiles.

**How releases differ**

Of 49 upgrades between captured releases, 45 changed only the User-Agent and peer ID prefix. The others:

- **rTorrent**, by 0.15.3: the parameter order.
- **Transmission 4.0.1:** a decimal key for each torrent instead of a hex one for all, and upper-case percent-encoding. The format has no decimal key, so 4.0.1 to 4.0.3 are not bundled.
- **Transmission 4.0.3:** a stopped and resumed torrent keeps its peer ID.
- **Transmission 4.0.4:** a hex key again, padded and upper case.

The handshake of Deluge and qBittorrent differed between `libtorrent` 1.2 and 2.0, whatever the client version. rTorrent's User-Agent also changed format, by 0.16.14.

**Builds used**

- qBittorrent: [`userdocs/qbittorrent-nox-static`](https://github.com/userdocs/qbittorrent-nox-static), unofficial. It refuses local trackers until `Session\SSRFMitigation=false` is set.
- Deluge: PyPI, `deluge` with `libtorrent`.
- Transmission and rTorrent: Homebrew, which keeps old builds on `ghcr.io/homebrew/core`.
- BiglyBT: its release, with `--ui=console`.
- µTorrent and BitTorrent: the Windows installers, under Wine. The URL they redirect to contains the version.

## Automating it

The method can run in CI for clients that work without a desktop. A prototype did this for Deluge, qBittorrent, Transmission and rTorrent, on macOS and ARM Linux but not on a GitHub runner.

- **Compare whole captures.** A prototype that only read known settings missed some made-up changes. Comparing every request missed others, such as a different key format. Do both.
- **Open a pull request only if nothing but the version differs.** Otherwise open an issue with the differences.
- **Fail when something is missing**, such as an announce or a handshake reply.
- **Expect upkeep.** Clients rename their own settings and commands, which breaks the capture and not the profile.
- **GitHub:** Actions must be allowed to create pull requests. Those opened with the built-in token don't start CI, so run the tests in the same job.
