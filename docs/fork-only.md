# Changes kept to this fork

These changes are for this personal build only. Leave them out of every pull
request to Kineticron/KineSync, including when a branch is built from files
of this one.

- **Spicy's Spotify and Apple Music copies.** Upstream only takes community
  syncs from Spicy and skips replies from other providers. This fork uses them
  too, labelled with their provider. Files:
  `DesktopBridge/src/lyrics/parts/04-netease-spicy-lrclib-sources.js` and
  `ExpoLyrics/lib/mobile-lyrics-service.js` (each marked `FORK ONLY`), and the
  matching test in `DesktopBridge/test/spicy-api.test.js`.
