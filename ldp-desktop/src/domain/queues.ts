import type { QueueBackend, QueueMessage, SuiteState, TransferJob } from './types';

function qid(): string {
  return `msg-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 8)}`;
}

export function emptyQueues(backend: QueueBackend = 'PROPRIETARY') {
  return { backend, inbound: [] as QueueMessage[], outbound: [] as QueueMessage[], dead: [] as QueueMessage[] };
}

export function ensureQueues(state: SuiteState): SuiteState {
  const queueConfig = state.queueConfig || { backend: 'PROPRIETARY' as const };
  return {
    ...state,
    runtimeMode: state.runtimeMode || 'P2P',
    orchestratorUrl: state.orchestratorUrl || 'http://localhost:3010',
    queueConfig,
    queues: state.queues || emptyQueues(queueConfig.backend)
  };
}

function queuesOf(state: SuiteState) {
  return ensureQueues(state).queues!;
}

function message(job: TransferJob, queue: QueueMessage['queue'], backend: QueueBackend): QueueMessage {
  return {
    id: qid(),
    queue,
    jobId: job.id,
    backend,
    status: 'READY',
    attempts: 0,
    enqueuedAt: new Date().toISOString(),
    payload: `${job.fromNode}->${job.toNodes.join(',')} ${job.files.join(',')}`
  };
}

export function enqueueJob(state: SuiteState, job: TransferJob): SuiteState {
  const next = ensureQueues(state);
  const queues = queuesOf(next);
  if (queues.inbound.some(m => m.jobId === job.id && m.status !== 'DONE')) return next;
  return {
    ...next,
    queues: { ...queues, inbound: [...queues.inbound, message(job, 'IN', queues.backend)] }
  };
}

export function completeJobQueue(state: SuiteState, job: TransferJob, ok: boolean): SuiteState {
  const next = ensureQueues(state);
  const queues = queuesOf(next);
  const inbound = queues.inbound.map(m => m.jobId === job.id ? { ...m, status: ok ? 'DONE' as const : 'FAILED' as const } : m);
  if (ok) {
    return {
      ...next,
      queues: {
        ...queues,
        inbound,
        outbound: [...queues.outbound, { ...message(job, 'OUT', queues.backend), status: 'DONE' }]
      }
    };
  }
  const failed = inbound.find(m => m.jobId === job.id);
  const dead = job.retries >= job.schedule.retryLimit;
  return {
    ...next,
    queues: {
      ...queues,
      inbound,
      dead: dead && failed ? [...queues.dead, { ...failed, queue: 'DEAD', status: 'FAILED' }] : queues.dead
    }
  };
}

export function requeueDead(state: SuiteState, messageId: string): SuiteState {
  const next = ensureQueues(state);
  const queues = queuesOf(next);
  const item = queues.dead.find(m => m.id === messageId);
  if (!item) return next;
  return {
    ...next,
    queues: {
      ...queues,
      dead: queues.dead.filter(m => m.id !== messageId),
      inbound: [...queues.inbound, { ...item, queue: 'IN', status: 'READY', attempts: item.attempts + 1 }]
    },
    transfers: next.transfers.map(t => t.id === item.jobId ? { ...t, status: 'QUEUED', lastError: undefined } : t)
  };
}

export function queueDepths(state: SuiteState) {
  const queues = queuesOf(state);
  return {
    inbound: queues.inbound.filter(m => m.status === 'READY').length,
    outbound: queues.outbound.length,
    dead: queues.dead.length
  };
}
