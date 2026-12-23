import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LDP_MFT_ASSESSMENT, assessmentSummary } from '../domain/assessment';
import {
  addLink,
  addNode,
  applyLegalHold,
  approveTransfer,
  createNode,
  createTransfer,
  dashboardStats,
  defaultSchedule,
  executeTransfer,
  exportLegalLog,
  isolateNode,
  lockJobFiles,
  rejectTransfer,
  removeLink,
  removeNode,
  restoreBackup,
  restoreNode,
  unlockJobFiles,
  roleLabel,
  runCompliance,
  pauseJob,
  runJobNow,
  scheduleDue,
  tickScheduler,
  transferBlockedReason,
  updateLink,
  updateNode,
  verifyAuditChain
} from '../domain/engine';
import { USE_CASES, applyTemplate, sampleJobsFor } from '../domain/templates';
import { queueDepths, requeueDead } from '../domain/queues';
import { searchRegistry } from '../domain/registry';
import {
  acknowledgeAlert,
  acknowledgeIncident,
  can,
  closeIncident,
  ensureCommercialState,
  exportAuditorPack,
  exportNetworkDefinition,
  login,
  logout,
  sessionAlive,
  releaseQuarantine,
  revokeIdentity,
  roleLabelOp,
  runRetention,
  slaSnapshot,
  syncGovernance
} from '../domain/governance';
import {
  acquireNetwork,
  addJournal,
  closeCase,
  collectFile,
  collectTransfer,
  exportForensicBag,
  freezeNode,
  openCase,
  provenance,
  sealCase,
  timeline,
  unfreezeNode,
  verifyIntegrity,
  verifySeal
} from '../domain/forensics';
import type { ForensicSubject } from '../domain/types';
import {
  attestClock,
  executeLiveTransfer,
  materializeFiles,
  probeRuntime,
  reconcileLiveChecksums,
  startNodeRuntime,
  stopNodeRuntime
} from '../runtime/live-client';
import { clearSecureState, loadSecureState, saveSecureState } from '../runtime/secure-store';
import { Gauge, Potentiometer, SparkBars, TopIcon, VuMeter } from './Instruments';
import type {
  Classification,
  MftLink,
  MftNode,
  NodeRole,
  NodeStatus,
  ScheduleKind,
  SuiteState,
  SuiteView,
  TransferPattern
} from '../domain/types';

const VIEWS: { id: SuiteView; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'desktop', label: 'Node desktop' },
  { id: 'nodes', label: 'Node properties' },
  { id: 'network', label: 'Network and policy' },
  { id: 'transfers', label: 'Transfers' },
  { id: 'scheduler', label: 'Schedules' },
  { id: 'queues', label: 'Queues' },
  { id: 'registry', label: 'File registry' },
  { id: 'backup', label: 'Backup and restore' },
  { id: 'ghosts', label: 'Ghost copies' },
  { id: 'audit', label: 'Legal log' },
  { id: 'compliance', label: 'Compliance' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'alerts', label: 'Alerts and incidents' },
  { id: 'receipts', label: 'Legal receipts' },
  { id: 'custody', label: 'Chain of custody' },
  { id: 'quarantine', label: 'Quarantine' },
  { id: 'identities', label: 'Node identities' },
  { id: 'reports', label: 'Reports and export' },
  { id: 'forensics', label: 'Forensics' },
  { id: 'usecases', label: 'Use cases' },
  { id: 'assessment', label: 'LDP assessment' }
];

const ROLES: NodeRole[] = [
  'HEADQUARTERS', 'REGIONAL_HUB', 'BRANCH', 'DEALER', 'BANK_CORE', 'BANK_CORRESPONDENT',
  'DMZ_GATEWAY', 'ARCHIVE', 'DR_SITE', 'REGULATOR', 'PARTNER'
];
const STATUSES: NodeStatus[] = ['ONLINE', 'OFFLINE', 'TRANSFERRING', 'COMPROMISED', 'QUARANTINE', 'MAINTENANCE'];
const CLASSES: Classification[] = ['Public', 'Internal', 'Confidential', 'Restricted', 'Secret'];
const PATTERNS: TransferPattern[] = ['POINT_TO_POINT', 'FAN_OUT', 'FAN_IN', 'STORE_AND_FORWARD', 'BROADCAST_HUB'];
const SCHEDULES: ScheduleKind[] = ['IMMEDIATE', 'ONCE', 'HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'BUSINESS_DAYS', 'END_OF_DAY', 'CRON', 'CALENDAR_WINDOW'];

function hydrateState(parsed: SuiteState | null): SuiteState {
  if (parsed?.files?.some(f => f.type === 'file' && !f.payload)) {
    return applyTemplate(parsed.useCaseId || 'bank-correspondent');
  }
  if (parsed) return ensureCommercialState(parsed);
  return applyTemplate('bank-correspondent');
}

function applyCentralStatus(state: SuiteState, status: {
  heartbeat?: string;
  running?: string[];
  lastError?: string | null;
  jobs?: Array<{ id: string; status?: string; nextRunAt?: string; lastRunAt?: string; lastError?: string | null }>;
}): SuiteState {
  let next: SuiteState = {
    ...state,
    orchestrator: { online: true, heartbeat: status.heartbeat, running: status.running || [], lastError: status.lastError || undefined }
  };
  for (const remote of status.jobs || []) {
    const local = next.transfers.find(job => job.id === remote.id);
    if (!local) continue;
    const remoteDone = remote.status === 'COMPLETED' || (remote.status === 'SCHEDULED' && Boolean(remote.lastRunAt));
    const missingGhost = local.requireGhost && !next.ghosts.some(g => g.transferId === local.id);
    const ranAgain = Boolean(remote.lastRunAt) && remote.lastRunAt !== local.lastRunAt;
    if (remoteDone && (ranAgain || missingGhost || local.status === 'QUEUED' || local.status === 'SCHEDULED' || local.status === 'IN_PROGRESS')) {
      next = {
        ...next,
        transfers: next.transfers.map(job => job.id === local.id
          ? { ...job, status: job.schedule.kind === 'IMMEDIATE' || job.schedule.kind === 'ONCE' ? 'QUEUED' : 'SCHEDULED' }
          : job)
      };
      try { next = executeTransfer(next, local.id); } catch { /* keep remote status below */ }
    } else if (remote.status === 'FAILED') {
      next = {
        ...next,
        transfers: next.transfers.map(job => job.id === local.id ? { ...job, status: 'FAILED', lastError: remote.lastError || job.lastError } : job)
      };
    }
    next = {
      ...next,
      transfers: next.transfers.map(job => job.id === remote.id
        ? { ...job, status: (remote.status as typeof job.status) || job.status, nextRunAt: remote.nextRunAt || job.nextRunAt, lastRunAt: remote.lastRunAt || job.lastRunAt, lastError: remote.lastError || undefined }
        : job)
    };
  }
  return next;
}

export default function SuiteApp() {
  const [state, setState] = useState<SuiteState>(() => applyTemplate('bank-correspondent'));
  const [hydrated, setHydrated] = useState(false);
  const [view, setView] = useState<SuiteView>('dashboard');
  const [message, setMessage] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [runtimeUp, setRuntimeUp] = useState(false);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const [loginForm, setLoginForm] = useState({ operatorId: 'admin', pin: '0000' });
  const [clockLabel, setClockLabel] = useState('NTP …');
  const stateRef = useRef(state);
  stateRef.current = state;
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);
  const [forensicForm, setForensicForm] = useState({
    title: 'Forensic case',
    subject: 'TRANSFER' as ForensicSubject,
    subjectId: '',
    notes: '',
    query: '',
    journal: ''
  });
  const [jobForm, setJobForm] = useState({
    name: 'New transfer',
    fromNode: '',
    toNode: '',
    filePath: '',
    pattern: 'POINT_TO_POINT' as TransferPattern,
    classification: 'Internal' as Classification,
    schedule: 'IMMEDIATE' as ScheduleKind,
    onceAt: '',
    legalBasis: 'MFT service contract'
  });
  const [registryQuery, setRegistryQuery] = useState('');

  useEffect(() => {
    loadSecureState<SuiteState>().then(parsed => {
      setState(hydrateState(parsed));
      setHydrated(true);
    });
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    saveSecureState(state).catch(() => undefined);
  }, [state, hydrated]);

  useEffect(() => {
    const refreshClock = () => attestClock().then(clock => {
      setClockLabel(clock.status === 'ATTESTED' ? 'NTP OK' : 'NTP local');
      setState(s => ({ ...s, clock }));
    });
    refreshClock();
    const timer = setInterval(() => {
      probeRuntime().then(setRuntimeUp);
      refreshClock();
      setState(s => {
        if (s.sessionOperator && !sessionAlive(s)) return logout(s);
        if (s.runtimeMode === 'CENTRAL') return s;
        if (live) return s;
        return syncGovernance(tickScheduler(s));
      });
      if (stateRef.current.runtimeMode === 'CENTRAL') {
        fetch(`${stateRef.current.orchestratorUrl || 'http://localhost:3010'}/api/status`).then(r => r.json()).then(status => {
          setState(s => applyCentralStatus(s, status));
        }).catch(() => setState(s => ({ ...s, orchestrator: { online: false, running: [], lastError: 'Orchestrator unreachable' } })));
        fetch(`${stateRef.current.orchestratorUrl || 'http://localhost:3010'}/api/queues`).then(r => r.json()).then(queues => {
          const mapMsg = (msg: { id?: string; queue?: string; jobId?: string; status?: string; payload?: string; error?: string }, queue: 'IN' | 'OUT' | 'DEAD') => ({
            id: msg.id || `${queue}-${msg.jobId}`,
            queue,
            jobId: msg.jobId || '',
            backend: (stateRef.current.queueConfig?.backend || 'PROPRIETARY') as 'PROPRIETARY' | 'RABBITMQ' | 'KAFKA' | 'IBMMQ',
            status: (msg.status === 'DONE' ? 'DONE' : msg.status === 'FAILED' ? 'FAILED' : 'READY') as 'READY' | 'DONE' | 'FAILED',
            attempts: 0,
            enqueuedAt: new Date().toISOString(),
            payload: msg.payload || msg.error || msg.jobId || ''
          });
          setState(s => ({
            ...s,
            queues: {
              backend: s.queueConfig?.backend || 'PROPRIETARY',
              inbound: (queues.inbound || []).map((m: { id?: string; jobId?: string; status?: string; payload?: string }) => mapMsg(m, 'IN')),
              outbound: (queues.outbound || []).map((m: { id?: string; jobId?: string; status?: string; payload?: string }) => mapMsg(m, 'OUT')),
              dead: (queues.dead || []).map((m: { id?: string; jobId?: string; status?: string; payload?: string; error?: string }) => mapMsg(m, 'DEAD'))
            }
          }));
        }).catch(() => undefined);
      }
    }, 8000);
    probeRuntime().then(setRuntimeUp);
    return () => clearInterval(timer);
  }, [live]);

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      const current = stateRef.current;
      if (current.runtimeMode === 'CENTRAL') {
        fetch(`${current.orchestratorUrl || 'http://localhost:3010'}/api/tick`, { method: 'POST' }).catch(() => undefined);
        return;
      }
      (async () => {
        let next = current;
        for (const job of next.transfers.filter(j => scheduleDue(j))) {
          next = await runJob(next, job.id);
        }
        commit(next);
      })().catch(() => undefined);
    }, 8000);
    return () => clearInterval(timer);
  }, [live]);

  const stats = useMemo(() => dashboardStats(state), [state]);
  const sla = useMemo(() => slaSnapshot(state), [state]);
  const selected = state.nodes.find(n => n.id === state.selectedNodeId) || state.nodes[0] || null;
  const compliance = useMemo(() => runCompliance(state), [state]);
  const chain = useMemo(() => verifyAuditChain(state), [state]);
  const session = state.operators.find(o => o.id === state.sessionOperator);
  const commit = (next: SuiteState) => setState(syncGovernance(next));
  const guard = (permission: Parameters<typeof can>[1], action: () => void) => {
    if (!can(state, permission)) {
      notify('Permission denied for this role');
      return;
    }
    action();
  };

  const notify = (text: string) => setMessage(text);

  const loadUseCase = (id: string) => {
    const next = applyTemplate(id);
    commit({ ...next, sessionOperator: state.sessionOperator, operator: state.operator });
    notify(`Network loaded: ${USE_CASES.find(u => u.id === id)?.title}`);
  };

  const onCanvasMove = (e: React.MouseEvent) => {
    if (!drag) return;
    const x = e.clientX - drag.dx;
    const y = e.clientY - drag.dy;
    setState(s => ({
      ...s,
      nodes: s.nodes.map(n => (n.id === drag.id ? { ...n, x, y } : n))
    }));
  };

  const runJob = async (current: SuiteState, jobId: string): Promise<SuiteState> => {
    const job = current.transfers.find(t => t.id === jobId);
    if (!job) return current;
    if (!can(current, 'transfer.execute')) throw new Error('Permission transfer.execute denied');
    const blocked = transferBlockedReason(current, job.fromNode, job.toNodes, job.files);
    if (!live || blocked) return executeTransfer(current, jobId);
    const locked = lockJobFiles(current, job);
    try {
      await materializeFiles(locked);
      const deliveries = await executeLiveTransfer(locked, job);
      const governed = executeTransfer(locked, jobId);
      return reconcileLiveChecksums(governed, job, deliveries);
    } catch (err) {
      return {
        ...unlockJobFiles(locked, job),
        transfers: locked.transfers.map(t => t.id === jobId ? { ...t, status: 'FAILED', lastError: String(err) } : t)
      };
    }
  };

  const runScheduler = async () => {
    const current = stateRef.current;
    if (current.runtimeMode === 'CENTRAL') {
      await fetch(`${current.orchestratorUrl || 'http://localhost:3010'}/api/tick`, { method: 'POST' });
      notify('Central server scheduler executed');
      return;
    }
    if (!live) {
      setState(tickScheduler(current));
      return;
    }
    let next = current;
    for (const job of next.transfers.filter(j => scheduleDue(j))) {
      next = await runJob(next, job.id);
    }
    commit(next);
  };

  const enableLive = async () => {
    const up = await probeRuntime();
    if (!up) {
      notify('Start the proxy first: npm run proxy');
      return;
    }
    await startNodeRuntime(state.nodes);
    await materializeFiles(state);
    setLive(true);
    setRuntimeUp(true);
    notify('LDP-1 runtime active: files travel over HybridPq1');
  };

  const createJob = async (immediateExecute: boolean) => {
    if (!can(state, 'transfer.create')) {
      notify('Permission transfer.create denied');
      return;
    }
    try {
      const fromNode = jobForm.fromNode || state.nodes[0]?.id;
      const toNode = jobForm.toNode || state.nodes[1]?.id;
      const files = jobForm.filePath
        ? [jobForm.filePath]
        : state.files.filter(f => f.nodeId === fromNode).slice(0, 1).map(f => f.path);
      const created = createTransfer(state, {
        name: jobForm.name,
        fromNode,
        toNodes: [toNode],
        files,
        pattern: jobForm.pattern,
        schedule: {
          ...defaultSchedule(jobForm.schedule),
          onceAt: jobForm.onceAt || undefined
        },
        classification: jobForm.classification,
        requireGhost: true,
        requireApproval: jobForm.classification === 'Restricted' || jobForm.classification === 'Secret',
        createdBy: state.operator,
        legalBasis: jobForm.legalBasis,
        useCaseId: state.useCaseId
      });
      let next = created.state;
      if (next.runtimeMode === 'CENTRAL') {
        const base = next.orchestratorUrl || 'http://localhost:3010';
        await fetch(`${base}/api/nodes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nodes: next.nodes.map(n => ({ id: n.id, role: n.role, name: n.name })) })
        });
        for (const file of next.files.filter(f => f.type === 'file')) {
          await fetch(`${base}/api/files`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nodeId: file.nodeId, path: file.path, payload: file.payload ?? file.checksum })
          });
        }
        await fetch(`${base}/api/jobs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ job: created.job })
        });
      } else if (immediateExecute && created.job.status === 'QUEUED') {
        next = await runJob(next, created.job.id);
      }
      commit(next);
      notify(`Job ${created.job.id} created (${created.job.status})`);
    } catch (err) {
      notify(String(err));
    }
  };

  const seedSampleJobs = () => {
    let next = state;
    for (const sample of sampleJobsFor(state.useCaseId)) {
      try {
        const created = createTransfer(next, {
          ...sample,
          requireGhost: true,
          requireApproval: sample.classification === 'Restricted' || sample.classification === 'Secret',
          createdBy: next.operator,
          useCaseId: next.useCaseId
        });
        next = created.state;
      } catch (err) {
        notify(String(err));
      }
    }
    commit(next);
    notify('Sample jobs for the use case created');
  };

  if (!state.sessionOperator) {
    return (
      <div className="login-screen">
        <div className="card login-card">
          <h1>SynapseMFT Governance Suite</h1>
          <p>Commercial console for LDP-1 file transfer networks. The LDP protocol remains open source.</p>
          <label>IdP identity
            <select value={loginForm.operatorId} onChange={e => setLoginForm({ ...loginForm, operatorId: e.target.value })}>
              {state.operators.map(o => <option key={o.id} value={o.id}>{o.displayName} · {roleLabelOp(o.role)}</option>)}
            </select>
          </label>
          <label>IdP password<input type="password" value={loginForm.pin} onChange={e => setLoginForm({ ...loginForm, pin: e.target.value })} /></label>
          <button onClick={() => {
            try { commit(login(state, loginForm.operatorId, loginForm.pin)); }
            catch (err) {
              const failed = (err as Error & { state?: SuiteState }).state;
              if (failed) commit(failed);
              notify(String(err));
            }
          }}>Sign in</button>
          <p className="muted">Demo IdP: admin/0000 · operatore.a/1111 · operatore.b/1111 · auditor/2222 · forense/3333 · hash, lockout, 30 min session</p>
        </div>
        {message && <div className="toast" onClick={() => setMessage(null)}>{message}</div>}
      </div>
    );
  }

  return (
    <div className="suite" onMouseMove={onCanvasMove} onMouseUp={() => setDrag(null)}>
      <aside className="suite-nav">
        <div className="suite-brand">
          <strong>SynapseMFT</strong>
          <span>Governance Suite · LDP open source</span>
        </div>
        {VIEWS.map(v => (
          <button key={v.id} className={view === v.id ? 'nav-btn active' : 'nav-btn'} onClick={() => setView(v.id)}>
            {v.label}
          </button>
        ))}
      </aside>

      <div className="suite-main">
        <header className="suite-top">
          <div>
            <h1>{state.networkName}</h1>
            <p>MFT governance on LDP-1 HybridPq1 nodes · {session?.displayName} · {session ? roleLabelOp(session.role) : ''}</p>
          </div>
          <div className="top-icons">
            <TopIcon glyph="⚠" label="Alerts" value={state.alerts.filter(a => !a.acknowledged).length} tone={state.alerts.some(a => !a.acknowledged) ? 'bad' : 'ok'} />
            <TopIcon glyph="⏱" label="Schedules" value={state.transfers.filter(t => t.status === 'SCHEDULED' || t.status === 'QUEUED').length} />
            <TopIcon glyph="⇄" label="LDP-1 runtime" value={live ? 'ON' : 'OFF'} tone={live ? 'ok' : ''} />
            <TopIcon glyph="⚖" label="Forensic cases" value={state.cases.filter(c => c.status === 'OPEN').length} />
            <TopIcon glyph="🕒" label="Clock" value={clockLabel} tone={clockLabel === 'NTP OK' ? 'ok' : 'warn'} />
            <TopIcon glyph="🔒" label="Audit" value={chain.ok ? 'intact' : 'broken'} tone={chain.ok ? 'ok' : 'bad'} />
          </div>
          <div className="suite-top-actions">
            <button onClick={() => commit(logout(state))}>Sign out</button>
            <select value={state.useCaseId} onChange={e => loadUseCase(e.target.value)}>
              {USE_CASES.map(u => (
                <option key={u.id} value={u.id}>{u.title}</option>
              ))}
            </select>
            <button onClick={() => guard('transfer.execute', () => runScheduler())}>Run scheduler</button>
            <button onClick={() => guard('runtime.manage', () => live ? (stopNodeRuntime(state.nodes), setLive(false), notify('Node runtime stopped')) : enableLive())}>
              {live ? 'Live runtime ON' : runtimeUp ? 'Start node runtime' : 'Runtime offline'}
            </button>
            <button onClick={() => { clearSecureState(); loadUseCase(state.useCaseId); }}>Reset network</button>
          </div>
        </header>

        {view === 'dashboard' && (
          <section className="panel-grid">
            <div className="card instruments-row">
              <Gauge label="Nodes online" value={stats.online} max={Math.max(1, stats.nodes)} />
              <Gauge label="Network SLA" value={sla.successRate} max={100} unit="%" />
              <Gauge label="Integrity" value={Math.max(0, 100 - state.integrity.filter(f => f.status !== 'MATCH').length * 10)} max={100} unit="%" />
              <VuMeter label="Alerts" value={sla.openAlerts} max={Math.max(8, sla.openAlerts)} />
              <VuMeter label="Incidents" value={sla.openIncidents} max={Math.max(8, sla.openIncidents)} />
              <Potentiometer label="Ghost load" value={Math.min(100, stats.ghostsOpen * 12)} />
              <SparkBars label="Job flow" values={[stats.transfers, stats.completed, stats.pendingApproval, sla.receipts, stats.auditEvents % 20]} />
            </div>
            <Stat label="Nodes" value={stats.nodes} />
            <Stat label="Online" value={stats.online} />
            <Stat label="Links" value={stats.links} />
            <Stat label="Transfers" value={stats.transfers} />
            <Stat label="Completed" value={stats.completed} />
            <Stat label="Pending approval" value={stats.pendingApproval} />
            <Stat label="Open ghosts" value={stats.ghostsOpen} />
            <Stat label="Audit events" value={stats.auditEvents} />
            <Stat label="SLA ok %" value={sla.successRate} />
            <Stat label="Open alerts" value={sla.openAlerts} />
            <Stat label="Open incidents" value={sla.openIncidents} />
            <Stat label="Receipts" value={sla.receipts} />
            <Stat label="Open forensic cases" value={state.cases.filter(c => c.status === 'OPEN').length} />
            <Stat label="Integrity anomalies" value={state.integrity.filter(f => f.status !== 'MATCH').length} />
            <Stat label="Frozen nodes" value={stats.frozen} />
            <Stat label="Quarantined files" value={stats.quarantinedFiles} />
            <div className="card wide">
              <h2>LDP-1 governance status</h2>
              <p>Audit chain: {chain.ok ? 'intact' : `broken at ${chain.brokenAt}`}</p>
              <p>Compliance: {compliance.passed ? 'no failures' : 'failed checks are present'}</p>
              <p>Compromised nodes: {stats.compromised}</p>
              <p>Network SLA: {state.slaMinutes} minutes · breaches {sla.breaches} · failed {sla.failed}</p>
              <p>Clock: {state.clock?.message || 'attesting'} · {state.clock?.ntpTime || state.clock?.localTime || ''}</p>
              <p>File plane: LDP-1 HybridPq1 · runtime {live ? 'active' : 'off'}</p>
              <button onClick={() => guard('transfer.create', seedSampleJobs)}>Create jobs for the current use case</button>
            </div>
          </section>
        )}

        {view === 'desktop' && (
          <section className="desktop-canvas">
            <div className="canvas-toolbar">
              <button onClick={() => guard('node.edit', () => {
                const id = String(state.nodes.length + 1);
                commit(addNode(state, createNode({
                  id,
                  name: `Node ${id}`,
                  x: 180 + state.nodes.length * 20,
                  y: 140 + state.nodes.length * 16
                })));
              })}>Add MFT node</button>
              <span>{state.connectFromId ? 'Click the destination node to connect' : 'Drag nodes, double-click for properties'}</span>
            </div>
            <svg className="network-svg">
              {state.links.map(link => {
                const from = state.nodes.find(n => n.id === link.from);
                const to = state.nodes.find(n => n.id === link.to);
                if (!from || !to) return null;
                return (
                  <line key={link.id} x1={from.x + 90} y1={from.y + 50} x2={to.x + 90} y2={to.y + 50} />
                );
              })}
            </svg>
            {state.nodes.map(node => (
              <article
                key={node.id}
                className={`mft-node ${node.status.toLowerCase()} ${state.selectedNodeId === node.id ? 'selected' : ''}`}
                style={{ left: node.x, top: node.y }}
                onMouseDown={e => {
                  setState(s => ({ ...s, selectedNodeId: node.id }));
                  setDrag({ id: node.id, dx: e.clientX - node.x, dy: e.clientY - node.y });
                }}
                onDoubleClick={() => { setState(s => ({ ...s, selectedNodeId: node.id })); setView('nodes'); }}
                onClick={() => {
                  if (state.connectFromId && state.connectFromId !== node.id) {
                    setState(addLink(state, state.connectFromId, node.id));
                  }
                }}
              >
                <header>{node.name}</header>
                <div className="muted">{roleLabel(node.role)}</div>
                <div>{node.status} · {node.ldpProfile}</div>
                <div className="muted">{node.ip}:{node.listenPort}</div>
                <div className="node-actions">
                  <button onClick={e => { e.stopPropagation(); setState({ ...state, connectFromId: node.id, selectedNodeId: node.id }); }}>Connect</button>
                  <button onClick={e => { e.stopPropagation(); setState({ ...state, selectedNodeId: node.id }); setView('nodes'); }}>Properties</button>
                  <button onClick={e => { e.stopPropagation(); guard('node.kill', () => commit(isolateNode(state, node.id, state.operator))); }}>Kill</button>
                </div>
              </article>
            ))}
          </section>
        )}

        {view === 'nodes' && (
          <section className="split">
            <div className="card">
              <h2>MFT server nodes</h2>
              {state.nodes.map(n => (
                <button key={n.id} className={selected?.id === n.id ? 'list-item active' : 'list-item'} onClick={() => setState({ ...state, selectedNodeId: n.id })}>
                  {n.name} · {roleLabel(n.role)} · {n.status}
                </button>
              ))}
            </div>
            {selected && (
              <NodeEditor
                node={selected}
                files={state.files.filter(f => f.nodeId === selected.id)}
                onChange={patch => guard('node.edit', () => commit(updateNode(state, selected.id, patch)))}
                onRemove={() => guard('node.edit', () => commit(removeNode(state, selected.id)))}
                onHold={hold => guard('node.edit', () => commit(applyLegalHold(state, selected.id, hold)))}
                onRestore={() => guard('node.kill', () => commit(restoreNode(state, selected.id, state.operator)))}
              />
            )}
          </section>
        )}

        {view === 'network' && (
          <section className="card">
            <h2>Links and network policy</h2>
            <table>
              <thead>
                <tr>
                  <th>From</th><th>To</th><th>Encryption</th><th>Ghost</th><th>Max MB</th><th>Max class</th><th>Bandwidth</th><th></th>
                </tr>
              </thead>
              <tbody>
                {state.links.map(link => (
                  <LinkRow
                    key={link.id}
                    link={link}
                    nodes={state.nodes}
                    onChange={patch => guard('node.edit', () => commit(updateLink(state, link.id, patch)))}
                    onRemove={() => guard('node.edit', () => commit(removeLink(state, link.id)))}
                  />
                ))}
              </tbody>
            </table>
          </section>
        )}

        {view === 'transfers' && (
          <section className="split">
            <div className="card">
              <h2>New LDP transfer</h2>
              <label>Name<input value={jobForm.name} onChange={e => setJobForm({ ...jobForm, name: e.target.value })} /></label>
              <label>Source
                <select value={jobForm.fromNode || state.nodes[0]?.id || ''} onChange={e => setJobForm({ ...jobForm, fromNode: e.target.value })}>
                  <option value="">Select</option>
                  {state.nodes.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
                </select>
              </label>
              <label>Destination
                <select value={jobForm.toNode || state.nodes[1]?.id || ''} onChange={e => setJobForm({ ...jobForm, toNode: e.target.value })}>
                  <option value="">Select</option>
                  {state.nodes.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
                </select>
              </label>
              <label>File
                <select value={jobForm.filePath} onChange={e => setJobForm({ ...jobForm, filePath: e.target.value })}>
                  <option value="">First file on the node</option>
                  {state.files.filter(f => !jobForm.fromNode || f.nodeId === jobForm.fromNode).map(f => (
                    <option key={f.id} value={f.path}>{f.nodeId} {f.path}</option>
                  ))}
                </select>
              </label>
              <label>Pattern
                <select value={jobForm.pattern} onChange={e => setJobForm({ ...jobForm, pattern: e.target.value as TransferPattern })}>
                  {PATTERNS.map(p => <option key={p}>{p}</option>)}
                </select>
              </label>
              <label>Classification
                <select value={jobForm.classification} onChange={e => setJobForm({ ...jobForm, classification: e.target.value as Classification })}>
                  {CLASSES.map(c => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label>Schedule
                <select value={jobForm.schedule} onChange={e => setJobForm({ ...jobForm, schedule: e.target.value as ScheduleKind })}>
                  {SCHEDULES.map(s => <option key={s}>{s}</option>)}
                </select>
              </label>
              {jobForm.schedule === 'ONCE' && (
                <label>When<input type="datetime-local" value={jobForm.onceAt} onChange={e => setJobForm({ ...jobForm, onceAt: e.target.value })} /></label>
              )}
              <label>Legal basis<input value={jobForm.legalBasis} onChange={e => setJobForm({ ...jobForm, legalBasis: e.target.value })} /></label>
              <div className="row">
                <button onClick={() => createJob(true)}>Transfer now</button>
                <button onClick={() => createJob(false)}>Queue / schedule</button>
                <button onClick={() => guard('transfer.create', seedSampleJobs)}>Use-case jobs</button>
              </div>
            </div>
            <div className="card">
              <h2>Transfer queue</h2>
              {state.transfers.map(job => (
                <div key={job.id} className={`job ${job.status.toLowerCase()}`}>
                  <strong>{job.name}</strong>
                  <div>{job.fromNode} → {job.toNodes.join(', ')} · {job.status}</div>
                  <div className="muted">{job.files.join(', ')} · {job.schedule.kind} · {job.classification}</div>
                  {job.lastError && <div className="error">{job.lastError}</div>}
                  {(job.status === 'QUEUED' || job.status === 'SCHEDULED') && (
                    <button onClick={() => guard('transfer.execute', () => { runJob(state, job.id).then(commit).catch(err => notify(String(err))); })}>Run</button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {view === 'scheduler' && (
          <section className="card">
            <h2>Network schedules</h2>
            <p>Each type has a next run. Recurring jobs reschedule after completion. Retry, pause, and immediate run are available.</p>
            <div className="row">
              <label>Mode
                <select value={state.runtimeMode || 'P2P'} onChange={e => commit({ ...state, runtimeMode: e.target.value as 'P2P' | 'CENTRAL' })}>
                  <option value="P2P">Peer-to-peer</option>
                  <option value="CENTRAL">Central server</option>
                </select>
              </label>
              <label>Orchestrator<input value={state.orchestratorUrl || 'http://localhost:3010'} onChange={e => commit({ ...state, orchestratorUrl: e.target.value })} /></label>
              <button onClick={() => runScheduler()}>Run scheduler</button>
            </div>
            <p className="muted">Central server: {state.orchestrator?.online ? `online ${state.orchestrator.heartbeat}` : 'not connected'} · running {(state.orchestrator?.running || []).join(', ') || 'none'}</p>
            <table>
              <thead>
                <tr><th>Job</th><th>Type</th><th>Next</th><th>Last</th><th>Retry</th><th>Status</th><th></th></tr>
              </thead>
              <tbody>
                {state.transfers.map(job => (
                  <tr key={job.id}>
                    <td>{job.name}{job.paused ? ' · paused' : ''}</td>
                    <td>{job.schedule.kind}{job.schedule.cron ? ` ${job.schedule.cron}` : ''}</td>
                    <td>{job.nextRunAt || '-'}</td>
                    <td>{job.lastRunAt || '-'}</td>
                    <td>{job.retries}/{job.schedule.retryLimit}</td>
                    <td>{job.status}</td>
                    <td>
                      <button onClick={() => {
                        if (state.runtimeMode === 'CENTRAL') {
                          fetch(`${state.orchestratorUrl || 'http://localhost:3010'}/api/jobs/${job.id}/pause`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paused: !job.paused }) }).catch(() => undefined);
                        }
                        commit(pauseJob(state, job.id, !job.paused));
                      }}>{job.paused ? 'Resume' : 'Pause'}</button>
                      <button onClick={() => {
                        if (state.runtimeMode === 'CENTRAL') {
                          fetch(`${state.orchestratorUrl || 'http://localhost:3010'}/api/jobs/${job.id}/run`, { method: 'POST' }).then(() => notify('Job sent to the central server')).catch(err => notify(String(err)));
                          return;
                        }
                        commit(runJobNow(state, job.id));
                      }}>Run now</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {view === 'queues' && (
          <section className="card">
            <h2>Transfer queues</h2>
            <p>Product proprietary queue, or RabbitMQ, Apache Kafka, or IBM MQ. In and out remain visible in the console.</p>
            <div className="row">
              <label>Backend
                <select value={state.queueConfig?.backend || 'PROPRIETARY'} onChange={e => commit({ ...state, queueConfig: { ...(state.queueConfig || { backend: 'PROPRIETARY' }), backend: e.target.value as 'PROPRIETARY' | 'RABBITMQ' | 'KAFKA' | 'IBMMQ' }, queues: { ...(state.queues || { inbound: [], outbound: [], dead: [], backend: 'PROPRIETARY' }), backend: e.target.value as 'PROPRIETARY' | 'RABBITMQ' | 'KAFKA' | 'IBMMQ' } })}>
                  <option value="PROPRIETARY">SynapseMFT proprietary</option>
                  <option value="RABBITMQ">RabbitMQ</option>
                  <option value="KAFKA">Apache Kafka</option>
                  <option value="IBMMQ">IBM MQ</option>
                </select>
              </label>
              <label>RabbitMQ<input value={state.queueConfig?.rabbitUrl || 'amqp://localhost'} onChange={e => commit({ ...state, queueConfig: { ...(state.queueConfig || { backend: 'RABBITMQ' }), rabbitUrl: e.target.value } })} /></label>
              <label>Kafka<input value={state.queueConfig?.kafkaBrokers || 'localhost:9092'} onChange={e => commit({ ...state, queueConfig: { ...(state.queueConfig || { backend: 'KAFKA' }), kafkaBrokers: e.target.value } })} /></label>
              <label>IBM MQ REST<input value={state.queueConfig?.mqUrl || 'https://localhost:9443'} onChange={e => commit({ ...state, queueConfig: { ...(state.queueConfig || { backend: 'IBMMQ' }), mqUrl: e.target.value } })} /></label>
              <button onClick={() => fetch(`${state.orchestratorUrl || 'http://localhost:3010'}/api/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ backend: state.queueConfig?.backend, queueConfig: state.queueConfig }) }).then(() => notify('Queue backend sent to the server'))}>Apply to server</button>
            </div>
            <p>In {queueDepths(state).inbound} · Out {queueDepths(state).outbound} · Dead {queueDepths(state).dead}</p>
            <table>
              <thead><tr><th>Queue</th><th>Job</th><th>Status</th><th>Payload</th><th></th></tr></thead>
              <tbody>
                {[...(state.queues?.inbound || []), ...(state.queues?.outbound || []), ...(state.queues?.dead || [])].map(msg => (
                  <tr key={msg.id}>
                    <td>{msg.queue}</td>
                    <td>{msg.jobId}</td>
                    <td>{msg.status}</td>
                    <td>{msg.payload}</td>
                    <td>{msg.queue === 'DEAD' ? <button onClick={() => {
                      if (state.runtimeMode === 'CENTRAL') {
                        fetch(`${state.orchestratorUrl || 'http://localhost:3010'}/api/queues/requeue`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: msg.id }) }).then(() => notify('Message requeued on the server')).catch(err => notify(String(err)));
                        return;
                      }
                      commit(requeueDead(state, msg.id));
                    }}>Requeue</button> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {view === 'registry' && (
          <section className="card">
            <h2>File registry</h2>
            <p>Automatic catalog with metadata, classification, and sensitive-data detection. Search by name, path, checksum, or type.</p>
            <input value={registryQuery} onChange={e => setRegistryQuery(e.target.value)} placeholder="Search the registry" />
            <table>
              <thead>
                <tr><th>File</th><th>Node</th><th>Path</th><th>Class</th><th>Sensitive</th><th>Checksum</th><th>Size</th></tr>
              </thead>
              <tbody>
                {searchRegistry(state, registryQuery).map(row => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>{row.nodeId}</td>
                    <td>{row.path}</td>
                    <td>{row.classification}</td>
                    <td>{row.sensitive ? row.sensitiveKinds.join(', ') : 'no'}</td>
                    <td className="mono">{row.checksum.slice(0, 16)}…</td>
                    <td>{row.size}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {view === 'backup' && (
          <section className="card">
            <h2>Backup and disaster recovery</h2>
            <p>Critical transfers create an encrypted backup. Retention and storage follow the node. Restore verifies SHA-256 before putting the file back in the inbox.</p>
            <table>
              <thead>
                <tr><th>File</th><th>Transfer</th><th>Storage</th><th>Retention</th><th>Verified</th><th></th></tr>
              </thead>
              <tbody>
                {(state.backups || []).map(bak => (
                  <tr key={bak.id}>
                    <td>{bak.fileName}</td>
                    <td>{bak.transferId}</td>
                    <td>{bak.storage}</td>
                    <td>{bak.retentionDays} days</td>
                    <td>{bak.verified ? 'yes' : 'no'}</td>
                    <td>
                      <button onClick={() => guard('backup.restore', () => {
                        try { commit(restoreBackup(state, bak.id)); notify(`Verified restore of ${bak.fileName}`); }
                        catch (err) { notify(String(err)); }
                      })}>Restore</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {view === 'ghosts' && (
          <section className="card">
            <h2>Ghost copies for transfer certainty</h2>
            <p>Before the transfer, the ghost copy is created and the original file is locked. The ghost is transferred, SHA-256 is verified, and the file is released only after verification.</p>
            <table>
              <thead>
                <tr><th>Ghost</th><th>Transfer</th><th>File</th><th>Checksum</th><th>Status</th><th>Attempts</th></tr>
              </thead>
              <tbody>
                {state.ghosts.map(g => (
                  <tr key={g.id}>
                    <td>{g.ghostPath}</td>
                    <td>{g.transferId}</td>
                    <td>{g.originalPath}</td>
                    <td className="mono">{g.checksum.slice(0, 16)}…</td>
                    <td>{g.status}</td>
                    <td>{g.verificationAttempts}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {view === 'audit' && (
          <section className="card">
            <h2>Chained legal log</h2>
            <p>Each event includes the previous hash, actor, and signature. Verification recomputes the chain and signatures. Exportable for retention obligations.</p>
            <p>Chain verification: {chain.ok ? 'OK' : `FAILED ${chain.brokenAt}`}</p>
            <button onClick={() => guard('report.export', () => downloadText('ldp-legal-audit.log', exportLegalLog(state)))}>Export legal log</button>
            <table>
              <thead>
                <tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th><th>Outcome</th><th>Category</th><th>Hash</th><th>Signature</th></tr>
              </thead>
              <tbody>
                {[...state.audit].reverse().map(e => (
                  <tr key={e.id}>
                    <td>{e.at}</td>
                    <td>{e.actor}</td>
                    <td>{e.action}</td>
                    <td>{e.target}</td>
                    <td>{e.status}</td>
                    <td>{e.legalCategory}</td>
                    <td className="mono">{e.hash.slice(0, 12)}</td>
                    <td className="mono">{(e.signature || '').slice(0, 12)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {view === 'compliance' && (
          <section className="card">
            <h2>Compliance SOX, GDPR, PCI-DSS, HIPAA, Basel III, MiFID II</h2>
            <p>Overall result: {compliance.passed ? 'compliant with automated checks' : 'not compliant'}</p>
            <ul>
              {compliance.findings.map(f => (
                <li key={f.id} className={f.severity}>{f.framework} · {f.severity} · {f.message}</li>
              ))}
            </ul>
          </section>
        )}

        {view === 'approvals' && (
          <section className="card">
            <h2>Four-eyes approval</h2>
            <p>The operator who creates a Restricted/Secret job cannot approve it. Switch to operatore.b to approve.</p>
            {state.transfers.filter(t => t.status === 'PENDING_APPROVAL').map(job => (
              <div key={job.id} className="job">
                <strong>{job.name}</strong>
                <div>Created by {job.createdBy} · {job.classification} · {job.legalBasis}</div>
                <button onClick={() => guard('transfer.approve', () => commit(approveTransfer(state, job.id, state.operator)))}>Approve</button>
                <button onClick={() => guard('transfer.approve', () => commit(rejectTransfer(state, job.id, state.operator, 'Rejected in console')))}>Reject</button>
              </div>
            ))}
            {state.transfers.filter(t => t.status === 'PENDING_APPROVAL').length === 0 && <p>No jobs waiting.</p>}
          </section>
        )}

        {view === 'alerts' && (
          <section className="split">
            <div className="card">
              <h2>Operational alerts</h2>
              {state.alerts.length === 0 && <p>No alerts.</p>}
              {state.alerts.map(alert => (
                <div key={alert.id} className={`job ${alert.severity}`}>
                  <strong>{alert.message}</strong>
                  <div className="muted">{alert.source} · {alert.severity} · {alert.acknowledged ? 'acknowledged' : 'open'}</div>
                  {!alert.acknowledged && <button onClick={() => commit(acknowledgeAlert(state, alert.id))}>Acknowledge</button>}
                </div>
              ))}
            </div>
            <div className="card">
              <h2>Incidents</h2>
              {state.incidents.length === 0 && <p>No incidents.</p>}
              {state.incidents.map(incident => (
                <div key={incident.id} className="job">
                  <strong>{incident.kind} · {incident.status}</strong>
                  <div>{incident.summary}</div>
                  <div className="muted">{incident.target} · {incident.at}</div>
                  <div className="row">
                    {incident.status === 'OPEN' && <button onClick={() => commit(acknowledgeIncident(state, incident.id))}>ACK</button>}
                    {incident.status !== 'CLOSED' && <button onClick={() => commit(closeIncident(state, incident.id))}>Close</button>}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {view === 'receipts' && (
          <section className="card">
            <h2>Transfer receipts and non-repudiation</h2>
            <p>Each completed job issues a receipt with checksum, ghost, approvers, legal basis, and the audit-chain tip.</p>
            {state.receipts.length === 0 && <p>No receipts. Complete a transfer.</p>}
            {state.receipts.map(receipt => (
              <div key={receipt.id} className="job">
                <strong>{receipt.id} · {receipt.transferId}</strong>
                <pre className="mono">{receipt.body}</pre>
                <button onClick={() => guard('report.export', () => downloadText(`${receipt.id}.txt`, receipt.body))}>Export receipt</button>
              </div>
            ))}
          </section>
        )}

        {view === 'custody' && (
          <section className="card">
            <h2>File chain of custody</h2>
            <table>
              <thead>
                <tr><th>When</th><th>File</th><th>Node</th><th>Action</th><th>Actor</th><th>Checksum</th></tr>
              </thead>
              <tbody>
                {[...state.custody].reverse().map(ev => (
                  <tr key={ev.id}>
                    <td>{ev.at}</td>
                    <td>{ev.fileName}</td>
                    <td>{ev.nodeId}</td>
                    <td>{ev.action}</td>
                    <td>{ev.actor}</td>
                    <td className="mono">{ev.checksum.slice(0, 16)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {view === 'quarantine' && (
          <section className="card">
            <h2>Quarantine and release</h2>
            <p>Jobs isolated by the kill switch stay in quarantine until the nodes are operational again and an administrator releases them.</p>
            {state.transfers.filter(t => t.status === 'QUARANTINED').length === 0 && <p>No jobs in quarantine.</p>}
            {state.transfers.filter(t => t.status === 'QUARANTINED').map(job => (
              <div key={job.id} className="job">
                <strong>{job.name}</strong>
                <div>{job.fromNode} → {job.toNodes.join(', ')} · {job.lastError || 'QUARANTINED'}</div>
                <button onClick={() => {
                  try { commit(releaseQuarantine(state, job.id)); }
                  catch (err) { notify(String(err)); }
                }}>Release to queue</button>
              </div>
            ))}
            <h3>Retention</h3>
            <p>Network SLA: {state.slaMinutes} minutes. Retention archives files beyond the node threshold, except under legal hold.</p>
            <button onClick={() => {
              try { commit(runRetention(state)); notify('Retention executed'); }
              catch (err) { notify(String(err)); }
            }}>Run retention</button>
          </section>
        )}

        {view === 'identities' && (
          <section className="card">
            <h2>LDP node identity registry</h2>
            <p>Profile fingerprint, annual expiry, and revocation. A revoked node raises a security alert.</p>
            <table>
              <thead>
                <tr><th>Node</th><th>Profile</th><th>Fingerprint</th><th>Expiry</th><th>Status</th><th></th></tr>
              </thead>
              <tbody>
                {state.identities.map(id => (
                  <tr key={id.nodeId}>
                    <td>{state.nodes.find(n => n.id === id.nodeId)?.name || id.nodeId}</td>
                    <td>{id.profile}</td>
                    <td className="mono">{id.fingerprint.slice(0, 16)}</td>
                    <td>{id.expiresAt.slice(0, 10)}</td>
                    <td>{id.status}</td>
                    <td>
                      {id.status !== 'REVOKED' && (
                        <button onClick={() => {
                          try { commit(revokeIdentity(state, id.nodeId)); }
                          catch (err) { notify(String(err)); }
                        }}>Revoke</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {view === 'reports' && (
          <section className="card">
            <h2>Reports, network definition, and auditor pack</h2>
            <p>Commercial suite export: network definition, legal log, receipts, incidents, and compliance.</p>
            <div className="row">
              <button onClick={() => guard('report.export', () => downloadText('synapsemft-network.json', exportNetworkDefinition(state)))}>Export network definition</button>
              <button onClick={() => guard('report.export', () => downloadText('synapsemft-auditor-pack.txt', exportAuditorPack(state)))}>Export auditor pack</button>
            </div>
            <h3>SLA</h3>
            <p>Success {sla.successRate}% · completed {sla.completed} · failed {sla.failed} · SLA breaches {sla.breaches}</p>
          </section>
        )}

        {view === 'forensics' && (
          <section className="split">
            <div className="card">
              <h2>Forensic cases</h2>
              <p>Open a case, collect write-once evidence, verify hashes, and seal the file.</p>
              <label>Title<input value={forensicForm.title} onChange={e => setForensicForm({ ...forensicForm, title: e.target.value })} /></label>
              <label>Subject
                <select value={forensicForm.subject} onChange={e => setForensicForm({ ...forensicForm, subject: e.target.value as ForensicSubject })}>
                  <option>TRANSFER</option>
                  <option>NODE</option>
                  <option>FILE</option>
                  <option>INCIDENT</option>
                  <option>CHECKSUM</option>
                  <option>NETWORK</option>
                </select>
              </label>
              <label>Reference<input value={forensicForm.subjectId} onChange={e => setForensicForm({ ...forensicForm, subjectId: e.target.value })} placeholder="transfer id, node, file, or checksum" /></label>
              <label>Notes<input value={forensicForm.notes} onChange={e => setForensicForm({ ...forensicForm, notes: e.target.value })} /></label>
              <div className="row">
                <button onClick={() => {
                  try {
                    const next = openCase(state, forensicForm);
                    const created = next.cases[next.cases.length - 1];
                    setActiveCaseId(created.id);
                    commit(next);
                  } catch (err) { notify(String(err)); }
                }}>Open case</button>
                <button onClick={() => {
                  try { commit(verifyIntegrity(state)); notify('Integrity verification completed'); }
                  catch (err) { notify(String(err)); }
                }}>Verify network integrity</button>
              </div>
              {state.cases.map(item => (
                <button key={item.id} className={activeCaseId === item.id ? 'list-item active' : 'list-item'} onClick={() => setActiveCaseId(item.id)}>
                  {item.title} · {item.status} · {item.subject}
                </button>
              ))}
              <h3>Node freeze</h3>
              <p>Forensic freeze applies legal hold, blocks retention, and enables the write-blocker: the node cannot send or receive files.</p>
              {state.nodes.map(node => (
                <button key={node.id} className="list-item" onClick={() => {
                  try {
                    if (node.forensicHold) {
                      commit(unfreezeNode(state, node.id));
                      notify(`Write-blocker removed from ${node.name}; legal hold remains active`);
                    } else {
                      commit(freezeNode(state, node.id));
                      notify(`Node ${node.name} frozen`);
                    }
                  } catch (err) { notify(String(err)); }
                }}>{node.name}{node.forensicHold ? ' · HOLD · unlock' : ''}</button>
              ))}
            </div>
            <div className="card">
              <h2>Case file and provenance</h2>
              {activeCaseId && state.cases.find(c => c.id === activeCaseId) && (
                <>
                  <p>Case {activeCaseId} · {state.cases.find(c => c.id === activeCaseId)?.status}</p>
                  <div className="row">
                    <button onClick={() => {
                      const job = state.transfers.find(t => t.id === forensicForm.subjectId) || state.transfers[0];
                      if (!job) { notify('No transfer to collect'); return; }
                      try { commit(collectTransfer(state, activeCaseId, job.id)); }
                      catch (err) { notify(String(err)); }
                    }}>Collect transfer evidence</button>
                    <button onClick={() => {
                      const file = state.files.find(f => f.path === forensicForm.subjectId) || state.files[0];
                      if (!file) { notify('No file'); return; }
                      try { commit(collectFile(state, activeCaseId, file.nodeId, file.path)); }
                      catch (err) { notify(String(err)); }
                    }}>Collect file</button>
                    <button onClick={() => {
                      try { commit(acquireNetwork(state, activeCaseId)); notify('Network acquisition completed'); }
                      catch (err) { notify(String(err)); }
                    }}>Acquire network</button>
                    <button onClick={() => {
                      try { commit(sealCase(state, activeCaseId)); }
                      catch (err) { notify(String(err)); }
                    }}>Seal case</button>
                    <button onClick={() => {
                      try {
                        const result = verifySeal(state, activeCaseId);
                        notify(result.message);
                      } catch (err) { notify(String(err)); }
                    }}>Verify seal</button>
                    <button onClick={() => {
                      try { commit(closeCase(state, activeCaseId)); }
                      catch (err) { notify(String(err)); }
                    }}>Close case</button>
                    <button onClick={() => {
                      try { downloadText(`${activeCaseId}-forensic-bag.txt`, exportForensicBag(state, activeCaseId)); }
                      catch (err) { notify(String(err)); }
                    }}>Export forensic bag</button>
                  </div>
                  <h3>Investigative journal</h3>
                  <label>Append-only note<input value={forensicForm.journal} onChange={e => setForensicForm({ ...forensicForm, journal: e.target.value })} /></label>
                  <button onClick={() => {
                    try {
                      commit(addJournal(state, activeCaseId, forensicForm.journal));
                      setForensicForm({ ...forensicForm, journal: '' });
                    } catch (err) { notify(String(err)); }
                  }}>Add to journal</button>
                  <h3>Evidence</h3>
                  {state.evidence.filter(e => e.caseId === activeCaseId).map(ev => (
                    <div key={ev.id} className="job">
                      <strong>{ev.exhibit || 'E-?'} · {ev.kind} · {ev.label}</strong>
                      <div className="mono">{ev.sha256}</div>
                      <div className="muted">{ev.collector} · {ev.collectedAt} · {ev.sealed ? 'sealed' : 'open'}</div>
                    </div>
                  ))}
                  <h3>Reconstructed timeline</h3>
                  <table>
                    <thead><tr><th>When</th><th>Source</th><th>Actor</th><th>Action</th><th>Target</th></tr></thead>
                    <tbody>
                      {timeline(state, { caseId: activeCaseId, transferId: state.cases.find(c => c.id === activeCaseId)?.subject === 'TRANSFER' ? state.cases.find(c => c.id === activeCaseId)?.subjectId : undefined }).slice(-40).map((row, i) => (
                        <tr key={`${row.at}-${i}`}><td>{row.at}</td><td>{row.source}</td><td>{row.actor}</td><td>{row.action}</td><td>{row.target}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
              <h3>Provenance search</h3>
              <label>Checksum or file name<input value={forensicForm.query} onChange={e => setForensicForm({ ...forensicForm, query: e.target.value })} /></label>
              <table>
                <thead><tr><th>Type</th><th>Label</th><th>Node</th><th>Checksum</th></tr></thead>
                <tbody>
                  {provenance(state, forensicForm.query).map(hit => (
                    <tr key={hit.ref}><td>{hit.kind}</td><td>{hit.label}</td><td>{hit.nodeId}</td><td className="mono">{hit.checksum.slice(0, 16)}</td></tr>
                  ))}
                </tbody>
              </table>
              <h3>Integrity result</h3>
              {state.integrity.length === 0 && <p>No verification run.</p>}
              {state.integrity.length > 0 && state.integrity.every(f => f.status === 'MATCH') && <p>Integrity verified: no anomalies.</p>}
              {state.integrity.filter(f => f.status !== 'MATCH').map(f => (
                <div key={f.id} className="job fail">{f.status} · {f.message}</div>
              ))}
            </div>
          </section>
        )}

        {view === 'usecases' && (
          <section className="panel-grid">
            {USE_CASES.map(u => (
              <article key={u.id} className="card">
                <h2>{u.title}</h2>
                <p className="muted">{u.sector}</p>
                <p>{u.summary}</p>
                <ul>{u.flows.map(f => <li key={f}>{f}</li>)}</ul>
                <button onClick={() => { loadUseCase(u.id); setView('desktop'); }}>Open this network</button>
              </article>
            ))}
          </section>
        )}

        {view === 'assessment' && (
          <section className="card">
            <h2>Does the existing code allow defining an LDP-based MFT server?</h2>
            <AssessmentBlock />
            <table>
              <thead>
                <tr><th>Area</th><th>Component</th><th>Status</th><th>Note</th></tr>
              </thead>
              <tbody>
                {LDP_MFT_ASSESSMENT.map(row => (
                  <tr key={row.component}>
                    <td>{row.area}</td>
                    <td>{row.component}</td>
                    <td>{row.status}</td>
                    <td>{row.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>

      {message && (
        <div className="toast" onClick={() => setMessage(null)}>{message}</div>
      )}
    </div>
  );
}

function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="card stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function AssessmentBlock() {
  const s = assessmentSummary();
  return (
    <p>
      Yes: LDP-1 HybridPq1, UDP socket, MFT server, DMZ gateway, IdP, and NTP clock are present.
      Present {s.present}, partial {s.partial}, missing {s.missing}.
      The console is a commercial governance suite on top of the open-source LDP core. Every file transfer uses LDP-1.
    </p>
  );
}

function NodeEditor({
  node, files, onChange, onRemove, onHold, onRestore
}: {
  node: MftNode;
  files: { id: string; path: string; classification: string; checksum: string }[];
  onChange: (patch: Partial<MftNode>) => void;
  onRemove: () => void;
  onHold: (hold: boolean) => void;
  onRestore: () => void;
}) {
  return (
    <div className="card">
      <h2>MFT server · {node.name}</h2>
      <div className="form-grid">
        <label>Name<input value={node.name} onChange={e => onChange({ name: e.target.value })} /></label>
        <label>IP<input value={node.ip} onChange={e => onChange({ ip: e.target.value })} /></label>
        <label>Port<input type="number" value={node.listenPort} onChange={e => onChange({ listenPort: Number(e.target.value) })} /></label>
        <label>Role
          <select value={node.role} onChange={e => onChange({ role: e.target.value as NodeRole })}>
            {ROLES.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
          </select>
        </label>
        <label>Organization<input value={node.organization} onChange={e => onChange({ organization: e.target.value })} /></label>
        <label>Site<input value={node.site} onChange={e => onChange({ site: e.target.value })} /></label>
        <label>LDP profile
          <select value={node.ldpProfile} onChange={e => onChange({ ldpProfile: e.target.value as MftNode['ldpProfile'], postQuantum: e.target.value === 'HybridPq1' })}>
            <option>Classic</option>
            <option>HybridPq1</option>
          </select>
        </label>
        <label>Status
          <select value={node.status} onChange={e => onChange({ status: e.target.value as NodeStatus })}>
            {STATUSES.map(s => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label>Inbox<input value={node.inboxPath} onChange={e => onChange({ inboxPath: e.target.value })} /></label>
        <label>Outbox<input value={node.outboxPath} onChange={e => onChange({ outboxPath: e.target.value })} /></label>
        <label>Quarantine<input value={node.quarantinePath} onChange={e => onChange({ quarantinePath: e.target.value })} /></label>
        <label>Archive<input value={node.archivePath} onChange={e => onChange({ archivePath: e.target.value })} /></label>
        <label>Bandwidth Mbps<input type="number" value={node.bandwidthMbps} onChange={e => onChange({ bandwidthMbps: Number(e.target.value) })} /></label>
        <label>Retention days<input type="number" value={node.retentionDays} onChange={e => onChange({ retentionDays: Number(e.target.value) })} /></label>
        <label>Description<input value={node.description} onChange={e => onChange({ description: e.target.value })} /></label>
      </div>
      <div className="checks">
        <label><input type="checkbox" checked={node.requireEncryption} onChange={e => onChange({ requireEncryption: e.target.checked })} /> Encryption required</label>
        <label><input type="checkbox" checked={node.requireGhost} onChange={e => onChange({ requireGhost: e.target.checked })} /> Ghost required</label>
        <label><input type="checkbox" checked={node.fourEyes} onChange={e => onChange({ fourEyes: e.target.checked })} /> Four-eyes</label>
        <label><input type="checkbox" checked={node.killSwitchArmed} onChange={e => onChange({ killSwitchArmed: e.target.checked })} /> Kill switch armed</label>
        <label><input type="checkbox" checked={node.hsmBacked} onChange={e => onChange({ hsmBacked: e.target.checked })} /> HSM-backed keys</label>
        <label><input type="checkbox" checked={node.postQuantum} onChange={e => onChange({ postQuantum: e.target.checked })} /> Post-quantum</label>
        <label><input type="checkbox" checked={node.legalHold} onChange={e => onHold(e.target.checked)} /> Legal hold</label>
      </div>
      <h3>Files on the node</h3>
      <ul>
        {files.map(f => <li key={f.id}>{f.path} · {f.classification} · {f.checksum.slice(0, 10)}</li>)}
      </ul>
      <div className="row">
        <button onClick={onRestore}>Restore online</button>
        <button className="danger" onClick={onRemove}>Remove node</button>
      </div>
    </div>
  );
}

function LinkRow({
  link, nodes, onChange, onRemove
}: {
  link: MftLink;
  nodes: MftNode[];
  onChange: (patch: Partial<MftLink>) => void;
  onRemove: () => void;
}) {
  const name = (id: string) => nodes.find(n => n.id === id)?.name || id;
  return (
    <tr>
      <td>{name(link.from)}</td>
      <td>{name(link.to)}</td>
      <td><input type="checkbox" checked={link.requireEncryption} onChange={e => onChange({ requireEncryption: e.target.checked })} /></td>
      <td><input type="checkbox" checked={link.requireGhost} onChange={e => onChange({ requireGhost: e.target.checked })} /></td>
      <td><input type="number" value={link.maxFileMb} onChange={e => onChange({ maxFileMb: Number(e.target.value) })} /></td>
      <td>
        <select value={link.classificationMax} onChange={e => onChange({ classificationMax: e.target.value as Classification })}>
          {CLASSES.map(c => <option key={c}>{c}</option>)}
        </select>
      </td>
      <td><input type="number" value={link.bandwidthMbps} onChange={e => onChange({ bandwidthMbps: Number(e.target.value) })} /></td>
      <td><button onClick={onRemove}>Remove</button></td>
    </tr>
  );
}
