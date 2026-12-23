using System;
using System.Collections.Generic;

namespace LDPDesktop.Models
{
    public class MftNode
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public double X { get; set; }
        public double Y { get; set; }
        public string Status { get; set; } = "ONLINE";
        public string Ip { get; set; } = "127.0.0.1";
        public int ListenPort { get; set; } = 8888;
        public string Description { get; set; } = "";
        public string Role { get; set; } = "BRANCH";
        public string Organization { get; set; } = "";
        public string Site { get; set; } = "";
        public string LdpProfile { get; set; } = "HybridPq1";
        public string InboxPath { get; set; } = "/inbox";
        public string OutboxPath { get; set; } = "/outbox";
        public string QuarantinePath { get; set; } = "/quarantine";
        public string ArchivePath { get; set; } = "/archive";
        public int BandwidthMbps { get; set; } = 100;
        public int RetentionDays { get; set; } = 3650;
        public bool RequireEncryption { get; set; } = true;
        public bool RequireGhost { get; set; } = true;
        public bool FourEyes { get; set; }
        public bool KillSwitchArmed { get; set; } = true;
        public bool HsmBacked { get; set; }
        public bool PostQuantum { get; set; } = true;
        public bool LegalHold { get; set; }
        public bool ForensicHold { get; set; }
        public List<string> Users { get; set; } = new();
        public List<string> AllowedPeers { get; set; } = new();
    }

    public class MftLink
    {
        public string Id { get; set; } = "";
        public string From { get; set; } = "";
        public string To { get; set; } = "";
        public bool Bidirectional { get; set; } = true;
        public bool RequireEncryption { get; set; } = true;
        public bool RequireGhost { get; set; } = true;
        public int MaxFileMb { get; set; } = 512;
        public List<string> AllowedExtensions { get; set; } = new();
        public string ClassificationMax { get; set; } = "Secret";
        public int BandwidthMbps { get; set; } = 50;
        public string? ViaGatewayId { get; set; }
    }

    public class VirtualFile
    {
        public string Id { get; set; } = "";
        public string NodeId { get; set; } = "";
        public string Name { get; set; } = "";
        public string Type { get; set; } = "file";
        public string Path { get; set; } = "";
        public int Size { get; set; }
        public string Modified { get; set; } = "";
        public bool Encrypted { get; set; } = true;
        public string Classification { get; set; } = "Internal";
        public string Checksum { get; set; } = "";
        public bool LegalHold { get; set; }
        public bool ForensicHold { get; set; }
        public bool Quarantined { get; set; }
        public bool Locked { get; set; }
        public string? Payload { get; set; }
    }

    public class RegistryEntry
    {
        public string Id { get; set; } = "";
        public string FileId { get; set; } = "";
        public string NodeId { get; set; } = "";
        public string Name { get; set; } = "";
        public string Path { get; set; } = "";
        public string Checksum { get; set; } = "";
        public string Classification { get; set; } = "Internal";
        public int Size { get; set; }
        public string Modified { get; set; } = "";
        public bool Sensitive { get; set; }
        public List<string> SensitiveKinds { get; set; } = new();
        public string CatalogedAt { get; set; } = "";
    }

    public class BackupRecord
    {
        public string Id { get; set; } = "";
        public string TransferId { get; set; } = "";
        public string NodeId { get; set; } = "";
        public string FileName { get; set; } = "";
        public string Path { get; set; } = "";
        public string Checksum { get; set; } = "";
        public string EncryptedPayload { get; set; } = "";
        public string Storage { get; set; } = "LOCAL";
        public int RetentionDays { get; set; } = 3650;
        public string CreatedAt { get; set; } = "";
        public bool Verified { get; set; }
    }

    public class ScheduleSpec
    {
        public string Kind { get; set; } = "IMMEDIATE";
        public string? OnceAt { get; set; }
        public string? Cron { get; set; }
        public string WindowStart { get; set; } = "08:00";
        public string WindowEnd { get; set; } = "18:00";
        public string Timezone { get; set; } = "Europe/Rome";
        public int RetryLimit { get; set; } = 3;
        public int RetryDelayMin { get; set; } = 15;
    }

    public class TransferJob
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public string FromNode { get; set; } = "";
        public List<string> ToNodes { get; set; } = new();
        public List<string> Files { get; set; } = new();
        public string Pattern { get; set; } = "POINT_TO_POINT";
        public string Status { get; set; } = "DRAFT";
        public ScheduleSpec Schedule { get; set; } = new();
        public string Classification { get; set; } = "Internal";
        public bool RequireGhost { get; set; } = true;
        public bool RequireApproval { get; set; }
        public List<string> ApprovedBy { get; set; } = new();
        public string CreatedBy { get; set; } = "";
        public string CreatedAt { get; set; } = "";
        public string? StartedAt { get; set; }
        public string? CompletedAt { get; set; }
        public string? LastError { get; set; }
        public int Retries { get; set; }
        public string? UseCaseId { get; set; }
        public string LegalBasis { get; set; } = "";
        public string? NextRunAt { get; set; }
        public string? LastRunAt { get; set; }
        public bool Paused { get; set; }
    }

    public class QueueMessage
    {
        public string Id { get; set; } = "";
        public string Queue { get; set; } = "IN";
        public string JobId { get; set; } = "";
        public string Backend { get; set; } = "PROPRIETARY";
        public string Status { get; set; } = "READY";
        public int Attempts { get; set; }
        public string EnqueuedAt { get; set; } = "";
        public string Payload { get; set; } = "";
    }

    public class FileGhost
    {
        public string Id { get; set; } = "";
        public string TransferId { get; set; } = "";
        public string NodeId { get; set; } = "";
        public string OriginalPath { get; set; } = "";
        public string GhostPath { get; set; } = "";
        public string Checksum { get; set; } = "";
        public int FileSize { get; set; }
        public string Status { get; set; } = "Created";
        public string CreatedAt { get; set; } = "";
        public string? VerifiedAt { get; set; }
        public string? ReleasedAt { get; set; }
        public int VerificationAttempts { get; set; }
        public bool Locked { get; set; }
        public string? Notes { get; set; }
    }

    public class AuditEvent
    {
        public string Id { get; set; } = "";
        public string At { get; set; } = "";
        public string Actor { get; set; } = "";
        public string Action { get; set; } = "";
        public string Target { get; set; } = "";
        public string Status { get; set; } = "";
        public string PrevHash { get; set; } = "";
        public string Hash { get; set; } = "";
        public string? Signature { get; set; }
        public string LegalCategory { get; set; } = "CONFIG";
    }

    public class ComplianceFinding
    {
        public string Id { get; set; } = "";
        public string Framework { get; set; } = "";
        public string Severity { get; set; } = "info";
        public string Message { get; set; } = "";
        public string? TransferId { get; set; }
        public string? NodeId { get; set; }
    }

    public class ComplianceReport
    {
        public string GeneratedAt { get; set; } = "";
        public bool Passed { get; set; }
        public List<ComplianceFinding> Findings { get; set; } = new();
    }

    public class OperatorAccount
    {
        public string Id { get; set; } = "";
        public string DisplayName { get; set; } = "";
        public string Role { get; set; } = "operator";
        public string Pin { get; set; } = "";
        public string SecretSalt { get; set; } = "";
        public string SecretHash { get; set; } = "";
        public int FailedAttempts { get; set; }
        public string? LockedUntil { get; set; }
    }

    public class ClockAttestation
    {
        public string Status { get; set; } = "UNATTESTED";
        public string Source { get; set; } = "";
        public string LocalTime { get; set; } = "";
        public string? NtpTime { get; set; }
        public int? OffsetMs { get; set; }
        public string Message { get; set; } = "";
    }

    public class SuiteAlert
    {
        public string Id { get; set; } = "";
        public string At { get; set; } = "";
        public string Severity { get; set; } = "info";
        public string Source { get; set; } = "";
        public string Message { get; set; } = "";
        public bool Acknowledged { get; set; }
    }

    public class Incident
    {
        public string Id { get; set; } = "";
        public string At { get; set; } = "";
        public string Kind { get; set; } = "TRANSFER_FAIL";
        public string Target { get; set; } = "";
        public string Status { get; set; } = "OPEN";
        public string Summary { get; set; } = "";
    }

    public class ReceiptFile
    {
        public string Path { get; set; } = "";
        public string Checksum { get; set; } = "";
        public int Size { get; set; }
    }

    public class TransferReceipt
    {
        public string Id { get; set; } = "";
        public string TransferId { get; set; } = "";
        public string IssuedAt { get; set; } = "";
        public string FromNode { get; set; } = "";
        public List<string> ToNodes { get; set; } = new();
        public List<ReceiptFile> Files { get; set; } = new();
        public bool GhostReleased { get; set; }
        public string CreatedBy { get; set; } = "";
        public List<string> ApprovedBy { get; set; } = new();
        public string LegalBasis { get; set; } = "";
        public string AuditTip { get; set; } = "";
        public bool SlaMet { get; set; }
        public string Body { get; set; } = "";
    }

    public class CustodyEvent
    {
        public string Id { get; set; } = "";
        public string At { get; set; } = "";
        public string FileName { get; set; } = "";
        public string Checksum { get; set; } = "";
        public string NodeId { get; set; } = "";
        public string? TransferId { get; set; }
        public string Actor { get; set; } = "";
        public string Action { get; set; } = "SEEDED";
    }

    public class ForensicCase
    {
        public string Id { get; set; } = "";
        public string Title { get; set; } = "";
        public string OpenedAt { get; set; } = "";
        public string OpenedBy { get; set; } = "";
        public string Status { get; set; } = "OPEN";
        public string Subject { get; set; } = "NETWORK";
        public string SubjectId { get; set; } = "";
        public string Notes { get; set; } = "";
        public string LegalBasis { get; set; } = "";
        public string? SealedAt { get; set; }
        public string? SealedBy { get; set; }
        public string? BagHash { get; set; }
    }

    public class EvidenceItem
    {
        public string Id { get; set; } = "";
        public string CaseId { get; set; } = "";
        public string CollectedAt { get; set; } = "";
        public string Collector { get; set; } = "";
        public string Kind { get; set; } = "FILE_SNAPSHOT";
        public string Exhibit { get; set; } = "";
        public string Label { get; set; } = "";
        public string Sha256 { get; set; } = "";
        public int Size { get; set; }
        public string SourceRef { get; set; } = "";
        public string? Payload { get; set; }
        public string PrevHash { get; set; } = "0";
        public string Hash { get; set; } = "";
        public bool Sealed { get; set; }
    }

    public class IntegrityFinding
    {
        public string Id { get; set; } = "";
        public string At { get; set; } = "";
        public string Target { get; set; } = "";
        public string Expected { get; set; } = "";
        public string Actual { get; set; } = "";
        public string Status { get; set; } = "MATCH";
        public string Message { get; set; } = "";
    }

    public class ProvenanceHit
    {
        public string Kind { get; set; } = "";
        public string Ref { get; set; } = "";
        public string NodeId { get; set; } = "";
        public string Checksum { get; set; } = "";
        public string At { get; set; } = "";
        public string Label { get; set; } = "";
    }

    public class TimelineRow
    {
        public string At { get; set; } = "";
        public string Source { get; set; } = "";
        public string Actor { get; set; } = "";
        public string Action { get; set; } = "";
        public string Target { get; set; } = "";
        public string Detail { get; set; } = "";
    }

    public class SealVerification
    {
        public bool Ok { get; set; }
        public string CaseId { get; set; } = "";
        public string Expected { get; set; } = "";
        public string Actual { get; set; } = "";
        public string? BrokenAt { get; set; }
        public string Message { get; set; } = "";
    }

    public class NodeIdentity
    {
        public string NodeId { get; set; } = "";
        public string Fingerprint { get; set; } = "";
        public string Profile { get; set; } = "HybridPq1";
        public string IssuedAt { get; set; } = "";
        public string ExpiresAt { get; set; } = "";
        public string Status { get; set; } = "VALID";
    }

    public class SuiteState
    {
        public string NetworkName { get; set; } = "LDP MFT network";
        public string UseCaseId { get; set; } = "custom";
        public string Operator { get; set; } = "operatore.a";
        public string? SessionOperator { get; set; }
        public string? SessionExpiresAt { get; set; }
        public ClockAttestation? Clock { get; set; }
        public int SlaMinutes { get; set; } = 60;
        public List<MftNode> Nodes { get; set; } = new();
        public List<MftLink> Links { get; set; } = new();
        public List<VirtualFile> Files { get; set; } = new();
        public List<TransferJob> Transfers { get; set; } = new();
        public List<FileGhost> Ghosts { get; set; } = new();
        public List<AuditEvent> Audit { get; set; } = new();
        public List<OperatorAccount> Operators { get; set; } = new();
        public List<SuiteAlert> Alerts { get; set; } = new();
        public List<Incident> Incidents { get; set; } = new();
        public List<TransferReceipt> Receipts { get; set; } = new();
        public List<CustodyEvent> Custody { get; set; } = new();
        public List<NodeIdentity> Identities { get; set; } = new();
        public List<ForensicCase> Cases { get; set; } = new();
        public List<EvidenceItem> Evidence { get; set; } = new();
        public List<IntegrityFinding> Integrity { get; set; } = new();
        public string? SelectedNodeId { get; set; }
        public string? ConnectFromId { get; set; }
        public string RuntimeMode { get; set; } = "P2P";
        public string OrchestratorUrl { get; set; } = "http://localhost:3010";
        public string QueueBackend { get; set; } = "PROPRIETARY";
        public string RabbitUrl { get; set; } = "amqp://localhost";
        public string KafkaBrokers { get; set; } = "localhost:9092";
        public string MqUrl { get; set; } = "https://localhost:9443";
        public List<QueueMessage> QueueInbound { get; set; } = new();
        public List<QueueMessage> QueueOutbound { get; set; } = new();
        public List<QueueMessage> QueueDead { get; set; } = new();
        public string? OrchestratorHeartbeat { get; set; }
        public bool OrchestratorOnline { get; set; }
        public List<RegistryEntry> Registry { get; set; } = new();
        public List<BackupRecord> Backups { get; set; } = new();
    }

    public class TransferRequest
    {
        public string Name { get; set; } = "";
        public string FromNode { get; set; } = "";
        public List<string> ToNodes { get; set; } = new();
        public List<string> Files { get; set; } = new();
        public string Pattern { get; set; } = "POINT_TO_POINT";
        public ScheduleSpec Schedule { get; set; } = new();
        public string Classification { get; set; } = "Internal";
        public bool RequireGhost { get; set; } = true;
        public bool RequireApproval { get; set; }
        public string CreatedBy { get; set; } = "";
        public string LegalBasis { get; set; } = "";
        public string? UseCaseId { get; set; }
    }

    public class UseCaseTemplate
    {
        public string Id { get; set; } = "";
        public string Title { get; set; } = "";
        public string Sector { get; set; } = "";
        public string Summary { get; set; } = "";
        public List<string> Flows { get; set; } = new();
    }

    public class CapabilityRow
    {
        public string Area { get; set; } = "";
        public string Component { get; set; } = "";
        public string Status { get; set; } = "";
        public string Note { get; set; } = "";
    }
}
