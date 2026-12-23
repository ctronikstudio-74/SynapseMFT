using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using LDPDesktop.Models;

namespace LDPDesktop.Domain
{
    public static class Governance
    {
        private static readonly Dictionary<string, string[]> RolePerms = new()
        {
            ["admin"] = new[] { "transfer.create", "transfer.execute", "transfer.approve", "node.edit", "node.kill", "runtime.manage", "retention.run", "backup.restore", "registry.search", "quarantine.release", "report.export", "identity.manage", "forensic.open", "forensic.collect", "forensic.seal", "forensic.export" },
            ["operator"] = new[] { "transfer.create", "transfer.execute", "runtime.manage", "report.export", "registry.search" },
            ["approver"] = new[] { "transfer.approve", "report.export", "registry.search" },
            ["auditor"] = new[] { "report.export", "forensic.export", "registry.search" },
            ["investigator"] = new[] { "forensic.open", "forensic.collect", "forensic.seal", "forensic.export", "report.export" }
        };

        private static readonly Dictionary<string, string> DemoSecrets = new()
        {
            ["admin"] = "0000",
            ["operatore.a"] = "1111",
            ["operatore.b"] = "1111",
            ["auditor"] = "2222",
            ["forense"] = "3333"
        };

        public static string SaltFor(string id) => Sha256Hex(id + "|synapse-mft-idp-salt")[..16];

        public static string HashSecret(string id, string secret, string? salt = null)
        {
            salt ??= SaltFor(id);
            return Sha256Hex($"{salt}|{secret}|synapse-mft-idp");
        }

        private static string Sha256Hex(string text)
        {
            var hash = SHA256.HashData(Encoding.UTF8.GetBytes(text));
            return Convert.ToHexString(hash).ToLowerInvariant();
        }

        public static void SealOperator(OperatorAccount op)
        {
            if (string.IsNullOrEmpty(op.SecretSalt)) op.SecretSalt = SaltFor(op.Id);
            if (string.IsNullOrEmpty(op.SecretHash))
            {
                var secret = !string.IsNullOrEmpty(op.Pin) ? op.Pin : (DemoSecrets.TryGetValue(op.Id, out var demo) ? demo : "");
                op.SecretHash = HashSecret(op.Id, secret, op.SecretSalt);
            }
            op.Pin = "";
        }

        public static List<OperatorAccount> DefaultOperators()
        {
            var list = new List<OperatorAccount>
            {
                new() { Id = "admin", DisplayName = "Administrator", Role = "admin" },
                new() { Id = "operatore.a", DisplayName = "Operator A", Role = "operator" },
                new() { Id = "operatore.b", DisplayName = "Approver B", Role = "approver" },
                new() { Id = "auditor", DisplayName = "Auditor", Role = "auditor" },
                new() { Id = "forense", DisplayName = "Forensic examiner", Role = "investigator" }
            };
            foreach (var op in list) SealOperator(op);
            return list;
        }

        public static SuiteState EnsureCommercialState(SuiteState state)
        {
            if (state.Operators.Count == 0) state.Operators = DefaultOperators();
            foreach (var def in DefaultOperators())
            {
                var existing = state.Operators.FirstOrDefault(o => o.Id == def.Id);
                if (existing == null) state.Operators.Add(def);
                else existing.DisplayName = def.DisplayName;
            }
            foreach (var op in state.Operators) SealOperator(op);
            state.NetworkName = state.NetworkName switch
            {
                "Rete MFT LDP" => "LDP MFT network",
                "Rete interbancaria LDP" => "LDP interbank network",
                "Rete dealer OEM" => "OEM dealer network",
                "Rete agenzia e filiali" => "Agency and branch network",
                _ => state.NetworkName
            };
            foreach (var node in state.Nodes)
                if (node.Name.StartsWith("Nodo ")) node.Name = "Node " + node.Name[5..];
            if (state.Clock != null && state.Clock.Message == "Orologio attestato NTP")
                state.Clock.Message = "NTP-attested clock";
            if (state.Identities.Count == 0) state.Identities = SeedIdentities(state);
            if (state.SlaMinutes <= 0) state.SlaMinutes = 60;
            state.Cases ??= new();
            state.Evidence ??= new();
            state.Integrity ??= new();
            if (string.IsNullOrEmpty(state.RuntimeMode)) state.RuntimeMode = "P2P";
            if (string.IsNullOrEmpty(state.OrchestratorUrl)) state.OrchestratorUrl = "http://localhost:3010";
            if (string.IsNullOrEmpty(state.QueueBackend)) state.QueueBackend = "PROPRIETARY";
            state.QueueInbound ??= new();
            state.QueueOutbound ??= new();
            state.QueueDead ??= new();
            state.Registry ??= new();
            state.Backups ??= new();
            Registry.Catalog(state);
            if (state.Custody.Count == 0)
            {
                foreach (var file in state.Files.Where(f => f.Type == "file"))
                {
                    state.Custody.Add(new CustodyEvent
                    {
                        Id = MftEngine.NextId("cus"),
                        At = file.Modified,
                        FileName = file.Name,
                        Checksum = file.Checksum,
                        NodeId = file.NodeId,
                        Actor = "system",
                        Action = "SEEDED"
                    });
                }
            }
            return state;
        }

        public static OperatorAccount? CurrentOperator(SuiteState state)
        {
            var id = state.SessionOperator ?? state.Operator;
            return state.Operators.FirstOrDefault(o => o.Id == id);
        }

        public static bool SessionAlive(SuiteState state)
        {
            if (string.IsNullOrEmpty(state.SessionOperator)) return false;
            if (string.IsNullOrEmpty(state.SessionExpiresAt)) return true;
            return DateTime.Parse(state.SessionExpiresAt).ToUniversalTime() > DateTime.UtcNow;
        }

        public static bool Can(SuiteState state, string permission)
        {
            var op = CurrentOperator(state);
            if (op == null || !SessionAlive(state)) return false;
            return RolePerms.TryGetValue(op.Role, out var perms) && perms.Contains(permission);
        }

        public static void Login(SuiteState state, string operatorId, string secret)
        {
            EnsureCommercialState(state);
            var op = state.Operators.FirstOrDefault(o => o.Id == operatorId);
            if (op == null) throw new InvalidOperationException("Invalid credentials");
            if (!string.IsNullOrEmpty(op.LockedUntil) && DateTime.Parse(op.LockedUntil).ToUniversalTime() > DateTime.UtcNow)
                throw new InvalidOperationException("IdP account temporarily locked");
            if (HashSecret(op.Id, secret, op.SecretSalt) != op.SecretHash)
            {
                op.FailedAttempts++;
                if (op.FailedAttempts >= 5) op.LockedUntil = DateTime.UtcNow.AddMinutes(1).ToString("o");
                throw new InvalidOperationException(op.FailedAttempts >= 5 ? "IdP account temporarily locked" : "Invalid credentials");
            }
            op.FailedAttempts = 0;
            op.LockedUntil = null;
            state.Operator = op.Id;
            state.SessionOperator = op.Id;
            state.SessionExpiresAt = DateTime.UtcNow.AddMinutes(30).ToString("o");
            MftEngine.AppendAudit(state, op.Id, "ACCESS_LOGIN", op.Id, op.Role, "ACCESS");
        }

        public static void Logout(SuiteState state)
        {
            var actor = state.SessionOperator ?? state.Operator;
            state.SessionOperator = null;
            state.SessionExpiresAt = null;
            MftEngine.AppendAudit(state, actor, "ACCESS_LOGOUT", actor, "OK", "ACCESS");
        }

        public static string RoleLabelOp(string role) => role switch
        {
            "admin" => "Administrator",
            "operator" => "Operator",
            "approver" => "Approver",
            "auditor" => "Auditor",
            "investigator" => "Forensic examiner",
            _ => role
        };

        private static List<NodeIdentity> SeedIdentities(SuiteState state)
        {
            var issued = DateTime.UtcNow;
            var expires = issued.AddDays(365);
            return state.Nodes.Select(node => new NodeIdentity
            {
                NodeId = node.Id,
                Fingerprint = MftEngine.Sha256Hex($"{node.Id}|{node.Name}|{node.LdpProfile}|{node.Organization}"),
                Profile = node.LdpProfile,
                IssuedAt = issued.ToString("o"),
                ExpiresAt = expires.ToString("o"),
                Status = "VALID"
            }).ToList();
        }

        public static void RefreshIdentities(SuiteState state, DateTime? now = null)
        {
            var at = now ?? DateTime.UtcNow;
            var known = state.Identities.Select(i => i.NodeId).ToHashSet();
            foreach (var extra in SeedIdentities(new SuiteState { Nodes = state.Nodes.Where(n => !known.Contains(n.Id)).ToList() }))
                state.Identities.Add(extra);
            foreach (var id in state.Identities)
            {
                if (id.Status == "REVOKED") continue;
                if (!DateTime.TryParse(id.ExpiresAt, out var exp)) continue;
                var days = (exp.ToUniversalTime() - at.ToUniversalTime()).TotalDays;
                id.Status = days < 0 ? "EXPIRED" : days < 30 ? "EXPIRING" : "VALID";
            }
        }

        public static void RevokeIdentity(SuiteState state, string nodeId)
        {
            if (!Can(state, "identity.manage")) throw new InvalidOperationException("Permission identity.manage denied");
            var id = state.Identities.FirstOrDefault(i => i.NodeId == nodeId);
            if (id != null) id.Status = "REVOKED";
            MftEngine.AppendAudit(state, state.Operator, "IDENTITY_REVOKE", nodeId, "REVOKED", "SECURITY");
        }

        private static bool SlaMet(TransferJob job, int slaMinutes)
        {
            if (string.IsNullOrEmpty(job.CompletedAt)) return false;
            if (!DateTime.TryParse(job.StartedAt ?? job.CreatedAt, out var start)) return false;
            if (!DateTime.TryParse(job.CompletedAt, out var end)) return false;
            return (end - start).TotalMinutes <= slaMinutes;
        }

        public static void IssueReceipt(SuiteState state, string transferId)
        {
            var job = state.Transfers.FirstOrDefault(t => t.Id == transferId);
            if (job == null || job.Status != "COMPLETED") return;
            if (state.Receipts.Any(r => r.TransferId == transferId)) return;
            var files = job.Files.Select(path =>
            {
                var file = state.Files.FirstOrDefault(f => f.NodeId == job.FromNode && f.Path == path);
                return new ReceiptFile { Path = path, Checksum = file?.Checksum ?? "", Size = file?.Size ?? 0 };
            }).ToList();
            var ghosts = state.Ghosts.Where(g => g.TransferId == job.Id).ToList();
            var ghostReleased = !job.RequireGhost || (ghosts.Count > 0 && ghosts.All(g => g.Status == "Released"));
            var auditTip = state.Audit.Count == 0 ? "0" : state.Audit[^1].Hash;
            var met = SlaMet(job, state.SlaMinutes);
            var receipt = new TransferReceipt
            {
                Id = MftEngine.NextId("rcp"),
                TransferId = job.Id,
                IssuedAt = DateTime.UtcNow.ToString("o"),
                FromNode = job.FromNode,
                ToNodes = new List<string>(job.ToNodes),
                Files = files,
                GhostReleased = ghostReleased,
                CreatedBy = job.CreatedBy,
                ApprovedBy = new List<string>(job.ApprovedBy),
                LegalBasis = job.LegalBasis,
                AuditTip = auditTip,
                SlaMet = met
            };
            receipt.Body = string.Join("\n", new[]
            {
                "SYNAPSE MFT TRANSFER RECEIPT",
                $"Receipt: {receipt.Id}",
                $"Transfer: {job.Id} {job.Name}",
                $"From: {job.FromNode} To: {string.Join(",", job.ToNodes)}",
                $"File: {string.Join(" | ", files.Select(f => $"{f.Path} {f.Checksum}"))}",
                $"Ghost released: {(ghostReleased ? "YES" : "NO")}",
                $"Created by: {job.CreatedBy} Approved by: {(job.ApprovedBy.Count == 0 ? "-" : string.Join(",", job.ApprovedBy))}",
                $"Legal basis: {job.LegalBasis}",
                $"SLA met: {(met ? "YES" : "NO")}",
                $"Audit tip: {auditTip}"
            });
            state.Receipts.Add(receipt);
            foreach (var file in files)
            {
                var name = file.Path.Split('/').Last();
                state.Custody.Add(new CustodyEvent { Id = MftEngine.NextId("cus"), At = receipt.IssuedAt, FileName = name, Checksum = file.Checksum, NodeId = job.FromNode, TransferId = job.Id, Actor = state.Operator, Action = "SENT" });
                foreach (var dest in job.ToNodes)
                    state.Custody.Add(new CustodyEvent { Id = MftEngine.NextId("cus"), At = receipt.IssuedAt, FileName = name, Checksum = file.Checksum, NodeId = dest, TransferId = job.Id, Actor = state.Operator, Action = "RECEIVED" });
                if (ghostReleased)
                    state.Custody.Add(new CustodyEvent { Id = MftEngine.NextId("cus"), At = receipt.IssuedAt, FileName = name, Checksum = file.Checksum, NodeId = job.FromNode, TransferId = job.Id, Actor = state.Operator, Action = "GHOST_RELEASED" });
            }
            MftEngine.AppendAudit(state, state.Operator, "RECEIPT_ISSUE", receipt.Id, job.Id, "TRANSFER");
            if (!met) OpenIncident(state, "SLA_BREACH", job.Id, $"SLA exceeded for {job.Name}");
        }

        public static void OpenIncident(SuiteState state, string kind, string target, string summary)
        {
            if (state.Incidents.Any(i => i.Target == target && i.Kind == kind && i.Status != "CLOSED")) return;
            state.Incidents.Add(new Incident
            {
                Id = MftEngine.NextId("inc"),
                At = DateTime.UtcNow.ToString("o"),
                Kind = kind,
                Target = target,
                Status = "OPEN",
                Summary = summary
            });
        }

        public static void AcknowledgeIncident(SuiteState state, string incidentId)
        {
            var incident = state.Incidents.FirstOrDefault(i => i.Id == incidentId);
            if (incident != null) incident.Status = "ACKNOWLEDGED";
        }

        public static void CloseIncident(SuiteState state, string incidentId)
        {
            var incident = state.Incidents.FirstOrDefault(i => i.Id == incidentId);
            if (incident != null) incident.Status = "CLOSED";
        }

        public static List<SuiteAlert> CollectAlerts(SuiteState state)
        {
            var at = DateTime.UtcNow.ToString("o");
            var alerts = new List<SuiteAlert>();
            void Push(string severity, string source, string message) =>
                alerts.Add(new SuiteAlert { Id = $"{source}-{message}", At = at, Severity = severity, Source = source, Message = message });
            foreach (var job in state.Transfers)
            {
                if (job.Status == "FAILED") Push("fail", job.Id, $"Transfer failed: {job.Name}");
                if (job.Status == "PENDING_APPROVAL") Push("warn", job.Id, $"Awaiting four-eyes: {job.Name}");
                if (job.Status == "QUARANTINED") Push("fail", job.Id, $"Job in quarantine: {job.Name}");
            }
            foreach (var ghost in state.Ghosts.Where(g => g.Status == "Failed"))
                Push("fail", ghost.Id, $"Ghost failed {ghost.OriginalPath}");
            foreach (var node in state.Nodes.Where(n => n.Status is "COMPROMISED" or "QUARANTINE"))
                Push("fail", node.Id, $"Node isolated: {node.Name}");
            foreach (var id in state.Identities.Where(i => i.Status is "EXPIRING" or "EXPIRED" or "REVOKED"))
                Push(id.Status == "EXPIRING" ? "warn" : "fail", id.NodeId, $"Identity {id.Status.ToLowerInvariant()} node {id.NodeId}");
            if (!MftEngine.RunCompliance(state).Passed) Push("fail", "compliance", "Compliance with failed checks");
            if (!MftEngine.VerifyAuditChain(state).Ok) Push("fail", "audit", "Audit chain broken");
            return alerts;
        }

        public static void RefreshAlerts(SuiteState state)
        {
            var previous = state.Alerts.ToDictionary(a => a.Id, a => a.Acknowledged);
            state.Alerts = CollectAlerts(state);
            foreach (var alert in state.Alerts)
                if (previous.TryGetValue(alert.Id, out var ack)) alert.Acknowledged = ack;
        }

        public static void AcknowledgeAlert(SuiteState state, string alertId)
        {
            var alert = state.Alerts.FirstOrDefault(a => a.Id == alertId);
            if (alert != null) alert.Acknowledged = true;
        }

        public static (int SuccessRate, int Completed, int Failed, int Breaches, int OpenIncidents, int OpenAlerts, int Receipts) SlaSnapshot(SuiteState state)
        {
            var done = state.Transfers.Where(t => t.Status == "COMPLETED").ToList();
            var failed = state.Transfers.Count(t => t.Status == "FAILED");
            var breaches = done.Count(t => !SlaMet(t, state.SlaMinutes));
            var successRate = state.Transfers.Count == 0 ? 100 : (int)Math.Round(done.Count * 100.0 / state.Transfers.Count);
            return (successRate, done.Count, failed, breaches, state.Incidents.Count(i => i.Status != "CLOSED"), state.Alerts.Count(a => !a.Acknowledged), state.Receipts.Count);
        }

        public static void ReleaseQuarantine(SuiteState state, string transferId)
        {
            if (!Can(state, "quarantine.release")) throw new InvalidOperationException("Permission quarantine.release denied");
            var job = state.Transfers.FirstOrDefault(t => t.Id == transferId);
            if (job == null || job.Status != "QUARANTINED") return;
            var nodesOk = new[] { job.FromNode }.Concat(job.ToNodes).All(id =>
            {
                var node = state.Nodes.FirstOrDefault(n => n.Id == id);
                return node != null && node.Status is not "COMPROMISED" and not "QUARANTINE";
            });
            if (!nodesOk) throw new InvalidOperationException("Restore the nodes before releasing quarantine");
            job.Status = "QUEUED";
            job.LastError = null;
            MftEngine.AppendAudit(state, state.Operator, "QUARANTINE_RELEASE", transferId, "QUEUED", "SECURITY");
        }

        public static void RunRetention(SuiteState state, DateTime? now = null)
        {
            if (!Can(state, "retention.run")) throw new InvalidOperationException("Permission retention.run denied");
            var at = now ?? DateTime.UtcNow;
            var archived = 0;
            foreach (var file in state.Files)
            {
                var node = state.Nodes.FirstOrDefault(n => n.Id == file.NodeId);
                if (node == null || file.LegalHold || node.LegalHold || file.ForensicHold || node.ForensicHold || file.Quarantined) continue;
                if (!DateTime.TryParse(file.Modified, out var modified)) continue;
                var ageDays = (at.ToUniversalTime() - modified.ToUniversalTime()).TotalDays;
                if (ageDays < node.RetentionDays) continue;
                file.Path = $"{node.ArchivePath.TrimEnd('/')}/{file.Name}";
                archived++;
                state.Custody.Add(new CustodyEvent
                {
                    Id = MftEngine.NextId("cus"),
                    At = at.ToString("o"),
                    FileName = file.Name,
                    Checksum = file.Checksum,
                    NodeId = file.NodeId,
                    Actor = state.Operator,
                    Action = "ARCHIVED"
                });
            }
            MftEngine.AppendAudit(state, state.Operator, "RETENTION_RUN", state.NetworkName, archived.ToString(), "RETENTION");
        }

        public static string ExportNetworkDefinition(SuiteState state) =>
            JsonSerializer.Serialize(new
            {
                product = "SynapseMFT Governance Suite",
                core = "LDP open source",
                exportedAt = DateTime.UtcNow.ToString("o"),
                networkName = state.NetworkName,
                useCaseId = state.UseCaseId,
                slaMinutes = state.SlaMinutes,
                nodes = state.Nodes,
                links = state.Links,
                identities = state.Identities
            }, new JsonSerializerOptions { WriteIndented = true });

        public static string ExportAuditorPack(SuiteState state)
        {
            var compliance = MftEngine.RunCompliance(state);
            var chain = MftEngine.VerifyAuditChain(state);
            var lines = new List<string>
            {
                "SYNAPSE MFT AUDITOR PACK",
                $"Network: {state.NetworkName}",
                $"Generated: {DateTime.UtcNow:o}",
                $"Audit chain: {(chain.Ok ? "INTACT" : "BROKEN")}",
                $"Compliance: {(compliance.Passed ? "PASS" : "FAIL")}",
                "",
                "== RECEIPTS =="
            };
            lines.AddRange(state.Receipts.Select(r => r.Body));
            lines.Add("");
            lines.Add("== INCIDENTS ==");
            lines.AddRange(state.Incidents.Select(i => $"{i.At}|{i.Kind}|{i.Target}|{i.Status}|{i.Summary}"));
            lines.Add("");
            lines.Add("== COMPLIANCE ==");
            lines.AddRange(compliance.Findings.Select(f => $"{f.Framework}|{f.Severity}|{f.Message}"));
            lines.Add("");
            lines.Add("== LEGAL LOG ==");
            lines.Add(MftEngine.ExportLegalLog(state));
            return string.Join("\n", lines);
        }

        public static void Sync(SuiteState state)
        {
            EnsureCommercialState(state);
            RefreshIdentities(state);
            foreach (var job in state.Transfers.ToList())
            {
                if (job.Status == "COMPLETED") IssueReceipt(state, job.Id);
                if (job.Status == "FAILED")
                    OpenIncident(state, (job.LastError ?? "").Contains("ghost", StringComparison.OrdinalIgnoreCase) ? "GHOST_FAIL" : "TRANSFER_FAIL", job.Id, job.LastError ?? job.Name);
                if (job.Status == "QUARANTINED") OpenIncident(state, "KILL_SWITCH", job.Id, job.LastError ?? "Job in quarantine");
            }
            foreach (var node in state.Nodes.Where(n => n.Status == "COMPROMISED"))
                OpenIncident(state, "KILL_SWITCH", node.Id, $"Kill switch on {node.Name}");
            RefreshAlerts(state);
        }
    }
}
