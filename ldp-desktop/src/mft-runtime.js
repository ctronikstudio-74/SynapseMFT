/**
 * Local MFT runtime: starts ldp_mft_server and speaks only LDP-1 through ldp_mft_cli.
 * HTTP is a loopback adapter for the browser console; files travel over HybridPq1.
 */
const { spawn, execFile } = require('child_process');
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const BUILD = path.join(ROOT, 'ldp', 'build');
const SERVER = path.join(BUILD, 'ldp_mft_server.exe');
const CLI = path.join(BUILD, 'ldp_mft_cli.exe');
const GATEWAY = path.join(BUILD, 'ldp_dmz_gateway.exe');
const DATA_ROOT = path.join(os.tmpdir(), 'synapse-mft-nodes');

const nodes = new Map();
const gateways = new Map();

function nodeIndex(id) {
  const n = parseInt(id, 10);
  if (!Number.isNaN(n) && n > 0 && n < 200) return n;
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return 20 + (h % 80);
}

function portsOf(id) {
  const n = nodeIndex(id);
  return { data: 9100 + n, ctrl: 9200 + n, out: 10100 + n, dmz: 9400 + n };
}

function nodeRoot(id) {
  return path.join(DATA_ROOT, `node-${id}`);
}

function requireBins() {
  for (const bin of [SERVER, CLI, GATEWAY]) {
    if (!fs.existsSync(bin)) throw new Error(`LDP-1 binary missing: ${bin}. Run ldp/build_ldp1.bat`);
  }
}

function waitFor(file, timeoutMs) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (fs.existsSync(file)) return resolve();
      if (Date.now() - start > timeoutMs) return reject(new Error(`Timeout ${file}`));
      setTimeout(tick, 50);
    };
    tick();
  });
}

function startServer(node) {
  const ports = portsOf(node.id);
  const root = nodeRoot(node.id);
  fs.mkdirSync(root, { recursive: true });
  const child = spawn(SERVER, [
    '--id', String(node.id),
    '--root', root,
    '--bind', '127.0.0.1',
    '--data-port', String(ports.data),
    '--ctrl-port', String(ports.ctrl),
    '--out-port', String(ports.out)
  ], { windowsHide: true, stdio: 'ignore' });
  nodes.set(String(node.id), { node, child, ports, root });
  return waitFor(path.join(root, 'identity.hex'), 8000);
}

function writePeers() {
  const list = [...nodes.values()];
  for (const self of list) {
    const lines = [];
    for (const peer of list) {
      if (peer.node.id === self.node.id) continue;
      const hex = fs.readFileSync(path.join(peer.root, 'identity.hex'), 'utf8').trim();
      lines.push(`${peer.node.id} 127.0.0.1 ${peer.ports.data} ${peer.ports.out} ${hex}`);
    }
    fs.writeFileSync(path.join(self.root, 'peers.map'), lines.join('\n') + '\n');
  }
}

function stopChild(child) {
  if (!child || child.killed) return;
  try { child.kill(); } catch { /* ignore */ }
}

async function startAll(nodeList) {
  requireBins();
  await stopAll();
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  for (const node of nodeList) await startServer(node);
  writePeers();
  for (const entry of [...nodes.values()]) stopChild(entry.child);
  nodes.clear();
  await new Promise(r => setTimeout(r, 250));
  for (const node of nodeList) await startServer(node);
  for (const node of nodeList) {
    if (node.role !== 'DMZ_GATEWAY') continue;
    const ports = portsOf(node.id);
    const child = spawn(GATEWAY, [
      '--bind', '127.0.0.1',
      '--listen', String(ports.dmz),
      '--upstream-host', '127.0.0.1',
      '--upstream-port', String(ports.data),
      '--allow', '127.0.0.1'
    ], { windowsHide: true, stdio: 'ignore' });
    gateways.set(String(node.id), child);
  }
}

async function stopAll() {
  for (const entry of nodes.values()) stopChild(entry.child);
  for (const child of gateways.values()) stopChild(child);
  nodes.clear();
  gateways.clear();
}

function cli(nodeId, args) {
  const entry = nodes.get(String(nodeId));
  if (!entry) return Promise.reject(new Error(`MFT node ${nodeId} not started`));
  return new Promise((resolve, reject) => {
    execFile(CLI, [entry.root, '127.0.0.1', String(entry.ports.ctrl), ...args], { windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || stdout || err.message).trim()));
      resolve(String(stdout).trim());
    });
  });
}

function safeRel(p) {
  const clean = String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes(':')) throw new Error('Path not allowed');
  return clean;
}

async function putFile(nodeId, remotePath, payload) {
  const rel = safeRel(remotePath);
  const tmp = path.join(os.tmpdir(), `ldp-put-${Date.now()}-${Math.random().toString(16).slice(2)}.bin`);
  fs.writeFileSync(tmp, Buffer.from(payload, 'utf8'));
  try {
    const checksum = await cli(nodeId, ['put', rel, tmp]);
    return { checksum, path: rel };
  } finally {
    fs.unlinkSync(tmp);
  }
}

async function transferFile(fromId, destId, srcPath, destPath, transferId) {
  const out = await cli(fromId, ['transfer', String(destId), safeRel(srcPath), safeRel(destPath), String(transferId)]);
  const [checksum, size] = out.split(/\s+/);
  const destChecksum = await cli(destId, ['hash', safeRel(destPath)]);
  return { checksum, destChecksum, size: Number(size) || 0 };
}

async function hashFile(nodeId, remotePath) {
  return cli(nodeId, ['hash', safeRel(remotePath)]);
}

async function statusOf(nodeId) {
  return cli(nodeId, ['status']);
}

function childAlive(child) {
  return Boolean(child) && child.exitCode === null && child.signalCode == null && !child.killed;
}

function runtimeHealthy() {
  const list = [...nodes.values()];
  return list.length > 0 && list.every(entry => childAlive(entry.child));
}

function listRuntime() {
  return [...nodes.values()].map(entry => ({
    nodeId: entry.node.id,
    protocol: 'LDP-1 HybridPq1',
    dataPort: entry.ports.data,
    ctrlPort: entry.ports.ctrl,
    dmzPort: entry.node.role === 'DMZ_GATEWAY' ? entry.ports.dmz : null,
    running: childAlive(entry.child)
  }));
}

function ntpAttest(server = 'time.windows.com') {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    const packet = Buffer.alloc(48);
    packet[0] = 0x1b;
    const started = Date.now();
    const timer = setTimeout(() => {
      socket.close();
      resolve({
        status: 'UNATTESTED',
        source: server,
        localTime: new Date().toISOString(),
        ntpTime: null,
        offsetMs: null,
        message: 'NTP unreachable'
      });
    }, 2500);
    socket.once('error', () => {
      clearTimeout(timer);
      try { socket.close(); } catch { /* ignore */ }
      resolve({
        status: 'UNATTESTED',
        source: server,
        localTime: new Date().toISOString(),
        ntpTime: null,
        offsetMs: null,
        message: 'NTP socket error'
      });
    });
    socket.once('message', (msg) => {
      clearTimeout(timer);
      socket.close();
      if (msg.length < 48) {
        resolve({ status: 'UNATTESTED', source: server, localTime: new Date().toISOString(), ntpTime: null, offsetMs: null, message: 'Short NTP response' });
        return;
      }
      const seconds = msg.readUInt32BE(40);
      const fraction = msg.readUInt32BE(44);
      const ntpMs = (seconds - 2208988800) * 1000 + Math.floor(fraction / 4294967.296);
      const local = Date.now();
      resolve({
        status: 'ATTESTED',
        source: server,
        localTime: new Date(local).toISOString(),
        ntpTime: new Date(ntpMs).toISOString(),
        offsetMs: ntpMs - local,
        rttMs: local - started,
        message: 'NTP-attested clock'
      });
    });
    socket.send(packet, 123, server);
  });
}

module.exports = {
  startAll,
  stopAll,
  putFile,
  transferFile,
  hashFile,
  statusOf,
  listRuntime,
  runtimeHealthy,
  ntpAttest,
  portsOf
};
