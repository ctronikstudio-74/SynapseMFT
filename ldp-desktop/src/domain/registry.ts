import type { RegistryEntry, SuiteState, VirtualFile } from './types';

const SENSITIVE_PATTERNS: { kind: string; re: RegExp }[] = [
  { kind: 'IBAN', re: /\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/i },
  { kind: 'PAN', re: /\b(?:\d[ -]*?){13,19}\b/ },
  { kind: 'EMAIL', re: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i },
  { kind: 'CF', re: /\b[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]\b/i },
  { kind: 'HEALTH', re: /\b(paziente|diagnosi|cartella clinica|hipaa|medical record)\b/i },
  { kind: 'SECRET', re: /\b(password|secret|private[_-]?key|pin)\b/i }
];

export function detectSensitive(file: VirtualFile): string[] {
  const text = `${file.name} ${file.path} ${file.payload || ''} ${file.classification}`;
  const kinds = SENSITIVE_PATTERNS.filter(p => p.re.test(text)).map(p => p.kind);
  if (file.classification === 'Restricted' || file.classification === 'Secret' || file.classification === 'Confidential') {
    if (!kinds.includes('CLASSIFIED')) kinds.push('CLASSIFIED');
  }
  return kinds;
}

export function catalogRegistry(state: SuiteState): SuiteState {
  const now = new Date().toISOString();
  const registry: RegistryEntry[] = state.files.filter(f => f.type === 'file').map(file => {
    const sensitiveKinds = detectSensitive(file);
    return {
      id: `reg-${file.id}`,
      fileId: file.id,
      nodeId: file.nodeId,
      name: file.name,
      path: file.path,
      checksum: file.checksum,
      classification: file.classification,
      size: file.size,
      modified: file.modified,
      sensitive: sensitiveKinds.length > 0,
      sensitiveKinds,
      catalogedAt: now
    };
  });
  return { ...state, registry };
}

export function searchRegistry(state: SuiteState, query: string): RegistryEntry[] {
  const q = query.trim().toLowerCase();
  const rows = state.registry?.length ? state.registry : catalogRegistry(state).registry || [];
  if (!q) return rows;
  return rows.filter(row =>
    [row.name, row.path, row.checksum, row.classification, row.nodeId, ...row.sensitiveKinds]
      .join(' ')
      .toLowerCase()
      .includes(q)
  );
}
