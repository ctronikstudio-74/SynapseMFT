using System;
using System.Collections.Concurrent;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace LDPDesktop.Runtime
{
    public sealed class LdpNodeAgent : IDisposable
    {
        private readonly string _nodeId;
        private readonly string _nodeIp;
        private readonly TcpListener _listener;
        private readonly CancellationTokenSource _cts = new();
        private readonly ConcurrentDictionary<string, string> _transfers = new();
        private Task? _loop;

        public string NodeId => _nodeId;
        public int Port { get; }
        public string BasePath { get; }
        public bool Running { get; private set; }

        public LdpNodeAgent(string nodeId, string nodeIp, int basePort = 8888)
        {
            _nodeId = nodeId;
            _nodeIp = nodeIp;
            Port = int.TryParse(nodeId, out var numeric) ? basePort + numeric : 8888;
            BasePath = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "LDPDesktop", "nodes", $"node-{nodeId}");
            _listener = new TcpListener(IPAddress.Loopback, Port);
        }

        public void Start()
        {
            if (Running) return;
            Directory.CreateDirectory(BasePath);
            foreach (var folder in new[] { "inbox", "outbox", "quarantine", "archive", "ghost" })
                Directory.CreateDirectory(Path.Combine(BasePath, folder));
            _listener.Start();
            Running = true;
            _loop = Task.Run(AcceptLoop);
        }

        public void Stop()
        {
            Running = false;
            _cts.Cancel();
            try { _listener.Stop(); } catch { /* ignore */ }
        }

        public void Dispose() => Stop();

        private async Task AcceptLoop()
        {
            while (!_cts.IsCancellationRequested)
            {
                TcpClient client;
                try { client = await _listener.AcceptTcpClientAsync(_cts.Token); }
                catch { break; }
                _ = Task.Run(() => HandleClient(client));
            }
        }

        private async Task HandleClient(TcpClient client)
        {
            using (client)
            using (var stream = client.GetStream())
            using (var reader = new StreamReader(stream, Encoding.UTF8))
            using (var writer = new StreamWriter(stream, new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" })
            {
                string? line;
                while ((line = await reader.ReadLineAsync()) != null)
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    JObject response;
                    try
                    {
                        var command = JObject.Parse(line);
                        response = await HandleCommand(command);
                    }
                    catch (Exception ex)
                    {
                        response = new JObject { ["error"] = ex.Message };
                    }
                    await writer.WriteLineAsync(response.ToString(Formatting.None));
                }
            }
        }

        private async Task<JObject> HandleCommand(JObject command)
        {
            var type = command.Value<string>("type") ?? "";
            var payload = command["payload"] as JObject ?? new JObject();
            return type switch
            {
                "PING" => new JObject { ["type"] = "PONG", ["nodeId"] = _nodeId, ["status"] = "ONLINE" },
                "LIST_FILES" => ListFiles(payload),
                "CREATE_FOLDER" => CreateFolder(payload),
                "UPLOAD_FILE" => await UploadFile(payload),
                "DOWNLOAD_FILE" => await DownloadFile(payload),
                "TRANSFER_FILE" => await TransferFile(payload),
                "RECEIVE_FILE" => await ReceiveFile(payload),
                "HASH_FILE" => await HashFile(payload),
                "DECRYPT_FILE" => new JObject { ["type"] = "FILE_DECRYPTED", ["path"] = payload.Value<string>("path"), ["success"] = true },
                "GET_STATUS" => new JObject { ["type"] = "STATUS", ["nodeId"] = _nodeId, ["status"] = "ONLINE", ["ip"] = _nodeIp, ["port"] = Port },
                _ => new JObject { ["error"] = $"Unknown command: {type}" }
            };
        }

        private JObject ListFiles(JObject payload)
        {
            var folder = ResolvePath(payload.Value<string>("path") ?? "/");
            var files = new JArray();
            foreach (var entry in Directory.GetFileSystemEntries(folder))
            {
                var relative = Path.GetRelativePath(BasePath, entry).Replace('\\', '/');
                var isDir = Directory.Exists(entry);
                var info = isDir ? (FileSystemInfo)new DirectoryInfo(entry) : new FileInfo(entry);
                var item = new JObject
                {
                    ["id"] = Convert.ToHexString(MD5.HashData(Encoding.UTF8.GetBytes(relative))).ToLowerInvariant(),
                    ["name"] = Path.GetFileName(entry),
                    ["type"] = isDir ? "folder" : "file",
                    ["path"] = "/" + relative,
                    ["modified"] = info.LastWriteTimeUtc.ToString("o")
                };
                if (!isDir)
                {
                    var bytes = File.ReadAllBytes(entry);
                    item["size"] = bytes.Length;
                    item["checksum"] = Sha256(bytes);
                }
                files.Add(item);
            }
            return new JObject { ["type"] = "FILES_LIST", ["files"] = files };
        }

        private JObject CreateFolder(JObject payload)
        {
            var name = payload.Value<string>("name") ?? "folder";
            var parent = payload.Value<string>("path") ?? "/";
            var full = ResolvePath(parent is "/" or "" ? name : Path.Combine(parent, name));
            Directory.CreateDirectory(full);
            return new JObject
            {
                ["type"] = "FOLDER_CREATED",
                ["path"] = "/" + Path.GetRelativePath(BasePath, full).Replace('\\', '/')
            };
        }

        private async Task<JObject> UploadFile(JObject payload)
        {
            var name = payload.Value<string>("name") ?? "upload.bin";
            var folder = payload.Value<string>("path") ?? "/";
            var full = ResolvePath(Path.Combine(folder, name));
            Directory.CreateDirectory(Path.GetDirectoryName(full)!);
            var bytes = Convert.FromBase64String(payload.Value<string>("data") ?? "");
            await File.WriteAllBytesAsync(full, bytes);
            return new JObject
            {
                ["type"] = "FILE_UPLOADED",
                ["path"] = "/" + Path.GetRelativePath(BasePath, full).Replace('\\', '/')
            };
        }

        private async Task<JObject> DownloadFile(JObject payload)
        {
            var full = ResolvePath(payload.Value<string>("path") ?? "");
            var bytes = await File.ReadAllBytesAsync(full);
            return new JObject
            {
                ["type"] = "FILE_DATA",
                ["data"] = Convert.ToBase64String(bytes),
                ["size"] = bytes.Length
            };
        }

        private async Task<JObject> TransferFile(JObject payload)
        {
            var transferId = payload.Value<string>("transferId") ?? $"transfer-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
            var fromPath = payload.Value<string>("fromPath") ?? "";
            var toNodeId = payload.Value<string>("toNodeId") ?? "";
            var toNodeIp = payload.Value<string>("toNodeIp") ?? "127.0.0.1";
            var toPort = payload.Value<int?>("toPort") ?? (int.TryParse(toNodeId, out var n) ? 8888 + n : 8888);
            var source = ResolvePath(fromPath);
            var data = await File.ReadAllBytesAsync(source);
            var checksum = Sha256(data);
            var fileName = Path.GetFileName(source);
            var ghostRel = Path.Combine("ghost", transferId, fileName);
            var ghostFull = ResolvePath(ghostRel);
            Directory.CreateDirectory(Path.GetDirectoryName(ghostFull)!);
            await File.WriteAllBytesAsync(ghostFull, data);
            var destPath = payload.Value<string>("toPath") ?? $"/inbox/{fileName}";
            _transfers[transferId] = "in_progress";

            var destHost = toNodeIp is "127.0.0.1" or "0.0.0.0" || toNodeIp == _nodeIp ? "127.0.0.1" : toNodeIp;
            var ack = await SendPeerCommand(destHost, toPort, new JObject
            {
                ["type"] = "RECEIVE_FILE",
                ["payload"] = new JObject
                {
                    ["transferId"] = transferId,
                    ["path"] = destPath,
                    ["name"] = fileName,
                    ["data"] = Convert.ToBase64String(data),
                    ["checksum"] = checksum,
                    ["size"] = data.Length
                }
            });

            if (ack.Value<string>("error") != null || ack.Value<bool?>("success") != true || ack.Value<string>("checksum") != checksum)
            {
                _transfers[transferId] = "failed";
                return new JObject
                {
                    ["type"] = "TRANSFER_FAILED",
                    ["transferId"] = transferId,
                    ["error"] = ack.Value<string>("error") ?? "Destination checksum differs from the ghost",
                    ["checksum"] = checksum,
                    ["destChecksum"] = ack.Value<string>("checksum")
                };
            }

            _transfers[transferId] = "completed";
            return new JObject
            {
                ["type"] = "TRANSFER_COMPLETED",
                ["transferId"] = transferId,
                ["status"] = "completed",
                ["checksum"] = checksum,
                ["destChecksum"] = ack.Value<string>("checksum"),
                ["ghostPath"] = "/" + ghostRel.Replace('\\', '/'),
                ["destPath"] = ack.Value<string>("path")
            };
        }

        private async Task<JObject> ReceiveFile(JObject payload)
        {
            var destPath = payload.Value<string>("path") ?? $"/inbox/{payload.Value<string>("name") ?? "received.bin"}";
            var full = ResolvePath(destPath);
            Directory.CreateDirectory(Path.GetDirectoryName(full)!);
            var bytes = Convert.FromBase64String(payload.Value<string>("data") ?? "");
            var actual = Sha256(bytes);
            var expected = payload.Value<string>("checksum");
            if (!string.IsNullOrEmpty(expected) && actual != expected)
                return new JObject { ["type"] = "RECEIVE_ACK", ["success"] = false, ["error"] = "Invalid checksum", ["checksum"] = actual };
            await File.WriteAllBytesAsync(full, bytes);
            return new JObject
            {
                ["type"] = "RECEIVE_ACK",
                ["success"] = true,
                ["checksum"] = actual,
                ["path"] = "/" + Path.GetRelativePath(BasePath, full).Replace('\\', '/'),
                ["size"] = bytes.Length
            };
        }

        private async Task<JObject> HashFile(JObject payload)
        {
            var filePath = payload.Value<string>("path") ?? "";
            var bytes = await File.ReadAllBytesAsync(ResolvePath(filePath));
            return new JObject
            {
                ["type"] = "FILE_HASH",
                ["path"] = filePath,
                ["checksum"] = Sha256(bytes),
                ["size"] = bytes.Length
            };
        }

        public static async Task<JObject> SendPeerCommand(string ip, int port, JObject command)
        {
            using var client = new TcpClient();
            var connect = client.ConnectAsync(ip, port);
            if (await Task.WhenAny(connect, Task.Delay(8000)) != connect)
                throw new TimeoutException($"Timeout peer {ip}:{port}");
            await connect;
            using var stream = client.GetStream();
            using var writer = new StreamWriter(stream, new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
            using var reader = new StreamReader(stream, Encoding.UTF8);
            await writer.WriteLineAsync(command.ToString(Formatting.None));
            var read = reader.ReadLineAsync();
            if (await Task.WhenAny(read, Task.Delay(8000)) != read)
                throw new TimeoutException($"Timeout peer {ip}:{port}");
            var line = await read ?? throw new IOException("Peer closed");
            return JObject.Parse(line);
        }

        private string ResolvePath(string? relativePath)
        {
            var baseFull = Path.GetFullPath(BasePath);
            if (string.IsNullOrWhiteSpace(relativePath) || relativePath == "/") return baseFull;
            var clean = relativePath.TrimStart('/', '\\');
            var resolved = Path.GetFullPath(Path.Combine(baseFull, clean));
            var relative = Path.GetRelativePath(baseFull, resolved);
            if (relative.StartsWith("..") || Path.IsPathRooted(relative))
                throw new InvalidOperationException("Path escapes node root");
            return resolved;
        }

        private static string Sha256(byte[] data) => Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();
    }
}
