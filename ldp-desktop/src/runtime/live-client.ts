import type { MftNode, SuiteState, TransferJob } from '../domain/types';

const PROXY = 'http://localhost:3001';

export interface LiveDelivery {
  destId: string;
  path: string;
  name: string;
  checksum: string;
  size: number;
}

export interface ClockAttestation {
  status: 'ATTESTED' | 'UNATTESTED';
  source: string;
  localTime: string;
  ntpTime: string | null;
  offsetMs: number | null;
  message: string;
}

async function proxy(path: string, body?: unknown) {
  const response = await fetch(`${PROXY}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await response.json();
  if (!response.ok || json.error) throw new Error(json.error || `HTTP ${response.status}`);
  return json;
}

export async function probeRuntime(): Promise<boolean> {
  try {
    const response = await fetch(`${PROXY}/api/mft/status`);
    return response.ok;
  } catch {
    return false;
  }
}

export async function attestClock(): Promise<ClockAttestation> {
  try {
    return await proxy('/api/ntp');
  } catch {
    return {
      status: 'UNATTESTED',
      source: 'local',
      localTime: new Date().toISOString(),
      ntpTime: null,
      offsetMs: null,
      message: 'NTP proxy unreachable'
    };
  }
}

export async function startNodeRuntime(nodes: MftNode[]): Promise<void> {
  await proxy('/api/mft/start', {
    nodes: nodes.map(n => ({ id: n.id, role: n.role, name: n.name }))
  });
}

export async function stopNodeRuntime(_nodes: MftNode[]): Promise<void> {
  try {
    await proxy('/api/mft/stop', {});
  } catch {
    /* ignore */
  }
}

export async function materializeFiles(state: SuiteState): Promise<void> {
  for (const file of state.files) {
    const node = state.nodes.find(n => n.id === file.nodeId);
    if (!node || file.type !== 'file') continue;
    const payload = file.payload ?? file.checksum;
    const remote = file.path.replace(/^\//, '');
    await proxy('/api/mft/put', { nodeId: node.id, path: remote, payload });
  }
}

export async function executeLiveTransfer(state: SuiteState, job: TransferJob): Promise<LiveDelivery[]> {
  const deliveries: LiveDelivery[] = [];
  const from = state.nodes.find(n => n.id === job.fromNode);
  if (!from) throw new Error('Source node missing');
  for (const destId of job.toNodes) {
    const dest = state.nodes.find(n => n.id === destId);
    if (!dest) throw new Error(`Node ${destId} missing`);
    for (const filePath of job.files) {
      const file = state.files.find(f => f.nodeId === job.fromNode && f.path === filePath);
      const name = file?.name || filePath.split('/').pop() || 'file.bin';
      const destPath = `${dest.inboxPath.replace(/\/$/, '')}/${name}`.replace(/^\//, '');
      const srcPath = filePath.replace(/^\//, '');
      const result = await proxy('/api/mft/transfer', {
        fromId: from.id,
        destId: dest.id,
        srcPath,
        destPath,
        transferId: job.id
      });
      if (result.type !== 'TRANSFER_COMPLETED') {
        throw new Error(result.error || 'LDP-1 transfer failed');
      }
      deliveries.push({
        destId,
        path: destPath,
        name,
        checksum: result.destChecksum || result.checksum,
        size: result.size || file?.size || 0
      });
    }
  }
  return deliveries;
}

export function reconcileLiveChecksums(state: SuiteState, job: TransferJob, deliveries: LiveDelivery[]): SuiteState {
  const files = state.files.map(file => {
    const hit = deliveries.find(d => d.destId === file.nodeId && d.name === file.name);
    return hit ? { ...file, checksum: hit.checksum, size: hit.size || file.size } : file;
  });
  let ok = true;
  const ghosts = state.ghosts.map(g => {
    if (g.transferId !== job.id) return g;
    const name = g.originalPath.split('/').pop();
    const matched = deliveries.filter(d => d.name === name);
    const verified = matched.length === job.toNodes.length && matched.every(d => d.checksum === g.checksum);
    if (!verified) ok = false;
    return {
      ...g,
      status: verified ? 'Released' as const : 'Failed' as const,
      verifiedAt: new Date().toISOString(),
      releasedAt: verified ? new Date().toISOString() : g.releasedAt,
      locked: !verified,
      verificationAttempts: g.verificationAttempts + 1,
      notes: verified ? 'LDP-1 checksum matches the ghost' : 'LDP-1 checksum differs from the ghost'
    };
  });
  const transfers = state.transfers.map(t =>
    t.id === job.id
      ? { ...t, status: ok ? 'COMPLETED' as const : 'FAILED' as const, lastError: ok ? undefined : 'LDP-1 ghost verification failed' }
      : t
  );
  return { ...state, files, ghosts, transfers };
}
