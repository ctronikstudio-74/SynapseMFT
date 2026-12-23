using System;
using System.Linq;
using System.Text;
using LDPDesktop.Models;

namespace LDPDesktop.Domain
{
    public static class Backup
    {
        public static string Protect(string payload, string checksum)
        {
            var bytes = Encoding.UTF8.GetBytes(payload);
            var key = Encoding.UTF8.GetBytes(MftEngine.Sha256Hex($"synapse-backup|{checksum}"));
            var hex = new StringBuilder(bytes.Length * 2);
            for (var i = 0; i < bytes.Length; i++)
                hex.Append((bytes[i] ^ key[i % key.Length]).ToString("x2"));
            return hex.ToString();
        }

        public static string Unprotect(string hex, string checksum)
        {
            var key = Encoding.UTF8.GetBytes(MftEngine.Sha256Hex($"synapse-backup|{checksum}"));
            var bytes = new byte[hex.Length / 2];
            for (var i = 0; i < bytes.Length; i++)
                bytes[i] = (byte)(Convert.ToByte(hex.Substring(i * 2, 2), 16) ^ key[i % key.Length]);
            return Encoding.UTF8.GetString(bytes);
        }

        public static void BackupCritical(SuiteState state, TransferJob job)
        {
            var critical = job.RequireGhost || job.Classification is "Confidential" or "Restricted" or "Secret";
            if (!critical) return;
            foreach (var path in job.Files)
            {
                var file = state.Files.FirstOrDefault(f => f.NodeId == job.FromNode && f.Path == path);
                if (file == null) continue;
                var node = state.Nodes.FirstOrDefault(n => n.Id == job.FromNode);
                var payload = file.Payload ?? file.Checksum;
                state.Backups.Add(new BackupRecord
                {
                    Id = MftEngine.NextId("bak"),
                    TransferId = job.Id,
                    NodeId = job.FromNode,
                    FileName = file.Name,
                    Path = file.Path,
                    Checksum = file.Checksum,
                    EncryptedPayload = Protect(payload, file.Checksum),
                    Storage = node?.Role == "DR_SITE" ? "DR" : node?.Role == "ARCHIVE" ? "ARCHIVE" : "LOCAL",
                    RetentionDays = node?.RetentionDays > 0 ? node.RetentionDays : 3650,
                    CreatedAt = DateTime.UtcNow.ToString("o"),
                    Verified = file.Payload == null || MftEngine.Sha256Hex(file.Payload) == file.Checksum
                });
            }
            MftEngine.AppendAudit(state, state.Operator, "BACKUP_CREATE", job.Id, "OK", "RETENTION");
        }

        public static void Restore(SuiteState state, string backupId)
        {
            if (!Governance.Can(state, "backup.restore")) throw new InvalidOperationException("Permission backup.restore denied");
            var backup = state.Backups.FirstOrDefault(b => b.Id == backupId) ?? throw new InvalidOperationException("Backup missing");
            var payload = Unprotect(backup.EncryptedPayload, backup.Checksum);
            if (MftEngine.Sha256Hex(payload) != backup.Checksum) throw new InvalidOperationException("Restore failed: checksum differs from the backup");
            var node = state.Nodes.FirstOrDefault(n => n.Id == backup.NodeId);
            state.Files.Add(new VirtualFile
            {
                Id = MftEngine.NextId("file"),
                NodeId = backup.NodeId,
                Name = backup.FileName,
                Type = "file",
                Path = $"{(node?.InboxPath ?? "/inbox").TrimEnd('/')}/restored-{backup.FileName}",
                Size = payload.Length,
                Modified = DateTime.UtcNow.ToString("o"),
                Encrypted = true,
                Classification = "Internal",
                Checksum = backup.Checksum,
                Payload = payload
            });
            backup.Verified = true;
            Registry.Catalog(state);
            MftEngine.AppendAudit(state, state.Operator, "BACKUP_RESTORE", backup.Id, "OK", "RETENTION");
        }
    }
}
