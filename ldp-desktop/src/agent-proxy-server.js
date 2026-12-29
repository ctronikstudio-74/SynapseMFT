/**
 * Console loopback proxy. The file plane uses only LDP-1 HybridPq1
 * through the MFT runtime. Agent JSON endpoints remain for confinement tests.
 */

const express = require('express');
const cors = require('cors');
const LDPAgentManager = require('./ldp-agent-manager');
const mft = require('./mft-runtime');

const app = express();
app.use(cors());
app.use(express.json({ limit: '32mb' }));

const agentManager = new LDPAgentManager();

app.post('/api/agents/start', async (req, res) => {
  try {
    const { nodeId, nodeIp } = req.body;
    await agentManager.startAgent(nodeId, nodeIp);
    res.json({ success: true, message: `Agent ${nodeId} started` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/agents/stop', async (req, res) => {
  try {
    const { nodeId } = req.body;
    await agentManager.stopAgent(nodeId);
    res.json({ success: true, message: `Agent ${nodeId} stopped` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/agents', (req, res) => {
  res.json({ agents: agentManager.getAllAgents(), mft: mft.listRuntime() });
});

app.post('/api/agent/:nodeId', async (req, res) => {
  try {
    const { nodeId } = req.params;
    const { ip, command } = req.body;
    const response = await agentManager.sendCommand(nodeId, command, ip);
    res.json(response);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/mft/status', (req, res) => {
  res.json({ protocol: 'LDP-1 HybridPq1', nodes: mft.listRuntime() });
});

app.post('/api/mft/start', async (req, res) => {
  try {
    await mft.startAll(req.body.nodes || []);
    res.json({ success: true, protocol: 'LDP-1 HybridPq1', nodes: mft.listRuntime() });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/mft/stop', async (req, res) => {
  try {
    await mft.stopAll();
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/mft/put', async (req, res) => {
  try {
    const { nodeId, path: remotePath, payload } = req.body;
    const result = await mft.putFile(nodeId, remotePath, payload ?? '');
    res.json({ success: true, protocol: 'LDP-1 HybridPq1', ...result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/mft/transfer', async (req, res) => {
  try {
    const { fromId, destId, srcPath, destPath, transferId } = req.body;
    const result = await mft.transferFile(fromId, destId, srcPath, destPath, transferId);
    res.json({ success: true, protocol: 'LDP-1 HybridPq1', type: 'TRANSFER_COMPLETED', ...result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/mft/hash', async (req, res) => {
  try {
    const checksum = await mft.hashFile(req.body.nodeId, req.body.path);
    res.json({ success: true, protocol: 'LDP-1 HybridPq1', checksum });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/ntp', async (req, res) => {
  res.json(await mft.ntpAttest());
});

const PORT = 3001;
app.listen(PORT, () => {
  console.log(`[Proxy Server] Listening on http://localhost:${PORT} · LDP-1 file plane`);
});

process.on('SIGINT', async () => {
  console.log('\n[Proxy Server] Shutting down...');
  await agentManager.stopAllAgents();
  await mft.stopAll();
  process.exit(0);
});

module.exports = app;
