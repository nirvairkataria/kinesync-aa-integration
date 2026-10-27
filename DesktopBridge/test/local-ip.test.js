"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { pickLocalIp } = require("../src/bridgeServer");

const v4 = (address, internal = false) => ({ family: "IPv4", address, internal });

test("the pairing address skips virtual, VPN and self-assigned adapters", () => {
  const windows = {
    "vEthernet (WSL (Hyper-V firewall))": [v4("172.24.160.1")],
    "VirtualBox Host-Only Network": [v4("192.168.56.1")],
    Tailscale: [v4("100.101.102.103")],
    Ethernet: [v4("169.254.12.34")],
    "Wi-Fi": [v4("192.168.1.42")],
    "Loopback Pseudo-Interface 1": [v4("127.0.0.1", true)],
  };
  assert.equal(pickLocalIp(windows), "192.168.1.42");
});

test("the adapter the PC routes its traffic through wins when it is on a home network", () => {
  const interfaces = { "Wi-Fi": [v4("192.168.1.42")], Ethernet: [v4("10.0.0.7")] };
  assert.equal(pickLocalIp(interfaces, "10.0.0.7"), "10.0.0.7");
  // A VPN carrying the traffic is not the phone's network.
  assert.equal(pickLocalIp({ ...interfaces, Tailscale: [v4("100.64.0.2")] }, "100.64.0.2"), "192.168.1.42");
});

test("with no usable adapter the bridge falls back to this computer", () => {
  assert.equal(pickLocalIp({ Ethernet: [v4("169.254.1.1")] }), "127.0.0.1");
  assert.equal(pickLocalIp({}), "127.0.0.1");
});
