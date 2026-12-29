using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using LDPDesktop.Models;

namespace LDPDesktop.Runtime
{
    public sealed class LiveDelivery
    {
        public string DestId { get; set; } = "";
        public string Path { get; set; } = "";
        public string Name { get; set; } = "";
        public string Checksum { get; set; } = "";
        public int Size { get; set; }
    }

    public static class LiveTransfer
    {
        public static async Task MaterializeFiles(NodeRuntime runtime, SuiteState state)
        {
            foreach (var file in state.Files.Where(f => f.Type == "file"))
            {
                var payload = file.Payload ?? file.Checksum;
                await runtime.Put(file.NodeId, file.Path, payload);
            }
        }

        public static async Task<List<LiveDelivery>> Execute(NodeRuntime runtime, SuiteState state, TransferJob job)
        {
            var deliveries = new List<LiveDelivery>();
            var from = state.Nodes.FirstOrDefault(n => n.Id == job.FromNode) ?? throw new InvalidOperationException("Source node missing");
            foreach (var destId in job.ToNodes)
            {
                var dest = state.Nodes.FirstOrDefault(n => n.Id == destId) ?? throw new InvalidOperationException($"Node {destId} missing");
                foreach (var filePath in job.Files)
                {
                    var file = state.Files.FirstOrDefault(f => f.NodeId == job.FromNode && f.Path == filePath);
                    var name = file?.Name ?? filePath.Split('/').Last();
                    var destPath = $"{dest.InboxPath.TrimEnd('/')}/{name}";
                    var result = await runtime.Transfer(from.Id, dest.Id, filePath, destPath, job.Id);
                    var parts = result.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                    var destChecksum = await runtime.Hash(dest.Id, destPath);
                    deliveries.Add(new LiveDelivery
                    {
                        DestId = destId,
                        Path = destPath,
                        Name = name,
                        Checksum = destChecksum,
                        Size = parts.Length > 1 && int.TryParse(parts[1], out var size) ? size : file?.Size ?? 0
                    });
                }
            }
            return deliveries;
        }

        public static void Reconcile(SuiteState state, TransferJob job, List<LiveDelivery> deliveries)
        {
            foreach (var file in state.Files)
            {
                var hit = deliveries.FirstOrDefault(d => d.DestId == file.NodeId && d.Name == file.Name);
                if (hit == null) continue;
                file.Checksum = hit.Checksum;
                if (hit.Size > 0) file.Size = hit.Size;
            }

            var ok = true;
            foreach (var ghost in state.Ghosts.Where(g => g.TransferId == job.Id))
            {
                var name = ghost.OriginalPath.Split('/').Last();
                var matched = deliveries.Where(d => d.Name == name).ToList();
                var verified = matched.Count == job.ToNodes.Count && matched.All(d => d.Checksum == ghost.Checksum);
                if (!verified) ok = false;
                ghost.Status = verified ? "Released" : "Failed";
                ghost.VerifiedAt = DateTime.UtcNow.ToString("o");
                ghost.ReleasedAt = verified ? DateTime.UtcNow.ToString("o") : ghost.ReleasedAt;
                ghost.Locked = !verified;
                ghost.VerificationAttempts++;
                ghost.Notes = verified ? "LDP-1 checksum matches the ghost" : "LDP-1 checksum differs from the ghost";
            }

            var current = state.Transfers.First(t => t.Id == job.Id);
            current.Status = ok ? "COMPLETED" : "FAILED";
            current.LastError = ok ? null : "LDP-1 ghost verification failed";
        }
    }
}
