using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using LDPDesktop.Models;

namespace LDPDesktop.Runtime
{
    public sealed class NodeRuntime : IDisposable
    {
        private readonly Dictionary<string, Process> _servers = new();
        private readonly Dictionary<string, Process> _gateways = new();
        private readonly Dictionary<string, string> _roots = new();
        private readonly Dictionary<string, (int Data, int Ctrl, int Out, int Dmz)> _ports = new();

        public bool Running => _servers.Count > 0 && _servers.Values.All(proc => !proc.HasExited);

        public async Task StartAll(IEnumerable<MftNode> nodes)
        {
            StopAll();
            var list = nodes.ToList();
            var build = FindBuild();
            foreach (var node in list) StartServer(build, node);
            foreach (var node in list) await WaitIdentity(node.Id, 8000);
            WritePeers(list);
            StopAll();
            await Task.Delay(250);
            foreach (var node in list) StartServer(build, node);
            foreach (var node in list) await WaitIdentity(node.Id, 8000);
            foreach (var node in list.Where(n => n.Role == "DMZ_GATEWAY"))
                StartGateway(build, node);
        }

        public void StopAll()
        {
            foreach (var proc in _servers.Values.Concat(_gateways.Values))
            {
                try { if (!proc.HasExited) proc.Kill(true); } catch { /* ignore */ }
                proc.Dispose();
            }
            _servers.Clear();
            _gateways.Clear();
        }

        public async Task<string> Cli(string nodeId, params string[] args)
        {
            if (!_roots.TryGetValue(nodeId, out var root) || !_ports.TryGetValue(nodeId, out var ports))
                throw new InvalidOperationException($"MFT node {nodeId} is not started");
            var cli = Path.Combine(FindBuild(), "ldp_mft_cli.exe");
            var psi = new ProcessStartInfo
            {
                FileName = cli,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            };
            psi.ArgumentList.Add(root);
            psi.ArgumentList.Add("127.0.0.1");
            psi.ArgumentList.Add(ports.Ctrl.ToString());
            foreach (var arg in args) psi.ArgumentList.Add(arg);
            using var proc = Process.Start(psi) ?? throw new InvalidOperationException("LDP-1 CLI failed to start");
            var stdout = await proc.StandardOutput.ReadToEndAsync();
            var stderr = await proc.StandardError.ReadToEndAsync();
            await proc.WaitForExitAsync();
            if (proc.ExitCode != 0) throw new InvalidOperationException(string.IsNullOrWhiteSpace(stderr) ? stdout : stderr);
            return stdout.Trim();
        }

        public async Task<string> Put(string nodeId, string remotePath, string payload)
        {
            var rel = SafeRel(remotePath);
            var tmp = Path.Combine(Path.GetTempPath(), $"ldp-put-{Guid.NewGuid():N}.bin");
            await File.WriteAllTextAsync(tmp, payload);
            try { return await Cli(nodeId, "put", rel, tmp); }
            finally { if (File.Exists(tmp)) File.Delete(tmp); }
        }

        public Task<string> Hash(string nodeId, string remotePath) => Cli(nodeId, "hash", SafeRel(remotePath));

        public Task<string> Transfer(string fromId, string destId, string src, string dest, string transferId) =>
            Cli(fromId, "transfer", destId, SafeRel(src), SafeRel(dest), transferId);

        public void Dispose() => StopAll();

        private void StartServer(string build, MftNode node)
        {
            var ports = PortsOf(node.Id);
            var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LDPDesktop", "nodes", "node-" + node.Id);
            Directory.CreateDirectory(root);
            var psi = new ProcessStartInfo
            {
                FileName = Path.Combine(build, "ldp_mft_server.exe"),
                UseShellExecute = false,
                CreateNoWindow = true
            };
            foreach (var arg in new[] { "--id", node.Id, "--root", root, "--bind", "127.0.0.1", "--data-port", ports.Data.ToString(), "--ctrl-port", ports.Ctrl.ToString(), "--out-port", ports.Out.ToString() })
                psi.ArgumentList.Add(arg);
            var proc = Process.Start(psi) ?? throw new InvalidOperationException("MFT server failed to start");
            _servers[node.Id] = proc;
            _roots[node.Id] = root;
            _ports[node.Id] = ports;
        }

        private void StartGateway(string build, MftNode node)
        {
            var ports = PortsOf(node.Id);
            var psi = new ProcessStartInfo
            {
                FileName = Path.Combine(build, "ldp_dmz_gateway.exe"),
                UseShellExecute = false,
                CreateNoWindow = true
            };
            foreach (var arg in new[] { "--bind", "127.0.0.1", "--listen", ports.Dmz.ToString(), "--upstream-host", "127.0.0.1", "--upstream-port", ports.Data.ToString(), "--allow", "127.0.0.1" })
                psi.ArgumentList.Add(arg);
            _gateways[node.Id] = Process.Start(psi) ?? throw new InvalidOperationException("DMZ gateway failed to start");
        }

        private void WritePeers(List<MftNode> nodes)
        {
            foreach (var self in nodes)
            {
                var lines = new List<string>();
                foreach (var peer in nodes.Where(n => n.Id != self.Id))
                {
                    var hex = File.ReadAllText(Path.Combine(_roots[peer.Id], "identity.hex")).Trim();
                    var ports = PortsOf(peer.Id);
                    lines.Add($"{peer.Id} 127.0.0.1 {ports.Data} {ports.Out} {hex}");
                }
                File.WriteAllText(Path.Combine(_roots[self.Id], "peers.map"), string.Join("\n", lines) + "\n");
            }
        }

        private async Task WaitIdentity(string nodeId, int timeoutMs)
        {
            var path = Path.Combine(_roots[nodeId], "identity.hex");
            var start = DateTime.UtcNow;
            while (!File.Exists(path))
            {
                if ((DateTime.UtcNow - start).TotalMilliseconds > timeoutMs)
                    throw new TimeoutException("Timeout starting MFT server " + nodeId);
                await Task.Delay(40);
            }
        }

        private static (int Data, int Ctrl, int Out, int Dmz) PortsOf(string id)
        {
            var n = int.TryParse(id, out var parsed) && parsed > 0 && parsed < 200 ? parsed : 20 + Math.Abs(id.GetHashCode()) % 80;
            return (9100 + n, 9200 + n, 10100 + n, 9400 + n);
        }

        private static string SafeRel(string path)
        {
            var clean = (path ?? "").Replace('\\', '/').TrimStart('/');
            if (string.IsNullOrWhiteSpace(clean) || clean.Contains("..") || clean.Contains(':'))
                throw new InvalidOperationException("Path not allowed");
            return clean;
        }

        private static string FindBuild()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null)
            {
                var candidate = Path.Combine(dir.FullName, "ldp", "build", "ldp_mft_server.exe");
                if (File.Exists(candidate)) return Path.Combine(dir.FullName, "ldp", "build");
                dir = dir.Parent;
            }
            throw new InvalidOperationException("Build ldp/build_ldp1.bat first");
        }
    }
}
