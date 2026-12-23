using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using LDPDesktop.Models;

namespace LDPDesktop.Domain
{
    public static class MftEngine
    {
        private static int _seq = 1;
        private static readonly Dictionary<string, int> ClassRank = new()
        {
            ["Public"] = 0, ["Internal"] = 1, ["Confidential"] = 2, ["Restricted"] = 3, ["Secret"] = 4
        };

        public static string NextId(string prefix) => $"{prefix}-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds():x}-{++_seq}";

        public static string Sha256Hex(string message)
        {
            var hash = SHA256.HashData(Encoding.UTF8.GetBytes(message));
            return Convert.ToHexString(hash).ToLowerInvariant();
        }

        public static ScheduleSpec DefaultSchedule(string kind = "IMMEDIATE") => new()
        {
            Kind = kind,
            Timezone = "Europe/Rome",
            RetryLimit = 3,
            RetryDelayMin = 15,
            WindowStart = "08:00",
            WindowEnd = "18:00"
        };

        public static MftNode CreateNode(string id, string name, Action<MftNode>? configure = null)
        {
            int.TryParse(id, out var numeric);
            var node = new MftNode
            {
                Id = id,
                Name = name,
                X = 120,
                Y = 120,
                ListenPort = 8888 + numeric
            };
            configure?.Invoke(node);
            return node;
        }

        public static SuiteState EmptyState() => new();

        public static SuiteState AppendAudit(SuiteState state, string actor, string action, string target, string status, string legalCategory)
        {
            var prev = state.Audit.Count == 0 ? "0" : state.Audit[^1].Hash;
            var at = DateTime.UtcNow.ToString("o");
            var payload = $"{at}|{actor}|{action}|{target}|{status}|{prev}|{legalCategory}";
            state.Audit.Add(new AuditEvent
            {
                Id = NextId("aud"),
                At = at,
                Actor = actor,
                Action = action,
                Target = target,
                Status = status,
                PrevHash = prev,
                Hash = Sha256Hex(payload),
                Signature = Sha256Hex($"{Sha256Hex(payload)}|{actor}|SYNAPSE-MFT-AUDIT"),
                LegalCategory = legalCategory
            });
            return state;
        }

        public static (bool Ok, string? BrokenAt) VerifyAuditChain(SuiteState state)
        {
            var prev = "0";
            foreach (var ev in state.Audit)
            {
                var payload = $"{ev.At}|{ev.Actor}|{ev.Action}|{ev.Target}|{ev.Status}|{ev.PrevHash}|{ev.LegalCategory}";
                if (ev.PrevHash != prev || ev.Hash != Sha256Hex(payload)) return (false, ev.Id);
                if (!string.IsNullOrEmpty(ev.Signature) && ev.Signature != Sha256Hex($"{ev.Hash}|{ev.Actor}|SYNAPSE-MFT-AUDIT"))
                    return (false, ev.Id);
                prev = ev.Hash;
            }
            return (true, null);
        }

        public static SuiteState AddNode(SuiteState state, MftNode node)
        {
            state.Nodes.Add(node);
            return AppendAudit(state, state.Operator, "NODE_CREATE", node.Id, "OK", "CONFIG");
        }

        public static SuiteState UpdateNode(SuiteState state, string id, Action<MftNode> patch)
        {
            var node = state.Nodes.FirstOrDefault(n => n.Id == id);
            if (node != null) patch(node);
            return AppendAudit(state, state.Operator, "NODE_UPDATE", id, "OK", "CONFIG");
        }

        public static SuiteState RemoveNode(SuiteState state, string id)
        {
            state.Nodes.RemoveAll(n => n.Id == id);
            state.Links.RemoveAll(l => l.From == id || l.To == id);
            state.Files.RemoveAll(f => f.NodeId == id);
            if (state.SelectedNodeId == id) state.SelectedNodeId = null;
            return AppendAudit(state, state.Operator, "NODE_REMOVE", id, "OK", "CONFIG");
        }

        public static MftLink? FindLink(SuiteState state, string from, string to) =>
            state.Links.FirstOrDefault(l => (l.From == from && l.To == to) || (l.Bidirectional && l.From == to && l.To == from));

        public static SuiteState AddLink(SuiteState state, string from, string to)
        {
            if (from == to || FindLink(state, from, to) != null) return state;
            state.Links.Add(new MftLink { Id = NextId("lnk"), From = from, To = to });
            state.ConnectFromId = null;
            return AppendAudit(state, state.Operator, "LINK_CREATE", $"{from}->{to}", "OK", "CONFIG");
        }

        public static SuiteState RemoveLink(SuiteState state, string id)
        {
            state.Links.RemoveAll(l => l.Id == id);
            return AppendAudit(state, state.Operator, "LINK_REMOVE", id, "OK", "CONFIG");
        }

        public static SuiteState UpdateLink(SuiteState state, string id, Action<MftLink> patch)
        {
            var link = state.Links.FirstOrDefault(l => l.Id == id);
            if (link != null) patch(link);
            return state;
        }

        public static SuiteState SeedFile(SuiteState state, string nodeId, string name, string folder, string content, string classification = "Internal")
        {
            var path = $"{folder.TrimEnd('/')}/{name}";
            state.Files.Add(new VirtualFile
            {
                Id = NextId("file"),
                NodeId = nodeId,
                Name = name,
                Path = path,
                Size = content.Length,
                Modified = DateTime.UtcNow.ToString("o"),
                Classification = classification,
                Checksum = Sha256Hex(content),
                Payload = content
            });
            return state;
        }

        public static bool CanRoute(SuiteState state, string from, string to)
        {
            if (FindLink(state, from, to) != null) return true;
            var hops = state.Nodes.Where(n => n.Role is "DMZ_GATEWAY" or "REGIONAL_HUB" or "HEADQUARTERS" or "BANK_CORE");
            return hops.Any(g => FindLink(state, from, g.Id) != null && FindLink(state, g.Id, to) != null);
        }

        public static string? TransferBlockedReason(SuiteState state, string fromNode, List<string> toNodes, List<string> files)
        {
            var from = state.Nodes.FirstOrDefault(n => n.Id == fromNode);
            if (from?.ForensicHold == true) return $"Source node {from.Name} in forensic freeze: write-blocker active";
            foreach (var destId in toNodes)
            {
                var dest = state.Nodes.FirstOrDefault(n => n.Id == destId);
                if (dest?.ForensicHold == true) return $"Destination node {dest.Name} in forensic freeze: write-blocker active";
            }
            foreach (var path in files)
            {
                var file = state.Files.FirstOrDefault(f => f.NodeId == fromNode && f.Path == path);
                if (file?.Quarantined == true) return $"File {file.Name} in forensic quarantine";
            }
            return null;
        }

        public static TransferJob CreateTransfer(SuiteState state, TransferRequest req)
        {
            var from = state.Nodes.FirstOrDefault(n => n.Id == req.FromNode) ?? throw new InvalidOperationException("Source node does not exist");
            foreach (var dest in req.ToNodes)
            {
                if (state.Nodes.All(n => n.Id != dest)) throw new InvalidOperationException($"Destination node {dest} does not exist");
                if (!CanRoute(state, req.FromNode, dest)) throw new InvalidOperationException($"No LDP path from {req.FromNode} to {dest}");
            }
            var blocked = TransferBlockedReason(state, req.FromNode, req.ToNodes, req.Files);
            if (blocked != null) throw new InvalidOperationException(blocked);
            foreach (var path in req.Files)
            {
                var file = state.Files.FirstOrDefault(f => f.NodeId == req.FromNode && f.Path == path)
                    ?? throw new InvalidOperationException($"File {path} missing on the source node");
                if (file.Locked)
                    throw new InvalidOperationException($"File {file.Name} locked by a ghost transfer in progress");
                if (from.RequireEncryption && !file.Encrypted)
                    throw new InvalidOperationException($"DLP: {file.Name} is not encrypted on a node that requires encryption");
                foreach (var dest in req.ToNodes)
                {
                    var link = FindLink(state, req.FromNode, dest);
                    if (link == null) continue;
                    if (file.Size > link.MaxFileMb * 1024 * 1024)
                        throw new InvalidOperationException($"DLP: {file.Name} exceeds {link.MaxFileMb} MB on the link");
                    if (link.AllowedExtensions.Count > 0)
                    {
                        var ext = file.Name.Contains('.') ? file.Name.Split('.').Last().ToLowerInvariant() : "";
                        if (!link.AllowedExtensions.Select(e => e.Replace(".", "").ToLowerInvariant()).Contains(ext))
                            throw new InvalidOperationException($"DLP: extension .{ext} is not allowed on the link");
                    }
                    if (link.RequireEncryption && !file.Encrypted)
                        throw new InvalidOperationException("DLP: encryption is required on the link");
                }
            }

            var needsApproval = req.RequireApproval || from.FourEyes || req.Classification is "Restricted" or "Secret";
            var job = new TransferJob
            {
                Id = NextId("xfer"),
                Name = req.Name,
                FromNode = req.FromNode,
                ToNodes = req.ToNodes,
                Files = req.Files,
                Pattern = req.Pattern,
                Status = needsApproval ? "PENDING_APPROVAL" : req.Schedule.Kind == "IMMEDIATE" ? "QUEUED" : "SCHEDULED",
                Schedule = req.Schedule,
                Classification = req.Classification,
                RequireGhost = req.RequireGhost || from.RequireGhost,
                RequireApproval = needsApproval,
                CreatedBy = req.CreatedBy,
                CreatedAt = DateTime.UtcNow.ToString("o"),
                UseCaseId = req.UseCaseId,
                LegalBasis = req.LegalBasis
            };
            Scheduler.Stamp(job, DateTime.Now);
            state.Transfers.Add(job);
            state.QueueInbound.Add(new QueueMessage
            {
                Id = NextId("msg"),
                Queue = "IN",
                JobId = job.Id,
                Backend = state.QueueBackend,
                Status = "READY",
                EnqueuedAt = DateTime.UtcNow.ToString("o"),
                Payload = $"{job.FromNode}->{string.Join(",", job.ToNodes)}"
            });
            AppendAudit(state, req.CreatedBy, "TRANSFER_CREATE", job.Id, job.Status, "TRANSFER");
            return job;
        }

        public static SuiteState ApproveTransfer(SuiteState state, string transferId, string actor)
        {
            var job = state.Transfers.FirstOrDefault(t => t.Id == transferId);
            if (job == null || job.Status != "PENDING_APPROVAL") return state;
            if (actor == job.CreatedBy) return AppendAudit(state, actor, "TRANSFER_APPROVE", transferId, "DENIED_SELF", "APPROVAL");
            if (job.ApprovedBy.Contains(actor)) return state;
            job.ApprovedBy.Add(actor);
            job.Status = job.Schedule.Kind == "IMMEDIATE" ? "QUEUED" : "SCHEDULED";
            return AppendAudit(state, actor, "TRANSFER_APPROVE", transferId, job.Status, "APPROVAL");
        }

        public static SuiteState RejectTransfer(SuiteState state, string transferId, string actor, string reason)
        {
            var job = state.Transfers.FirstOrDefault(t => t.Id == transferId);
            if (job != null)
            {
                job.Status = "REJECTED";
                job.LastError = reason;
            }
            return AppendAudit(state, actor, "TRANSFER_REJECT", transferId, reason, "APPROVAL");
        }

        private static bool ScheduleDue(TransferJob job, DateTime now) => Scheduler.Due(job, now);

        public static SuiteState ExecuteTransfer(SuiteState state, string transferId)
        {
            var job = state.Transfers.FirstOrDefault(t => t.Id == transferId);
            if (job == null || job.Status is not ("QUEUED" or "SCHEDULED")) return state;
            var blocked = TransferBlockedReason(state, job.FromNode, job.ToNodes, job.Files);
            if (blocked != null)
            {
                job.Status = "FAILED";
                job.LastError = blocked;
                return AppendAudit(state, state.Operator, "TRANSFER_FAIL", transferId, "FORENSIC_HOLD", "FORENSIC");
            }
            var from = state.Nodes.FirstOrDefault(n => n.Id == job.FromNode);
            if (from == null || from.Status is "COMPROMISED" or "OFFLINE" or "QUARANTINE")
            {
                job.Status = "FAILED";
                job.LastError = "Source node is not operational";
                return AppendAudit(state, state.Operator, "TRANSFER_FAIL", transferId, "SOURCE_DOWN", "TRANSFER");
            }

            foreach (var destId in job.ToNodes)
            {
                var dest = state.Nodes.FirstOrDefault(n => n.Id == destId);
                if (dest == null || dest.Status is "COMPROMISED" or "QUARANTINE")
                {
                    job.Status = "FAILED";
                    job.LastError = $"Destination {destId} isolated";
                    return AppendAudit(state, state.Operator, "TRANSFER_FAIL", transferId, "DEST_ISOLATED", "TRANSFER");
                }
                if (dest.Status == "OFFLINE" && job.Pattern == "STORE_AND_FORWARD")
                {
                    job.Status = "HELD";
                    job.LastError = "Store-and-forward: destination offline";
                    return AppendAudit(state, state.Operator, "TRANSFER_HOLD", transferId, "DEST_OFFLINE", "TRANSFER");
                }
                var link = FindLink(state, job.FromNode, destId);
                if (link != null && ClassRank[job.Classification] > ClassRank[link.ClassificationMax])
                {
                    job.Status = "FAILED";
                    job.LastError = "Classification exceeds the link maximum";
                    return AppendAudit(state, state.Operator, "TRANSFER_FAIL", transferId, "CLASSIFICATION", "SECURITY");
                }
            }

            foreach (var n in state.Nodes.Where(n => n.Id == job.FromNode || job.ToNodes.Contains(n.Id)))
                n.Status = "TRANSFERRING";
            job.Status = "IN_PROGRESS";
            job.StartedAt = DateTime.UtcNow.ToString("o");
            AppendAudit(state, state.Operator, "TRANSFER_START", transferId, "LDP", "TRANSFER");

            if (job.RequireGhost)
            {
                foreach (var path in job.Files)
                {
                    var file = state.Files.FirstOrDefault(f => f.NodeId == job.FromNode && f.Path == path);
                    if (file == null) continue;
                    state.Ghosts.Add(new FileGhost
                    {
                        Id = NextId("gst"),
                        TransferId = job.Id,
                        NodeId = job.FromNode,
                        OriginalPath = file.Path,
                        GhostPath = $"/ghost/{job.Id}/{file.Name}",
                        Checksum = file.Checksum,
                        FileSize = file.Size,
                        Status = "Transferring",
                        CreatedAt = DateTime.UtcNow.ToString("o"),
                        Locked = true
                    });
                }
                foreach (var file in state.Files.Where(f => f.NodeId == job.FromNode && job.Files.Contains(f.Path)))
                    file.Locked = true;
                AppendAudit(state, state.Operator, "GHOST_CREATE", job.Id, state.Ghosts.Count(g => g.TransferId == job.Id).ToString(), "GHOST");
                AppendAudit(state, state.Operator, "FILE_LOCK", job.Id, string.Join(",", job.Files), "GHOST");
            }

            foreach (var destId in job.ToNodes)
            {
                var dest = state.Nodes.First(n => n.Id == destId);
                foreach (var path in job.Files)
                {
                    var file = state.Files.FirstOrDefault(f => f.NodeId == job.FromNode && f.Path == path);
                    if (file == null) continue;
                    state.Files.Add(new VirtualFile
                    {
                        Id = NextId("file"),
                        NodeId = destId,
                        Name = file.Name,
                        Path = $"{dest.InboxPath.TrimEnd('/')}/{file.Name}",
                        Size = file.Size,
                        Modified = DateTime.UtcNow.ToString("o"),
                        Encrypted = file.Encrypted,
                        Classification = file.Classification,
                        Checksum = file.Checksum,
                        Payload = file.Payload,
                        Quarantined = false,
                        ForensicHold = false
                    });
                }
            }

            job.Status = "VERIFYING";
            var ok = true;
            if (job.RequireGhost)
            {
                foreach (var ghost in state.Ghosts.Where(g => g.TransferId == job.Id))
                {
                    var fileName = ghost.OriginalPath.Split('/').Last();
                    var destOk = job.ToNodes.All(destId =>
                        state.Files.Any(f => f.NodeId == destId && f.Name == fileName && f.Checksum == ghost.Checksum));
                    ghost.VerificationAttempts++;
                    if (!destOk) ok = false;
                    ghost.Status = destOk ? "Verified" : "Failed";
                    if (destOk) ghost.VerifiedAt = DateTime.UtcNow.ToString("o");
                    ghost.Locked = !destOk;
                    ghost.Notes = destOk ? "Ghost checksum matches the delivered file" : "Destination checksum differs from the ghost";
                }
                AppendAudit(state, state.Operator, "GHOST_VERIFY", job.Id, ok ? "OK" : "FAIL", "GHOST");
                if (!ok)
                {
                    job.Status = "FAILED";
                    job.LastError = "Ghost verification failed";
                    job.CompletedAt = DateTime.UtcNow.ToString("o");
                    foreach (var n in state.Nodes.Where(n => n.Id == job.FromNode || job.ToNodes.Contains(n.Id)))
                        n.Status = "ONLINE";
                    UnlockSource(state, job);
                    return AppendAudit(state, state.Operator, "TRANSFER_FAIL", transferId, "GHOST", "GHOST");
                }
                foreach (var ghost in state.Ghosts.Where(g => g.TransferId == job.Id && g.Status == "Verified"))
                {
                    ghost.Status = "Released";
                    ghost.ReleasedAt = DateTime.UtcNow.ToString("o");
                    ghost.Locked = false;
                }
            }

            job.Status = "COMPLETED";
            job.CompletedAt = DateTime.UtcNow.ToString("o");
            foreach (var n in state.Nodes.Where(n => n.Id == job.FromNode || job.ToNodes.Contains(n.Id)))
                n.Status = "ONLINE";
            Scheduler.Reschedule(job, DateTime.Now);
            foreach (var msg in state.QueueInbound.Where(m => m.JobId == job.Id)) msg.Status = "DONE";
            state.QueueOutbound.Add(new QueueMessage
            {
                Id = NextId("msg"),
                Queue = "OUT",
                JobId = job.Id,
                Backend = state.QueueBackend,
                Status = "DONE",
                EnqueuedAt = DateTime.UtcNow.ToString("o"),
                Payload = job.Name
            });
            UnlockSource(state, job);
            Registry.Catalog(state);
            Backup.BackupCritical(state, job);
            return AppendAudit(state, state.Operator, "TRANSFER_COMPLETE", transferId, "OK", "TRANSFER");
        }

        public static void LockSource(SuiteState state, TransferJob job)
        {
            foreach (var file in state.Files.Where(f => f.NodeId == job.FromNode && job.Files.Contains(f.Path)))
                file.Locked = true;
        }

        public static void UnlockSource(SuiteState state, TransferJob job)
        {
            foreach (var file in state.Files.Where(f => f.NodeId == job.FromNode && job.Files.Contains(f.Path)))
                file.Locked = false;
        }

        public static SuiteState TickScheduler(SuiteState state, DateTime? now = null)
        {
            var clock = now ?? DateTime.Now;
            foreach (var job in state.Transfers)
            {
                Scheduler.TryRetry(job, clock);
                Scheduler.Stamp(job, DateTime.Now);
            }
            foreach (var job in state.Transfers.Where(j => j.Status == "HELD").ToList())
            {
                if (job.ToNodes.All(id => state.Nodes.FirstOrDefault(n => n.Id == id)?.Status == "ONLINE"))
                    job.Status = "QUEUED";
            }
            foreach (var job in state.Transfers.Where(j => ScheduleDue(j, clock)).ToList())
            {
                ExecuteTransfer(state, job.Id);
                if (job.Status == "FAILED" && job.Retries >= job.Schedule.RetryLimit)
                {
                    state.QueueDead.Add(new QueueMessage
                    {
                        Id = NextId("msg"),
                        Queue = "DEAD",
                        JobId = job.Id,
                        Backend = state.QueueBackend,
                        Status = "FAILED",
                        EnqueuedAt = DateTime.UtcNow.ToString("o"),
                        Payload = job.LastError ?? ""
                    });
                }
            }
            return state;
        }

        public static SuiteState IsolateNode(SuiteState state, string nodeId, string actor)
        {
            UpdateNode(state, nodeId, n => n.Status = "COMPROMISED");
            foreach (var job in state.Transfers.Where(t =>
                         (t.FromNode == nodeId || t.ToNodes.Contains(nodeId)) &&
                         t.Status is "QUEUED" or "SCHEDULED" or "IN_PROGRESS" or "PENDING_APPROVAL" or "HELD"))
            {
                job.Status = "QUARANTINED";
                job.LastError = "Node isolated by kill switch";
            }
            return AppendAudit(state, actor, "KILL_SWITCH", nodeId, "ISOLATED", "SECURITY");
        }

        public static SuiteState RestoreNode(SuiteState state, string nodeId, string actor)
        {
            UpdateNode(state, nodeId, n => n.Status = "ONLINE");
            return AppendAudit(state, actor, "NODE_RESTORE", nodeId, "ONLINE", "SECURITY");
        }

        public static SuiteState ApplyLegalHold(SuiteState state, string nodeId, bool hold)
        {
            UpdateNode(state, nodeId, n => n.LegalHold = hold);
            foreach (var file in state.Files.Where(f => f.NodeId == nodeId)) file.LegalHold = hold;
            return AppendAudit(state, state.Operator, hold ? "LEGAL_HOLD_ON" : "LEGAL_HOLD_OFF", nodeId, "OK", "RETENTION");
        }

        public static ComplianceReport RunCompliance(SuiteState state)
        {
            var findings = new List<ComplianceFinding>();
            var chain = VerifyAuditChain(state);
            findings.Add(new ComplianceFinding
            {
                Id = NextId("cmp"),
                Framework = "SOX",
                Severity = chain.Ok ? "info" : "fail",
                Message = chain.Ok ? "Audit chain intact" : $"Audit chain broken at {chain.BrokenAt}"
            });

            foreach (var job in state.Transfers.Where(t => t.Status == "COMPLETED"))
            {
                if (state.Audit.All(a => a.Target != job.Id))
                    findings.Add(new ComplianceFinding { Id = NextId("cmp"), Framework = "SOX", Severity = "fail", Message = $"Transfer {job.Id} has no audit", TransferId = job.Id });
                if (job.RequireGhost)
                {
                    var ghosts = state.Ghosts.Where(g => g.TransferId == job.Id).ToList();
                    if (ghosts.Count == 0 || ghosts.Any(g => g.Status is not ("Released" or "Verified")))
                        findings.Add(new ComplianceFinding { Id = NextId("cmp"), Framework = "BANKING", Severity = "fail", Message = $"Transfer {job.Id} has no verified ghost", TransferId = job.Id });
                }
                if (job.RequireApproval && job.ApprovedBy.Count == 0)
                    findings.Add(new ComplianceFinding { Id = NextId("cmp"), Framework = "SOX", Severity = "fail", Message = $"Transfer {job.Id} completed without approval", TransferId = job.Id });
                if (job.Classification is "Confidential" or "Restricted" or "Secret" && !job.RequireGhost)
                    findings.Add(new ComplianceFinding { Id = NextId("cmp"), Framework = "GDPR", Severity = "warn", Message = $"Transfer {job.Id} classified without ghost", TransferId = job.Id });
                if (job.Classification is "Confidential" or "Restricted" or "Secret" && string.IsNullOrEmpty(job.LegalBasis))
                    findings.Add(new ComplianceFinding { Id = NextId("cmp"), Framework = "GDPR", Severity = "fail", Message = $"Transfer {job.Id} has no legal basis", TransferId = job.Id });
                else if (job.Classification is "Confidential" or "Restricted" or "Secret")
                    findings.Add(new ComplianceFinding { Id = NextId("cmp"), Framework = "GDPR", Severity = "info", Message = $"Transfer {job.Id} with legal basis {job.LegalBasis}", TransferId = job.Id });
                if (job.Classification is "Restricted" or "Secret" && string.IsNullOrEmpty(job.LegalBasis))
                    findings.Add(new ComplianceFinding { Id = NextId("cmp"), Framework = "MIFID-II", Severity = "fail", Message = $"Transfer {job.Id} has no legal basis", TransferId = job.Id });
                if (job.Classification is "Restricted" or "Secret" && job.RequireApproval && job.ApprovedBy.Count == 0)
                    findings.Add(new ComplianceFinding { Id = NextId("cmp"), Framework = "MIFID-II", Severity = "fail", Message = $"Transfer {job.Id} MiFID without four-eyes", TransferId = job.Id });
            }

            foreach (var node in state.Nodes)
            {
                var classified = state.Files.Where(f => f.NodeId == node.Id && f.Classification is "Confidential" or "Restricted" or "Secret").ToList();
                findings.Add(new ComplianceFinding
                {
                    Id = NextId("cmp"),
                    Framework = "HIPAA",
                    Severity = classified.Any(f => !f.Encrypted) ? "fail" : "info",
                    Message = classified.Any(f => !f.Encrypted) ? $"{node.Name} has unencrypted classified files" : $"{node.Name}: classified files encrypted",
                    NodeId = node.Id
                });
                findings.Add(new ComplianceFinding
                {
                    Id = NextId("cmp"),
                    Framework = "GDPR",
                    Severity = classified.Any(f => !f.Encrypted) ? "fail" : "info",
                    Message = classified.Any(f => !f.Encrypted) ? $"{node.Name} has unencrypted classified data" : $"{node.Name}: classified data encrypted",
                    NodeId = node.Id
                });
                if (node.Role is "BANK_CORE" or "BANK_CORRESPONDENT" or "HEADQUARTERS")
                    findings.Add(new ComplianceFinding
                    {
                        Id = NextId("cmp"),
                        Framework = "BASEL-III",
                        Severity = node.RetentionDays >= 3650 && chain.Ok ? "info" : "warn",
                        Message = node.RetentionDays >= 3650 && chain.Ok
                            ? $"{node.Name} has retention and audit suitable for prudential retention"
                            : $"{node.Name} is below the Basel III retention or audit threshold",
                        NodeId = node.Id
                    });
                if (node.RequireEncryption && node.LdpProfile is not ("HybridPq1" or "Classic"))
                    findings.Add(new ComplianceFinding { Id = NextId("cmp"), Framework = "PCI-DSS", Severity = "fail", Message = $"{node.Name} has no LDP profile", NodeId = node.Id });
                if ((node.Role is "BANK_CORE" or "BANK_CORRESPONDENT") && (!node.PostQuantum || node.LdpProfile != "HybridPq1"))
                    findings.Add(new ComplianceFinding { Id = NextId("cmp"), Framework = "BANKING", Severity = "warn", Message = $"Banking node {node.Name} without HybridPq1", NodeId = node.Id });
                if ((node.Role is "BANK_CORE" or "BANK_CORRESPONDENT") && node.RetentionDays < 3650)
                    findings.Add(new ComplianceFinding { Id = NextId("cmp"), Framework = "RETENTION", Severity = "warn", Message = $"Banking node {node.Name} with retention under 10 years", NodeId = node.Id });
            }

            foreach (var framework in new[] { "SOX", "GDPR", "PCI-DSS", "HIPAA", "BASEL-III", "MIFID-II" })
            {
                if (findings.All(f => f.Framework != framework))
                    findings.Add(new ComplianceFinding { Id = NextId("cmp"), Framework = framework, Severity = "info", Message = $"{framework} checks executed" });
            }

            return new ComplianceReport
            {
                GeneratedAt = DateTime.UtcNow.ToString("o"),
                Passed = findings.All(f => f.Severity != "fail"),
                Findings = findings
            };
        }

        public static string ExportLegalLog(SuiteState state) =>
            string.Join("\n", state.Audit.Select(e => $"{e.At}|{e.Actor}|{e.Action}|{e.Target}|{e.Status}|{e.PrevHash}|{e.Hash}|{e.Signature}|{e.LegalCategory}"));

        public static string RoleLabel(string role) => role switch
        {
            "HEADQUARTERS" => "Headquarters",
            "REGIONAL_HUB" => "Regional hub",
            "BRANCH" => "Branch / office",
            "DEALER" => "Dealer",
            "BANK_CORE" => "Bank core",
            "BANK_CORRESPONDENT" => "Correspondent bank",
            "DMZ_GATEWAY" => "DMZ gateway",
            "ARCHIVE" => "Legal archive",
            "DR_SITE" => "Disaster recovery site",
            "REGULATOR" => "Authority / supervisor",
            "PARTNER" => "External partner",
            _ => role
        };
    }
}
