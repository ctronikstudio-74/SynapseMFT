using System.Collections.Generic;
using System.Linq;
using LDPDesktop.Models;

namespace LDPDesktop.Domain
{
    public static class Assessment
    {
        public static List<CapabilityRow> Rows { get; } = new()
        {
            Row("Protocol", "LDP-1 session (handshake, SACK, rekey, Close with file hash)", "present", "Ldp1Session transfers a payload and closes with the file SHA-256. It is the transport engine of an MFT server."),
            Row("Protocol", "HybridPq1 profile (X25519 + ML-KEM-768, ML-DSA-65 identity)", "present", "Suitable for banking and dealer networks that require a pinned identity before the handshake."),
            Row("Transport", "UDP sockets in the LDP-1 engine", "present", "Ldp1UdpTransport sends and receives LDP1 datagrams over UDP. The HybridPq1 loopback test passed."),
            Row("File node", "LDP-1 file plane (PUT/GET/LIST/TRANSFER/HASH)", "present", "The consoles materialize and transfer files with ldp_mft_cli over HybridPq1 sessions. Bytes do not travel in JSON."),
            Row("File node", "LDPFileOps / LDPFileTransmitter", "partial", "They exist as a draft of the previous protocol. They are not the supported LDP-1 path."),
            Row("Identity", "LDPIdentityServer (registry, revoke, schedule_transfer)", "partial", "It can register nodes and schedule a transfer by file mask. It is not connected to the desktop or to LDP-1."),
            Row("Legal audit", "LDPAuditLogger (hash chain + signature)", "partial", "It writes ldp_audit.log with previous hash and signature. The desktop does not feed it during transfers."),
            Row("Node security", "LDPNodeController kill switch", "partial", "It handles a signed emergency signal. The KILL_SWITCH command is rejected by the JS agent."),
            Row("Perimeter", "LDPGatewayDMZ", "present", "ldp_dmz_gateway forwards only LDP1 datagrams from allow-listed IPs, with rate limiting and drop of unrelated traffic."),
            Row("MFT server", "Assembled MFT server process (inbox/outbox, peer policy, LDP-1 listen)", "present", "ldp_mft_server listens for data and control on LDP-1 HybridPq1, admits peers from peers.map, and keeps inbox, ghost, and quarantine."),
            Row("Access", "Local IdP with hash, lockout, and session expiry", "present", "Passwords are not stored in clear text. Five failed attempts lock the account, and the session expires after 30 minutes."),
            Row("Forensics", "NTP-attested clock", "present", "The suite queries an NTP server and writes the attestation status into the forensic case file."),
            Row("Governance", "Ghost copies, four-eyes, retention, legal hold", "present", "The desktop suite creates ghosts, verifies checksums, and applies four-eyes, legal hold, and retention on network files."),
            Row("Governance", "RBAC, DLP, SLA, receipts, custody, quarantine, identity, auditor pack", "present", "Commercial console with role login, DLP checks at job creation, non-repudiation receipts, and auditor export."),
            Row("Forensics", "Cases, write-once evidence, hash integrity, provenance, freeze, forensic bag", "present", "The suite opens cases, collects SHA-256 snapshots, reconstructs the timeline, detects tampering, and seals the case file."),
            Row("Forensics", "Write-blocker, seal verification, network acquisition, journal, tamper quarantine", "present", "Freeze blocks transfers, the seal can be recomputed, altered files go to quarantine, and the case file includes the journal and a network image."),
            Row("Desktop", "Visual definition of MFT nodes and network", "present", "Both consoles define nodes, policy, schedules, and live transfers with ghost and checksum."),
            Row("Scheduler", "Scheduler with next run, retry, pause, and recurrence", "present", "Immediate, once, hourly, daily, weekly, monthly, business days, end of day, window, and 5-field cron. Recurring jobs reschedule after completion."),
            Row("Queues", "Proprietary in/out/dead queues and RabbitMQ, Kafka, IBM MQ brokers", "present", "The proprietary queue is the default. The central server also publishes and consumes on RabbitMQ, Apache Kafka, and IBM MQ REST."),
            Row("MFT server", "Peer-to-peer mode or client toward a central orchestrator", "present", "In P2P the console schedules and transfers. In CENTRAL the service on port 3010 runs the scheduler, queues, and LDP-1; the console monitors heartbeat, in-progress jobs, and history."),
            Row("Ghost", "Original file lock, ghost transfer, and release after SHA-256", "present", "The source file stays locked during transfer. The ghost is released only after checksum verification."),
            Row("Registry", "File catalog, metadata, classification, sensitive data, and search", "present", "Every file enters the registry with checksum, class, and IBAN, PAN, email, tax-code, and health-data indicators."),
            Row("Backup", "Encrypted backup of critical transfers and restore with verification", "present", "Ghost or classified jobs produce LOCAL, ARCHIVE, or DR backups. Restore recomputes SHA-256 before putting the file back in the inbox."),
            Row("Compliance", "Automated SOX, GDPR, PCI-DSS, HIPAA, Basel III, MiFID II checks", "present", "The console runs the checks on jobs, nodes, and the audit chain. This does not replace external certification.")
        };

        public static (int Present, int Partial, int Missing) Summary() =>
            (Rows.Count(r => r.Status == "present"), Rows.Count(r => r.Status == "partial"), Rows.Count(r => r.Status == "missing"));

        private static CapabilityRow Row(string area, string component, string status, string note) =>
            new() { Area = area, Component = component, Status = status, Note = note };
    }
}
