const test = require('node:test');
const assert = require('node:assert/strict');
const { sha256Hex } = require('./.compiled/sha256.js');
const {
  addLink,
  addNode,
  approveTransfer,
  createNode,
  createTransfer,
  defaultSchedule,
  emptyState,
  executeTransfer,
  isolateNode,
  runCompliance,
  seedFile,
  tickScheduler,
  verifyAuditChain
} = require('./.compiled/engine.js');
const { applyTemplate } = require('./.compiled/templates.js');
const { nextRunAt, scheduleDue } = require('./.compiled/scheduler.js');
const { queueDepths, requeueDead } = require('./.compiled/queues.js');
const { searchRegistry, catalogRegistry } = require('./.compiled/registry.js');
const { restoreBackup } = require('./.compiled/engine.js');
const { assessmentSummary } = require('./.compiled/assessment.js');
const {
  can,
  login,
  logout,
  releaseQuarantine,
  runRetention,
  syncGovernance
} = require('./.compiled/governance.js');
const {
  acquireNetwork,
  addJournal,
  collectFile,
  collectTransfer,
  exportForensicBag,
  freezeNode,
  openCase,
  provenance,
  sealCase,
  unfreezeNode,
  verifyIntegrity,
  verifySeal
} = require('./.compiled/forensics.js');

test('sha256 matches known digest', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('assessment allows defining an LDP MFT server', () => {
  const summary = assessmentSummary();
  assert.equal(summary.canDefineServer, true);
  assert.ok(summary.present >= 2);
});

test('ghost transfer completes and audit chain stays intact', () => {
  let state = emptyState();
  state = addNode(state, createNode({ id: '1', name: 'A', fourEyes: false }));
  state = addNode(state, createNode({ id: '2', name: 'B' }));
  state = addLink(state, '1', '2');
  state = seedFile(state, '1', 'doc.txt', '/outbox', 'hello-mft', 'Internal');
  const created = createTransfer(state, {
    name: 'p2p',
    fromNode: '1',
    toNodes: ['2'],
    files: ['/outbox/doc.txt'],
    pattern: 'POINT_TO_POINT',
    schedule: defaultSchedule('IMMEDIATE'),
    classification: 'Internal',
    requireGhost: true,
    requireApproval: false,
    createdBy: 'operatore.a',
    legalBasis: 'test'
  });
  state = executeTransfer(created.state, created.job.id);
  const job = state.transfers.find(t => t.id === created.job.id);
  assert.equal(job && job.status, 'COMPLETED');
  assert.ok(state.files.some(f => f.nodeId === '2' && f.name === 'doc.txt'));
  assert.ok(state.ghosts.every(g => g.status === 'Released'));
  assert.equal(verifyAuditChain(state).ok, true);
  assert.ok(state.audit.every(e => e.signature));
  assert.equal(state.files.find(f => f.nodeId === '1' && f.path === '/outbox/doc.txt').locked, false);
  assert.ok((state.registry || []).some(r => r.name === 'doc.txt'));
  assert.ok((state.backups || []).some(b => b.fileName === 'doc.txt' && b.verified));
});

test('four eyes blocks self approval and accepts second operator', () => {
  let state = applyTemplate('bank-correspondent');
  const created = createTransfer(state, {
    name: 'secret report',
    fromNode: '1',
    toNodes: ['7'],
    files: ['/outbox/regulator-report.xml'],
    pattern: 'STORE_AND_FORWARD',
    schedule: defaultSchedule('IMMEDIATE'),
    classification: 'Secret',
    requireGhost: true,
    requireApproval: true,
    createdBy: 'operatore.a',
    legalBasis: 'regulator'
  });
  state = created.state;
  assert.equal(state.transfers[0].status, 'PENDING_APPROVAL');
  state = approveTransfer(state, created.job.id, 'operatore.a');
  assert.equal(state.transfers[0].status, 'PENDING_APPROVAL');
  state = approveTransfer(state, created.job.id, 'operatore.b');
  assert.equal(state.transfers[0].status, 'QUEUED');
  state = executeTransfer(state, created.job.id);
  assert.equal(state.transfers[0].status, 'COMPLETED');
});

test('kill switch quarantines queued jobs', () => {
  let state = applyTemplate('auto-dealer');
  const created = createTransfer(state, {
    name: 'price-list',
    fromNode: '1',
    toNodes: ['4'],
    files: ['/outbox/price-list-2027.csv'],
    pattern: 'BROADCAST_HUB',
    schedule: defaultSchedule('DAILY'),
    classification: 'Internal',
    requireGhost: true,
    requireApproval: false,
    createdBy: 'operatore.a',
    legalBasis: 'dealership'
  });
  state = isolateNode(created.state, '4', 'operatore.a');
  assert.equal(state.nodes.find(n => n.id === '4').status, 'COMPROMISED');
  assert.equal(state.transfers[0].status, 'QUARANTINED');
});

test('scheduler runs immediate queued jobs', () => {
  let state = applyTemplate('custom');
  const created = createTransfer(state, {
    name: 'demo',
    fromNode: '1',
    toNodes: ['2'],
    files: ['/outbox/ldp-document.txt'],
    pattern: 'POINT_TO_POINT',
    schedule: defaultSchedule('IMMEDIATE'),
    classification: 'Internal',
    requireGhost: true,
    requireApproval: false,
    createdBy: 'operatore.a',
    legalBasis: 'demo'
  });
  state = tickScheduler(created.state);
  assert.equal(state.transfers[0].status, 'COMPLETED');
  const report = runCompliance(state);
  assert.equal(report.passed, true);
});

test('daily scheduler waits for the next window', () => {
  let state = applyTemplate('custom');
  const created = createTransfer(state, {
    name: 'daily',
    fromNode: '1',
    toNodes: ['2'],
    files: ['/outbox/ldp-document.txt'],
    pattern: 'POINT_TO_POINT',
    schedule: defaultSchedule('DAILY'),
    classification: 'Internal',
    requireGhost: true,
    requireApproval: false,
    createdBy: 'operatore.a',
    legalBasis: 'demo'
  });
  const now = new Date();
  assert.ok(created.job.nextRunAt);
  assert.equal(scheduleDue(created.job, now), false);
  state = tickScheduler(created.state, now);
  assert.equal(state.transfers[0].status, 'SCHEDULED');
  const next = nextRunAt(defaultSchedule('DAILY'), now);
  assert.ok(next.getTime() > now.getTime());
});

test('cron next run is in the future and pause blocks due jobs', () => {
  const from = new Date('2026-12-23T10:15:00');
  const next = nextRunAt({ ...defaultSchedule('CRON'), cron: '0 8 * * *' }, from);
  assert.equal(next.getHours(), 8);
  assert.equal(next.getMinutes(), 0);
  assert.ok(next.getTime() > from.getTime());
  let state = applyTemplate('custom');
  const created = createTransfer(state, {
    name: 'paused',
    fromNode: '1',
    toNodes: ['2'],
    files: ['/outbox/ldp-document.txt'],
    pattern: 'POINT_TO_POINT',
    schedule: defaultSchedule('IMMEDIATE'),
    classification: 'Internal',
    requireGhost: true,
    requireApproval: false,
    createdBy: 'operatore.a',
    legalBasis: 'demo'
  });
  created.state.transfers[0].paused = true;
  state = tickScheduler(created.state);
  assert.equal(state.transfers[0].status, 'QUEUED');
});

test('failed jobs retry after delay and proprietary queues track in out dead', () => {
  let state = applyTemplate('custom');
  const created = createTransfer(state, {
    name: 'queued',
    fromNode: '1',
    toNodes: ['2'],
    files: ['/outbox/ldp-document.txt'],
    pattern: 'POINT_TO_POINT',
    schedule: { ...defaultSchedule('IMMEDIATE'), retryDelayMin: 1, retryLimit: 2 },
    classification: 'Internal',
    requireGhost: true,
    requireApproval: false,
    createdBy: 'operatore.a',
    legalBasis: 'demo'
  });
  assert.equal(queueDepths(created.state).inbound, 1);
  state = tickScheduler(created.state);
  assert.equal(state.transfers[0].status, 'COMPLETED');
  assert.equal(queueDepths(state).outbound, 1);
  state.transfers[0] = {
    ...state.transfers[0],
    status: 'FAILED',
    retries: 0,
    completedAt: new Date(Date.now() - 120000).toISOString(),
    schedule: { ...state.transfers[0].schedule, retryDelayMin: 1, retryLimit: 2 }
  };
  state = tickScheduler(state, new Date());
  assert.equal(state.transfers[0].retries, 1);
  state.queues.dead.push({
    id: 'dead-1',
    queue: 'DEAD',
    jobId: state.transfers[0].id,
    backend: 'PROPRIETARY',
    status: 'FAILED',
    attempts: 1,
    enqueuedAt: new Date().toISOString(),
    payload: 'fail'
  });
  state = requeueDead(state, 'dead-1');
  assert.equal(state.queues.dead.length, 0);
  assert.ok(state.queues.inbound.some(m => m.id === 'dead-1' && m.status === 'READY'));
});

test('login, RBAC and logout', () => {
  let state = applyTemplate('custom');
  assert.equal(can(state, 'transfer.create'), false);
  assert.throws(() => login(state, 'admin', 'bad'), /credentials/i);
  state = login(state, 'admin', '0000');
  assert.equal(can(state, 'transfer.create'), true);
  assert.equal(can(state, 'node.kill'), true);
  state = logout(state);
  assert.equal(can(state, 'report.export'), false);
  state = login(state, 'auditor', '2222');
  assert.equal(can(state, 'report.export'), true);
  assert.equal(can(state, 'transfer.create'), false);
});

test('DLP blocks unencrypted files at job create', () => {
  let state = applyTemplate('custom');
  state = {
    ...state,
    files: state.files.map(f => f.path === '/outbox/ldp-document.txt' ? { ...f, encrypted: false } : f)
  };
  assert.throws(() => createTransfer(state, {
    name: 'plain',
    fromNode: '1',
    toNodes: ['2'],
    files: ['/outbox/ldp-document.txt'],
    pattern: 'POINT_TO_POINT',
    schedule: defaultSchedule('IMMEDIATE'),
    classification: 'Internal',
    requireGhost: true,
    requireApproval: false,
    createdBy: 'operatore.a',
    legalBasis: 'demo'
  }), /DLP/);
});

test('completed transfer issues receipt and custody', () => {
  let state = applyTemplate('custom');
  const created = createTransfer(state, {
    name: 'demo',
    fromNode: '1',
    toNodes: ['2'],
    files: ['/outbox/ldp-document.txt'],
    pattern: 'POINT_TO_POINT',
    schedule: defaultSchedule('IMMEDIATE'),
    classification: 'Internal',
    requireGhost: true,
    requireApproval: false,
    createdBy: 'operatore.a',
    legalBasis: 'demo'
  });
  state = syncGovernance(executeTransfer(created.state, created.job.id));
  assert.equal(state.transfers[0].status, 'COMPLETED');
  assert.equal(state.receipts.length, 1);
  assert.ok(state.receipts[0].body.includes('SYNAPSE MFT TRANSFER RECEIPT'));
  assert.ok(state.custody.some(c => c.action === 'SENT'));
  assert.ok(state.custody.some(c => c.action === 'RECEIVED'));
});

test('quarantine release requires admin and restored nodes', () => {
  let state = applyTemplate('auto-dealer');
  const created = createTransfer(state, {
    name: 'price-list',
    fromNode: '1',
    toNodes: ['4'],
    files: ['/outbox/price-list-2027.csv'],
    pattern: 'BROADCAST_HUB',
    schedule: defaultSchedule('DAILY'),
    classification: 'Internal',
    requireGhost: true,
    requireApproval: false,
    createdBy: 'operatore.a',
    legalBasis: 'dealership'
  });
  state = syncGovernance(isolateNode(created.state, '4', 'operatore.a'));
  assert.equal(state.transfers[0].status, 'QUARANTINED');
  state = login(state, 'operatore.a', '1111');
  assert.throws(() => releaseQuarantine(state, created.job.id), /quarantine.release/);
  state = login(state, 'admin', '0000');
  assert.throws(() => releaseQuarantine(state, created.job.id), /Restore the nodes/);
});

test('retention requires admin permission', () => {
  let state = login(applyTemplate('custom'), 'auditor', '2222');
  assert.throws(() => runRetention(state), /retention.run/);
  state = login(state, 'admin', '0000');
  state = runRetention(state);
  assert.ok(state.audit.some(e => e.action === 'RETENTION_RUN'));
});

test('forensic case collects evidence, seals and reconstructs provenance', () => {
  let state = applyTemplate('custom');
  const created = createTransfer(state, {
    name: 'demo',
    fromNode: '1',
    toNodes: ['2'],
    files: ['/outbox/ldp-document.txt'],
    pattern: 'POINT_TO_POINT',
    schedule: defaultSchedule('IMMEDIATE'),
    classification: 'Internal',
    requireGhost: true,
    requireApproval: false,
    createdBy: 'operatore.a',
    legalBasis: 'demo'
  });
  state = syncGovernance(executeTransfer(created.state, created.job.id));
  state = login(state, 'forense', '3333');
  state = openCase(state, { title: 'Demo investigation', subject: 'TRANSFER', subjectId: created.job.id });
  const caseId = state.cases[0].id;
  state = collectTransfer(state, caseId, created.job.id);
  assert.ok(state.evidence.length >= 3);
  state = sealCase(state, caseId);
  assert.equal(state.cases[0].status, 'SEALED');
  assert.ok(state.cases[0].bagHash);
  assert.throws(() => collectFile(state, caseId, '1', '/outbox/ldp-document.txt'), /sealed/);
  const bag = exportForensicBag(state, caseId);
  assert.ok(bag.includes('SYNAPSE MFT FORENSIC BAG'));
  const hits = provenance(state, 'ldp-document');
  assert.ok(hits.some(h => h.kind === 'FILE'));
});

test('integrity scan detects tampered payload and opens a case', () => {
  let state = login(applyTemplate('custom'), 'forense', '3333');
  state = {
    ...state,
    files: state.files.map(f => f.path === '/outbox/ldp-document.txt' ? { ...f, payload: 'tampered' } : f)
  };
  state = verifyIntegrity(state);
  assert.ok(state.integrity.some(f => f.status === 'MISMATCH'));
  assert.ok(state.incidents.some(i => i.kind === 'TAMPER'));
  assert.ok(state.cases.some(c => c.subject === 'CHECKSUM'));
});

test('forensic hold blocks retention and operator cannot open cases', () => {
  let state = login(applyTemplate('custom'), 'operatore.a', '1111');
  assert.throws(() => openCase(state, { title: 'no', subject: 'NETWORK', subjectId: 'rete' }), /forensic.open/);
  state = login(state, 'forense', '3333');
  state = freezeNode(state, '1');
  assert.equal(state.nodes.find(n => n.id === '1').forensicHold, true);
  state = login(state, 'admin', '0000');
  const before = state.files.find(f => f.nodeId === '1').path;
  state = {
    ...state,
    files: state.files.map(f => f.nodeId === '1' ? { ...f, modified: '2000-01-01T00:00:00.000Z' } : f),
    nodes: state.nodes.map(n => n.id === '1' ? { ...n, retentionDays: 1 } : n)
  };
  state = runRetention(state);
  assert.equal(state.files.find(f => f.nodeId === '1').path, before);
});

test('forensic freeze write-blocks transfers and tamper scan quarantines files', () => {
  let state = login(applyTemplate('custom'), 'forense', '3333');
  state = freezeNode(state, '1');
  assert.throws(() => createTransfer(state, {
    name: 'blocked',
    fromNode: '1',
    toNodes: ['2'],
    files: ['/outbox/ldp-document.txt'],
    pattern: 'POINT_TO_POINT',
    schedule: defaultSchedule('IMMEDIATE'),
    classification: 'Internal',
    requireGhost: true,
    requireApproval: false,
    createdBy: 'forense',
    legalBasis: 'demo'
  }), /forensic freeze/);
  state = unfreezeNode(state, '1');
  assert.equal(state.nodes.find(n => n.id === '1').forensicHold, false);
  state = {
    ...state,
    files: state.files.map(f => f.path === '/outbox/ldp-document.txt' ? { ...f, payload: 'tampered' } : f)
  };
  state = verifyIntegrity(state);
  assert.equal(state.files.find(f => f.path === '/outbox/ldp-document.txt').quarantined, true);
});

test('forensic journal, network acquisition and seal verification', () => {
  let state = login(applyTemplate('custom'), 'forense', '3333');
  state = openCase(state, { title: 'Acquisition', subject: 'NETWORK', subjectId: state.networkName });
  const caseId = state.cases[0].id;
  state = addJournal(state, caseId, 'Case file taken in charge');
  state = acquireNetwork(state, caseId);
  assert.ok(state.evidence.some(e => e.kind === 'JOURNAL' && e.exhibit === 'E-001'));
  assert.ok(state.evidence.some(e => e.kind === 'NETWORK_IMAGE'));
  state = sealCase(state, caseId);
  const ok = verifySeal(state, caseId);
  assert.equal(ok.ok, true);
  state = {
    ...state,
    evidence: state.evidence.map((e, i) => i === 0 ? { ...e, payload: 'tampered' } : e)
  };
  const broken = verifySeal(state, caseId);
  assert.equal(broken.ok, false);
});

test('registry search, sensitive detection, restore and multi-standard compliance', () => {
  let state = emptyState();
  state = addNode(state, createNode({ id: '1', name: 'A', fourEyes: false, role: 'BANK_CORE', retentionDays: 3650 }));
  state = addNode(state, createNode({ id: '2', name: 'B' }));
  state = addLink(state, '1', '2');
  state = seedFile(state, '1', 'iban.txt', '/outbox', 'transfer IT60X0542811101000000123456 paziente', 'Confidential');
  state = catalogRegistry(state);
  const hits = searchRegistry(state, 'iban');
  assert.ok(hits.some(r => r.name === 'iban.txt' && r.sensitive && r.sensitiveKinds.includes('IBAN')));
  const created = createTransfer(state, {
    name: 'critical',
    fromNode: '1',
    toNodes: ['2'],
    files: ['/outbox/iban.txt'],
    pattern: 'POINT_TO_POINT',
    schedule: defaultSchedule('IMMEDIATE'),
    classification: 'Confidential',
    requireGhost: true,
    requireApproval: false,
    createdBy: 'operatore.a',
    legalBasis: 'contract'
  });
  state = executeTransfer(created.state, created.job.id);
  const backup = (state.backups || []).find(b => b.fileName === 'iban.txt');
  assert.ok(backup);
  state = restoreBackup(state, backup.id);
  assert.ok(state.files.some(f => f.name === 'iban.txt' && f.path.includes('restored-')));
  const report = runCompliance(state);
  for (const fw of ['SOX', 'GDPR', 'PCI-DSS', 'HIPAA', 'BASEL-III', 'MIFID-II']) {
    assert.ok(report.findings.some(f => f.framework === fw), `missing finding ${fw}`);
  }
  assert.ok(report.findings.some(f => f.framework === 'HIPAA'));
  assert.ok(report.findings.some(f => f.framework === 'BASEL-III'));
  assert.ok(report.findings.some(f => f.framework === 'SOX'));
});
