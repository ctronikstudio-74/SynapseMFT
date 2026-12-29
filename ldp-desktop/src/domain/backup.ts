import { sha256Hex } from './sha256';
import type { BackupRecord, SuiteState, TransferJob } from './types';

let seq = 1;
function bakId(): string {
  seq += 1;
  return `bak-${Date.now().toString(36)}-${seq}`;
}

export function protectPayload(payload: string, checksum: string): string {
  const bytes = new TextEncoder().encode(payload);
  const key = new TextEncoder().encode(sha256Hex(`synapse-backup|${checksum}`));
  return Array.from(bytes, (b, i) => (b ^ key[i % key.length]).toString(16).padStart(2, '0')).join('');
}

export function unprotectPayload(hex: string, checksum: string): string {
  const key = new TextEncoder().encode(sha256Hex(`synapse-backup|${checksum}`));
  const bytes = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16) ^ key[i % key.length];
  }
  return new TextDecoder().decode(bytes);
}

function critical(job: TransferJob): boolean {
  return job.requireGhost || job.classification === 'Confidential' || job.classification === 'Restricted' || job.classification === 'Secret';
}

export function backupCriticalTransfer(state: SuiteState, job: TransferJob): SuiteState {
  if (!critical(job)) return { ...state, backups: state.backups || [] };
  const backups = [...(state.backups || [])];
  for (const path of job.files) {
    const file = state.files.find(f => f.nodeId === job.fromNode && f.path === path);
    if (!file) continue;
    const node = state.nodes.find(n => n.id === job.fromNode);
    const payload = file.payload || file.checksum;
    const record: BackupRecord = {
      id: bakId(),
      transferId: job.id,
      nodeId: job.fromNode,
      fileName: file.name,
      path: file.path,
      checksum: file.checksum,
      encryptedPayload: protectPayload(payload, file.checksum),
      storage: node?.role === 'DR_SITE' ? 'DR' : node?.role === 'ARCHIVE' ? 'ARCHIVE' : 'LOCAL',
      retentionDays: node?.retentionDays || 3650,
      createdAt: new Date().toISOString(),
      verified: file.payload ? sha256Hex(file.payload) === file.checksum : true
    };
    backups.push(record);
  }
  return { ...state, backups };
}

export function ensureBackups(state: SuiteState): SuiteState {
  return { ...state, backups: state.backups || [] };
}
