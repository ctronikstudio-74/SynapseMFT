import { appendAudit, exportLegalLog, nextId, runCompliance, verifyAuditChain } from './engine';
import { ensureQueues } from './queues';
import { catalogRegistry } from './registry';
import { ensureBackups } from './backup';
import { sha256Hex } from './sha256';
import type {
  CustodyEvent,
  Incident,
  NodeIdentity,
  OperatorAccount,
  OperatorRole,
  Permission,
  SuiteAlert,
  SuiteState,
  TransferReceipt
} from './types';

const ROLE_PERMS: Record<OperatorRole, Permission[]> = {
  admin: [
    'transfer.create', 'transfer.execute', 'transfer.approve', 'node.edit', 'node.kill',
    'runtime.manage', 'retention.run', 'backup.restore', 'registry.search', 'quarantine.release', 'report.export', 'identity.manage',
    'forensic.open', 'forensic.collect', 'forensic.seal', 'forensic.export'
  ],
  operator: ['transfer.create', 'transfer.execute', 'runtime.manage', 'report.export', 'registry.search'],
  approver: ['transfer.approve', 'report.export', 'registry.search'],
  auditor: ['report.export', 'forensic.export', 'registry.search'],
  investigator: ['forensic.open', 'forensic.collect', 'forensic.seal', 'forensic.export', 'report.export']
};

const DEMO_SECRETS: Record<string, string> = {
  admin: '0000',
  'operatore.a': '1111',
  'operatore.b': '1111',
  auditor: '2222',
  forense: '3333'
};

function saltFor(id: string): string {
  return sha256Hex(`${id}|synapse-mft-idp-salt`).slice(0, 16);
}

export function hashSecret(id: string, secret: string, salt = saltFor(id)): string {
  return sha256Hex(`${salt}|${secret}|synapse-mft-idp`);
}

function sealOperator(op: OperatorAccount): OperatorAccount {
  const salt = op.secretSalt || saltFor(op.id);
  const secret = op.secretHash ? '' : (op.pin || DEMO_SECRETS[op.id] || '');
  return {
    id: op.id,
    displayName: op.displayName,
    role: op.role,
    secretSalt: salt,
    secretHash: op.secretHash || hashSecret(op.id, secret, salt),
    failedAttempts: op.failedAttempts || 0,
    lockedUntil: op.lockedUntil || null
  };
}

export const DEFAULT_OPERATORS: OperatorAccount[] = [
  sealOperator({ id: 'admin', displayName: 'Administrator', role: 'admin' }),
  sealOperator({ id: 'operatore.a', displayName: 'Operator A', role: 'operator' }),
  sealOperator({ id: 'operatore.b', displayName: 'Approver B', role: 'approver' }),
  sealOperator({ id: 'auditor', displayName: 'Auditor', role: 'auditor' }),
  sealOperator({ id: 'forense', displayName: 'Forensic examiner', role: 'investigator' })
];

const NETWORK_NAMES: Record<string, string> = {
  'Rete MFT LDP': 'LDP MFT network',
  'Rete interbancaria LDP': 'LDP interbank network',
  'Rete dealer OEM': 'OEM dealer network',
  'Rete agenzia e filiali': 'Agency and branch network'
};

function englishClock(clock: SuiteState['clock']): SuiteState['clock'] {
  if (!clock) return clock ?? null;
  if (clock.message === 'Orologio attestato NTP') return { ...clock, message: 'NTP-attested clock' };
  if (clock.message.startsWith('NTP non raggiungibile')) return { ...clock, message: 'NTP unreachable' };
  return clock;
}

export function ensureCommercialState(state: SuiteState): SuiteState {
  const operators = [...(state.operators?.length ? state.operators : DEFAULT_OPERATORS)].map(sealOperator);
  for (const def of DEFAULT_OPERATORS) {
    const existing = operators.find(o => o.id === def.id);
    if (!existing) operators.push(def);
    else existing.displayName = def.displayName;
  }
  const identities = state.identities?.length ? state.identities : seedIdentities(state);
  const custody = state.custody?.length ? state.custody : state.files.filter(f => f.type === 'file').map(file => ({
    id: nextId('cus'),
    at: file.modified,
    fileName: file.name,
    checksum: file.checksum,
    nodeId: file.nodeId,
    actor: 'system',
    action: 'SEEDED' as const
  }));
  return catalogRegistry(ensureBackups(ensureQueues({
    ...state,
    sessionOperator: state.sessionOperator ?? null,
    sessionExpiresAt: state.sessionExpiresAt ?? null,
    networkName: NETWORK_NAMES[state.networkName] || state.networkName,
    clock: englishClock(state.clock ?? null),
    slaMinutes: state.slaMinutes || 60,
    operators,
    alerts: state.alerts || [],
    incidents: state.incidents || [],
    receipts: state.receipts || [],
    custody,
    identities,
    cases: state.cases || [],
    evidence: state.evidence || [],
    integrity: state.integrity || [],
    nodes: state.nodes.map(n => ({ ...n, name: n.name.replace(/^Nodo /, 'Node '), forensicHold: !!n.forensicHold })),
    files: state.files.map(f => ({ ...f, forensicHold: !!f.forensicHold, quarantined: !!f.quarantined, locked: !!f.locked }))
  })));
}

export function currentOperator(state: SuiteState): OperatorAccount | undefined {
  const id = state.sessionOperator || state.operator;
  return state.operators.find(o => o.id === id);
}

export function sessionAlive(state: SuiteState, now = new Date()): boolean {
  if (!state.sessionOperator) return false;
  if (!state.sessionExpiresAt) return true;
  return Date.parse(state.sessionExpiresAt) > now.getTime();
}

export function can(state: SuiteState, permission: Permission): boolean {
  if (!sessionAlive(state)) return false;
  const op = currentOperator(state);
  if (!op) return false;
  return ROLE_PERMS[op.role].includes(permission);
}

export function login(state: SuiteState, operatorId: string, secret: string): SuiteState {
  const next = ensureQueues(ensureCommercialState(state));
  const op = next.operators.find(o => o.id === operatorId);
  if (!op) throw new Error('Invalid credentials');
  if (op.lockedUntil && Date.parse(op.lockedUntil) > Date.now()) {
    throw new Error('IdP account temporarily locked');
  }
  const expected = op.secretHash || hashSecret(op.id, DEMO_SECRETS[op.id] || '', op.secretSalt);
  if (hashSecret(op.id, secret, op.secretSalt) !== expected) {
    const failedAttempts = (op.failedAttempts || 0) + 1;
    const lockedUntil = failedAttempts >= 5 ? new Date(Date.now() + 60_000).toISOString() : null;
    const failed = {
      ...next,
      operators: next.operators.map(item => item.id === op.id ? { ...item, failedAttempts, lockedUntil } : item)
    };
    const err = new Error(lockedUntil ? 'IdP account temporarily locked' : 'Invalid credentials') as Error & { state?: SuiteState };
    err.state = failed;
    throw err;
  }
  const expires = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const logged = {
    ...next,
    operator: op.id,
    sessionOperator: op.id,
    sessionExpiresAt: expires,
    operators: next.operators.map(item => item.id === op.id ? { ...item, failedAttempts: 0, lockedUntil: null } : item)
  };
  return appendAudit(logged, op.id, 'ACCESS_LOGIN', op.id, op.role, 'ACCESS');
}

export function logout(state: SuiteState): SuiteState {
  const actor = state.sessionOperator || state.operator;
  return appendAudit({ ...state, sessionOperator: null, sessionExpiresAt: null }, actor, 'ACCESS_LOGOUT', actor, 'OK', 'ACCESS');
}

function seedIdentities(state: SuiteState): NodeIdentity[] {
  const issued = new Date();
  const expires = new Date(issued.getTime() + 365 * 24 * 3600 * 1000);
  return state.nodes.map(node => ({
    nodeId: node.id,
    fingerprint: sha256Hex(`${node.id}|${node.name}|${node.ldpProfile}|${node.organization}`),
    profile: node.ldpProfile,
    issuedAt: issued.toISOString(),
    expiresAt: expires.toISOString(),
    status: 'VALID'
  }));
}

export function refreshIdentities(state: SuiteState, now = new Date()): SuiteState {
  const known = new Set(state.identities.map(i => i.nodeId));
  const extra = seedIdentities({ ...state, nodes: state.nodes.filter(n => !known.has(n.id)) });
  const identities = [...state.identities, ...extra].map(id => {
    if (id.status === 'REVOKED') return id;
    const exp = new Date(id.expiresAt).getTime();
    const days = (exp - now.getTime()) / (24 * 3600 * 1000);
    const status: NodeIdentity['status'] = days < 0 ? 'EXPIRED' : days < 30 ? 'EXPIRING' : 'VALID';
    return { ...id, status };
  });
  return { ...state, identities };
}

export function revokeIdentity(state: SuiteState, nodeId: string): SuiteState {
  if (!can(state, 'identity.manage')) throw new Error('Permission identity.manage denied');
  const next = {
    ...state,
    identities: state.identities.map(i => (i.nodeId === nodeId ? { ...i, status: 'REVOKED' as const } : i))
  };
  return appendAudit(next, state.operator, 'IDENTITY_REVOKE', nodeId, 'REVOKED', 'SECURITY');
}

function slaMet(job: SuiteState['transfers'][number], slaMinutes: number): boolean {
  if (!job.completedAt) return false;
  const start = new Date(job.startedAt || job.createdAt).getTime();
  const end = new Date(job.completedAt).getTime();
  return end - start <= slaMinutes * 60 * 1000;
}

export function issueReceipt(state: SuiteState, transferId: string): SuiteState {
  const job = state.transfers.find(t => t.id === transferId);
  if (!job || job.status !== 'COMPLETED') return state;
  if (state.receipts.some(r => r.transferId === transferId)) return state;
  const files = job.files.map(path => {
    const file = state.files.find(f => f.nodeId === job.fromNode && f.path === path);
    return { path, checksum: file?.checksum || '', size: file?.size || 0 };
  });
  const ghosts = state.ghosts.filter(g => g.transferId === job.id);
  const ghostReleased = !job.requireGhost || (ghosts.length > 0 && ghosts.every(g => g.status === 'Released'));
  const auditTip = state.audit.length ? state.audit[state.audit.length - 1].hash : '0';
  const met = slaMet(job, state.slaMinutes);
  const receipt: TransferReceipt = {
    id: nextId('rcp'),
    transferId: job.id,
    issuedAt: new Date().toISOString(),
    fromNode: job.fromNode,
    toNodes: job.toNodes,
    files,
    ghostReleased,
    createdBy: job.createdBy,
    approvedBy: job.approvedBy,
    legalBasis: job.legalBasis,
    auditTip,
    slaMet: met,
    body: ''
  };
  receipt.body = [
    'SYNAPSE MFT TRANSFER RECEIPT',
    `Receipt: ${receipt.id}`,
    `Transfer: ${job.id} ${job.name}`,
    `From: ${job.fromNode} To: ${job.toNodes.join(',')}`,
    `File: ${files.map(f => `${f.path} ${f.checksum}`).join(' | ')}`,
    `Ghost released: ${ghostReleased ? 'YES' : 'NO'}`,
    `Created by: ${job.createdBy} Approved by: ${job.approvedBy.join(',') || '-'}`,
    `Legal basis: ${job.legalBasis}`,
    `SLA met: ${met ? 'YES' : 'NO'}`,
    `Audit tip: ${auditTip}`
  ].join('\n');

  const custody: CustodyEvent[] = [];
  for (const file of files) {
    const name = file.path.split('/').pop() || file.path;
    custody.push({
      id: nextId('cus'),
      at: receipt.issuedAt,
      fileName: name,
      checksum: file.checksum,
      nodeId: job.fromNode,
      transferId: job.id,
      actor: state.operator,
      action: 'SENT'
    });
    for (const dest of job.toNodes) {
      custody.push({
        id: nextId('cus'),
        at: receipt.issuedAt,
        fileName: name,
        checksum: file.checksum,
        nodeId: dest,
        transferId: job.id,
        actor: state.operator,
        action: 'RECEIVED'
      });
    }
    if (ghostReleased) {
      custody.push({
        id: nextId('cus'),
        at: receipt.issuedAt,
        fileName: name,
        checksum: file.checksum,
        nodeId: job.fromNode,
        transferId: job.id,
        actor: state.operator,
        action: 'GHOST_RELEASED'
      });
    }
  }

  let next: SuiteState = {
    ...state,
    receipts: [...state.receipts, receipt],
    custody: [...state.custody, ...custody]
  };
  next = appendAudit(next, state.operator, 'RECEIPT_ISSUE', receipt.id, job.id, 'TRANSFER');
  if (!met) next = openIncident(next, 'SLA_BREACH', job.id, `SLA exceeded for ${job.name}`);
  return next;
}

export function openIncident(state: SuiteState, kind: Incident['kind'], target: string, summary: string): SuiteState {
  if (state.incidents.some(i => i.target === target && i.kind === kind && i.status !== 'CLOSED')) return state;
  const incident: Incident = {
    id: nextId('inc'),
    at: new Date().toISOString(),
    kind,
    target,
    status: 'OPEN',
    summary
  };
  return { ...state, incidents: [...state.incidents, incident] };
}

export function acknowledgeIncident(state: SuiteState, incidentId: string): SuiteState {
  return {
    ...state,
    incidents: state.incidents.map(i => (i.id === incidentId ? { ...i, status: 'ACKNOWLEDGED' } : i))
  };
}

export function closeIncident(state: SuiteState, incidentId: string): SuiteState {
  return {
    ...state,
    incidents: state.incidents.map(i => (i.id === incidentId ? { ...i, status: 'CLOSED' } : i))
  };
}

export function collectAlerts(state: SuiteState): SuiteAlert[] {
  const at = new Date().toISOString();
  const alerts: SuiteAlert[] = [];
  const push = (severity: SuiteAlert['severity'], source: string, message: string) => {
    alerts.push({ id: `${source}-${message}`, at, severity, source, message, acknowledged: false });
  };
  for (const job of state.transfers) {
    if (job.status === 'FAILED') push('fail', job.id, `Transfer failed: ${job.name}`);
    if (job.status === 'PENDING_APPROVAL') push('warn', job.id, `Waiting for four-eyes: ${job.name}`);
    if (job.status === 'QUARANTINED') push('fail', job.id, `Job in quarantine: ${job.name}`);
  }
  for (const ghost of state.ghosts.filter(g => g.status === 'Failed')) {
    push('fail', ghost.id, `Ghost failed ${ghost.originalPath}`);
  }
  for (const node of state.nodes.filter(n => n.status === 'COMPROMISED' || n.status === 'QUARANTINE')) {
    push('fail', node.id, `Node isolated: ${node.name}`);
  }
  for (const id of state.identities.filter(i => i.status === 'EXPIRING' || i.status === 'EXPIRED' || i.status === 'REVOKED')) {
    push(id.status === 'EXPIRING' ? 'warn' : 'fail', id.nodeId, `Identity ${id.status.toLowerCase()} node ${id.nodeId}`);
  }
  const compliance = runCompliance(state);
  if (!compliance.passed) push('fail', 'compliance', 'Compliance with failed checks');
  if (!verifyAuditChain(state).ok) push('fail', 'audit', 'Audit chain broken');
  return alerts;
}

export function refreshAlerts(state: SuiteState): SuiteState {
  const previous = new Map(state.alerts.map(a => [a.id, a.acknowledged]));
  const alerts = collectAlerts(state).map(a => ({ ...a, acknowledged: previous.get(a.id) || false }));
  return { ...state, alerts };
}

export function acknowledgeAlert(state: SuiteState, alertId: string): SuiteState {
  return { ...state, alerts: state.alerts.map(a => (a.id === alertId ? { ...a, acknowledged: true } : a)) };
}

export function slaSnapshot(state: SuiteState) {
  const done = state.transfers.filter(t => t.status === 'COMPLETED');
  const failed = state.transfers.filter(t => t.status === 'FAILED').length;
  const breaches = done.filter(t => !slaMet(t, state.slaMinutes)).length;
  const successRate = state.transfers.length ? Math.round((done.length / state.transfers.length) * 100) : 100;
  return {
    successRate,
    completed: done.length,
    failed,
    breaches,
    openIncidents: state.incidents.filter(i => i.status !== 'CLOSED').length,
    openAlerts: state.alerts.filter(a => !a.acknowledged).length,
    receipts: state.receipts.length
  };
}

export function releaseQuarantine(state: SuiteState, transferId: string): SuiteState {
  if (!can(state, 'quarantine.release')) throw new Error('Permission quarantine.release denied');
  const job = state.transfers.find(t => t.id === transferId);
  if (!job || job.status !== 'QUARANTINED') return state;
  const nodesOk = [job.fromNode, ...job.toNodes].every(id => {
    const node = state.nodes.find(n => n.id === id);
    return node && node.status !== 'COMPROMISED' && node.status !== 'QUARANTINE';
  });
  if (!nodesOk) throw new Error('Restore the nodes before releasing quarantine');
  let next: SuiteState = {
    ...state,
    transfers: state.transfers.map(t => (t.id === transferId ? { ...t, status: 'QUEUED', lastError: undefined } : t))
  };
  return appendAudit(next, state.operator, 'QUARANTINE_RELEASE', transferId, 'QUEUED', 'SECURITY');
}

export function runRetention(state: SuiteState, now = new Date()): SuiteState {
  if (!can(state, 'retention.run')) throw new Error('Permission retention.run denied');
  let archived = 0;
  const files = state.files.map(file => {
    const node = state.nodes.find(n => n.id === file.nodeId);
    if (!node || file.legalHold || node.legalHold || file.forensicHold || node.forensicHold || file.quarantined) return file;
    const ageDays = (now.getTime() - new Date(file.modified).getTime()) / (24 * 3600 * 1000);
    if (ageDays < node.retentionDays) return file;
    archived += 1;
    return { ...file, path: `${node.archivePath.replace(/\/$/, '')}/${file.name}` };
  });
  const custody: CustodyEvent[] = files
    .filter((f, i) => f.path !== state.files[i].path)
    .map(f => ({
      id: nextId('cus'),
      at: now.toISOString(),
      fileName: f.name,
      checksum: f.checksum,
      nodeId: f.nodeId,
      actor: state.operator,
      action: 'ARCHIVED' as const
    }));
  let next: SuiteState = { ...state, files, custody: [...state.custody, ...custody] };
  return appendAudit(next, state.operator, 'RETENTION_RUN', state.networkName, `${archived}`, 'RETENTION');
}

export function exportNetworkDefinition(state: SuiteState): string {
  return JSON.stringify({
    product: 'SynapseMFT Governance Suite',
    core: 'LDP open source',
    exportedAt: new Date().toISOString(),
    networkName: state.networkName,
    useCaseId: state.useCaseId,
    slaMinutes: state.slaMinutes,
    nodes: state.nodes,
    links: state.links,
    identities: state.identities
  }, null, 2);
}

export function exportAuditorPack(state: SuiteState): string {
  const compliance = runCompliance(state);
  const chain = verifyAuditChain(state);
  return [
    'SYNAPSE MFT AUDITOR PACK',
    `Network: ${state.networkName}`,
    `Generated: ${new Date().toISOString()}`,
    `Audit chain: ${chain.ok ? 'INTACT' : 'BROKEN'}`,
    `Compliance: ${compliance.passed ? 'PASS' : 'FAIL'}`,
    '',
    '== RECEIPTS ==',
    ...state.receipts.map(r => r.body),
    '',
    '== INCIDENTS ==',
    ...state.incidents.map(i => `${i.at}|${i.kind}|${i.target}|${i.status}|${i.summary}`),
    '',
    '== COMPLIANCE ==',
    ...compliance.findings.map(f => `${f.framework}|${f.severity}|${f.message}`),
    '',
    '== LEGAL LOG ==',
    exportLegalLog(state)
  ].join('\n');
}

export function syncGovernance(state: SuiteState): SuiteState {
  let next = ensureCommercialState(state);
  next = refreshIdentities(next);
  for (const job of next.transfers) {
    if (job.status === 'COMPLETED') next = issueReceipt(next, job.id);
    if (job.status === 'FAILED') next = openIncident(next, job.lastError?.includes('ghost') || job.lastError?.includes('Ghost') ? 'GHOST_FAIL' : 'TRANSFER_FAIL', job.id, job.lastError || job.name);
    if (job.status === 'QUARANTINED') next = openIncident(next, 'KILL_SWITCH', job.id, job.lastError || 'Job in quarantine');
  }
  for (const node of next.nodes.filter(n => n.status === 'COMPROMISED')) {
    next = openIncident(next, 'KILL_SWITCH', node.id, `Kill switch on ${node.name}`);
  }
  return refreshAlerts(next);
}

export function roleLabelOp(role: OperatorRole): string {
  return { admin: 'Administrator', operator: 'Operator', approver: 'Approver', auditor: 'Auditor', investigator: 'Forensic examiner' }[role];
}
