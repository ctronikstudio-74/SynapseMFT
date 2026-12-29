import { appendAudit, nextId, verifyAuditChain } from './engine';
import { can, ensureCommercialState, openIncident } from './governance';
import { sha256Hex } from './sha256';
import type {
  EvidenceItem,
  EvidenceKind,
  ForensicCase,
  ForensicSubject,
  IntegrityFinding,
  ProvenanceHit,
  SealVerification,
  SuiteState,
  TimelineRow
} from './types';

function requireCase(state: SuiteState, caseId: string): ForensicCase {
  const found = state.cases.find(c => c.id === caseId);
  if (!found) throw new Error('Forensic case does not exist');
  return found;
}

function assertOpen(item: ForensicCase) {
  if (item.status !== 'OPEN') throw new Error('The case is sealed or closed: evidence is immutable');
}

function addEvidence(
  state: SuiteState,
  caseId: string,
  kind: EvidenceKind,
  label: string,
  sourceRef: string,
  content: string
): SuiteState {
  const prev = [...state.evidence].reverse().find(e => e.caseId === caseId);
  const prevHash = prev?.hash || '0';
  const collectedAt = new Date().toISOString();
  const sha256 = sha256Hex(content);
  const exhibit = `E-${String(state.evidence.filter(e => e.caseId === caseId).length + 1).padStart(3, '0')}`;
  const hash = sha256Hex(`${collectedAt}|${kind}|${label}|${sha256}|${prevHash}|${state.operator}`);
  const item: EvidenceItem = {
    id: nextId('evd'),
    caseId,
    collectedAt,
    collector: state.operator,
    kind,
    exhibit,
    label,
    sha256,
    size: content.length,
    sourceRef,
    payload: content,
    prevHash,
    hash,
    sealed: false
  };
  return { ...state, evidence: [...state.evidence, item] };
}

export function openCase(
  state: SuiteState,
  input: { title: string; subject: ForensicSubject; subjectId: string; notes?: string; legalBasis?: string }
): SuiteState {
  const next = ensureCommercialState(state);
  if (!can(next, 'forensic.open')) throw new Error('Permission forensic.open denied');
  const item: ForensicCase = {
    id: nextId('case'),
    title: input.title,
    openedAt: new Date().toISOString(),
    openedBy: next.operator,
    status: 'OPEN',
    subject: input.subject,
    subjectId: input.subjectId,
    notes: input.notes || '',
    legalBasis: input.legalBasis || 'Internal investigation / authority request'
  };
  return appendAudit({ ...next, cases: [...next.cases, item] }, next.operator, 'FORENSIC_CASE_OPEN', item.id, item.subject, 'FORENSIC');
}

export function collectFile(state: SuiteState, caseId: string, nodeId: string, path: string): SuiteState {
  let next = ensureCommercialState(state);
  if (!can(next, 'forensic.collect')) throw new Error('Permission forensic.collect denied');
  const item = requireCase(next, caseId);
  assertOpen(item);
  const file = next.files.find(f => f.nodeId === nodeId && f.path === path);
  if (!file) throw new Error('File not found on the node');
  const content = file.payload || '';
  const actual = sha256Hex(content);
  next = addEvidence(next, caseId, 'FILE_SNAPSHOT', `${file.name} @ ${nodeId}`, `${nodeId}:${path}`, JSON.stringify({
    nodeId, path, recordedChecksum: file.checksum, recomputed: actual, match: actual === file.checksum, payload: content
  }));
  return appendAudit(next, next.operator, 'FORENSIC_COLLECT', caseId, file.name, 'FORENSIC');
}

export function collectTransfer(state: SuiteState, caseId: string, transferId: string): SuiteState {
  let next = ensureCommercialState(state);
  if (!can(next, 'forensic.collect')) throw new Error('Permission forensic.collect denied');
  const item = requireCase(next, caseId);
  assertOpen(item);
  const job = next.transfers.find(t => t.id === transferId);
  if (!job) throw new Error('Transfer does not exist');
  for (const path of job.files) {
    const source = next.files.find(f => f.nodeId === job.fromNode && f.path === path);
    if (source) next = collectFile({ ...next, sessionOperator: next.sessionOperator }, caseId, source.nodeId, source.path);
    for (const dest of job.toNodes) {
      const name = path.split('/').pop();
      const copy = next.files.find(f => f.nodeId === dest && f.name === name);
      if (copy) next = collectFile(next, caseId, copy.nodeId, copy.path);
    }
  }
  for (const ghost of next.ghosts.filter(g => g.transferId === transferId)) {
    next = addEvidence(next, caseId, 'GHOST', ghost.ghostPath, ghost.id, JSON.stringify(ghost));
  }
  const receipt = next.receipts.find(r => r.transferId === transferId);
  if (receipt) next = addEvidence(next, caseId, 'RECEIPT', receipt.id, receipt.id, receipt.body);
  const custody = next.custody.filter(c => c.transferId === transferId);
  next = addEvidence(next, caseId, 'CUSTODY', `custody ${transferId}`, transferId, JSON.stringify(custody));
  const audit = next.audit.filter(e => e.target === transferId || e.target.includes(transferId));
  next = addEvidence(next, caseId, 'AUDIT_SLICE', `audit ${transferId}`, transferId, JSON.stringify(audit));
  return appendAudit(next, next.operator, 'FORENSIC_COLLECT_TRANSFER', caseId, transferId, 'FORENSIC');
}

export function verifyIntegrity(state: SuiteState): SuiteState {
  let next = ensureCommercialState(state);
  if (!can(next, 'forensic.collect') && !can(next, 'forensic.export')) throw new Error('Forensic permission denied');
  const at = new Date().toISOString();
  const findings: IntegrityFinding[] = [];
  const push = (target: string, expected: string, actual: string, status: IntegrityFinding['status'], message: string) => {
    findings.push({ id: nextId('int'), at, target, expected, actual, status, message });
  };
  for (const file of next.files.filter(f => f.type === 'file')) {
    if (file.payload == null) {
      push(file.id, file.checksum, '', 'MISSING', `Payload missing for ${file.path} on node ${file.nodeId}`);
      continue;
    }
    const actual = sha256Hex(file.payload);
    push(file.id, file.checksum, actual, actual === file.checksum ? 'MATCH' : 'MISMATCH',
      actual === file.checksum ? `Integrity OK ${file.name}` : `Tampering detected on ${file.name} node ${file.nodeId}`);
  }
  for (const ghost of next.ghosts) {
    const source = next.files.find(f => f.nodeId === ghost.nodeId && f.path === ghost.originalPath);
    if (!source) {
      push(ghost.id, ghost.checksum, '', 'MISSING', `Ghost source missing ${ghost.originalPath}`);
      continue;
    }
    push(ghost.id, source.checksum, ghost.checksum, source.checksum === ghost.checksum ? 'MATCH' : 'MISMATCH',
      source.checksum === ghost.checksum ? `Ghost aligned ${ghost.originalPath}` : `Ghost diverged ${ghost.originalPath}`);
  }
  for (const job of next.transfers.filter(t => t.status === 'COMPLETED')) {
    for (const path of job.files) {
      const source = next.files.find(f => f.nodeId === job.fromNode && f.path === path);
      const name = path.split('/').pop();
      for (const dest of job.toNodes) {
        const copy = next.files.find(f => f.nodeId === dest && f.name === name);
        if (!source || !copy) {
          push(job.id, source?.checksum || '', copy?.checksum || '', 'MISSING', `Copy missing ${name} on ${dest}`);
          continue;
        }
        push(`${job.id}:${dest}`, source.checksum, copy.checksum, source.checksum === copy.checksum ? 'MATCH' : 'MISMATCH',
          source.checksum === copy.checksum ? `Copy intact ${name} on ${dest}` : `Copy altered ${name} on ${dest}`);
      }
    }
  }
  const chain = verifyAuditChain(next);
  if (!chain.ok) {
    push('audit', 'intact chain', chain.brokenAt || 'broken', 'MISMATCH', 'Audit chain broken');
    next = openIncident(next, 'AUDIT_BREAK', 'audit', 'Audit chain broken');
  }
  const quarantineIds = new Set<string>();
  for (const file of next.files.filter(f => f.type === 'file')) {
    if (file.payload == null) continue;
    if (sha256Hex(file.payload) !== file.checksum) quarantineIds.add(file.id);
  }
  for (const job of next.transfers.filter(t => t.status === 'COMPLETED')) {
    for (const path of job.files) {
      const source = next.files.find(f => f.nodeId === job.fromNode && f.path === path);
      const name = path.split('/').pop();
      for (const dest of job.toNodes) {
        const copy = next.files.find(f => f.nodeId === dest && f.name === name);
        if (source && copy && source.checksum !== copy.checksum) quarantineIds.add(copy.id);
      }
    }
  }
  next = {
    ...next,
    integrity: findings,
    files: next.files.map(f => quarantineIds.has(f.id) ? { ...f, quarantined: true, forensicHold: true, legalHold: true } : f)
  };
  for (const finding of findings.filter(f => f.status === 'MISMATCH')) {
    next = openIncident(next, 'TAMPER', finding.target, finding.message);
    if (can(next, 'forensic.open') && !next.cases.some(c => c.subjectId === finding.target && c.status === 'OPEN')) {
      next = openCase(next, {
        title: `Tampering ${finding.target}`,
        subject: 'CHECKSUM',
        subjectId: finding.target,
        notes: finding.message,
        legalBasis: 'Integrity of digital evidence'
      });
    }
  }
  return appendAudit(next, next.operator, 'FORENSIC_INTEGRITY', next.networkName, `${findings.filter(f => f.status !== 'MATCH').length}`, 'FORENSIC');
}

export function provenance(state: SuiteState, query: string): ProvenanceHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: ProvenanceHit[] = [];
  const match = (value: string) => value.toLowerCase().includes(q);
  for (const file of state.files) {
    if (match(file.checksum) || match(file.name) || match(file.path)) {
      hits.push({ kind: 'FILE', ref: file.id, nodeId: file.nodeId, checksum: file.checksum, at: file.modified, label: `${file.path} @ ${file.nodeId}` });
    }
  }
  for (const ghost of state.ghosts) {
    if (match(ghost.checksum) || match(ghost.originalPath) || match(ghost.ghostPath)) {
      hits.push({ kind: 'GHOST', ref: ghost.id, nodeId: ghost.nodeId, checksum: ghost.checksum, at: ghost.createdAt, label: ghost.ghostPath });
    }
  }
  for (const ev of state.custody) {
    if (match(ev.checksum) || match(ev.fileName)) {
      hits.push({ kind: 'CUSTODY', ref: ev.id, nodeId: ev.nodeId, checksum: ev.checksum, at: ev.at, label: `${ev.action} ${ev.fileName}` });
    }
  }
  for (const receipt of state.receipts) {
    if (receipt.files.some(f => match(f.checksum) || match(f.path)) || match(receipt.transferId)) {
      hits.push({ kind: 'RECEIPT', ref: receipt.id, nodeId: receipt.fromNode, checksum: receipt.files[0]?.checksum || '', at: receipt.issuedAt, label: receipt.transferId });
    }
  }
  return hits;
}

export function timeline(state: SuiteState, filter?: { caseId?: string; transferId?: string; checksum?: string }): TimelineRow[] {
  const rows: TimelineRow[] = [];
  const checksum = filter?.checksum?.toLowerCase();
  const transferId = filter?.transferId;
  for (const ev of state.audit) {
    if (transferId && ev.target !== transferId && !ev.target.includes(transferId)) continue;
    rows.push({ at: ev.at, source: 'AUDIT', actor: ev.actor, action: ev.action, target: ev.target, detail: ev.status });
  }
  for (const ev of state.custody) {
    if (transferId && ev.transferId !== transferId) continue;
    if (checksum && !ev.checksum.toLowerCase().includes(checksum)) continue;
    rows.push({ at: ev.at, source: 'CUSTODY', actor: ev.actor, action: ev.action, target: ev.fileName, detail: ev.nodeId });
  }
  for (const receipt of state.receipts) {
    if (transferId && receipt.transferId !== transferId) continue;
    rows.push({ at: receipt.issuedAt, source: 'RECEIPT', actor: receipt.createdBy, action: 'RECEIPT_ISSUE', target: receipt.transferId, detail: receipt.id });
  }
  for (const incident of state.incidents) {
    if (transferId && incident.target !== transferId) continue;
    rows.push({ at: incident.at, source: 'INCIDENT', actor: 'system', action: incident.kind, target: incident.target, detail: incident.summary });
  }
  if (filter?.caseId) {
    for (const ev of state.evidence.filter(e => e.caseId === filter.caseId)) {
      rows.push({ at: ev.collectedAt, source: 'EVIDENCE', actor: ev.collector, action: ev.kind, target: ev.label, detail: ev.sha256.slice(0, 16) });
    }
  }
  return rows.sort((a, b) => a.at.localeCompare(b.at));
}

export function freezeNode(state: SuiteState, nodeId: string): SuiteState {
  let next = ensureCommercialState(state);
  if (!can(next, 'forensic.collect')) throw new Error('Permission forensic.collect denied');
  next = {
    ...next,
    nodes: next.nodes.map(n => n.id === nodeId ? { ...n, forensicHold: true, legalHold: true } : n),
    files: next.files.map(f => f.nodeId === nodeId ? { ...f, forensicHold: true, legalHold: true } : f)
  };
  return appendAudit(next, next.operator, 'FORENSIC_HOLD', nodeId, 'FROZEN', 'FORENSIC');
}

export function unfreezeNode(state: SuiteState, nodeId: string): SuiteState {
  let next = ensureCommercialState(state);
  if (!can(next, 'forensic.seal')) throw new Error('Permission forensic.seal denied');
  next = {
    ...next,
    nodes: next.nodes.map(n => n.id === nodeId ? { ...n, forensicHold: false } : n),
    files: next.files.map(f => f.nodeId === nodeId && !f.quarantined ? { ...f, forensicHold: false } : f)
  };
  return appendAudit(next, next.operator, 'FORENSIC_UNFREEZE', nodeId, 'WRITE_BLOCKER_OFF', 'FORENSIC');
}

export function addJournal(state: SuiteState, caseId: string, text: string): SuiteState {
  let next = ensureCommercialState(state);
  if (!can(next, 'forensic.collect')) throw new Error('Permission forensic.collect denied');
  const item = requireCase(next, caseId);
  assertOpen(item);
  const note = text.trim();
  if (!note) throw new Error('The investigative journal requires a note');
  next = addEvidence(next, caseId, 'JOURNAL', `Journal ${item.id}`, caseId, JSON.stringify({
    at: new Date().toISOString(),
    author: next.operator,
    note
  }));
  return appendAudit(next, next.operator, 'FORENSIC_JOURNAL', caseId, note.slice(0, 80), 'FORENSIC');
}

export function acquireNetwork(state: SuiteState, caseId: string): SuiteState {
  let next = ensureCommercialState(state);
  if (!can(next, 'forensic.collect')) throw new Error('Permission forensic.collect denied');
  const item = requireCase(next, caseId);
  assertOpen(item);
  next = addEvidence(next, caseId, 'NETWORK_IMAGE', `Network image ${next.networkName}`, next.useCaseId, JSON.stringify({
    networkName: next.networkName,
    useCaseId: next.useCaseId,
    nodes: next.nodes,
    links: next.links,
    identities: next.identities
  }));
  for (const file of next.files.filter(f => f.type === 'file')) {
    next = collectFile(next, caseId, file.nodeId, file.path);
  }
  next = addEvidence(next, caseId, 'AUDIT_SLICE', 'network audit', next.networkName, JSON.stringify(next.audit));
  next = addEvidence(next, caseId, 'CUSTODY', 'network custody', next.networkName, JSON.stringify(next.custody));
  next = addEvidence(next, caseId, 'INTEGRITY', 'network integrity', next.networkName, JSON.stringify(next.integrity));
  for (const ghost of next.ghosts) {
    next = addEvidence(next, caseId, 'GHOST', ghost.ghostPath, ghost.id, JSON.stringify(ghost));
  }
  for (const receipt of next.receipts) {
    next = addEvidence(next, caseId, 'RECEIPT', receipt.id, receipt.id, receipt.body);
  }
  return appendAudit(next, next.operator, 'FORENSIC_ACQUIRE', caseId, next.networkName, 'FORENSIC');
}

export function verifySeal(state: SuiteState, caseId: string): SealVerification {
  const next = ensureCommercialState(state);
  if (!can(next, 'forensic.export') && !can(next, 'forensic.seal')) throw new Error('Forensic permission denied');
  const item = requireCase(next, caseId);
  const items = next.evidence.filter(e => e.caseId === caseId);
  let prevHash = '0';
  for (const ev of items) {
    const payload = ev.payload || '';
    const sha256 = sha256Hex(payload);
    const hash = sha256Hex(`${ev.collectedAt}|${ev.kind}|${ev.label}|${sha256}|${ev.prevHash}|${ev.collector}`);
    if (sha256 !== ev.sha256 || hash !== ev.hash || ev.prevHash !== prevHash) {
      return {
        ok: false,
        caseId,
        expected: ev.hash,
        actual: hash,
        brokenAt: ev.id,
        message: `Evidence chain broken at ${ev.exhibit || ev.id}`
      };
    }
    prevHash = ev.hash;
  }
  if (item.status === 'OPEN') {
    return { ok: true, caseId, expected: '', actual: prevHash, message: 'Evidence chain intact, case still open' };
  }
  const manifest = items.map(e => `${e.id}|${e.kind}|${e.sha256}|${e.hash}`).join('\n');
  const bagHash = sha256Hex(`${caseId}|${manifest}`);
  const ok = bagHash === item.bagHash;
  return {
    ok,
    caseId,
    expected: item.bagHash || '',
    actual: bagHash,
    message: ok ? 'Forensic seal verified' : 'Forensic seal does not match the manifest'
  };
}

export function sealCase(state: SuiteState, caseId: string): SuiteState {
  let next = ensureCommercialState(state);
  if (!can(next, 'forensic.seal')) throw new Error('Permission forensic.seal denied');
  const item = requireCase(next, caseId);
  assertOpen(item);
  const items = next.evidence.filter(e => e.caseId === caseId);
  if (!items.length) throw new Error('Sealing requires at least one piece of evidence');
  const manifest = items.map(e => `${e.id}|${e.kind}|${e.sha256}|${e.hash}`).join('\n');
  const bagHash = sha256Hex(`${caseId}|${manifest}`);
  const sealedAt = new Date().toISOString();
  next = {
    ...next,
    cases: next.cases.map(c => c.id === caseId ? { ...c, status: 'SEALED', sealedAt, sealedBy: next.operator, bagHash } : c),
    evidence: next.evidence.map(e => e.caseId === caseId ? { ...e, sealed: true } : e)
  };
  return appendAudit(next, next.operator, 'FORENSIC_SEAL', caseId, bagHash, 'FORENSIC');
}

export function closeCase(state: SuiteState, caseId: string): SuiteState {
  const next = ensureCommercialState(state);
  if (!can(next, 'forensic.seal')) throw new Error('Permission forensic.seal denied');
  const item = requireCase(next, caseId);
  if (item.status !== 'SEALED') throw new Error('Closing a case requires the forensic seal');
  return appendAudit({
    ...next,
    cases: next.cases.map(c => c.id === caseId ? { ...c, status: 'CLOSED' } : c)
  }, next.operator, 'FORENSIC_CLOSE', caseId, 'CLOSED', 'FORENSIC');
}

export function exportForensicBag(state: SuiteState, caseId: string): string {
  const next = ensureCommercialState(state);
  if (!can(next, 'forensic.export')) throw new Error('Permission forensic.export denied');
  const item = requireCase(next, caseId);
  const items = next.evidence.filter(e => e.caseId === caseId);
  const rows = timeline(next, { caseId, transferId: item.subject === 'TRANSFER' ? item.subjectId : undefined });
  const seal = (can(next, 'forensic.export') || can(next, 'forensic.seal')) ? verifySeal(next, caseId) : null;
  return [
    'SYNAPSE MFT FORENSIC BAG',
    `Case: ${item.id} ${item.title}`,
    `Status: ${item.status}`,
    `Opened: ${item.openedAt} by ${item.openedBy}`,
    `Subject: ${item.subject} ${item.subjectId}`,
    `Basis: ${item.legalBasis}`,
    `Seal: ${item.bagHash || 'NOT SEALED'}`,
    `Seal verification: ${seal ? seal.message : 'not executed'}`,
    next.clock?.status === 'ATTESTED'
      ? `Forensic clock: NTP ${next.clock.source} · ${next.clock.ntpTime} · offset ${next.clock.offsetMs} ms`
      : `Forensic clock: ${next.clock?.message || 'NTP not attested'} · local ${next.clock?.localTime || new Date().toISOString()}`,
    '',
    '== EVIDENCE MANIFEST ==',
    ...items.map(e => `${e.exhibit || '-'}|${e.id}|${e.kind}|${e.sha256}|${e.hash}|${e.collector}|${e.collectedAt}|${e.label}`),
    '',
    '== TIMELINE ==',
    ...rows.map(r => `${r.at}|${r.source}|${r.actor}|${r.action}|${r.target}|${r.detail}`),
    '',
    '== INTEGRITY ==',
    ...next.integrity.map(f => `${f.status}|${f.target}|${f.expected}|${f.actual}|${f.message}`)
  ].join('\n');
}
