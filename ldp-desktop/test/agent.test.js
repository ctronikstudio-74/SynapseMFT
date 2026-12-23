const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const fs = require('fs').promises;
const path = require('path');
const LDPAgentServer = require('../src/ldp-agent-server');

function sendLine(port, command) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ port, host: '127.0.0.1' }, () => {
      socket.write(JSON.stringify(command) + '\n');
    });
    let buffer = '';
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('agent response timeout'));
    }, 8000);
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      if (buffer.includes('\n')) {
        clearTimeout(timer);
        socket.end();
        resolve(JSON.parse(buffer.trim()));
      }
    });
    socket.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function waitUntil(predicate, timeoutMs = 2000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error('timeout waiting for agent');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test('agent port follows base plus numeric node id', () => {
  const agent = new LDPAgentServer('7', '127.0.0.1', 21000);
  assert.equal(agent.port, 21007);
});

test('non numeric node id falls back to 8888', () => {
  const agent = new LDPAgentServer('gateway', '127.0.0.1', 21000);
  assert.equal(agent.port, 8888);
});

test('resolvePath stays inside the node root', () => {
  const agent = new LDPAgentServer('9', '127.0.0.1', 22000);
  const root = path.resolve(agent.basePath);
  assert.equal(agent.resolvePath('/'), root);
  assert.equal(agent.resolvePath('/inbox'), path.join(root, 'inbox'));
  assert.throws(() => agent.resolvePath('../outside'), /escapes/);
  assert.throws(() => agent.resolvePath('/../../outside'), /escapes/);
  assert.throws(() => agent.resolvePath('..\\outside'), /escapes/);
});

test('agent answers PING, LIST_FILES and unknown commands', async (t) => {
  const nodeId = String(40000 + (process.pid % 1000));
  const agent = new LDPAgentServer(nodeId, '127.0.0.1');
  t.after(async () => {
    await agent.stop();
    await fs.rm(agent.basePath, { recursive: true, force: true });
  });

  await agent.start();
  await waitUntil(() => agent.running);

  const pong = await sendLine(agent.port, { type: 'PING' });
  assert.equal(pong.type, 'PONG');
  assert.equal(pong.nodeId, nodeId);
  assert.equal(pong.status, 'ONLINE');

  const listing = await sendLine(agent.port, { type: 'LIST_FILES', payload: { path: '/' } });
  assert.equal(listing.type, 'FILES_LIST');
  assert.ok(Array.isArray(listing.files));

  const unknown = await sendLine(agent.port, { type: 'KILL_SWITCH' });
  assert.match(unknown.error, /Unknown command/);

  const escaped = await sendLine(agent.port, { type: 'LIST_FILES', payload: { path: '../' } });
  assert.match(escaped.error, /escapes/);
});

test('TRANSFER_FILE copies bytes to the destination node and keeps a ghost', async (t) => {
  const source = new LDPAgentServer('31', '127.0.0.1', 23000);
  const dest = new LDPAgentServer('32', '127.0.0.1', 23000);
  t.after(async () => {
    await source.stop();
    await dest.stop();
    await fs.rm(source.basePath, { recursive: true, force: true });
    await fs.rm(dest.basePath, { recursive: true, force: true });
  });

  await source.start();
  await dest.start();
  await waitUntil(() => source.running && dest.running);

  const uploaded = await sendLine(source.port, {
    type: 'UPLOAD_FILE',
    payload: {
      name: 'settlement.xml',
      path: '/outbox',
      data: Buffer.from('<settlement/>').toString('base64'),
      size: 13
    }
  });
  assert.equal(uploaded.type, 'FILE_UPLOADED');

  const transfer = await sendLine(source.port, {
    type: 'TRANSFER_FILE',
    payload: {
      transferId: 'xfer-live-1',
      fromPath: '/outbox/settlement.xml',
      toNodeId: '32',
      toNodeIp: '127.0.0.1',
      toPort: dest.port,
      toPath: '/inbox/settlement.xml'
    }
  });
  assert.equal(transfer.type, 'TRANSFER_COMPLETED');
  assert.equal(transfer.checksum, transfer.destChecksum);

  const destHash = await sendLine(dest.port, { type: 'HASH_FILE', payload: { path: '/inbox/settlement.xml' } });
  assert.equal(destHash.checksum, transfer.checksum);

  const ghostHash = await sendLine(source.port, { type: 'HASH_FILE', payload: { path: '/ghost/xfer-live-1/settlement.xml' } });
  assert.equal(ghostHash.checksum, transfer.checksum);
});
