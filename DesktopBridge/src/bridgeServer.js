const { EventEmitter } = require("node:events");
const os = require("node:os");
const dgram = require("node:dgram");
const crypto = require("node:crypto");
const { WebSocket, WebSocketServer } = require("ws");
const {
  CLIENT_MAX_MESSAGE_BYTES,
  createRateLimiter,
  dispatchClientPacket,
  parseJsonMessage,
} = require("./bridgeProtocol");
const { generateBridgeKey, isStrongBridgeKey } = require("./bridgeSettingsStore");

const LOCAL_IP_CACHE_TTL_MS = 5_000;
const MAX_CLIENT_BUFFERED_BYTES = 256 * 1024;
const HANDSHAKE_TIMEOUT_MS = 10_000;

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function isAllowedOrigin(origin) {
  if (!origin) return true; // Native WebSocket clients do not send Origin.
  try {
    const parsed = new URL(origin);
    const parts = parsed.hostname.split(".").map((part) => Number(part));
    const privateIpv4 =
      parts.length === 4 &&
      parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) &&
      (parts[0] === 10 ||
        (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
        (parts[0] === 192 && parts[1] === 168));
    return (
      parsed.protocol === "https:" ||
      (parsed.protocol === "http:" &&
       (parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "[::1]" ||
        parsed.hostname.endsWith(".local") ||
        privateIpv4))
    );
  } catch {
    return false;
  }
}

// Adapters that are not the PC's connection to the phone's network: virtual
// machines, WSL, containers and VPNs.
const VIRTUAL_ADAPTER =
  /vethernet|wsl|hyper-v|virtualbox|vbox|vmware|vmnet|docker|veth|br-|tailscale|zerotier|wireguard|openvpn|tap-|tun|utun|loopback|bluetooth/i;

function isPrivateIpv4(address) {
  const [a, b] = String(address).split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

// The address the phone should connect to, which goes into the pairing QR
// code. Windows often lists a virtual or VPN adapter first; the app rejects
// addresses outside home-network ranges, and a virtual adapter's never connects.
function pickLocalIp(interfaces, routeAddress = "") {
  const candidates = [];
  for (const [name, values] of Object.entries(interfaces || {})) {
    for (const iface of values || []) {
      if (iface.family !== "IPv4" && iface.family !== 4) continue;
      if (iface.internal || String(iface.address).startsWith("169.254.")) continue;
      candidates.push({ name, address: iface.address });
    }
  }
  // The adapter that carries the PC's own traffic is the one on the phone's network.
  const routed = candidates.find((candidate) => candidate.address === routeAddress);
  if (routed && isPrivateIpv4(routed.address)) return routed.address;
  const score = ({ name, address }) =>
    (isPrivateIpv4(address) ? 4 : 0) +
    (VIRTUAL_ADAPTER.test(name) ? 0 : 2) +
    (address.startsWith("192.168.") ? 1 : 0);
  candidates.sort((first, second) => score(second) - score(first));
  return candidates[0]?.address || "127.0.0.1";
}

function getLocalIp(routeAddress) {
  return pickLocalIp(os.networkInterfaces(), routeAddress);
}

// Which local address the system routes outside traffic from. Connecting a
// UDP socket sends nothing; it only picks the route.
function probeRouteAddress() {
  return new Promise((resolve) => {
    const socket = dgram.createSocket("udp4");
    const done = (address) => {
      try {
        socket.close();
      } catch {
        // Already closed.
      }
      resolve(address);
    };
    socket.on("error", () => done(""));
    try {
      socket.connect(53, "8.8.8.8", () => {
        try {
          done(socket.address().address);
        } catch {
          done("");
        }
      });
    } catch {
      done("");
    }
  });
}

function normalizeRemoteAddress(remoteAddress) {
  if (typeof remoteAddress !== "string" || !remoteAddress) {
    return "";
  }
  if (remoteAddress === "::1") {
    return "127.0.0.1";
  }
  if (remoteAddress.startsWith("::ffff:")) {
    return remoteAddress.slice("::ffff:".length);
  }
  return remoteAddress;
}

function isAllowedClientAddress(address) {
  if (!address) {
    return false;
  }
  if (address === "127.0.0.1") {
    return true;
  }

  const octets = address.split(".").map((part) => Number.parseInt(part, 10));
  const isIpv4 =
    octets.length === 4 &&
    octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255);
  if (isIpv4) {
    const [a, b] = octets;
    const isPrivateLan =
      a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
    const isTailscaleIpv4 = a === 100 && b >= 64 && b <= 127;
    return isPrivateLan || isTailscaleIpv4;
  }

  // Tailscale IPv6 ULA range starts with fd7a:115c:a1e0::/48.
  return address.toLowerCase().startsWith("fd7a:115c:a1e0:");
}

function createBridgeServer({
  port = 3001,
  handshakeKey = process.env.BRIDGE_KEY || generateBridgeKey(),
  getHandshakeKey,
} = {}) {
  const emitter = new EventEmitter();
  const fallbackHandshakeKey = isStrongBridgeKey(handshakeKey)
    ? String(handshakeKey).trim()
    : generateBridgeKey();
  const wss = new WebSocketServer({
    host: "0.0.0.0",
    maxPayload: CLIENT_MAX_MESSAGE_BYTES,
    port,
    perMessageDeflate: false,
  });
  let isStarted = false;
  wss.on("listening", () => emitter.emit("listening"));
  let localIpCache = "127.0.0.1";
  let localIpCacheAt = 0;

  let routeAddress = "";
  void probeRouteAddress().then((address) => {
    routeAddress = address;
    localIpCacheAt = 0;
  });
  const getCachedLocalIp = () => {
    const now = Date.now();
    if (now - localIpCacheAt > LOCAL_IP_CACHE_TTL_MS) {
      localIpCache = getLocalIp(routeAddress);
      localIpCacheAt = now;
      // Ready for the next refresh; the status updates every few seconds.
      void probeRouteAddress().then((address) => {
        routeAddress = address;
      });
    }
    return localIpCache;
  };

  const getCurrentHandshakeKey = () => {
    const value =
      typeof getHandshakeKey === "function" ? getHandshakeKey() : handshakeKey;
    const safe = String(value || "").trim();
    return isStrongBridgeKey(safe) ? safe : fallbackHandshakeKey;
  };

  const broadcast = (payload) => {
    if (wss.clients.size === 0) {
      return;
    }
    const message = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (
        client.readyState === WebSocket.OPEN &&
        client.isAuthorized &&
        client.bufferedAmount <= MAX_CLIENT_BUFFERED_BYTES
      ) {
        client.send(message);
      }
    }
  };

  const updateClientCount = () => {
    const count = [...wss.clients].filter(
      (client) => client.isAuthorized,
    ).length;
    emitter.emit("clientCountChanged", count);
  };

  wss.on("connection", (socket, req) => {
    if (!isAllowedOrigin(String(req.headers.origin || ""))) {
      socket.close(1008, "Origin is not allowed.");
      return;
    }
    const remoteAddress = normalizeRemoteAddress(req.socket.remoteAddress);
    if (!isAllowedClientAddress(remoteAddress)) {
      socket.close(
        1008,
        "Only local network or Tailscale connections are allowed.",
      );
      return;
    }

    req.socket.setNoDelay(true);
    socket.isAlive = true;
    socket.isAuthorized = false;
    socket.authTimer = setTimeout(() => {
      if (!socket.isAuthorized) socket.close(1008, "Bridge key required.");
    }, HANDSHAKE_TIMEOUT_MS);
    socket.rateLimiter = createRateLimiter();
    socket.on("pong", () => {
      socket.isAlive = true;
    });
    socket.on("message", (message) => {
      if (!socket.rateLimiter.consume()) {
        socket.close(1008, "Rate limit exceeded.");
        return;
      }
      const parsed = parseJsonMessage(message, CLIENT_MAX_MESSAGE_BYTES);
      if (!parsed.ok) {
        return;
      }
      const { packet } = parsed;
      if (packet.type === "hello") {
        if (safeEqual(packet.key, getCurrentHandshakeKey())) {
          socket.isAuthorized = true;
          clearTimeout(socket.authTimer);
          socket.send(JSON.stringify({ type: "hello:ack", ok: true }));
          updateClientCount();
        } else {
          socket.close(1008, "Invalid bridge key.");
        }
        return;
      }
      if (!socket.isAuthorized) {
        socket.close(1008, "Bridge key required.");
        return;
      }
      dispatchClientPacket(emitter, packet, (payload) => {
        if (
          socket.readyState === WebSocket.OPEN &&
          socket.isAuthorized &&
          socket.bufferedAmount <= MAX_CLIENT_BUFFERED_BYTES
        ) {
          socket.send(JSON.stringify(payload));
        }
      });
    });
    socket.on("close", () => {
      clearTimeout(socket.authTimer);
      updateClientCount();
    });
    updateClientCount();
  });

  const heartbeatTimer = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.isAlive) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, 10_000);

  return Object.assign(emitter, {
    start() {
      isStarted = true;
    },
    stop() {
      clearInterval(heartbeatTimer);
      wss.close();
      isStarted = false;
    },
    address() {
      return wss.address();
    },
    broadcastPlayback(packet, _options = {}) {
      broadcast({ type: "playback", ...packet });
    },
    broadcastLyrics(packet) {
      broadcast({ type: "lyrics", ...packet });
    },
    getStatus() {
      const authorizedClients = [...wss.clients].filter(
        (client) => client.isAuthorized,
      ).length;
      const localIp = getCachedLocalIp();
      return {
        serverStarted: isStarted,
        localIp,
        wsUrl: `ws://${localIp}:${port}`,
        connectedClients: authorizedClients,
        requiresHandshake: true,
      };
    },
  });
}

module.exports = {
  createBridgeServer,
  pickLocalIp,
};
