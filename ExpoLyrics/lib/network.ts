export function extractHost(value: unknown) {
  if (typeof value !== 'string') {
    return '';
  }
  const raw = value.trim();
  if (!raw) {
    return '';
  }
  const withoutScheme = raw.replace(/^[a-z]+:\/\//i, '');
  const firstSegment = withoutScheme.split('/')[0] || '';
  const host = firstSegment.split(':')[0] || '';
  return host.trim();
}

export function isPrivateIpv4(host: string) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
  const octets = host.split('.').map((part) => Number(part));
  const isIpv4 =
    octets.length === 4 &&
    octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255);
  if (!isIpv4) {
    return false;
  }
  const [a, b] = octets;
  return (
    a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    // Carrier-grade NAT and VPN overlays such as Tailscale (100.64.0.0/10), and
    // link-local addresses a PC gets on a direct connection (169.254.0.0/16).
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
  );
}

/** Validate bridge endpoints before they reach WebSocket (or the QR parser). */
export function parseBridgeWebSocketUrl(value: unknown): string | null {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') return null;
  if (!parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const privateIpv6 =
    host.includes(':') &&
    (/^f[cd](?:[0-9a-f]{0,2}):/i.test(host) ||
      /^fe[89ab][0-9a-f]?:/i.test(host));
  const privateHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    isPrivateIpv4(host) ||
    privateIpv6;
  // Cleartext is deliberately limited to a host that is local/LAN. Public
  // bridge URLs must use TLS so a QR code cannot silently downgrade a session.
  if (parsed.protocol === 'ws:' && !privateHost) return null;
  return parsed.toString().replace(/\/$/, '');
}

export function isValidBridgeKey(value: unknown): value is string {
  const key = typeof value === 'string' ? value.trim() : '';
  const lower = key.toLowerCase();
  return (
    key.length >= 16 &&
    key.length <= 512 &&
    !/[\u0000-\u001f\u007f]/.test(key) &&
    !['password123', 'password', 'changeme', 'change-me', 'bridge-key', 'default', 'kinesync', 'secret', 'test'].includes(lower) &&
    !/^(.)(\1){15,}$/.test(key)
  );
}

export type PairingCode =
  | { ok: true; url: string; key: string }
  | { ok: false; reason: string };

/**
 * The Desktop Bridge pairing code, from its QR code or pasted as text:
 * {"u":"ws://192.168.1.20:3001","k":"..."}. Not a pairing code: null. A
 * pairing code that cannot be used: the reason, to show the user.
 */
export function readPairingCode(text: unknown): PairingCode | null {
  const raw = typeof text === 'string' ? text.trim() : '';
  if (!raw.startsWith('{')) return null;
  let parsed: { u?: unknown; k?: unknown };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || (parsed.u === undefined && parsed.k === undefined)) return null;
  const url = parseBridgeWebSocketUrl(parsed.u);
  const key = typeof parsed.k === 'string' ? parsed.k.trim() : '';
  if (!url) {
    const address = typeof parsed.u === 'string' ? parsed.u : '';
    return { ok: false, reason: address.startsWith('ws://')
      ? `The address in this code (${address}) is not on a local network. Show the pairing code again on the PC, or use the relay.`
      : 'The address in this code is not a bridge address.' };
  }
  if (!isValidBridgeKey(key)) return { ok: false, reason: 'The key in this code is not valid. Show a new pairing code on the PC.' };
  return { ok: true, url, key };
}
