/**
 * Central MFT service: scheduler, in/out queues, and LDP-1 transfers.
 * The console in CENTRAL mode monitors this process.
 */
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mft = require('./mft-runtime');
const { nextRunAt, scheduleDue, isRecurring } = require('./mft-scheduler');
const backends = require('./mft-queue-backends');

const DATA = path.join(os.tmpdir(), 'synapse-mft-orchestrator');
const STATE = path.join(DATA, 'state.json');
fs.mkdirSync(DATA, { recursive: true });

const proprietary = new backends.ProprietaryQueue(path.join(DATA, 'queues'));

function load() {
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch {
    return {
      mode: 'CENTRAL',
      backend: 'PROPRIETARY',
      queueConfig: { backend: 'PROPRIETARY' },
      nodes: [],
      jobs: [],
      history: [],
      running: [],
      heartbeat: new Date().toISOString(),
      lastError: null
    };
  }
}

function save(state) {
  state.heartbeat = new Date().toISOString();
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
}

function normalizeJob(job) {
  const schedule = job.schedule || job.Schedule || { kind: 'IMMEDIATE' };
  return {
    ...job,
    id: job.id || job.Id,
    name: job.name || job.Name,
    fromNode: job.fromNode || job.FromNode,
    toNodes: job.toNodes || job.ToNodes || [],
    files: job.files || job.Files || [],
    schedule: {
      kind: schedule.kind || schedule.Kind || 'IMMEDIATE',
      onceAt: schedule.onceAt || schedule.OnceAt,
      cron: schedule.cron || schedule.Cron,
      windowStart: schedule.windowStart || schedule.WindowStart || '08:00',
      windowEnd: schedule.windowEnd || schedule.WindowEnd || '18:00',
      timezone: schedule.timezone || schedule.Timezone || 'Europe/Rome',
      retryLimit: schedule.retryLimit ?? schedule.RetryLimit ?? 3,
      retryDelayMin: schedule.retryDelayMin ?? schedule.RetryDelayMin ?? 15
    },
    retries: job.retries ?? job.Retries ?? 0,
    nextRunAt: job.nextRunAt || job.NextRunAt,
    lastRunAt: job.lastRunAt || job.LastRunAt,
    paused: job.paused ?? job.Paused ?? false,
    createdAt: job.createdAt || job.CreatedAt,
    status: job.status || job.Status
  };
}

let state = load();
state.jobs = (state.jobs || []).map(normalizeJob);

function msgId() { return `msg-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 8)}`; }

async function publish(queue, message) {
  const cfg = state.queueConfig || {};
  const backend = state.backend || 'PROPRIETARY';
  if (backend === 'PROPRIETARY') return proprietary.enqueue(queue, message);
  if (backend === 'RABBITMQ') return backends.rabbitPublish(cfg.rabbitUrl || 'amqp://localhost', `synapse.mft.${queue}`, message);
  if (backend === 'KAFKA') return backends.kafkaPublish(cfg.kafkaBrokers || 'localhost:9092', `synapse.mft.${queue}`, message);
  if (backend === 'IBMMQ') return backends.mqPublish(cfg, `SYNAPSE.MFT.${queue.toUpperCase()}`, message);
  throw new Error('Unknown queue backend');
}

async function pullInbound() {
  const backend = state.backend || 'PROPRIETARY';
  const cfg = state.queueConfig || {};
  if (backend === 'PROPRIETARY') return proprietary.list('in');
  if (backend === 'RABBITMQ') return backends.rabbitDrain(cfg.rabbitUrl || 'amqp://localhost', 'synapse.mft.in');
  if (backend === 'KAFKA') return backends.kafkaDrain(cfg.kafkaBrokers || 'localhost:9092', 'synapse.mft.in');
  if (backend === 'IBMMQ') {
    const out = [];
    for (let i = 0; i < 20; i++) {
      const item = await backends.mqGet(cfg, 'SYNAPSE.MFT.IN');
      if (!item) break;
      out.push(item);
    }
    return out;
  }
  return proprietary.list('in');
}

function depths() {
  if ((state.backend || 'PROPRIETARY') === 'PROPRIETARY') return proprietary.depths();
  return {
    inbound: state.jobs.filter(j => j.status === 'QUEUED' || j.status === 'SCHEDULED').length,
    outbound: state.history.filter(h => h.status === 'COMPLETED').length,
    dead: state.history.filter(h => h.status === 'FAILED').length
  };
}

async function executeJob(job) {
  state.running.push(job.id);
  job.status = 'IN_PROGRESS';
  job.startedAt = new Date().toISOString();
  save(state);
  try {
    if (state.nodes.length && !mft.runtimeHealthy()) await mft.startAll(state.nodes);
    for (const item of job.payloads || []) {
      await mft.putFile(item.nodeId || job.fromNode, item.path, item.payload || '');
    }
    for (const file of job.files || []) {
      const src = String(file).replace(/^\//, '');
      for (const destId of job.toNodes || []) {
        const name = src.split('/').pop();
        await mft.transferFile(job.fromNode, destId, src, `inbox/${name}`, job.id);
      }
    }
    job.lastRunAt = new Date().toISOString();
    job.completedAt = job.lastRunAt;
    if (isRecurring(job.schedule?.kind)) {
      job.status = 'SCHEDULED';
      job.nextRunAt = nextRunAt(job.schedule, new Date(), job.lastRunAt).toISOString();
    } else {
      job.status = 'COMPLETED';
    }
    job.lastError = null;
    state.lastError = null;
    await publish('out', { id: msgId(), queue: 'out', jobId: job.id, status: 'DONE', at: job.completedAt });
    if ((state.backend || 'PROPRIETARY') === 'PROPRIETARY') {
      const inbound = proprietary.list('in').find(m => m.jobId === job.id);
      if (inbound) proprietary.ack('in', inbound.id);
    }
    state.history.unshift({ id: job.id, name: job.name, status: 'COMPLETED', at: job.completedAt, protocol: 'LDP-1 HybridPq1' });
  } catch (err) {
    job.lastError = String(err.message || err);
    job.completedAt = new Date().toISOString();
    job.lastRunAt = job.completedAt;
    if ((job.retries || 0) < (job.schedule?.retryLimit || 3)) {
      job.status = 'FAILED';
      const delay = Math.max(1, job.schedule?.retryDelayMin || 15) * 60000;
      job.nextRunAt = new Date(Date.now() + delay).toISOString();
    } else {
      job.status = 'FAILED';
      await publish('dead', { id: msgId(), queue: 'dead', jobId: job.id, status: 'FAILED', error: job.lastError });
    }
    state.history.unshift({ id: job.id, name: job.name, status: job.status, at: job.completedAt, error: job.lastError });
    state.lastError = job.lastError;
  } finally {
    state.running = state.running.filter(id => id !== job.id);
    state.history = state.history.slice(0, 200);
    save(state);
  }
}

async function tick() {
  try {
    let inbound = [];
    try {
      inbound = await pullInbound();
    } catch (err) {
      state.lastError = String(err.message || err);
    }
    for (const message of inbound) {
      if (!state.jobs.some(j => j.id === message.jobId) && message.job) state.jobs.push(message.job);
    }
    const now = new Date();
    for (const job of state.jobs) {
      if (job.status === 'FAILED' && (job.retries || 0) < (job.schedule?.retryLimit || 3) && job.nextRunAt && new Date(job.nextRunAt) <= now) {
        job.retries = (job.retries || 0) + 1;
        job.status = job.schedule?.kind === 'IMMEDIATE' ? 'QUEUED' : 'SCHEDULED';
        job.lastError = `Retry ${job.retries}/${job.schedule?.retryLimit || 3}`;
      }
    }
    const due = state.jobs.filter(j => scheduleDue(j));
    for (const job of due) {
      if (state.running.includes(job.id)) continue;
      await executeJob(job);
    }
  } catch (err) {
    state.lastError = String(err.message || err);
  }
  save(state);
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '8mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, protocol: 'LDP-1 HybridPq1', heartbeat: state.heartbeat, mode: 'CENTRAL' });
});

app.get('/api/status', (_req, res) => {
  res.json({
    heartbeat: state.heartbeat,
    backend: state.backend,
    queueConfig: { ...state.queueConfig, mqPassword: state.queueConfig?.mqPassword ? '***' : '' },
    depths: depths(),
    running: state.running,
    jobs: state.jobs,
    history: state.history.slice(0, 50),
    lastError: state.lastError,
    nodes: mft.listRuntime()
  });
});

app.post('/api/config', (req, res) => {
  state.backend = req.body.backend || state.backend;
  state.queueConfig = { ...(state.queueConfig || {}), ...(req.body.queueConfig || {}), backend: state.backend };
  save(state);
  res.json({ success: true, backend: state.backend });
});

app.post('/api/nodes', async (req, res) => {
  try {
    state.nodes = req.body.nodes || [];
    const running = mft.listRuntime().map(n => String(n.nodeId)).sort().join(',');
    const wanted = state.nodes.map(n => String(n.id)).sort().join(',');
    if (running !== wanted || !mft.runtimeHealthy()) await mft.startAll(state.nodes);
    save(state);
    res.json({ success: true, nodes: mft.listRuntime() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/files', async (req, res) => {
  try {
    if (state.nodes.length && !mft.runtimeHealthy()) await mft.startAll(state.nodes);
    const result = await mft.putFile(req.body.nodeId, req.body.path, req.body.payload || '');
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/jobs', async (req, res) => {
  try {
    const job = normalizeJob(req.body.job || {});
    if (!job?.id) throw new Error('Job missing');
    job.status = job.schedule?.kind === 'IMMEDIATE' ? 'QUEUED' : 'SCHEDULED';
    job.nextRunAt = job.nextRunAt || nextRunAt(job.schedule || { kind: 'IMMEDIATE' }).toISOString();
    job.retries = job.retries || 0;
    state.jobs = state.jobs.filter(j => j.id !== job.id).concat(job);
    await publish('in', { id: msgId(), queue: 'in', jobId: job.id, job, status: 'READY', enqueuedAt: new Date().toISOString() });
    save(state);
    res.json({ success: true, job });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tick', async (_req, res) => {
  await tick();
  res.json({ success: true, status: { running: state.running, depths: depths() } });
});

app.post('/api/jobs/:id/pause', (req, res) => {
  const job = state.jobs.find(j => j.id === req.params.id);
  if (!job) return res.status(404).json({ error: 'Job missing' });
  job.paused = !!req.body.paused;
  save(state);
  res.json({ success: true, job });
});

app.post('/api/jobs/:id/run', async (req, res) => {
  const job = state.jobs.find(j => j.id === req.params.id);
  if (!job) return res.status(404).json({ error: 'Job missing' });
  job.paused = false;
  job.status = 'QUEUED';
  job.nextRunAt = new Date().toISOString();
  await executeJob(job);
  res.json({ success: true, job });
});

app.post('/api/queues/requeue', async (req, res) => {
  const id = req.body.id;
  if ((state.backend || 'PROPRIETARY') === 'PROPRIETARY') {
    const item = proprietary.list('dead').find(m => m.id === id);
    if (!item) return res.status(404).json({ error: 'Message missing' });
    proprietary.ack('dead', id);
    proprietary.enqueue('in', { ...item, queue: 'in', status: 'READY' });
    const job = state.jobs.find(j => j.id === item.jobId);
    if (job) {
      job.status = 'QUEUED';
      job.nextRunAt = new Date().toISOString();
      job.lastError = null;
    }
  }
  save(state);
  res.json({ success: true });
});

app.get('/api/queues', (_req, res) => {
  res.json({
    backend: state.backend,
    depths: depths(),
    inbound: (state.backend === 'PROPRIETARY' ? proprietary.list('in') : state.jobs),
    outbound: state.backend === 'PROPRIETARY' ? proprietary.list('out') : state.history,
    dead: state.backend === 'PROPRIETARY' ? proprietary.list('dead') : state.history.filter(h => h.status === 'FAILED')
  });
});

const PORT = 3010;
app.listen(PORT, () => {
  console.log(`[MFT Orchestrator] http://localhost:${PORT} · scheduler and queues · LDP-1`);
});

setInterval(() => { tick().catch(() => undefined); }, 5000);
tick().catch(() => undefined);

module.exports = app;
