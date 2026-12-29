export interface CapabilityRow {
  area: string;
  component: string;
  status: 'present' | 'partial' | 'missing';
  note: string;
}

export const LDP_MFT_ASSESSMENT: CapabilityRow[] = [
  {
    area: 'Protocol',
    component: 'LDP-1 session (handshake, SACK, rekey, Close with file hash)',
    status: 'present',
    note: 'Ldp1Session transfers a payload and closes with the SHA-256 of the file. It is the transport engine of an MFT server.'
  },
  {
    area: 'Protocol',
    component: 'HybridPq1 profile (X25519 + ML-KEM-768, ML-DSA-65 identity)',
    status: 'present',
    note: 'Suitable for banking and dealer networks that require a pinned identity before the handshake.'
  },
  {
    area: 'Transport',
    component: 'UDP socket in the LDP-1 engine',
    status: 'present',
    note: 'Ldp1UdpTransport sends and receives LDP1 datagrams over UDP. The HybridPq1 loopback test passed.'
  },
  {
    area: 'File node',
    component: 'LDP-1 file plane (PUT/GET/LIST/TRANSFER/HASH)',
    status: 'present',
    note: 'The consoles materialize and transfer files with ldp_mft_cli over HybridPq1 sessions. Bytes do not travel in JSON.'
  },
  {
    area: 'File node',
    component: 'LDPFileOps / LDPFileTransmitter',
    status: 'partial',
    note: 'They exist as a draft of the previous protocol. They are not the supported LDP-1 path.'
  },
  {
    area: 'Identity',
    component: 'LDPIdentityServer (registry, revoke, schedule_transfer)',
    status: 'partial',
    note: 'It can register nodes and schedule a transfer by file mask. It is not connected to the desktop or to LDP-1.'
  },
  {
    area: 'Legal audit',
    component: 'LDPAuditLogger (hash chain + signature)',
    status: 'partial',
    note: 'It writes ldp_audit.log with the previous hash and signature. The desktop does not feed it during transfers.'
  },
  {
    area: 'Node security',
    component: 'LDPNodeController kill switch',
    status: 'partial',
    note: 'It handles a signed emergency signal. The KILL_SWITCH command is rejected by the JS agent.'
  },
  {
    area: 'Perimeter',
    component: 'LDPGatewayDMZ',
    status: 'present',
    note: 'ldp_dmz_gateway forwards only LDP1 datagrams from allow-listed IPs, with rate limiting and dropping of unrelated traffic.'
  },
  {
    area: 'MFT server',
    component: 'Assembled MFT server process (inbox/outbox, peer policy, LDP-1 listen)',
    status: 'present',
    note: 'ldp_mft_server listens for data and control on LDP-1 HybridPq1, admits peers from peers.map, and keeps inbox, ghost, and quarantine.'
  },
  {
    area: 'Access',
    component: 'Local IdP with hash, lockout, and session expiry',
    status: 'present',
    note: 'Passwords are not stored in clear text. Five failed attempts lock the account, and the session expires after 30 minutes.'
  },
  {
    area: 'Forensics',
    component: 'NTP-attested clock',
    status: 'present',
    note: 'The suite queries an NTP server and writes the attestation status into the forensic case file.'
  },
  {
    area: 'Governance',
    component: 'Ghost copies, four-eyes, retention, legal hold',
    status: 'present',
    note: 'The desktop suite creates ghosts, verifies checksums, and applies four-eyes, legal hold, and retention on network files.'
  },
  {
    area: 'Governance',
    component: 'RBAC, DLP, SLA, receipts, custody, quarantine, identity, auditor pack',
    status: 'present',
    note: 'Commercial console with role login, DLP checks at job creation, non-repudiation receipts, and auditor export.'
  },
  {
    area: 'Forensics',
    component: 'Cases, write-once evidence, hash integrity, provenance, freeze, forensic bag',
    status: 'present',
    note: 'The suite opens cases, collects SHA-256 snapshots, reconstructs the timeline, detects tampering, and seals the case file.'
  },
  {
    area: 'Forensics',
    component: 'Write-blocker, seal verification, network acquisition, journal, tamper quarantine',
    status: 'present',
    note: 'Freeze blocks transfers, the seal can be recomputed, altered files go to quarantine, and the case file includes the journal and a network image.'
  },
  {
    area: 'Desktop',
    component: 'Visual definition of MFT nodes and network',
    status: 'present',
    note: 'Both consoles define nodes, policy, schedules, and live transfers with ghost and checksum.'
  },
  {
    area: 'Scheduler',
    component: 'Scheduler with next run, retry, pause, and recurrence',
    status: 'present',
    note: 'Immediate, once, hourly, daily, weekly, monthly, business days, end of day, window, and 5-field cron. Recurring jobs reschedule after completion.'
  },
  {
    area: 'Queues',
    component: 'Proprietary in/out/dead queues and RabbitMQ, Kafka, IBM MQ brokers',
    status: 'present',
    note: 'The proprietary queue is the default. The central server also publishes and consumes on RabbitMQ, Apache Kafka, and IBM MQ REST.'
  },
  {
    area: 'MFT server',
    component: 'Peer-to-peer mode or client toward the central orchestrator',
    status: 'present',
    note: 'In P2P the console schedules and transfers. In CENTRAL the service on port 3010 runs the scheduler, queues, and LDP-1; the console monitors heartbeat, running jobs, and history.'
  },
  {
    area: 'Ghost',
    component: 'Original file lock, ghost transfer, and release after SHA-256',
    status: 'present',
    note: 'The source file stays locked during the transfer. The ghost is released only after checksum verification.'
  },
  {
    area: 'Registry',
    component: 'File catalog, metadata, classification, sensitive data, and search',
    status: 'present',
    note: 'Every file enters the registry with checksum, class, and IBAN, PAN, email, tax-code, and health-data indicators.'
  },
  {
    area: 'Backup',
    component: 'Encrypted backup of critical transfers and verified restore',
    status: 'present',
    note: 'Ghost or classified jobs produce LOCAL, ARCHIVE, or DR backups. Restore recomputes SHA-256 before putting the file back in the inbox.'
  },
  {
    area: 'Compliance',
    component: 'Automated SOX, GDPR, PCI-DSS, HIPAA, Basel III, MiFID II checks',
    status: 'present',
    note: 'The console runs checks on jobs, nodes, and the audit chain. It does not replace an external certification.'
  }
];

export function assessmentSummary(): { present: number; partial: number; missing: number; canDefineServer: boolean } {
  const present = LDP_MFT_ASSESSMENT.filter(r => r.status === 'present').length;
  const partial = LDP_MFT_ASSESSMENT.filter(r => r.status === 'partial').length;
  const missing = LDP_MFT_ASSESSMENT.filter(r => r.status === 'missing').length;
  return {
    present,
    partial,
    missing,
    canDefineServer: true
  };
}
