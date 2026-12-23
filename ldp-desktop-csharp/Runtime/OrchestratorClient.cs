using System;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;
using LDPDesktop.Domain;
using LDPDesktop.Models;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace LDPDesktop.Runtime
{
    public static class OrchestratorClient
    {
        private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(20) };

        private static string Base(SuiteState state) => (state.OrchestratorUrl ?? "http://localhost:3010").TrimEnd('/');

        public static async Task Poll(SuiteState state)
        {
            try
            {
                var status = JObject.Parse(await Http.GetStringAsync($"{Base(state)}/api/status"));
                state.OrchestratorOnline = true;
                state.OrchestratorHeartbeat = status.Value<string>("heartbeat");
                foreach (var remote in status["jobs"] ?? new JArray())
                {
                    var id = remote.Value<string>("id");
                    var job = state.Transfers.FirstOrDefault(t => t.Id == id);
                    if (job == null) continue;
                    var remoteStatus = remote.Value<string>("status") ?? job.Status;
                    var remoteLastRun = remote.Value<string>("lastRunAt");
                    var remoteDone = remoteStatus == "COMPLETED" || (remoteStatus == "SCHEDULED" && !string.IsNullOrEmpty(remoteLastRun));
                    var missingGhost = job.RequireGhost && state.Ghosts.All(g => g.TransferId != job.Id);
                    var ranAgain = !string.IsNullOrEmpty(remoteLastRun) && remoteLastRun != job.LastRunAt;
                    if (remoteDone && (ranAgain || missingGhost || job.Status is "QUEUED" or "SCHEDULED" or "IN_PROGRESS"))
                    {
                        job.Status = job.Schedule.Kind is "IMMEDIATE" or "ONCE" ? "QUEUED" : "SCHEDULED";
                        try { MftEngine.ExecuteTransfer(state, job.Id); } catch { /* remote status remains the source of truth */ }
                    }
                    job.Status = remoteStatus;
                    job.NextRunAt = remote.Value<string>("nextRunAt") ?? job.NextRunAt;
                    job.LastRunAt = remoteLastRun ?? job.LastRunAt;
                    job.LastError = remote.Value<string>("lastError");
                    job.Paused = remote.Value<bool?>("paused") ?? job.Paused;
                    job.Retries = remote.Value<int?>("retries") ?? job.Retries;
                }
                var queues = JObject.Parse(await Http.GetStringAsync($"{Base(state)}/api/queues"));
                state.QueueInbound = ReadQueue(queues["inbound"], "IN", state.QueueBackend);
                state.QueueOutbound = ReadQueue(queues["outbound"], "OUT", state.QueueBackend);
                state.QueueDead = ReadQueue(queues["dead"], "DEAD", state.QueueBackend);
            }
            catch
            {
                state.OrchestratorOnline = false;
            }
        }

        public static Task Tick(SuiteState state) => Post(state, "/api/tick", new { });

        public static Task Pause(SuiteState state, string jobId, bool paused) =>
            Post(state, $"/api/jobs/{jobId}/pause", new { paused });

        public static Task RunNow(SuiteState state, string jobId) =>
            Post(state, $"/api/jobs/{jobId}/run", new { });

        public static Task Requeue(SuiteState state, string messageId) =>
            Post(state, "/api/queues/requeue", new { id = messageId });

        public static Task ApplyQueues(SuiteState state) =>
            Post(state, "/api/config", new
            {
                backend = state.QueueBackend,
                queueConfig = new
                {
                    backend = state.QueueBackend,
                    rabbitUrl = state.RabbitUrl,
                    kafkaBrokers = state.KafkaBrokers,
                    mqUrl = state.MqUrl
                }
            });

        public static async Task Submit(SuiteState state, TransferJob job)
        {
            await Post(state, "/api/nodes", new
            {
                nodes = state.Nodes.Select(n => new { id = n.Id, role = n.Role, name = n.Name })
            });
            foreach (var file in state.Files.Where(f => f.Type == "file"))
            {
                await Post(state, "/api/files", new
                {
                    nodeId = file.NodeId,
                    path = file.Path,
                    payload = file.Payload ?? file.Checksum
                });
            }
            await Post(state, "/api/jobs", new
            {
                job = new
                {
                    id = job.Id,
                    name = job.Name,
                    fromNode = job.FromNode,
                    toNodes = job.ToNodes,
                    files = job.Files,
                    pattern = job.Pattern,
                    status = job.Status,
                    schedule = new
                    {
                        kind = job.Schedule.Kind,
                        onceAt = job.Schedule.OnceAt,
                        cron = job.Schedule.Cron,
                        windowStart = job.Schedule.WindowStart,
                        windowEnd = job.Schedule.WindowEnd,
                        timezone = job.Schedule.Timezone,
                        retryLimit = job.Schedule.RetryLimit,
                        retryDelayMin = job.Schedule.RetryDelayMin
                    },
                    retries = job.Retries,
                    nextRunAt = job.NextRunAt,
                    paused = job.Paused,
                    createdAt = job.CreatedAt
                }
            });
        }

        private static async Task Post(SuiteState state, string path, object body)
        {
            var content = new StringContent(JsonConvert.SerializeObject(body), Encoding.UTF8, "application/json");
            var response = await Http.PostAsync($"{Base(state)}{path}", content);
            response.EnsureSuccessStatusCode();
        }

        private static System.Collections.Generic.List<QueueMessage> ReadQueue(JToken? token, string queue, string backend)
        {
            var list = new System.Collections.Generic.List<QueueMessage>();
            foreach (var item in token ?? new JArray())
            {
                list.Add(new QueueMessage
                {
                    Id = item.Value<string>("id") ?? $"{queue}-{item.Value<string>("jobId")}",
                    Queue = queue,
                    JobId = item.Value<string>("jobId") ?? item.Value<string>("id") ?? "",
                    Backend = backend,
                    Status = item.Value<string>("status") ?? "READY",
                    EnqueuedAt = item.Value<string>("enqueuedAt") ?? item.Value<string>("at") ?? DateTime.UtcNow.ToString("o"),
                    Payload = item.Value<string>("payload") ?? item.Value<string>("error") ?? item.Value<string>("name") ?? ""
                });
            }
            return list;
        }
    }
}
