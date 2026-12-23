using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using LDPDesktop.Models;

namespace LDPDesktop.Domain
{
    public static class Forensics
    {
        private static ForensicCase RequireCase(SuiteState state, string caseId) =>
            state.Cases.FirstOrDefault(c => c.Id == caseId) ?? throw new InvalidOperationException("Forensic case does not exist");

        private static void AssertOpen(ForensicCase item)
        {
            if (item.Status != "OPEN") throw new InvalidOperationException("The case is sealed or closed: evidence is immutable");
        }

        private static void AddEvidence(SuiteState state, string caseId, string kind, string label, string sourceRef, string content)
        {
            var prev = state.Evidence.LastOrDefault(e => e.CaseId == caseId);
            var prevHash = prev?.Hash ?? "0";
            var collectedAt = DateTime.UtcNow.ToString("o");
            var sha256 = MftEngine.Sha256Hex(content);
            var exhibit = $"E-{(state.Evidence.Count(e => e.CaseId == caseId) + 1).ToString().PadLeft(3, '0')}";
            state.Evidence.Add(new EvidenceItem
            {
                Id = MftEngine.NextId("evd"),
                CaseId = caseId,
                CollectedAt = collectedAt,
                Collector = state.Operator,
                Kind = kind,
                Exhibit = exhibit,
                Label = label,
                Sha256 = sha256,
                Size = content.Length,
                SourceRef = sourceRef,
                Payload = content,
                PrevHash = prevHash,
                Hash = MftEngine.Sha256Hex($"{collectedAt}|{kind}|{label}|{sha256}|{prevHash}|{state.Operator}")
            });
        }

        public static ForensicCase OpenCase(SuiteState state, string title, string subject, string subjectId, string notes = "", string legalBasis = "Internal investigation / authority request")
        {
            Governance.EnsureCommercialState(state);
            if (!Governance.Can(state, "forensic.open")) throw new InvalidOperationException("Permission forensic.open denied");
            var item = new ForensicCase
            {
                Id = MftEngine.NextId("case"),
                Title = title,
                OpenedAt = DateTime.UtcNow.ToString("o"),
                OpenedBy = state.Operator,
                Status = "OPEN",
                Subject = subject,
                SubjectId = subjectId,
                Notes = notes,
                LegalBasis = legalBasis
            };
            state.Cases.Add(item);
            MftEngine.AppendAudit(state, state.Operator, "FORENSIC_CASE_OPEN", item.Id, item.Subject, "FORENSIC");
            return item;
        }

        public static void CollectFile(SuiteState state, string caseId, string nodeId, string path)
        {
            Governance.EnsureCommercialState(state);
            if (!Governance.Can(state, "forensic.collect")) throw new InvalidOperationException("Permission forensic.collect denied");
            AssertOpen(RequireCase(state, caseId));
            var file = state.Files.FirstOrDefault(f => f.NodeId == nodeId && f.Path == path) ?? throw new InvalidOperationException("File not found on the node");
            var content = file.Payload ?? "";
            var actual = MftEngine.Sha256Hex(content);
            AddEvidence(state, caseId, "FILE_SNAPSHOT", $"{file.Name} @ {nodeId}", $"{nodeId}:{path}", JsonSerializer.Serialize(new
            {
                nodeId,
                path,
                recordedChecksum = file.Checksum,
                recomputed = actual,
                match = actual == file.Checksum,
                payload = content
            }));
            MftEngine.AppendAudit(state, state.Operator, "FORENSIC_COLLECT", caseId, file.Name, "FORENSIC");
        }

        public static void CollectTransfer(SuiteState state, string caseId, string transferId)
        {
            Governance.EnsureCommercialState(state);
            if (!Governance.Can(state, "forensic.collect")) throw new InvalidOperationException("Permission forensic.collect denied");
            AssertOpen(RequireCase(state, caseId));
            var job = state.Transfers.FirstOrDefault(t => t.Id == transferId) ?? throw new InvalidOperationException("Transfer does not exist");
            foreach (var path in job.Files)
            {
                var source = state.Files.FirstOrDefault(f => f.NodeId == job.FromNode && f.Path == path);
                if (source != null) CollectFile(state, caseId, source.NodeId, source.Path);
                var name = path.Split('/').Last();
                foreach (var dest in job.ToNodes)
                {
                    var copy = state.Files.FirstOrDefault(f => f.NodeId == dest && f.Name == name);
                    if (copy != null) CollectFile(state, caseId, copy.NodeId, copy.Path);
                }
            }
            foreach (var ghost in state.Ghosts.Where(g => g.TransferId == transferId))
                AddEvidence(state, caseId, "GHOST", ghost.GhostPath, ghost.Id, JsonSerializer.Serialize(ghost));
            var receipt = state.Receipts.FirstOrDefault(r => r.TransferId == transferId);
            if (receipt != null) AddEvidence(state, caseId, "RECEIPT", receipt.Id, receipt.Id, receipt.Body);
            AddEvidence(state, caseId, "CUSTODY", $"custody {transferId}", transferId, JsonSerializer.Serialize(state.Custody.Where(c => c.TransferId == transferId)));
            AddEvidence(state, caseId, "AUDIT_SLICE", $"audit {transferId}", transferId, JsonSerializer.Serialize(state.Audit.Where(e => e.Target == transferId || e.Target.Contains(transferId))));
            MftEngine.AppendAudit(state, state.Operator, "FORENSIC_COLLECT_TRANSFER", caseId, transferId, "FORENSIC");
        }

        public static void VerifyIntegrity(SuiteState state)
        {
            Governance.EnsureCommercialState(state);
            if (!Governance.Can(state, "forensic.collect") && !Governance.Can(state, "forensic.export"))
                throw new InvalidOperationException("Forensic permission denied");
            var at = DateTime.UtcNow.ToString("o");
            state.Integrity.Clear();
            void Push(string target, string expected, string actual, string status, string message) =>
                state.Integrity.Add(new IntegrityFinding { Id = MftEngine.NextId("int"), At = at, Target = target, Expected = expected, Actual = actual, Status = status, Message = message });
            foreach (var file in state.Files.Where(f => f.Type == "file"))
            {
                if (file.Payload == null)
                {
                    Push(file.Id, file.Checksum, "", "MISSING", $"Missing payload for {file.Path} on node {file.NodeId}");
                    continue;
                }
                var actual = MftEngine.Sha256Hex(file.Payload);
                Push(file.Id, file.Checksum, actual, actual == file.Checksum ? "MATCH" : "MISMATCH",
                    actual == file.Checksum ? $"Integrity OK {file.Name}" : $"Tampering detected on {file.Name} node {file.NodeId}");
            }
            foreach (var ghost in state.Ghosts)
            {
                var source = state.Files.FirstOrDefault(f => f.NodeId == ghost.NodeId && f.Path == ghost.OriginalPath);
                if (source == null)
                {
                    Push(ghost.Id, ghost.Checksum, "", "MISSING", $"Ghost source missing {ghost.OriginalPath}");
                    continue;
                }
                Push(ghost.Id, source.Checksum, ghost.Checksum, source.Checksum == ghost.Checksum ? "MATCH" : "MISMATCH",
                    source.Checksum == ghost.Checksum ? $"Ghost aligned {ghost.OriginalPath}" : $"Ghost diverged {ghost.OriginalPath}");
            }
            foreach (var job in state.Transfers.Where(t => t.Status == "COMPLETED"))
            {
                foreach (var path in job.Files)
                {
                    var source = state.Files.FirstOrDefault(f => f.NodeId == job.FromNode && f.Path == path);
                    var name = path.Split('/').Last();
                    foreach (var dest in job.ToNodes)
                    {
                        var copy = state.Files.FirstOrDefault(f => f.NodeId == dest && f.Name == name);
                        if (source == null || copy == null)
                        {
                            Push(job.Id, source?.Checksum ?? "", copy?.Checksum ?? "", "MISSING", $"Missing copy {name} on {dest}");
                            continue;
                        }
                        Push($"{job.Id}:{dest}", source.Checksum, copy.Checksum, source.Checksum == copy.Checksum ? "MATCH" : "MISMATCH",
                            source.Checksum == copy.Checksum ? $"Copy intact {name} on {dest}" : $"Copy altered {name} on {dest}");
                    }
                }
            }
            var chain = MftEngine.VerifyAuditChain(state);
            if (!chain.Ok)
            {
                Push("audit", "intact chain", chain.BrokenAt ?? "broken", "MISMATCH", "Audit chain broken");
                Governance.OpenIncident(state, "AUDIT_BREAK", "audit", "Audit chain broken");
            }
            foreach (var file in state.Files.Where(f => f.Type == "file" && f.Payload != null))
            {
                if (MftEngine.Sha256Hex(file.Payload!) != file.Checksum)
                {
                    file.Quarantined = true;
                    file.ForensicHold = true;
                    file.LegalHold = true;
                }
            }
            foreach (var job in state.Transfers.Where(t => t.Status == "COMPLETED"))
            {
                foreach (var path in job.Files)
                {
                    var source = state.Files.FirstOrDefault(f => f.NodeId == job.FromNode && f.Path == path);
                    var name = path.Split('/').Last();
                    foreach (var dest in job.ToNodes)
                    {
                        var copy = state.Files.FirstOrDefault(f => f.NodeId == dest && f.Name == name);
                        if (source != null && copy != null && source.Checksum != copy.Checksum)
                        {
                            copy.Quarantined = true;
                            copy.ForensicHold = true;
                            copy.LegalHold = true;
                        }
                    }
                }
            }
            foreach (var finding in state.Integrity.Where(f => f.Status == "MISMATCH").ToList())
            {
                Governance.OpenIncident(state, "TAMPER", finding.Target, finding.Message);
                if (Governance.Can(state, "forensic.open") && state.Cases.All(c => c.SubjectId != finding.Target || c.Status != "OPEN"))
                    OpenCase(state, $"Tampering {finding.Target}", "CHECKSUM", finding.Target, finding.Message, "Integrity of digital evidence");
            }
            MftEngine.AppendAudit(state, state.Operator, "FORENSIC_INTEGRITY", state.NetworkName, state.Integrity.Count(f => f.Status != "MATCH").ToString(), "FORENSIC");
        }

        public static List<ProvenanceHit> Provenance(SuiteState state, string query)
        {
            var q = query.Trim().ToLowerInvariant();
            var hits = new List<ProvenanceHit>();
            if (q.Length == 0) return hits;
            bool Match(string value) => value.ToLowerInvariant().Contains(q);
            foreach (var file in state.Files.Where(f => Match(f.Checksum) || Match(f.Name) || Match(f.Path)))
                hits.Add(new ProvenanceHit { Kind = "FILE", Ref = file.Id, NodeId = file.NodeId, Checksum = file.Checksum, At = file.Modified, Label = $"{file.Path} @ {file.NodeId}" });
            foreach (var ghost in state.Ghosts.Where(g => Match(g.Checksum) || Match(g.OriginalPath) || Match(g.GhostPath)))
                hits.Add(new ProvenanceHit { Kind = "GHOST", Ref = ghost.Id, NodeId = ghost.NodeId, Checksum = ghost.Checksum, At = ghost.CreatedAt, Label = ghost.GhostPath });
            foreach (var ev in state.Custody.Where(c => Match(c.Checksum) || Match(c.FileName)))
                hits.Add(new ProvenanceHit { Kind = "CUSTODY", Ref = ev.Id, NodeId = ev.NodeId, Checksum = ev.Checksum, At = ev.At, Label = $"{ev.Action} {ev.FileName}" });
            foreach (var receipt in state.Receipts.Where(r => r.Files.Any(f => Match(f.Checksum) || Match(f.Path)) || Match(r.TransferId)))
                hits.Add(new ProvenanceHit { Kind = "RECEIPT", Ref = receipt.Id, NodeId = receipt.FromNode, Checksum = receipt.Files.FirstOrDefault()?.Checksum ?? "", At = receipt.IssuedAt, Label = receipt.TransferId });
            return hits;
        }

        public static List<TimelineRow> Timeline(SuiteState state, string? caseId = null, string? transferId = null, string? checksum = null)
        {
            var rows = new List<TimelineRow>();
            foreach (var ev in state.Audit)
            {
                if (transferId != null && ev.Target != transferId && !ev.Target.Contains(transferId)) continue;
                rows.Add(new TimelineRow { At = ev.At, Source = "AUDIT", Actor = ev.Actor, Action = ev.Action, Target = ev.Target, Detail = ev.Status });
            }
            foreach (var ev in state.Custody)
            {
                if (transferId != null && ev.TransferId != transferId) continue;
                if (!string.IsNullOrEmpty(checksum) && !ev.Checksum.ToLowerInvariant().Contains(checksum.ToLowerInvariant())) continue;
                rows.Add(new TimelineRow { At = ev.At, Source = "CUSTODY", Actor = ev.Actor, Action = ev.Action, Target = ev.FileName, Detail = ev.NodeId });
            }
            foreach (var receipt in state.Receipts)
            {
                if (transferId != null && receipt.TransferId != transferId) continue;
                rows.Add(new TimelineRow { At = receipt.IssuedAt, Source = "RECEIPT", Actor = receipt.CreatedBy, Action = "RECEIPT_ISSUE", Target = receipt.TransferId, Detail = receipt.Id });
            }
            foreach (var incident in state.Incidents)
            {
                if (transferId != null && incident.Target != transferId) continue;
                rows.Add(new TimelineRow { At = incident.At, Source = "INCIDENT", Actor = "system", Action = incident.Kind, Target = incident.Target, Detail = incident.Summary });
            }
            if (caseId != null)
            {
                foreach (var ev in state.Evidence.Where(e => e.CaseId == caseId))
                    rows.Add(new TimelineRow { At = ev.CollectedAt, Source = "EVIDENCE", Actor = ev.Collector, Action = ev.Kind, Target = ev.Label, Detail = ev.Sha256[..Math.Min(16, ev.Sha256.Length)] });
            }
            return rows.OrderBy(r => r.At).ToList();
        }

        public static void FreezeNode(SuiteState state, string nodeId)
        {
            Governance.EnsureCommercialState(state);
            if (!Governance.Can(state, "forensic.collect")) throw new InvalidOperationException("Permission forensic.collect denied");
            var node = state.Nodes.FirstOrDefault(n => n.Id == nodeId);
            if (node != null) { node.ForensicHold = true; node.LegalHold = true; }
            foreach (var file in state.Files.Where(f => f.NodeId == nodeId)) { file.ForensicHold = true; file.LegalHold = true; }
            MftEngine.AppendAudit(state, state.Operator, "FORENSIC_HOLD", nodeId, "FROZEN", "FORENSIC");
        }

        public static void UnfreezeNode(SuiteState state, string nodeId)
        {
            Governance.EnsureCommercialState(state);
            if (!Governance.Can(state, "forensic.seal")) throw new InvalidOperationException("Permission forensic.seal denied");
            var node = state.Nodes.FirstOrDefault(n => n.Id == nodeId);
            if (node != null) node.ForensicHold = false;
            foreach (var file in state.Files.Where(f => f.NodeId == nodeId && !f.Quarantined)) file.ForensicHold = false;
            MftEngine.AppendAudit(state, state.Operator, "FORENSIC_UNFREEZE", nodeId, "WRITE_BLOCKER_OFF", "FORENSIC");
        }

        public static void AddJournal(SuiteState state, string caseId, string text)
        {
            Governance.EnsureCommercialState(state);
            if (!Governance.Can(state, "forensic.collect")) throw new InvalidOperationException("Permission forensic.collect denied");
            AssertOpen(RequireCase(state, caseId));
            var note = text.Trim();
            if (note.Length == 0) throw new InvalidOperationException("The investigation journal requires a note");
            AddEvidence(state, caseId, "JOURNAL", $"Journal {caseId}", caseId, JsonSerializer.Serialize(new
            {
                at = DateTime.UtcNow.ToString("o"),
                author = state.Operator,
                note
            }));
            MftEngine.AppendAudit(state, state.Operator, "FORENSIC_JOURNAL", caseId, note[..Math.Min(80, note.Length)], "FORENSIC");
        }

        public static void AcquireNetwork(SuiteState state, string caseId)
        {
            Governance.EnsureCommercialState(state);
            if (!Governance.Can(state, "forensic.collect")) throw new InvalidOperationException("Permission forensic.collect denied");
            AssertOpen(RequireCase(state, caseId));
            AddEvidence(state, caseId, "NETWORK_IMAGE", $"Network image {state.NetworkName}", state.UseCaseId, JsonSerializer.Serialize(new
            {
                networkName = state.NetworkName,
                useCaseId = state.UseCaseId,
                nodes = state.Nodes,
                links = state.Links,
                identities = state.Identities
            }));
            foreach (var file in state.Files.Where(f => f.Type == "file").ToList())
                CollectFile(state, caseId, file.NodeId, file.Path);
            AddEvidence(state, caseId, "AUDIT_SLICE", "network audit", state.NetworkName, JsonSerializer.Serialize(state.Audit));
            AddEvidence(state, caseId, "CUSTODY", "network custody", state.NetworkName, JsonSerializer.Serialize(state.Custody));
            AddEvidence(state, caseId, "INTEGRITY", "network integrity", state.NetworkName, JsonSerializer.Serialize(state.Integrity));
            foreach (var ghost in state.Ghosts)
                AddEvidence(state, caseId, "GHOST", ghost.GhostPath, ghost.Id, JsonSerializer.Serialize(ghost));
            foreach (var receipt in state.Receipts)
                AddEvidence(state, caseId, "RECEIPT", receipt.Id, receipt.Id, receipt.Body);
            MftEngine.AppendAudit(state, state.Operator, "FORENSIC_ACQUIRE", caseId, state.NetworkName, "FORENSIC");
        }

        public static SealVerification VerifySeal(SuiteState state, string caseId)
        {
            Governance.EnsureCommercialState(state);
            if (!Governance.Can(state, "forensic.export") && !Governance.Can(state, "forensic.seal"))
                throw new InvalidOperationException("Forensic permission denied");
            var item = RequireCase(state, caseId);
            var items = state.Evidence.Where(e => e.CaseId == caseId).ToList();
            var prevHash = "0";
            foreach (var ev in items)
            {
                var payload = ev.Payload ?? "";
                var sha256 = MftEngine.Sha256Hex(payload);
                var hash = MftEngine.Sha256Hex($"{ev.CollectedAt}|{ev.Kind}|{ev.Label}|{sha256}|{ev.PrevHash}|{ev.Collector}");
                if (sha256 != ev.Sha256 || hash != ev.Hash || ev.PrevHash != prevHash)
                {
                    return new SealVerification
                    {
                        Ok = false,
                        CaseId = caseId,
                        Expected = ev.Hash,
                        Actual = hash,
                        BrokenAt = ev.Id,
                        Message = $"Evidence chain broken at {(string.IsNullOrEmpty(ev.Exhibit) ? ev.Id : ev.Exhibit)}"
                    };
                }
                prevHash = ev.Hash;
            }
            if (item.Status == "OPEN")
                return new SealVerification { Ok = true, CaseId = caseId, Expected = "", Actual = prevHash, Message = "Evidence chain intact, case still open" };
            var manifest = string.Join("\n", items.Select(e => $"{e.Id}|{e.Kind}|{e.Sha256}|{e.Hash}"));
            var bagHash = MftEngine.Sha256Hex($"{caseId}|{manifest}");
            var ok = bagHash == item.BagHash;
            return new SealVerification
            {
                Ok = ok,
                CaseId = caseId,
                Expected = item.BagHash ?? "",
                Actual = bagHash,
                Message = ok ? "Forensic seal verified" : "Forensic seal does not match the manifest"
            };
        }

        public static void SealCase(SuiteState state, string caseId)
        {
            Governance.EnsureCommercialState(state);
            if (!Governance.Can(state, "forensic.seal")) throw new InvalidOperationException("Permission forensic.seal denied");
            var item = RequireCase(state, caseId);
            AssertOpen(item);
            var items = state.Evidence.Where(e => e.CaseId == caseId).ToList();
            if (items.Count == 0) throw new InvalidOperationException("Sealing requires at least one piece of evidence");
            var manifest = string.Join("\n", items.Select(e => $"{e.Id}|{e.Kind}|{e.Sha256}|{e.Hash}"));
            item.BagHash = MftEngine.Sha256Hex($"{caseId}|{manifest}");
            item.Status = "SEALED";
            item.SealedAt = DateTime.UtcNow.ToString("o");
            item.SealedBy = state.Operator;
            foreach (var ev in items) ev.Sealed = true;
            MftEngine.AppendAudit(state, state.Operator, "FORENSIC_SEAL", caseId, item.BagHash, "FORENSIC");
        }

        public static void CloseCase(SuiteState state, string caseId)
        {
            Governance.EnsureCommercialState(state);
            if (!Governance.Can(state, "forensic.seal")) throw new InvalidOperationException("Permission forensic.seal denied");
            var item = RequireCase(state, caseId);
            if (item.Status != "SEALED") throw new InvalidOperationException("Closing a case requires the forensic seal");
            item.Status = "CLOSED";
            MftEngine.AppendAudit(state, state.Operator, "FORENSIC_CLOSE", caseId, "CLOSED", "FORENSIC");
        }

        public static string ExportBag(SuiteState state, string caseId)
        {
            Governance.EnsureCommercialState(state);
            if (!Governance.Can(state, "forensic.export")) throw new InvalidOperationException("Permission forensic.export denied");
            var item = RequireCase(state, caseId);
            var items = state.Evidence.Where(e => e.CaseId == caseId);
            var rows = Timeline(state, caseId, item.Subject == "TRANSFER" ? item.SubjectId : null);
            var seal = VerifySeal(state, caseId);
            var lines = new List<string>
            {
                "SYNAPSE MFT FORENSIC BAG",
                $"Case: {item.Id} {item.Title}",
                $"Status: {item.Status}",
                $"Opened: {item.OpenedAt} by {item.OpenedBy}",
                $"Subject: {item.Subject} {item.SubjectId}",
                $"Basis: {item.LegalBasis}",
                $"Seal: {item.BagHash ?? "NOT SEALED"}",
                $"Seal verification: {seal.Message}",
                state.Clock?.Status == "ATTESTED"
                    ? $"Forensic clock: NTP {state.Clock.Source} · {state.Clock.NtpTime} · offset {state.Clock.OffsetMs} ms"
                    : $"Forensic clock: {state.Clock?.Message ?? "NTP not attested"} · local {state.Clock?.LocalTime ?? DateTime.UtcNow.ToString("o")}",
                "",
                "== EVIDENCE MANIFEST =="
            };
            lines.AddRange(items.Select(e => $"{(string.IsNullOrEmpty(e.Exhibit) ? "-" : e.Exhibit)}|{e.Id}|{e.Kind}|{e.Sha256}|{e.Hash}|{e.Collector}|{e.CollectedAt}|{e.Label}"));
            lines.Add("");
            lines.Add("== TIMELINE ==");
            lines.AddRange(rows.Select(r => $"{r.At}|{r.Source}|{r.Actor}|{r.Action}|{r.Target}|{r.Detail}"));
            lines.Add("");
            lines.Add("== INTEGRITY ==");
            lines.AddRange(state.Integrity.Select(f => $"{f.Status}|{f.Target}|{f.Expected}|{f.Actual}|{f.Message}"));
            return string.Join("\n", lines);
        }
    }
}
