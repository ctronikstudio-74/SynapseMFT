export type NodeRole =
  | 'HEADQUARTERS'
  | 'REGIONAL_HUB'
  | 'BRANCH'
  | 'DEALER'
  | 'BANK_CORE'
  | 'BANK_CORRESPONDENT'
  | 'DMZ_GATEWAY'
  | 'ARCHIVE'
  | 'DR_SITE'
  | 'REGULATOR'
  | 'PARTNER';

export type NodeStatus =
  | 'ONLINE'
  | 'OFFLINE'
  | 'TRANSFERRING'
  | 'COMPROMISED'
  | 'QUARANTINE'
  | 'MAINTENANCE';

export type LdpProfile = 'Classic' | 'HybridPq1';
export type Classification = 'Public' | 'Internal' | 'Confidential' | 'Restricted' | 'Secret';
export type TransferPattern = 'POINT_TO_POINT' | 'FAN_OUT' | 'FAN_IN' | 'STORE_AND_FORWARD' | 'BROADCAST_HUB';
export type RuntimeMode = 'P2P' | 'CENTRAL';
export type QueueBackend = 'PROPRIETARY' | 'RABBITMQ' | 'KAFKA' | 'IBMMQ';

export interface QueueMessage {
  id: string;
  queue: 'IN' | 'OUT' | 'DEAD';
  jobId: string;
  backend: QueueBackend;
  status: 'READY' | 'DONE' | 'FAILED';
  attempts: number;
  enqueuedAt: string;
  payload: string;
}

export interface QueueConfig {
  backend: QueueBackend;
  rabbitUrl?: string;
  kafkaBrokers?: string;
  mqUrl?: string;
  mqQueueManager?: string;
  mqUser?: string;
  mqPassword?: string;
}

export type ScheduleKind =
  | 'IMMEDIATE'
  | 'ONCE'
  | 'HOURLY'
  | 'DAILY'
  | 'WEEKLY'
  | 'MONTHLY'
  | 'BUSINESS_DAYS'
  | 'END_OF_DAY'
  | 'CRON'
  | 'CALENDAR_WINDOW';

export type TransferStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'SCHEDULED'
  | 'QUEUED'
  | 'IN_PROGRESS'
  | 'VERIFYING'
  | 'COMPLETED'
  | 'FAILED'
  | 'REJECTED'
  | 'QUARANTINED'
  | 'HELD';

export type GhostStatus =
  | 'Created'
  | 'Locked'
  | 'Transferring'
  | 'Verifying'
  | 'Verified'
  | 'Released'
  | 'Failed'
  | 'Expired';

export type SuiteView =
  | 'dashboard'
  | 'desktop'
  | 'nodes'
  | 'network'
  | 'transfers'
  | 'scheduler'
  | 'queues'
  | 'registry'
  | 'backup'
  | 'ghosts'
  | 'audit'
  | 'compliance'
  | 'approvals'
  | 'alerts'
  | 'receipts'
  | 'custody'
  | 'quarantine'
  | 'identities'
  | 'reports'
  | 'forensics'
  | 'usecases'
  | 'assessment';

export type OperatorRole = 'admin' | 'operator' | 'approver' | 'auditor' | 'investigator';

export type Permission =
  | 'transfer.create'
  | 'transfer.execute'
  | 'transfer.approve'
  | 'node.edit'
  | 'node.kill'
  | 'runtime.manage'
  | 'retention.run'
  | 'backup.restore'
  | 'registry.search'
  | 'quarantine.release'
  | 'report.export'
  | 'identity.manage'
  | 'forensic.open'
  | 'forensic.collect'
  | 'forensic.seal'
  | 'forensic.export';

export interface MftNode {
  id: string;
  name: string;
  x: number;
  y: number;
  status: NodeStatus;
  ip: string;
  listenPort: number;
  description: string;
  role: NodeRole;
  organization: string;
  site: string;
  ldpProfile: LdpProfile;
  inboxPath: string;
  outboxPath: string;
  quarantinePath: string;
  archivePath: string;
  bandwidthMbps: number;
  retentionDays: number;
  requireEncryption: boolean;
  requireGhost: boolean;
  fourEyes: boolean;
  killSwitchArmed: boolean;
  hsmBacked: boolean;
  postQuantum: boolean;
  legalHold: boolean;
  forensicHold: boolean;
  users: string[];
  allowedPeers: string[];
}

export interface MftLink {
  id: string;
  from: string;
  to: string;
  bidirectional: boolean;
  requireEncryption: boolean;
  requireGhost: boolean;
  maxFileMb: number;
  allowedExtensions: string[];
  classificationMax: Classification;
  bandwidthMbps: number;
  viaGatewayId?: string;
}

export interface VirtualFile {
  id: string;
  nodeId: string;
  name: string;
  type: 'file' | 'folder';
  path: string;
  size: number;
  modified: string;
  encrypted: boolean;
  classification: Classification;
  checksum: string;
  legalHold: boolean;
  forensicHold: boolean;
  quarantined: boolean;
  locked?: boolean;
  payload?: string;
}

export interface RegistryEntry {
  id: string;
  fileId: string;
  nodeId: string;
  name: string;
  path: string;
  checksum: string;
  classification: Classification;
  size: number;
  modified: string;
  sensitive: boolean;
  sensitiveKinds: string[];
  catalogedAt: string;
}

export interface BackupRecord {
  id: string;
  transferId: string;
  nodeId: string;
  fileName: string;
  path: string;
  checksum: string;
  encryptedPayload: string;
  storage: 'LOCAL' | 'ARCHIVE' | 'DR';
  retentionDays: number;
  createdAt: string;
  verified: boolean;
}

export interface ScheduleSpec {
  kind: ScheduleKind;
  onceAt?: string;
  cron?: string;
  windowStart?: string;
  windowEnd?: string;
  timezone: string;
  retryLimit: number;
  retryDelayMin: number;
}

export interface TransferJob {
  id: string;
  name: string;
  fromNode: string;
  toNodes: string[];
  files: string[];
  pattern: TransferPattern;
  status: TransferStatus;
  schedule: ScheduleSpec;
  classification: Classification;
  requireGhost: boolean;
  requireApproval: boolean;
  approvedBy: string[];
  createdBy: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  lastError?: string;
  retries: number;
  useCaseId?: string;
  legalBasis: string;
  checksumExpected?: string;
  nextRunAt?: string;
  lastRunAt?: string;
  paused?: boolean;
}

export interface FileGhost {
  id: string;
  transferId: string;
  nodeId: string;
  originalPath: string;
  ghostPath: string;
  checksum: string;
  fileSize: number;
  status: GhostStatus;
  createdAt: string;
  verifiedAt?: string;
  releasedAt?: string;
  verificationAttempts: number;
  locked: boolean;
  notes?: string;
}

export interface AuditEvent {
  id: string;
  at: string;
  actor: string;
  action: string;
  target: string;
  status: string;
  prevHash: string;
  hash: string;
  signature?: string;
  legalCategory: 'ACCESS' | 'TRANSFER' | 'APPROVAL' | 'CONFIG' | 'RETENTION' | 'SECURITY' | 'GHOST' | 'FORENSIC';
}

export interface ComplianceFinding {
  id: string;
  framework: 'SOX' | 'GDPR' | 'PCI-DSS' | 'HIPAA' | 'BASEL-III' | 'MIFID-II' | 'BANKING' | 'RETENTION';
  severity: 'info' | 'warn' | 'fail';
  message: string;
  transferId?: string;
  nodeId?: string;
}

export interface ComplianceReport {
  generatedAt: string;
  passed: boolean;
  findings: ComplianceFinding[];
}

export interface OperatorAccount {
  id: string;
  displayName: string;
  role: OperatorRole;
  pin?: string;
  secretSalt?: string;
  secretHash?: string;
  failedAttempts?: number;
  lockedUntil?: string | null;
}

export interface ClockAttestation {
  status: 'ATTESTED' | 'UNATTESTED';
  source: string;
  localTime: string;
  ntpTime: string | null;
  offsetMs: number | null;
  message: string;
}

export interface SuiteAlert {
  id: string;
  at: string;
  severity: 'info' | 'warn' | 'fail';
  source: string;
  message: string;
  acknowledged: boolean;
}

export interface Incident {
  id: string;
  at: string;
  kind: 'KILL_SWITCH' | 'GHOST_FAIL' | 'TRANSFER_FAIL' | 'SLA_BREACH' | 'DLP' | 'TAMPER' | 'AUDIT_BREAK';
  target: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'CLOSED';
  summary: string;
}

export interface TransferReceipt {
  id: string;
  transferId: string;
  issuedAt: string;
  fromNode: string;
  toNodes: string[];
  files: { path: string; checksum: string; size: number }[];
  ghostReleased: boolean;
  createdBy: string;
  approvedBy: string[];
  legalBasis: string;
  auditTip: string;
  slaMet: boolean;
  body: string;
}

export interface CustodyEvent {
  id: string;
  at: string;
  fileName: string;
  checksum: string;
  nodeId: string;
  transferId?: string;
  actor: string;
  action: 'SEEDED' | 'SENT' | 'RECEIVED' | 'GHOST_LOCKED' | 'GHOST_RELEASED' | 'QUARANTINED' | 'RETAINED' | 'ARCHIVED';
}

export type ForensicSubject = 'TRANSFER' | 'NODE' | 'FILE' | 'INCIDENT' | 'CHECKSUM' | 'NETWORK';
export type ForensicCaseStatus = 'OPEN' | 'SEALED' | 'CLOSED';
export type EvidenceKind = 'FILE_SNAPSHOT' | 'GHOST' | 'RECEIPT' | 'AUDIT_SLICE' | 'CUSTODY' | 'IDENTITY' | 'INTEGRITY' | 'TIMELINE' | 'JOURNAL' | 'NETWORK_IMAGE';

export interface ForensicCase {
  id: string;
  title: string;
  openedAt: string;
  openedBy: string;
  status: ForensicCaseStatus;
  subject: ForensicSubject;
  subjectId: string;
  notes: string;
  legalBasis: string;
  sealedAt?: string;
  sealedBy?: string;
  bagHash?: string;
}

export interface EvidenceItem {
  id: string;
  caseId: string;
  collectedAt: string;
  collector: string;
  kind: EvidenceKind;
  exhibit: string;
  label: string;
  sha256: string;
  size: number;
  sourceRef: string;
  payload?: string;
  prevHash: string;
  hash: string;
  sealed: boolean;
}

export interface IntegrityFinding {
  id: string;
  at: string;
  target: string;
  expected: string;
  actual: string;
  status: 'MATCH' | 'MISMATCH' | 'MISSING';
  message: string;
}

export interface ProvenanceHit {
  kind: string;
  ref: string;
  nodeId: string;
  checksum: string;
  at: string;
  label: string;
}

export interface TimelineRow {
  at: string;
  source: string;
  actor: string;
  action: string;
  target: string;
  detail: string;
}

export interface SealVerification {
  ok: boolean;
  caseId: string;
  expected: string;
  actual: string;
  brokenAt?: string;
  message: string;
}

export interface NodeIdentity {
  nodeId: string;
  fingerprint: string;
  profile: LdpProfile;
  issuedAt: string;
  expiresAt: string;
  status: 'VALID' | 'EXPIRING' | 'EXPIRED' | 'REVOKED';
}

export interface SuiteState {
  networkName: string;
  useCaseId: string;
  operator: string;
  sessionOperator: string | null;
  sessionExpiresAt?: string | null;
  clock?: ClockAttestation | null;
  slaMinutes: number;
  nodes: MftNode[];
  links: MftLink[];
  files: VirtualFile[];
  transfers: TransferJob[];
  ghosts: FileGhost[];
  audit: AuditEvent[];
  operators: OperatorAccount[];
  alerts: SuiteAlert[];
  incidents: Incident[];
  receipts: TransferReceipt[];
  custody: CustodyEvent[];
  identities: NodeIdentity[];
  cases: ForensicCase[];
  evidence: EvidenceItem[];
  integrity: IntegrityFinding[];
  selectedNodeId: string | null;
  connectFromId: string | null;
  runtimeMode?: RuntimeMode;
  orchestratorUrl?: string;
  queueConfig?: QueueConfig;
  queues?: { backend: QueueBackend; inbound: QueueMessage[]; outbound: QueueMessage[]; dead: QueueMessage[] };
  orchestrator?: { online: boolean; heartbeat?: string; running: string[]; lastError?: string };
  registry?: RegistryEntry[];
  backups?: BackupRecord[];
}

export interface TransferRequest {
  name: string;
  fromNode: string;
  toNodes: string[];
  files: string[];
  pattern: TransferPattern;
  schedule: ScheduleSpec;
  classification: Classification;
  requireGhost: boolean;
  requireApproval: boolean;
  createdBy: string;
  legalBasis: string;
  useCaseId?: string;
}
