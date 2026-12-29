import { backupCriticalTransfer, unprotectPayload } from './backup';
import { catalogRegistry } from './registry';
import { completeJobQueue, enqueueJob, ensureQueues } from './queues';
import { rescheduleAfterRun, retryPlan, scheduleDue, stampSchedule } from './scheduler';
import { sha256Hex } from './sha256';
import type {
  AuditEvent,
  Classification,
  ComplianceFinding,
  ComplianceReport,
  FileGhost,
  MftLink,
  MftNode,
  NodeRole,
  ScheduleSpec,
  SuiteState,
  TransferJob,
  TransferRequest,
  VirtualFile
} from './types';

const CLASS_RANK: Record<Classification, number> = {
  Public: 0,
  Internal: 1,
  Confidential: 2,
  Restricted: 3,
  Secret: 4
};

let seq = 1;
export function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

export function defaultSchedule(kind: ScheduleSpec['kind'] = 'IMMEDIATE'): ScheduleSpec {
  return {
    kind,
    timezone: 'Europe/Rome',
    retryLimit: 3,
    retryDelayMin: 15,
    windowStart: '08:00',
    windowEnd: '18:00'
  };
}

export function createNode(partial: Partial<MftNode> & { id: string; name: string }): MftNode {
  const numeric = parseInt(partial.id, 10);
  return {
    x: 120,
    y: 120,
    status: 'ONLINE',
    ip: '127.0.0.1',
    listenPort: 8888 + (Number.isFinite(numeric) ? numeric : 0),
    description: '',
    role: 'BRANCH',
    organization: '',
    site: '',
    ldpProfile: 'HybridPq1',
    inboxPath: '/inbox',
    outboxPath: '/outbox',
    quarantinePath: '/quarantine',
    archivePath: '/archive',
    bandwidthMbps: 100,
    retentionDays: 3650,
    requireEncryption: true,
    requireGhost: true,
    fourEyes: false,
    killSwitchArmed: true,
    hsmBacked: false,
    postQuantum: true,
    legalHold: false,
    forensicHold: false,
    users: [],
    allowedPeers: [],
    ...partial
  };
}

export function emptyState(): SuiteState {
  return {
    networkName: 'LDP MFT network',
    useCaseId: 'custom',
    operator: 'operatore.a',
    sessionOperator: null,
    slaMinutes: 60,
    nodes: [],
    links: [],
    files: [],
    transfers: [],
    ghosts: [],
    audit: [],
    operators: [],
    alerts: [],
    incidents: [],
    receipts: [],
    custody: [],
    identities: [],
    cases: [],
    evidence: [],
    integrity: [],
    selectedNodeId: null,
    connectFromId: null
  };
}

export function appendAudit(
  state: SuiteState,
  actor: string,
  action: string,
  target: string,
  status: string,
  legalCategory: AuditEvent['legalCategory']
): SuiteState {
  const prevHash = state.audit.length ? state.audit[state.audit.length - 1].hash : '0';
  const at = new Date().toISOString();
  const id = nextId('aud');
  const payload = `${at}|${actor}|${action}|${target}|${status}|${prevHash}|${legalCategory}`;
  const event: AuditEvent = {
    id,
    at,
    actor,
    action,
    target,
    status,
    prevHash,
    hash: sha256Hex(payload),
    signature: sha256Hex(`${sha256Hex(payload)}|${actor}|SYNAPSE-MFT-AUDIT`),
    legalCategory
  };
  return { ...state, audit: [...state.audit, event] };
}

export function verifyAuditChain(state: SuiteState): { ok: boolean; brokenAt?: string } {
  let prev = '0';
  for (const event of state.audit) {
    const payload = `${event.at}|${event.actor}|${event.action}|${event.target}|${event.status}|${event.prevHash}|${event.legalCategory}`;
    if (event.prevHash !== prev || event.hash !== sha256Hex(payload)) {
      return { ok: false, brokenAt: event.id };
    }
    if (event.signature && event.signature !== sha256Hex(`${event.hash}|${event.actor}|SYNAPSE-MFT-AUDIT`)) {
      return { ok: false, brokenAt: event.id };
    }
    prev = event.hash;
  }
  return { ok: true };
}

export function addNode(state: SuiteState, node: MftNode): SuiteState {
  const next = { ...state, nodes: [...state.nodes, node] };
  return appendAudit(next, state.operator, 'NODE_CREATE', node.id, 'OK', 'CONFIG');
}

export function updateNode(state: SuiteState, id: string, patch: Partial<MftNode>): SuiteState {
  const next = {
    ...state,
    nodes: state.nodes.map(n => (n.id === id ? { ...n, ...patch, id: n.id } : n))
  };
  return appendAudit(next, state.operator, 'NODE_UPDATE', id, 'OK', 'CONFIG');
}

export function removeNode(state: SuiteState, id: string): SuiteState {
  const next: SuiteState = {
    ...state,
    nodes: state.nodes.filter(n => n.id !== id),
    links: state.links.filter(l => l.from !== id && l.to !== id),
    files: state.files.filter(f => f.nodeId !== id),
    selectedNodeId: state.selectedNodeId === id ? null : state.selectedNodeId
  };
  return appendAudit(next, state.operator, 'NODE_REMOVE', id, 'OK', 'CONFIG');
}

export function addLink(state: SuiteState, from: string, to: string, extras: Partial<MftLink> = {}): SuiteState {
  if (from === to) return state;
  const exists = state.links.some(
    l => (l.from === from && l.to === to) || (l.bidirectional && l.from === to && l.to === from)
  );
  if (exists) return state;
  const link: MftLink = {
    id: nextId('lnk'),
    from,
    to,
    bidirectional: true,
    requireEncryption: true,
    requireGhost: true,
    maxFileMb: 512,
    allowedExtensions: [],
    classificationMax: 'Secret',
    bandwidthMbps: 50,
    ...extras
  };
  const next = { ...state, links: [...state.links, link], connectFromId: null };
  return appendAudit(next, state.operator, 'LINK_CREATE', `${from}->${to}`, 'OK', 'CONFIG');
}

export function updateLink(state: SuiteState, id: string, patch: Partial<MftLink>): SuiteState {
  const next = { ...state, links: state.links.map(l => (l.id === id ? { ...l, ...patch, id: l.id } : l)) };
  return appendAudit(next, state.operator, 'LINK_UPDATE', id, 'OK', 'CONFIG');
}

export function removeLink(state: SuiteState, id: string): SuiteState {
  const next = { ...state, links: state.links.filter(l => l.id !== id) };
  return appendAudit(next, state.operator, 'LINK_REMOVE', id, 'OK', 'CONFIG');
}

export function seedFile(
  state: SuiteState,
  nodeId: string,
  name: string,
  folder: string,
  content: string,
  classification: Classification = 'Internal'
): SuiteState {
  const path = `${folder.replace(/\/$/, '')}/${name}`;
  const file: VirtualFile = {
    id: nextId('file'),
    nodeId,
    name,
    type: 'file',
    path,
    size: content.length,
    modified: new Date().toISOString(),
    encrypted: true,
    classification,
    checksum: sha256Hex(content),
    legalHold: false,
    forensicHold: false,
    quarantined: false,
    payload: content
  };
  return { ...state, files: [...state.files, file] };
}

function findLink(state: SuiteState, from: string, to: string): MftLink | undefined {
  return state.links.find(
    l => (l.from === from && l.to === to) || (l.bidirectional && l.from === to && l.to === from)
  );
}

function nodeById(state: SuiteState, id: string): MftNode | undefined {
  return state.nodes.find(n => n.id === id);
}

export function canRoute(state: SuiteState, from: string, to: string): boolean {
  if (findLink(state, from, to)) return true;
  const gateways = state.nodes.filter(n => n.role === 'DMZ_GATEWAY' || n.role === 'REGIONAL_HUB' || n.role === 'HEADQUARTERS' || n.role === 'BANK_CORE');
  return gateways.some(g => findLink(state, from, g.id) && findLink(state, g.id, to));
}

export { scheduleDue } from './scheduler';

export function transferBlockedReason(state: SuiteState, fromNode: string, toNodes: string[], files: string[]): string | null {
  const from = nodeById(state, fromNode);
  if (from?.forensicHold) return `Source node ${from.name} in forensic freeze: write-blocker active`;
  for (const destId of toNodes) {
    const dest = nodeById(state, destId);
    if (dest?.forensicHold) return `Destination node ${dest.name} in forensic freeze: write-blocker active`;
  }
  for (const path of files) {
    const file = state.files.find(f => f.nodeId === fromNode && f.path === path);
    if (file?.quarantined) return `File ${file.name} in forensic quarantine`;
  }
  return null;
}

export function createTransfer(state: SuiteState, req: TransferRequest): { state: SuiteState; job: TransferJob } {
  const from = nodeById(state, req.fromNode);
  if (!from) throw new Error('Source node does not exist');
  for (const dest of req.toNodes) {
    if (!nodeById(state, dest)) throw new Error(`Destination node ${dest} does not exist`);
    if (!canRoute(state, req.fromNode, dest)) throw new Error(`No LDP path from ${req.fromNode} to ${dest}`);
  }
  const blocked = transferBlockedReason(state, req.fromNode, req.toNodes, req.files);
  if (blocked) throw new Error(blocked);
  for (const path of req.files) {
    const file = state.files.find(f => f.nodeId === req.fromNode && f.path === path);
    if (!file) throw new Error(`File ${path} missing on the source node`);
    if (file.locked) throw new Error(`File ${file.name} locked by a ghost transfer in progress`);
    if (from.requireEncryption && !file.encrypted) {
      throw new Error(`DLP: ${file.name} is not encrypted on a node that requires encryption`);
    }
    for (const dest of req.toNodes) {
      const link = findLink(state, req.fromNode, dest);
      if (!link) continue;
      if (file.size > link.maxFileMb * 1024 * 1024) {
        throw new Error(`DLP: ${file.name} exceeds ${link.maxFileMb} MB on the link`);
      }
      if (link.allowedExtensions.length) {
        const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
        if (!link.allowedExtensions.map(e => e.replace('.', '').toLowerCase()).includes(ext)) {
          throw new Error(`DLP: extension .${ext} is not allowed on the link`);
        }
      }
      if (link.requireEncryption && !file.encrypted) {
        throw new Error(`DLP: encryption is required on the link`);
      }
    }
  }

  const needsApproval = req.requireApproval || from.fourEyes || req.classification === 'Restricted' || req.classification === 'Secret';
  const job: TransferJob = {
    id: nextId('xfer'),
    name: req.name,
    fromNode: req.fromNode,
    toNodes: req.toNodes,
    files: req.files,
    pattern: req.pattern,
    status: needsApproval ? 'PENDING_APPROVAL' : req.schedule.kind === 'IMMEDIATE' ? 'QUEUED' : 'SCHEDULED',
    schedule: req.schedule,
    classification: req.classification,
    requireGhost: req.requireGhost || from.requireGhost,
    requireApproval: needsApproval,
    approvedBy: [],
    createdBy: req.createdBy,
    createdAt: new Date().toISOString(),
    retries: 0,
    useCaseId: req.useCaseId,
    legalBasis: req.legalBasis,
    paused: false
  };
  const stamped = stampSchedule(job);
  let next = { ...state, transfers: [...state.transfers, stamped] };
  next = enqueueJob(next, stamped);
  next = appendAudit(next, req.createdBy, 'TRANSFER_CREATE', stamped.id, stamped.status, 'TRANSFER');
  return { state: next, job: stamped };
}

export function approveTransfer(state: SuiteState, transferId: string, actor: string): SuiteState {
  const job = state.transfers.find(t => t.id === transferId);
  if (!job || job.status !== 'PENDING_APPROVAL') return state;
  if (actor === job.createdBy) {
    return appendAudit(state, actor, 'TRANSFER_APPROVE', transferId, 'DENIED_SELF', 'APPROVAL');
  }
  if (job.approvedBy.includes(actor)) return state;
  const approvedBy = [...job.approvedBy, actor];
  const fourEyes = job.requireApproval;
  const ready = !fourEyes || approvedBy.length >= 1;
  const status = ready ? (job.schedule.kind === 'IMMEDIATE' ? 'QUEUED' : 'SCHEDULED') : 'PENDING_APPROVAL';
  let next: SuiteState = {
    ...state,
    transfers: state.transfers.map(t => (t.id === transferId ? { ...t, approvedBy, status } : t))
  };
  return appendAudit(next, actor, 'TRANSFER_APPROVE', transferId, status, 'APPROVAL');
}

export function rejectTransfer(state: SuiteState, transferId: string, actor: string, reason: string): SuiteState {
  let next: SuiteState = {
    ...state,
    transfers: state.transfers.map(t =>
      t.id === transferId ? { ...t, status: 'REJECTED', lastError: reason } : t
    )
  };
  return appendAudit(next, actor, 'TRANSFER_REJECT', transferId, reason, 'APPROVAL');
}

function createGhosts(state: SuiteState, job: TransferJob): { state: SuiteState; ghosts: FileGhost[] } {
  const created: FileGhost[] = [];
  for (const path of job.files) {
    const file = state.files.find(f => f.nodeId === job.fromNode && f.path === path);
    if (!file) continue;
    const ghost: FileGhost = {
      id: nextId('gst'),
      transferId: job.id,
      nodeId: job.fromNode,
      originalPath: file.path,
      ghostPath: `/ghost/${job.id}/${file.name}`,
      checksum: file.checksum,
      fileSize: file.size,
      status: 'Locked',
      createdAt: new Date().toISOString(),
      verificationAttempts: 0,
      locked: true
    };
    created.push(ghost);
  }
  let next = {
    ...state,
    ghosts: [...state.ghosts, ...created],
    files: state.files.map(f =>
      f.nodeId === job.fromNode && job.files.includes(f.path) ? { ...f, locked: true } : f
    )
  };
  next = appendAudit(next, state.operator, 'GHOST_CREATE', job.id, `${created.length}`, 'GHOST');
  next = appendAudit(next, state.operator, 'FILE_LOCK', job.id, job.files.join(','), 'GHOST');
  return { state: next, ghosts: created };
}

function unlockSourceFiles(state: SuiteState, job: TransferJob): SuiteState {
  return {
    ...state,
    files: state.files.map(f =>
      f.nodeId === job.fromNode && job.files.includes(f.path) ? { ...f, locked: false } : f
    )
  };
}

export function lockJobFiles(state: SuiteState, job: TransferJob): SuiteState {
  return {
    ...state,
    files: state.files.map(f =>
      f.nodeId === job.fromNode && job.files.includes(f.path) ? { ...f, locked: true } : f
    )
  };
}

export function unlockJobFiles(state: SuiteState, job: TransferJob): SuiteState {
  return unlockSourceFiles(state, job);
}

function deliverFiles(state: SuiteState, job: TransferJob): SuiteState {
  const copies: VirtualFile[] = [];
  for (const destId of job.toNodes) {
    const dest = nodeById(state, destId);
    if (!dest) continue;
    for (const path of job.files) {
      const file = state.files.find(f => f.nodeId === job.fromNode && f.path === path);
      if (!file) continue;
      const destPath = `${dest.inboxPath.replace(/\/$/, '')}/${file.name}`;
      copies.push({
        ...file,
        id: nextId('file'),
        nodeId: destId,
        path: destPath,
        modified: new Date().toISOString(),
        payload: file.payload,
        quarantined: false,
        forensicHold: false
      });
    }
  }
  return { ...state, files: [...state.files, ...copies] };
}

function verifyGhosts(state: SuiteState, job: TransferJob): { state: SuiteState; ok: boolean } {
  let ok = true;
  const ghosts = state.ghosts.map(g => {
    if (g.transferId !== job.id) return g;
    const destOk = job.toNodes.every(destId => {
      const delivered = state.files.find(f => f.nodeId === destId && f.name === g.originalPath.split('/').pop());
      return delivered && delivered.checksum === g.checksum;
    });
    const attempts = g.verificationAttempts + 1;
    if (!destOk) ok = false;
    return {
      ...g,
      verificationAttempts: attempts,
      status: destOk ? 'Verified' : 'Failed',
      verifiedAt: destOk ? new Date().toISOString() : g.verifiedAt,
      locked: !destOk,
      notes: destOk ? 'Ghost checksum matches the delivered file' : 'Destination checksum differs from the ghost'
    } as FileGhost;
  });
  let next = { ...state, ghosts };
  next = appendAudit(next, state.operator, 'GHOST_VERIFY', job.id, ok ? 'OK' : 'FAIL', 'GHOST');
  return { state: next, ok };
}

export function executeTransfer(state: SuiteState, transferId: string): SuiteState {
  const job = state.transfers.find(t => t.id === transferId);
  if (!job) return state;
  if (job.status !== 'QUEUED' && job.status !== 'SCHEDULED') return state;

  const blocked = transferBlockedReason(state, job.fromNode, job.toNodes, job.files);
  if (blocked) {
    let next: SuiteState = {
      ...state,
      transfers: state.transfers.map(t =>
        t.id === transferId ? { ...t, status: 'FAILED', lastError: blocked } : t
      )
    };
    return appendAudit(next, state.operator, 'TRANSFER_FAIL', transferId, 'FORENSIC_HOLD', 'FORENSIC');
  }

  const from = nodeById(state, job.fromNode);
  if (!from || from.status === 'COMPROMISED' || from.status === 'OFFLINE' || from.status === 'QUARANTINE') {
    let next: SuiteState = {
      ...state,
      transfers: state.transfers.map(t =>
        t.id === transferId ? { ...t, status: 'FAILED', lastError: 'Source node not operational' } : t
      )
    };
    return appendAudit(next, state.operator, 'TRANSFER_FAIL', transferId, 'SOURCE_DOWN', 'TRANSFER');
  }

  for (const destId of job.toNodes) {
    const dest = nodeById(state, destId);
    if (!dest || dest.status === 'COMPROMISED' || dest.status === 'QUARANTINE') {
      let next: SuiteState = {
        ...state,
        transfers: state.transfers.map(t =>
          t.id === transferId ? { ...t, status: 'FAILED', lastError: `Destination ${destId} isolated` } : t
        )
      };
      return appendAudit(next, state.operator, 'TRANSFER_FAIL', transferId, 'DEST_ISOLATED', 'TRANSFER');
    }
    if (dest.status === 'OFFLINE' && job.pattern === 'STORE_AND_FORWARD') {
      let next: SuiteState = {
        ...state,
        transfers: state.transfers.map(t => (t.id === transferId ? { ...t, status: 'HELD', lastError: 'Store-and-forward: destination offline' } : t))
      };
      return appendAudit(next, state.operator, 'TRANSFER_HOLD', transferId, 'DEST_OFFLINE', 'TRANSFER');
    }
    const link = findLink(state, job.fromNode, destId);
    if (link) {
      if (CLASS_RANK[job.classification] > CLASS_RANK[link.classificationMax]) {
        let next: SuiteState = {
          ...state,
          transfers: state.transfers.map(t =>
            t.id === transferId ? { ...t, status: 'FAILED', lastError: 'Classification exceeds the link maximum' } : t
          )
        };
        return appendAudit(next, state.operator, 'TRANSFER_FAIL', transferId, 'CLASSIFICATION', 'SECURITY');
      }
      for (const path of job.files) {
        const file = state.files.find(f => f.nodeId === job.fromNode && f.path === path);
        if (file && file.size > link.maxFileMb * 1024 * 1024) {
          let next: SuiteState = {
            ...state,
            transfers: state.transfers.map(t =>
              t.id === transferId ? { ...t, status: 'FAILED', lastError: 'File exceeds the link limit' } : t
            )
          };
          return appendAudit(next, state.operator, 'TRANSFER_FAIL', transferId, 'SIZE', 'TRANSFER');
        }
      }
    }
  }

  let next: SuiteState = {
    ...state,
    nodes: state.nodes.map(n =>
      n.id === job.fromNode || job.toNodes.includes(n.id) ? { ...n, status: 'TRANSFERRING' } : n
    ),
    transfers: state.transfers.map(t =>
      t.id === transferId ? { ...t, status: 'IN_PROGRESS', startedAt: new Date().toISOString() } : t
    )
  };
  next = appendAudit(next, state.operator, 'TRANSFER_START', transferId, 'LDP', 'TRANSFER');

  if (job.requireGhost) {
    const ghosted = createGhosts(next, job);
    next = ghosted.state;
    next = {
      ...next,
      ghosts: next.ghosts.map(g => (g.transferId === job.id ? { ...g, status: 'Transferring' } : g))
    };
  }

  next = deliverFiles(next, job);
  next = {
    ...next,
    transfers: next.transfers.map(t => (t.id === transferId ? { ...t, status: 'VERIFYING' } : t))
  };

  if (job.requireGhost) {
    const verified = verifyGhosts(next, job);
    next = verified.state;
    if (!verified.ok) {
      next = {
        ...next,
        transfers: next.transfers.map(t =>
          t.id === transferId ? { ...t, status: 'FAILED', lastError: 'Ghost verification failed', completedAt: new Date().toISOString() } : t
        ),
        nodes: next.nodes.map(n =>
          n.id === job.fromNode || job.toNodes.includes(n.id) ? { ...n, status: 'ONLINE' } : n
        )
      };
      return appendAudit(unlockSourceFiles(next, job), state.operator, 'TRANSFER_FAIL', transferId, 'GHOST', 'GHOST');
    }
    next = {
      ...next,
      ghosts: next.ghosts.map(g =>
        g.transferId === job.id && g.status === 'Verified'
          ? { ...g, status: 'Released', releasedAt: new Date().toISOString(), locked: false }
          : g
      )
    };
  }

  next = {
    ...next,
    transfers: next.transfers.map(t =>
      t.id === transferId ? { ...t, status: 'COMPLETED', completedAt: new Date().toISOString() } : t
    ),
    nodes: next.nodes.map(n =>
      n.id === job.fromNode || job.toNodes.includes(n.id) ? { ...n, status: 'ONLINE' } : n
    )
  };
  const finished = next.transfers.find(t => t.id === transferId)!;
  next = {
    ...next,
    transfers: next.transfers.map(t => (t.id === transferId ? rescheduleAfterRun(finished) : t))
  };
  next = completeJobQueue(next, finished, true);
  next = unlockSourceFiles(next, job);
  next = catalogRegistry(next);
  next = backupCriticalTransfer(next, finished);
  if ((next.backups || []).some(b => b.transferId === finished.id)) {
    next = appendAudit(next, state.operator, 'BACKUP_CREATE', finished.id, 'OK', 'RETENTION');
  }
  return appendAudit(next, state.operator, 'TRANSFER_COMPLETE', transferId, 'OK', 'TRANSFER');
}

export function restoreBackup(state: SuiteState, backupId: string): SuiteState {
  const backup = (state.backups || []).find(b => b.id === backupId);
  if (!backup) throw new Error('Backup missing');
  const payload = unprotectPayload(backup.encryptedPayload, backup.checksum);
  if (sha256Hex(payload) !== backup.checksum) throw new Error('Restore failed: checksum differs from the backup');
  const node = state.nodes.find(n => n.id === backup.nodeId);
  const restored: VirtualFile = {
    id: nextId('file'),
    nodeId: backup.nodeId,
    name: backup.fileName,
    type: 'file',
    path: `${(node?.inboxPath || '/inbox').replace(/\/$/, '')}/restored-${backup.fileName}`,
    size: payload.length,
    modified: new Date().toISOString(),
    encrypted: true,
    classification: 'Internal',
    checksum: backup.checksum,
    legalHold: false,
    forensicHold: false,
    quarantined: false,
    payload
  };
  const next = catalogRegistry({
    ...state,
    files: [...state.files, restored],
    backups: (state.backups || []).map(b => b.id === backupId ? { ...b, verified: true } : b)
  });
  return appendAudit(next, state.operator, 'BACKUP_RESTORE', backup.id, 'OK', 'RETENTION');
}

export function tickScheduler(state: SuiteState, now = new Date()): SuiteState {
  let next = ensureQueues(state);
  next = {
    ...next,
    transfers: next.transfers.map(job => {
      const retry = retryPlan(job, now);
      return retry || (job.nextRunAt ? job : stampSchedule(job, new Date(job.createdAt)));
    })
  };
  for (const job of next.transfers) {
    if (job.status === 'HELD') {
      const destOnline = job.toNodes.every(id => nodeById(next, id)?.status === 'ONLINE');
      if (destOnline) {
        next = {
          ...next,
          transfers: next.transfers.map(t => (t.id === job.id ? { ...t, status: 'QUEUED' } : t))
        };
      }
    }
  }
  const due = next.transfers.filter(j => scheduleDue(j, now));
  for (const job of due) {
    next = executeTransfer(next, job.id);
    const after = next.transfers.find(t => t.id === job.id);
    if (after?.status === 'FAILED') next = completeJobQueue(next, after, false);
  }
  return next;
}

export function pauseJob(state: SuiteState, jobId: string, paused: boolean): SuiteState {
  return {
    ...state,
    transfers: state.transfers.map(t => (t.id === jobId ? { ...t, paused } : t))
  };
}

export function runJobNow(state: SuiteState, jobId: string): SuiteState {
  const next = {
    ...state,
    transfers: state.transfers.map(t =>
      t.id === jobId ? { ...t, paused: false, status: 'QUEUED' as const, nextRunAt: new Date().toISOString() } : t
    )
  };
  return executeTransfer(next, jobId);
}

export function isolateNode(state: SuiteState, nodeId: string, actor: string): SuiteState {
  let next = updateNode(state, nodeId, { status: 'COMPROMISED' });
  next = {
    ...next,
    transfers: next.transfers.map(t =>
      (t.fromNode === nodeId || t.toNodes.includes(nodeId)) && (t.status === 'QUEUED' || t.status === 'SCHEDULED' || t.status === 'IN_PROGRESS' || t.status === 'PENDING_APPROVAL' || t.status === 'HELD')
        ? { ...t, status: 'QUARANTINED', lastError: 'Node isolated by kill switch' }
        : t
    )
  };
  return appendAudit(next, actor, 'KILL_SWITCH', nodeId, 'ISOLATED', 'SECURITY');
}

export function restoreNode(state: SuiteState, nodeId: string, actor: string): SuiteState {
  const next = updateNode(state, nodeId, { status: 'ONLINE' });
  return appendAudit(next, actor, 'NODE_RESTORE', nodeId, 'ONLINE', 'SECURITY');
}

export function applyLegalHold(state: SuiteState, nodeId: string, hold: boolean): SuiteState {
  let next = updateNode(state, nodeId, { legalHold: hold });
  next = {
    ...next,
    files: next.files.map(f => (f.nodeId === nodeId ? { ...f, legalHold: hold } : f))
  };
  return appendAudit(next, state.operator, hold ? 'LEGAL_HOLD_ON' : 'LEGAL_HOLD_OFF', nodeId, 'OK', 'RETENTION');
}

export function runCompliance(state: SuiteState): ComplianceReport {
  const findings: ComplianceFinding[] = [];
  const chain = verifyAuditChain(state);
  if (!chain.ok) {
    findings.push({
      id: nextId('cmp'),
      framework: 'SOX',
      severity: 'fail',
      message: `Audit chain broken at ${chain.brokenAt}`
    });
  } else {
    findings.push({
      id: nextId('cmp'),
      framework: 'SOX',
      severity: 'info',
      message: 'Audit chain intact'
    });
  }

  for (const job of state.transfers.filter(t => t.status === 'COMPLETED')) {
    const logs = state.audit.filter(a => a.target === job.id);
    if (logs.length === 0) {
      findings.push({
        id: nextId('cmp'),
        framework: 'SOX',
        severity: 'fail',
        message: `Transfer ${job.id} without audit`,
        transferId: job.id
      });
    }
    if (job.requireGhost) {
      const ghosts = state.ghosts.filter(g => g.transferId === job.id);
      if (!ghosts.length || ghosts.some(g => g.status !== 'Released' && g.status !== 'Verified')) {
        findings.push({
          id: nextId('cmp'),
          framework: 'BANKING',
          severity: 'fail',
          message: `Transfer ${job.id} without a verified ghost`,
          transferId: job.id
        });
      }
    }
    if ((job.classification === 'Confidential' || job.classification === 'Restricted' || job.classification === 'Secret') && !job.requireGhost) {
      findings.push({
        id: nextId('cmp'),
        framework: 'GDPR',
        severity: 'warn',
        message: `Transfer ${job.id} classified without ghost`,
        transferId: job.id
      });
    }
    if ((job.classification === 'Confidential' || job.classification === 'Restricted' || job.classification === 'Secret') && !job.legalBasis) {
      findings.push({
        id: nextId('cmp'),
        framework: 'GDPR',
        severity: 'fail',
        message: `Transfer ${job.id} without legal basis`,
        transferId: job.id
      });
    } else if (job.classification === 'Confidential' || job.classification === 'Restricted' || job.classification === 'Secret') {
      findings.push({
        id: nextId('cmp'),
        framework: 'GDPR',
        severity: 'info',
        message: `Transfer ${job.id} with legal basis ${job.legalBasis}`,
        transferId: job.id
      });
    }
    if ((job.classification === 'Restricted' || job.classification === 'Secret') && !job.legalBasis) {
      findings.push({
        id: nextId('cmp'),
        framework: 'MIFID-II',
        severity: 'fail',
        message: `Transfer ${job.id} without legal basis`,
        transferId: job.id
      });
    }
    if ((job.classification === 'Restricted' || job.classification === 'Secret') && job.requireApproval && job.approvedBy.length === 0) {
      findings.push({
        id: nextId('cmp'),
        framework: 'MIFID-II',
        severity: 'fail',
        message: `Transfer ${job.id} MiFID without four-eyes`,
        transferId: job.id
      });
    }
    if (job.requireApproval && job.approvedBy.length === 0) {
      findings.push({
        id: nextId('cmp'),
        framework: 'SOX',
        severity: 'fail',
        message: `Transfer ${job.id} completed without approval`,
        transferId: job.id
      });
    }
  }

  for (const node of state.nodes) {
    const classified = state.files.filter(f => f.nodeId === node.id && (f.classification === 'Confidential' || f.classification === 'Restricted' || f.classification === 'Secret'));
    if (classified.some(f => !f.encrypted)) {
      findings.push({
        id: nextId('cmp'),
        framework: 'HIPAA',
        severity: 'fail',
        message: `${node.name} has classified files that are not encrypted`,
        nodeId: node.id
      });
      findings.push({
        id: nextId('cmp'),
        framework: 'GDPR',
        severity: 'fail',
        message: `${node.name} has classified data that is not encrypted`,
        nodeId: node.id
      });
    } else {
      findings.push({
        id: nextId('cmp'),
        framework: 'HIPAA',
        severity: 'info',
        message: `${node.name}: classified files encrypted`,
        nodeId: node.id
      });
      findings.push({
        id: nextId('cmp'),
        framework: 'GDPR',
        severity: 'info',
        message: `${node.name}: classified data encrypted`,
        nodeId: node.id
      });
    }
    if (node.role === 'BANK_CORE' || node.role === 'BANK_CORRESPONDENT' || node.role === 'HEADQUARTERS') {
      findings.push({
        id: nextId('cmp'),
        framework: 'BASEL-III',
        severity: node.retentionDays >= 3650 && chain.ok ? 'info' : 'warn',
        message: node.retentionDays >= 3650 && chain.ok
          ? `${node.name} has retention and audit suitable for prudential retention`
          : `${node.name} is below the Basel III retention or audit threshold`,
        nodeId: node.id
      });
    }
    if (node.requireEncryption && node.ldpProfile !== 'HybridPq1' && node.ldpProfile !== 'Classic') {
      findings.push({
        id: nextId('cmp'),
        framework: 'PCI-DSS',
        severity: 'fail',
        message: `${node.name} without an LDP profile`,
        nodeId: node.id
      });
    }
    if (node.role === 'BANK_CORE' || node.role === 'BANK_CORRESPONDENT') {
      if (!node.postQuantum || node.ldpProfile !== 'HybridPq1') {
        findings.push({
          id: nextId('cmp'),
          framework: 'BANKING',
          severity: 'warn',
          message: `Banking node ${node.name} without HybridPq1`,
          nodeId: node.id
        });
      }
      if (node.retentionDays < 3650) {
        findings.push({
          id: nextId('cmp'),
          framework: 'RETENTION',
          severity: 'warn',
          message: `Banking node ${node.name} with retention under 10 years`,
          nodeId: node.id
        });
      }
    }
    const access = state.audit.some(a => a.legalCategory === 'ACCESS' || a.action.startsWith('NODE_') || a.action.startsWith('TRANSFER_'));
    if (!access && state.audit.length === 0) {
      findings.push({
        id: nextId('cmp'),
        framework: 'PCI-DSS',
        severity: 'warn',
        message: 'No ACCESS/TRANSFER event in audit',
        nodeId: node.id
      });
    }
  }

  for (const framework of ['SOX', 'GDPR', 'PCI-DSS', 'HIPAA', 'BASEL-III', 'MIFID-II'] as const) {
    if (!findings.some(f => f.framework === framework)) {
      findings.push({
        id: nextId('cmp'),
        framework,
        severity: 'info',
        message: `${framework} checks executed`
      });
    }
  }

  const passed = findings.every(f => f.severity !== 'fail');
  return { generatedAt: new Date().toISOString(), passed, findings };
}

export function exportLegalLog(state: SuiteState): string {
  return state.audit
    .map(e => `${e.at}|${e.actor}|${e.action}|${e.target}|${e.status}|${e.prevHash}|${e.hash}|${e.signature || ''}|${e.legalCategory}`)
    .join('\n');
}

export function roleLabel(role: NodeRole): string {
  const map: Record<NodeRole, string> = {
    HEADQUARTERS: 'Headquarters',
    REGIONAL_HUB: 'Regional hub',
    BRANCH: 'Branch / subsidiary',
    DEALER: 'Dealer',
    BANK_CORE: 'Bank core',
    BANK_CORRESPONDENT: 'Correspondent bank',
    DMZ_GATEWAY: 'DMZ gateway',
    ARCHIVE: 'Legal archive',
    DR_SITE: 'Disaster recovery site',
    REGULATOR: 'Authority / supervisor',
    PARTNER: 'External partner'
  };
  return map[role];
}

export function dashboardStats(state: SuiteState) {
  return {
    nodes: state.nodes.length,
    online: state.nodes.filter(n => n.status === 'ONLINE').length,
    links: state.links.length,
    transfers: state.transfers.length,
    completed: state.transfers.filter(t => t.status === 'COMPLETED').length,
    pendingApproval: state.transfers.filter(t => t.status === 'PENDING_APPROVAL').length,
    ghostsOpen: state.ghosts.filter(g => g.status !== 'Released').length,
    auditEvents: state.audit.length,
    compromised: state.nodes.filter(n => n.status === 'COMPROMISED').length,
    frozen: state.nodes.filter(n => n.forensicHold).length,
    quarantinedFiles: state.files.filter(f => f.quarantined).length
  };
}
