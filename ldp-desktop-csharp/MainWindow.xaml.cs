using System;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Threading.Tasks;
using System.Windows.Threading;
using LDPDesktop.Domain;
using LDPDesktop.Models;
using LDPDesktop.Runtime;
using LDPDesktop.Services;

namespace LDPDesktop
{
    public partial class MainWindow : Window
    {
        private readonly SuiteStore _store = new();
        private readonly NodeRuntime _runtime = new();
        private SuiteState _state;
        private string _view = "dashboard";
        private readonly DispatcherTimer _timer;
        private Point _dragOffset;
        private MftNode? _dragNode;
        private bool _ready;
        private bool _live;

        private static readonly string[] Views =
        {
            "Dashboard", "Node desktop", "Node properties", "Network and policy", "Transfers",
            "Schedules", "Queues", "File registry", "Backup and restore", "Ghost copies", "Legal log", "Compliance", "Approvals",
            "Alerts and incidents", "Legal receipts", "Chain of custody", "Quarantine",
            "Node identities", "Reports and export", "Forensics", "Use cases", "LDP assessment"
        };

        public MainWindow()
        {
            InitializeComponent();
            _state = Governance.EnsureCommercialState(_store.Load());
            foreach (var view in Views) NavList.Items.Add(view);
            foreach (var op in _state.Operators) LoginOperatorBox.Items.Add($"{op.Id} · {op.DisplayName}");
            LoginOperatorBox.SelectedIndex = 0;
            LoginPinBox.Password = "0000";
            foreach (var uc in Templates.UseCases) UseCaseBox.Items.Add(uc.Title);
            NavList.SelectedIndex = 0;
            UseCaseBox.SelectedIndex = Math.Max(0, Templates.UseCases.FindIndex(u => u.Id == _state.UseCaseId));
            _ready = true;
            _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(8) };
            _timer.Tick += async (_, _) =>
            {
                _state.Clock = await Task.Run(() => ForensicClock.Attest());
                if (!Governance.SessionAlive(_state) && !string.IsNullOrEmpty(_state.SessionOperator))
                {
                    Governance.Logout(_state);
                    Persist();
                    Render();
                    return;
                }
                if (string.IsNullOrEmpty(_state.SessionOperator))
                {
                    Persist();
                    Render();
                    return;
                }
                if (_state.RuntimeMode == "CENTRAL")
                {
                    await OrchestratorClient.Poll(_state);
                    Persist();
                    Render();
                    return;
                }
                if (_live)
                {
                    foreach (var job in _state.Transfers.Where(j => Scheduler.Due(j, DateTime.Now)).ToList())
                        await RunJob(job.Id);
                    Commit();
                    return;
                }
                MftEngine.TickScheduler(_state);
                Commit();
            };
            _timer.Start();
            Render();
        }

        private void Persist() => _store.Save(_state);

        private void Commit()
        {
            Governance.Sync(_state);
            Persist();
            Render();
        }

        private bool Guard(string permission)
        {
            if (Governance.Can(_state, permission)) return true;
            MessageBox.Show("Permission denied for this role");
            return false;
        }

        private void Render()
        {
            var loggedIn = !string.IsNullOrEmpty(_state.SessionOperator);
            LoginOverlay.Visibility = loggedIn ? Visibility.Collapsed : Visibility.Visible;
            AppShell.Visibility = loggedIn ? Visibility.Visible : Visibility.Collapsed;
            if (!loggedIn) return;
            var session = Governance.CurrentOperator(_state);
            NetworkTitle.Text = _state.NetworkName;
            NetworkSubtitle.Text = $"MFT governance on LDP-1 HybridPq1 nodes · {session?.DisplayName} · {Governance.RoleLabelOp(session?.Role ?? "")}";
            IconAlerts.Text = _state.Alerts.Count(a => !a.Acknowledged).ToString();
            IconJobs.Text = _state.Transfers.Count(t => t.Status is "SCHEDULED" or "QUEUED").ToString();
            IconRuntime.Text = _live ? "ON" : "OFF";
            IconForensic.Text = _state.Cases.Count(c => c.Status == "OPEN").ToString();
            IconClock.Text = _state.Clock?.Status == "ATTESTED" ? "OK" : "LOC";
            Host.Content = _view switch
            {
                "desktop" => BuildDesktop(),
                "nodes" => BuildNodes(),
                "network" => BuildNetwork(),
                "transfers" => BuildTransfers(),
                "scheduler" => BuildScheduler(),
                "queues" => BuildQueues(),
                "registry" => BuildRegistry(),
                "backup" => BuildBackup(),
                "ghosts" => BuildGhosts(),
                "audit" => BuildAudit(),
                "compliance" => BuildCompliance(),
                "approvals" => BuildApprovals(),
                "alerts" => BuildAlerts(),
                "receipts" => BuildReceipts(),
                "custody" => BuildCustody(),
                "quarantine" => BuildQuarantine(),
                "identities" => BuildIdentities(),
                "reports" => BuildReports(),
                "forensics" => BuildForensics(),
                "usecases" => BuildUseCases(),
                "assessment" => BuildAssessment(),
                _ => BuildDashboard()
            };
        }

        private void NavList_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (!_ready) return;
            _view = NavList.SelectedIndex switch
            {
                1 => "desktop",
                2 => "nodes",
                3 => "network",
                4 => "transfers",
                5 => "scheduler",
                6 => "queues",
                7 => "registry",
                8 => "backup",
                9 => "ghosts",
                10 => "audit",
                11 => "compliance",
                12 => "approvals",
                13 => "alerts",
                14 => "receipts",
                15 => "custody",
                16 => "quarantine",
                17 => "identities",
                18 => "reports",
                19 => "forensics",
                20 => "usecases",
                21 => "assessment",
                _ => "dashboard"
            };
            Render();
        }

        private void Login_Click(object sender, RoutedEventArgs e)
        {
            try
            {
                var selected = LoginOperatorBox.SelectedItem?.ToString() ?? "admin";
                var operatorId = selected.Split('·')[0].Trim();
                Governance.Login(_state, operatorId, LoginPinBox.Password);
                Commit();
            }
            catch (Exception ex)
            {
                Persist();
                MessageBox.Show(ex.Message);
            }
        }

        private void Logout_Click(object sender, RoutedEventArgs e)
        {
            Governance.Logout(_state);
            Persist();
            Render();
        }

        private void UseCaseBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (!_ready || UseCaseBox.SelectedIndex < 0) return;
            var session = _state.SessionOperator;
            var op = _state.Operator;
            _state = Templates.Apply(Templates.UseCases[UseCaseBox.SelectedIndex].Id);
            _state.SessionOperator = session;
            _state.Operator = op;
            Commit();
        }

        private async void Scheduler_Click(object sender, RoutedEventArgs e)
        {
            if (!Guard("transfer.execute")) return;
            if (_state.RuntimeMode == "CENTRAL")
            {
                await OrchestratorClient.Tick(_state);
                await OrchestratorClient.Poll(_state);
                Commit();
                return;
            }
            if (!_live)
            {
                MftEngine.TickScheduler(_state);
                Commit();
                return;
            }
            foreach (var job in _state.Transfers.Where(j => Scheduler.Due(j, DateTime.Now)).ToList())
                await RunJob(job.Id);
            Commit();
        }

        private async void Live_Click(object sender, RoutedEventArgs e)
        {
            if (!Guard("runtime.manage")) return;
            try
            {
                if (_live)
                {
                    _runtime.StopAll();
                    _live = false;
                    LiveButton.Content = "Start node runtime";
                    Render();
                    return;
                }
                await _runtime.StartAll(_state.Nodes);
                await LiveTransfer.MaterializeFiles(_runtime, _state);
                _live = true;
                LiveButton.Content = "LDP-1 runtime ON";
                NetworkSubtitle.Text = $"LDP-1 HybridPq1 runtime active · operator {_state.Operator}";
            }
            catch (Exception ex)
            {
                MessageBox.Show(ex.Message);
            }
        }

        private async Task RunJob(string jobId)
        {
            if (!Guard("transfer.execute")) return;
            var job = _state.Transfers.FirstOrDefault(t => t.Id == jobId);
            if (job == null) return;
            if (_state.RuntimeMode == "CENTRAL")
            {
                await OrchestratorClient.RunNow(_state, jobId);
                await OrchestratorClient.Poll(_state);
                return;
            }
            var blocked = MftEngine.TransferBlockedReason(_state, job.FromNode, job.ToNodes, job.Files);
            if (!_live || blocked != null)
            {
                MftEngine.ExecuteTransfer(_state, jobId);
                return;
            }
            try
            {
                MftEngine.LockSource(_state, job);
                await LiveTransfer.MaterializeFiles(_runtime, _state);
                var deliveries = await LiveTransfer.Execute(_runtime, _state, job);
                MftEngine.ExecuteTransfer(_state, jobId);
                LiveTransfer.Reconcile(_state, job, deliveries);
            }
            catch (Exception ex)
            {
                MftEngine.UnlockSource(_state, job);
                job.Status = "FAILED";
                job.LastError = ex.Message;
            }
        }

        private void Reset_Click(object sender, RoutedEventArgs e)
        {
            var session = _state.SessionOperator;
            var op = _state.Operator;
            _store.Reset();
            _state = Templates.Apply(_state.UseCaseId);
            _state.SessionOperator = session;
            _state.Operator = op;
            Commit();
        }

        private UIElement Meter(string label, int value, int max)
        {
            var panel = new StackPanel { Margin = new Thickness(8) };
            panel.Children.Add(new TextBlock { Text = label, FontWeight = FontWeights.Bold });
            panel.Children.Add(new ProgressBar { Minimum = 0, Maximum = Math.Max(1, max), Value = value, Height = 16, Margin = new Thickness(0, 6, 0, 4) });
            panel.Children.Add(new TextBlock { Text = $"{value} / {max}", Foreground = Brushes.SlateGray });
            return Card(panel);
        }

        private Border Card(UIElement child) => new()
        {
            Background = Brushes.White,
            BorderBrush = new SolidColorBrush(Color.FromRgb(219, 227, 240)),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(12),
            Padding = new Thickness(16),
            Margin = new Thickness(8),
            Child = child
        };

        private UIElement BuildDashboard()
        {
            var panel = new StackPanel();
            var wrap = new WrapPanel();
            void Stat(string label, int value)
            {
                var sp = new StackPanel { Width = 180, Margin = new Thickness(6) };
                sp.Children.Add(new TextBlock { Text = label, Foreground = Brushes.SlateGray });
                sp.Children.Add(new TextBlock { Text = value.ToString(), FontSize = 28, FontWeight = FontWeights.Bold });
                wrap.Children.Add(Card(sp));
            }
            Stat("Nodes", _state.Nodes.Count);
            Stat("Online", _state.Nodes.Count(n => n.Status == "ONLINE"));
            Stat("Links", _state.Links.Count);
            Stat("Transfers", _state.Transfers.Count);
            Stat("Completed", _state.Transfers.Count(t => t.Status == "COMPLETED"));
            Stat("Pending approval", _state.Transfers.Count(t => t.Status == "PENDING_APPROVAL"));
            Stat("Open ghosts", _state.Ghosts.Count(g => g.Status != "Released"));
            Stat("Audit events", _state.Audit.Count);
            var sla = Governance.SlaSnapshot(_state);
            Stat("SLA ok %", sla.SuccessRate);
            Stat("Open alerts", sla.OpenAlerts);
            Stat("Open incidents", sla.OpenIncidents);
            Stat("Receipts", sla.Receipts);
            Stat("Open forensic cases", _state.Cases.Count(c => c.Status == "OPEN"));
            Stat("Integrity anomalies", _state.Integrity.Count(f => f.Status != "MATCH"));
            Stat("Nodes in freeze", _state.Nodes.Count(n => n.ForensicHold));
            Stat("Files in quarantine", _state.Files.Count(f => f.Quarantined));
            panel.Children.Add(Meter("Nodes online", _state.Nodes.Count(n => n.Status == "ONLINE"), Math.Max(1, _state.Nodes.Count)));
            panel.Children.Add(Meter("Network SLA %", sla.SuccessRate, 100));
            panel.Children.Add(Meter("Alerts", sla.OpenAlerts, Math.Max(8, sla.OpenAlerts)));
            panel.Children.Add(Meter("Open ghosts", _state.Ghosts.Count(g => g.Status != "Released"), Math.Max(8, _state.Ghosts.Count)));
            panel.Children.Add(wrap);
            var chain = MftEngine.VerifyAuditChain(_state);
            var compliance = MftEngine.RunCompliance(_state);
            var info = new StackPanel();
            info.Children.Add(new TextBlock { Text = "Governance status", FontSize = 16, FontWeight = FontWeights.Bold });
            info.Children.Add(new TextBlock { Text = chain.Ok ? "Audit chain: intact" : $"Audit chain: broken at {chain.BrokenAt}", Margin = new Thickness(0, 6, 0, 0) });
            info.Children.Add(new TextBlock { Text = compliance.Passed ? "Compliance: no failures" : "Compliance: failed checks are present" });
            info.Children.Add(new TextBlock { Text = $"Network SLA: {_state.SlaMinutes} minutes · breaches {sla.Breaches} · failed {sla.Failed}" });
            info.Children.Add(new TextBlock { Text = $"Clock: {_state.Clock?.Message ?? "attesting"} · {_state.Clock?.NtpTime ?? _state.Clock?.LocalTime}" });
            info.Children.Add(new TextBlock { Text = $"File plane: LDP-1 HybridPq1 · runtime {(_live ? "active" : "off")}" });
            var seed = new Button { Content = "Create jobs for the current use case", Margin = new Thickness(0, 8, 0, 0), Padding = new Thickness(10, 6, 10, 6), HorizontalAlignment = HorizontalAlignment.Left };
            seed.Click += (_, _) => { if (Guard("transfer.create")) SeedJobs(); };
            info.Children.Add(seed);
            panel.Children.Add(Card(info));
            return panel;
        }

        private void SeedJobs()
        {
            foreach (var sample in Templates.SampleJobs(_state.UseCaseId))
            {
                sample.CreatedBy = _state.Operator;
                sample.UseCaseId = _state.UseCaseId;
                try { MftEngine.CreateTransfer(_state, sample); }
                catch (Exception ex) { MessageBox.Show(ex.Message); }
            }
            Commit();
        }

        private UIElement BuildDesktop()
        {
            var root = new Grid { MinHeight = 680 };
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            var bar = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(8) };
            var add = new Button { Content = "Add MFT node", Padding = new Thickness(10, 6, 10, 6), Margin = new Thickness(0, 0, 8, 0) };
            add.Click += (_, _) =>
            {
                if (!Guard("node.edit")) return;
                var id = (_state.Nodes.Count + 1).ToString();
                MftEngine.AddNode(_state, MftEngine.CreateNode(id, $"Node {id}", n =>
                {
                    n.X = 180 + _state.Nodes.Count * 20;
                    n.Y = 140 + _state.Nodes.Count * 16;
                }));
                Commit();
            };
            bar.Children.Add(add);
            bar.Children.Add(new TextBlock
            {
                Text = _state.ConnectFromId == null ? "Drag nodes, double-click for properties" : "Click the destination node to connect",
                VerticalAlignment = VerticalAlignment.Center
            });
            Grid.SetRow(bar, 0);
            root.Children.Add(bar);

            var canvas = new Canvas
            {
                Background = new SolidColorBrush(Color.FromRgb(232, 238, 247)),
                ClipToBounds = true,
                MinWidth = 1100,
                MinHeight = 620,
                Width = 1100,
                Height = 620
            };
            foreach (var link in _state.Links)
            {
                var from = _state.Nodes.FirstOrDefault(n => n.Id == link.From);
                var to = _state.Nodes.FirstOrDefault(n => n.Id == link.To);
                if (from == null || to == null) continue;
                canvas.Children.Add(new Line
                {
                    X1 = from.X + 90, Y1 = from.Y + 50, X2 = to.X + 90, Y2 = to.Y + 50,
                    Stroke = Brushes.RoyalBlue, StrokeThickness = 2.5
                });
            }
            foreach (var node in _state.Nodes)
            {
                var border = new Border
                {
                    Width = 180,
                    Background = node.Status is "COMPROMISED" or "QUARANTINE" ? Brushes.MistyRose : Brushes.White,
                    BorderBrush = node.Status == "ONLINE" ? Brushes.SeaGreen : node.Status == "COMPROMISED" ? Brushes.Firebrick : Brushes.SlateGray,
                    BorderThickness = new Thickness(2),
                    CornerRadius = new CornerRadius(12),
                    Padding = new Thickness(10),
                    Tag = node
                };
                var stack = new StackPanel();
                stack.Children.Add(new TextBlock { Text = node.Name, FontWeight = FontWeights.Bold });
                stack.Children.Add(new TextBlock { Text = MftEngine.RoleLabel(node.Role), Foreground = Brushes.SlateGray, FontSize = 12 });
                stack.Children.Add(new TextBlock { Text = $"{node.Status} · {node.LdpProfile}" });
                stack.Children.Add(new TextBlock { Text = $"{node.Ip}:{node.ListenPort}", Foreground = Brushes.SlateGray, FontSize = 12 });
                var actions = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 8, 0, 0) };
                actions.Children.Add(NodeBtn("Connect", () => { _state.ConnectFromId = node.Id; _state.SelectedNodeId = node.Id; Render(); }));
                actions.Children.Add(NodeBtn("Properties", () => { _state.SelectedNodeId = node.Id; NavList.SelectedIndex = 2; }));
                actions.Children.Add(NodeBtn("Kill", () => { if (!Guard("node.kill")) return; MftEngine.IsolateNode(_state, node.Id, _state.Operator); Commit(); }));
                stack.Children.Add(actions);
                border.Child = stack;
                border.MouseLeftButtonDown += Node_MouseDown;
                border.MouseMove += Node_MouseMove;
                border.MouseLeftButtonUp += Node_MouseUp;
                border.MouseLeftButtonDown += (_, e) =>
                {
                    if (e.ClickCount == 2)
                    {
                        _state.SelectedNodeId = node.Id;
                        NavList.SelectedIndex = 2;
                    }
                    if (_state.ConnectFromId != null && _state.ConnectFromId != node.Id)
                    {
                        if (!Guard("node.edit")) return;
                        MftEngine.AddLink(_state, _state.ConnectFromId, node.Id);
                        Commit();
                    }
                };
                Canvas.SetLeft(border, node.X);
                Canvas.SetTop(border, node.Y);
                canvas.Children.Add(border);
            }
            Grid.SetRow(canvas, 1);
            root.Children.Add(canvas);
            return root;
        }

        private static Button NodeBtn(string text, Action click)
        {
            var b = new Button { Content = text, Margin = new Thickness(0, 0, 4, 0), Padding = new Thickness(6, 2, 6, 2), FontSize = 11 };
            b.Click += (_, e) => { e.Handled = true; click(); };
            return b;
        }

        private void Node_MouseDown(object sender, MouseButtonEventArgs e)
        {
            if (sender is Border border && border.Tag is MftNode node)
            {
                _dragNode = node;
                var canvas = border.Parent as Canvas;
                if (canvas == null) return;
                var pos = e.GetPosition(canvas);
                _dragOffset = new Point(pos.X - node.X, pos.Y - node.Y);
                border.CaptureMouse();
            }
        }

        private void Node_MouseMove(object sender, MouseEventArgs e)
        {
            if (_dragNode == null || e.LeftButton != MouseButtonState.Pressed) return;
            if (sender is Border border && border.Parent is Canvas canvas)
            {
                var pos = e.GetPosition(canvas);
                _dragNode.X = pos.X - _dragOffset.X;
                _dragNode.Y = pos.Y - _dragOffset.Y;
                Canvas.SetLeft(border, _dragNode.X);
                Canvas.SetTop(border, _dragNode.Y);
            }
        }

        private void Node_MouseUp(object sender, MouseButtonEventArgs e)
        {
            if (sender is Border border) border.ReleaseMouseCapture();
            if (_dragNode != null) Persist();
            _dragNode = null;
        }

        private UIElement BuildNodes()
        {
            var grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(280) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            var list = new StackPanel();
            list.Children.Add(new TextBlock { Text = "MFT server nodes", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 8) });
            foreach (var node in _state.Nodes)
            {
                var b = new Button
                {
                    Content = $"{node.Name} · {MftEngine.RoleLabel(node.Role)} · {node.Status}",
                    Margin = new Thickness(0, 0, 0, 6),
                    HorizontalContentAlignment = HorizontalAlignment.Left
                };
                var id = node.Id;
                b.Click += (_, _) => { _state.SelectedNodeId = id; Render(); };
                list.Children.Add(b);
            }
            var left = Card(list);
            Grid.SetColumn(left, 0);
            grid.Children.Add(left);

            var selected = _state.Nodes.FirstOrDefault(n => n.Id == _state.SelectedNodeId) ?? _state.Nodes.FirstOrDefault();
            if (selected != null)
            {
                var form = new StackPanel();
                form.Children.Add(new TextBlock { Text = $"MFT server · {selected.Name}", FontSize = 16, FontWeight = FontWeights.Bold });
                form.Children.Add(Field("Name", selected.Name, v => selected.Name = v));
                form.Children.Add(Field("IP", selected.Ip, v => selected.Ip = v));
                form.Children.Add(Field("Port", selected.ListenPort.ToString(), v => { if (int.TryParse(v, out var p)) selected.ListenPort = p; }));
                form.Children.Add(Field("Organization", selected.Organization, v => selected.Organization = v));
                var role = new ComboBox { Margin = new Thickness(0, 6, 0, 6) };
                foreach (var item in new[] { "HEADQUARTERS", "REGIONAL_HUB", "BRANCH", "DEALER", "BANK_CORE", "BANK_CORRESPONDENT", "DMZ_GATEWAY", "ARCHIVE", "DR_SITE", "REGULATOR", "PARTNER" })
                    role.Items.Add(item);
                role.SelectedItem = selected.Role;
                role.SelectionChanged += (_, _) =>
                {
                    if (role.SelectedItem == null) return;
                    selected.Role = role.SelectedItem.ToString() ?? "BRANCH";
                    Persist();
                };
                form.Children.Add(new TextBlock { Text = "Role" });
                form.Children.Add(role);
                var status = new ComboBox { Margin = new Thickness(0, 6, 0, 6) };
                foreach (var item in new[] { "ONLINE", "OFFLINE", "TRANSFERRING", "COMPROMISED", "QUARANTINE", "MAINTENANCE" })
                    status.Items.Add(item);
                status.SelectedItem = selected.Status;
                status.SelectionChanged += (_, _) =>
                {
                    if (status.SelectedItem == null) return;
                    selected.Status = status.SelectedItem.ToString() ?? "ONLINE";
                    Persist();
                };
                form.Children.Add(new TextBlock { Text = "Status" });
                form.Children.Add(status);
                form.Children.Add(Field("Site", selected.Site, v => selected.Site = v));
                form.Children.Add(Field("Inbox", selected.InboxPath, v => selected.InboxPath = v));
                form.Children.Add(Field("Outbox", selected.OutboxPath, v => selected.OutboxPath = v));
                form.Children.Add(Field("Retention days", selected.RetentionDays.ToString(), v => { if (int.TryParse(v, out var p)) selected.RetentionDays = p; }));
                form.Children.Add(Check("Encryption required", selected.RequireEncryption, v => selected.RequireEncryption = v));
                form.Children.Add(Check("Ghost required", selected.RequireGhost, v => selected.RequireGhost = v));
                form.Children.Add(Check("Four-eyes", selected.FourEyes, v => selected.FourEyes = v));
                form.Children.Add(Check("Kill switch armed", selected.KillSwitchArmed, v => selected.KillSwitchArmed = v));
                form.Children.Add(Check("HSM-backed keys", selected.HsmBacked, v => selected.HsmBacked = v));
                form.Children.Add(Check("Post-quantum", selected.PostQuantum, v => selected.PostQuantum = v));
                form.Children.Add(Check("Legal hold", selected.LegalHold, v => MftEngine.ApplyLegalHold(_state, selected.Id, v)));
                var profile = new ComboBox { Margin = new Thickness(0, 6, 0, 6) };
                profile.Items.Add("Classic");
                profile.Items.Add("HybridPq1");
                profile.SelectedItem = selected.LdpProfile;
                profile.SelectionChanged += (_, _) =>
                {
                    if (profile.SelectedItem == null) return;
                    selected.LdpProfile = profile.SelectedItem.ToString() ?? "HybridPq1";
                    selected.PostQuantum = selected.LdpProfile == "HybridPq1";
                    Persist();
                };
                form.Children.Add(new TextBlock { Text = "LDP profile" });
                form.Children.Add(profile);
                form.Children.Add(new TextBlock { Text = "Files on node", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 8, 0, 4) });
                foreach (var file in _state.Files.Where(f => f.NodeId == selected.Id))
                    form.Children.Add(new TextBlock { Text = $"{file.Path} · {file.Classification} · {file.Checksum[..Math.Min(10, file.Checksum.Length)]}" });
                var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 8, 0, 0) };
                var restore = new Button { Content = "Restore online", Margin = new Thickness(0, 0, 8, 0), Padding = new Thickness(10, 6, 10, 6) };
                restore.Click += (_, _) => { if (!Guard("node.kill")) return; MftEngine.RestoreNode(_state, selected.Id, _state.Operator); Commit(); };
                var remove = new Button { Content = "Remove node", Padding = new Thickness(10, 6, 10, 6) };
                remove.Click += (_, _) => { if (!Guard("node.edit")) return; MftEngine.RemoveNode(_state, selected.Id); Commit(); };
                row.Children.Add(restore);
                row.Children.Add(remove);
                form.Children.Add(row);
                var right = Card(form);
                Grid.SetColumn(right, 1);
                grid.Children.Add(right);
            }
            return grid;
        }

        private UIElement Field(string label, string value, Action<string> set)
        {
            var sp = new StackPanel { Margin = new Thickness(0, 4, 0, 4) };
            sp.Children.Add(new TextBlock { Text = label });
            var box = new TextBox { Text = value };
            box.LostFocus += (_, _) => { if (!Guard("node.edit")) return; set(box.Text); Persist(); };
            sp.Children.Add(box);
            return sp;
        }

        private CheckBox Check(string label, bool value, Action<bool> set)
        {
            var box = new CheckBox { Content = label, IsChecked = value, Margin = new Thickness(0, 4, 0, 4) };
            box.Checked += (_, _) => { if (!Guard("node.edit")) { box.IsChecked = value; return; } set(true); Persist(); };
            box.Unchecked += (_, _) => { if (!Guard("node.edit")) { box.IsChecked = value; return; } set(false); Persist(); };
            return box;
        }

        private UIElement BuildNetwork()
        {
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "Links and network policy", FontSize = 16, FontWeight = FontWeights.Bold });
            foreach (var link in _state.Links)
            {
                var from = _state.Nodes.FirstOrDefault(n => n.Id == link.From)?.Name ?? link.From;
                var to = _state.Nodes.FirstOrDefault(n => n.Id == link.To)?.Name ?? link.To;
                var row = new WrapPanel { Margin = new Thickness(0, 6, 0, 6) };
                var id = link.Id;
                row.Children.Add(new TextBlock { Text = $"{from} → {to}", Width = 260, VerticalAlignment = VerticalAlignment.Center });
                var enc = new CheckBox { Content = "Encryption", IsChecked = link.RequireEncryption, Margin = new Thickness(6, 0, 6, 0), VerticalAlignment = VerticalAlignment.Center };
                enc.Checked += (_, _) => { MftEngine.UpdateLink(_state, id, l => l.RequireEncryption = true); Persist(); };
                enc.Unchecked += (_, _) => { MftEngine.UpdateLink(_state, id, l => l.RequireEncryption = false); Persist(); };
                var ghost = new CheckBox { Content = "Ghost", IsChecked = link.RequireGhost, Margin = new Thickness(6, 0, 6, 0), VerticalAlignment = VerticalAlignment.Center };
                ghost.Checked += (_, _) => { MftEngine.UpdateLink(_state, id, l => l.RequireGhost = true); Persist(); };
                ghost.Unchecked += (_, _) => { MftEngine.UpdateLink(_state, id, l => l.RequireGhost = false); Persist(); };
                var max = new TextBox { Text = link.MaxFileMb.ToString(), Width = 60, Margin = new Thickness(6, 0, 6, 0) };
                max.LostFocus += (_, _) => { if (int.TryParse(max.Text, out var mb)) MftEngine.UpdateLink(_state, id, l => l.MaxFileMb = mb); Persist(); };
                var cls = Combo(link.ClassificationMax, "Public", "Internal", "Confidential", "Restricted", "Secret");
                cls.Width = 130;
                cls.SelectionChanged += (_, _) =>
                {
                    if (cls.SelectedItem == null) return;
                    MftEngine.UpdateLink(_state, id, l => l.ClassificationMax = cls.SelectedItem.ToString() ?? "Secret");
                    Persist();
                };
                var band = new TextBox { Text = link.BandwidthMbps.ToString(), Width = 60, Margin = new Thickness(6, 0, 6, 0) };
                band.LostFocus += (_, _) => { if (int.TryParse(band.Text, out var mbps)) MftEngine.UpdateLink(_state, id, l => l.BandwidthMbps = mbps); Persist(); };
                var del = new Button { Content = "Remove", Padding = new Thickness(8, 4, 8, 4), Margin = new Thickness(6, 0, 0, 0) };
                del.Click += (_, _) => { if (!Guard("node.edit")) return; MftEngine.RemoveLink(_state, id); Commit(); };
                row.Children.Add(enc);
                row.Children.Add(ghost);
                row.Children.Add(new TextBlock { Text = "Max MB", VerticalAlignment = VerticalAlignment.Center });
                row.Children.Add(max);
                row.Children.Add(cls);
                row.Children.Add(new TextBlock { Text = "Mbps", VerticalAlignment = VerticalAlignment.Center });
                row.Children.Add(band);
                row.Children.Add(del);
                panel.Children.Add(row);
            }
            return Card(panel);
        }

        private UIElement BuildTransfers()
        {
            var grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition());
            grid.ColumnDefinitions.Add(new ColumnDefinition());
            var form = new StackPanel();
            form.Children.Add(new TextBlock { Text = "New LDP transfer", FontWeight = FontWeights.Bold });
            var name = new TextBox { Text = "New transfer", Margin = new Thickness(0, 6, 0, 6) };
            var from = NodeCombo();
            var to = NodeCombo(1);
            var classification = Combo("Internal", "Public", "Internal", "Confidential", "Restricted", "Secret");
            var pattern = Combo("POINT_TO_POINT", "POINT_TO_POINT", "FAN_OUT", "FAN_IN", "STORE_AND_FORWARD", "BROADCAST_HUB");
            var schedule = Combo("IMMEDIATE", "IMMEDIATE", "ONCE", "HOURLY", "DAILY", "WEEKLY", "MONTHLY", "BUSINESS_DAYS", "END_OF_DAY", "CRON", "CALENDAR_WINDOW");
            var legal = new TextBox { Text = "MFT service contract", Margin = new Thickness(0, 6, 0, 6) };
            form.Children.Add(name); form.Children.Add(from); form.Children.Add(to);
            form.Children.Add(pattern); form.Children.Add(classification); form.Children.Add(schedule); form.Children.Add(legal);
            var go = new Button { Content = "Transfer now", Margin = new Thickness(0, 8, 0, 0), Padding = new Thickness(10, 6, 10, 6) };
            go.Click += async (_, _) =>
            {
                if (!Guard("transfer.create")) return;
                try
                {
                    var fromId = (from.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? _state.Nodes.First().Id;
                    var toId = (to.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? _state.Nodes.Skip(1).First().Id;
                    var file = _state.Files.FirstOrDefault(f => f.NodeId == fromId)?.Path ?? throw new InvalidOperationException("No file on the source node");
                    var job = MftEngine.CreateTransfer(_state, new TransferRequest
                    {
                        Name = name.Text,
                        FromNode = fromId,
                        ToNodes = { toId },
                        Files = { file },
                        Pattern = pattern.SelectedItem?.ToString() ?? "POINT_TO_POINT",
                        Classification = classification.SelectedItem?.ToString() ?? "Internal",
                        Schedule = MftEngine.DefaultSchedule(schedule.SelectedItem?.ToString() ?? "IMMEDIATE"),
                        RequireGhost = true,
                        RequireApproval = classification.SelectedItem?.ToString() is "Restricted" or "Secret",
                        CreatedBy = _state.Operator,
                        LegalBasis = legal.Text,
                        UseCaseId = _state.UseCaseId
                    });
                    if (_state.RuntimeMode == "CENTRAL") await OrchestratorClient.Submit(_state, job);
                    else if (job.Status == "QUEUED") await RunJob(job.Id);
                    Commit();
                }
                catch (Exception ex) { MessageBox.Show(ex.Message); }
            };
            var seed = new Button { Content = "Use-case jobs", Margin = new Thickness(0, 8, 0, 0), Padding = new Thickness(10, 6, 10, 6) };
            seed.Click += (_, _) => { if (Guard("transfer.create")) SeedJobs(); };
            form.Children.Add(go);
            form.Children.Add(seed);
            var left = Card(form);
            Grid.SetColumn(left, 0);
            grid.Children.Add(left);

            var queue = new StackPanel();
            queue.Children.Add(new TextBlock { Text = "Transfer queue", FontWeight = FontWeights.Bold });
            foreach (var job in _state.Transfers)
            {
                var box = new StackPanel { Margin = new Thickness(0, 8, 0, 8) };
                box.Children.Add(new TextBlock { Text = job.Name, FontWeight = FontWeights.Bold });
                box.Children.Add(new TextBlock { Text = $"{job.FromNode} → {string.Join(", ", job.ToNodes)} · {job.Status}" });
                box.Children.Add(new TextBlock { Text = $"{string.Join(", ", job.Files)} · {job.Schedule.Kind} · {job.Classification}", Foreground = Brushes.SlateGray });
                if (!string.IsNullOrEmpty(job.LastError)) box.Children.Add(new TextBlock { Text = job.LastError, Foreground = Brushes.Firebrick });
                if (job.Status is "QUEUED" or "SCHEDULED")
                {
                    var exec = new Button { Content = "Run", Padding = new Thickness(8, 4, 8, 4), HorizontalAlignment = HorizontalAlignment.Left };
                    var id = job.Id;
                    exec.Click += async (_, _) => { await RunJob(id); Commit(); };
                    box.Children.Add(exec);
                }
                queue.Children.Add(box);
            }
            var right = Card(queue);
            Grid.SetColumn(right, 1);
            grid.Children.Add(right);
            return grid;
        }

        private ComboBox NodeCombo(int selectedIndex = 0)
        {
            var box = new ComboBox { Margin = new Thickness(0, 6, 0, 6) };
            foreach (var node in _state.Nodes)
                box.Items.Add(new ComboBoxItem { Content = node.Name, Tag = node.Id });
            if (box.Items.Count > 0)
                box.SelectedIndex = Math.Min(Math.Max(selectedIndex, 0), box.Items.Count - 1);
            return box;
        }

        private static ComboBox Combo(string selected, params string[] items)
        {
            var box = new ComboBox { Margin = new Thickness(0, 6, 0, 6) };
            foreach (var item in items) box.Items.Add(item);
            box.SelectedItem = selected;
            return box;
        }

        private UIElement BuildScheduler()
        {
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "Network schedules", FontSize = 16, FontWeight = FontWeights.Bold });
            panel.Children.Add(new TextBlock { Text = "Immediate, once, hourly, daily, business days, end of day, calendar window, cron, retry, and store-and-forward.", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 8) });
            var mode = Combo(_state.RuntimeMode, "P2P", "CENTRAL");
            mode.SelectionChanged += (_, _) => { _state.RuntimeMode = mode.SelectedItem?.ToString() ?? "P2P"; Persist(); };
            var url = new TextBox { Text = _state.OrchestratorUrl, Margin = new Thickness(0, 6, 0, 6) };
            url.LostFocus += (_, _) => { _state.OrchestratorUrl = url.Text; Persist(); };
            panel.Children.Add(new TextBlock { Text = "Mode: peer-to-peer or central server" });
            panel.Children.Add(mode);
            panel.Children.Add(new TextBlock { Text = "Orchestrator URL" });
            panel.Children.Add(url);
            panel.Children.Add(new TextBlock { Text = _state.OrchestratorOnline ? $"Orchestrator online {_state.OrchestratorHeartbeat}" : "Orchestrator not connected", Margin = new Thickness(0, 4, 0, 8) });
            foreach (var job in _state.Transfers)
            {
                var row = new StackPanel { Margin = new Thickness(0, 4, 0, 4) };
                row.Children.Add(new TextBlock { Text = $"{job.Name} · {job.Schedule.Kind} · next {job.NextRunAt} · last {job.LastRunAt} · retry {job.Retries}/{job.Schedule.RetryLimit} · {job.Status}{(job.Paused ? " · paused" : "")}", TextWrapping = TextWrapping.Wrap });
                var actions = new StackPanel { Orientation = Orientation.Horizontal };
                var pause = new Button { Content = job.Paused ? "Resume" : "Pause", Margin = new Thickness(0, 0, 6, 0), Padding = new Thickness(8, 4, 8, 4) };
                var id = job.Id;
                pause.Click += async (_, _) =>
                {
                    var item = _state.Transfers.First(t => t.Id == id);
                    item.Paused = !item.Paused;
                    if (_state.RuntimeMode == "CENTRAL") await OrchestratorClient.Pause(_state, id, item.Paused);
                    Commit();
                };
                var now = new Button { Content = "Run now", Padding = new Thickness(8, 4, 8, 4) };
                now.Click += async (_, _) => { var item = _state.Transfers.First(t => t.Id == id); item.Paused = false; item.Status = "QUEUED"; item.NextRunAt = DateTime.Now.ToString("o"); await RunJob(id); Commit(); };
                actions.Children.Add(pause);
                actions.Children.Add(now);
                row.Children.Add(actions);
                panel.Children.Add(row);
            }
            return Card(panel);
        }

        private UIElement BuildQueues()
        {
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "Transfer queues", FontSize = 16, FontWeight = FontWeights.Bold });
            panel.Children.Add(new TextBlock { Text = "Proprietary SynapseMFT queue, or RabbitMQ, Apache Kafka, or IBM MQ on the central server.", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 8) });
            var backend = Combo(_state.QueueBackend, "PROPRIETARY", "RABBITMQ", "KAFKA", "IBMMQ");
            backend.SelectionChanged += (_, _) => { _state.QueueBackend = backend.SelectedItem?.ToString() ?? "PROPRIETARY"; Persist(); };
            var rabbit = new TextBox { Text = _state.RabbitUrl, Margin = new Thickness(0, 6, 0, 6) };
            rabbit.LostFocus += (_, _) => { _state.RabbitUrl = rabbit.Text; Persist(); };
            var kafka = new TextBox { Text = _state.KafkaBrokers, Margin = new Thickness(0, 6, 0, 6) };
            kafka.LostFocus += (_, _) => { _state.KafkaBrokers = kafka.Text; Persist(); };
            var mq = new TextBox { Text = _state.MqUrl, Margin = new Thickness(0, 6, 0, 6) };
            mq.LostFocus += (_, _) => { _state.MqUrl = mq.Text; Persist(); };
            var apply = new Button { Content = "Apply to server", Margin = new Thickness(0, 6, 0, 8), Padding = new Thickness(8, 4, 8, 4), HorizontalAlignment = HorizontalAlignment.Left };
            apply.Click += async (_, _) => { await OrchestratorClient.ApplyQueues(_state); MessageBox.Show("Queue backend sent to the server"); };
            panel.Children.Add(backend);
            panel.Children.Add(new TextBlock { Text = "RabbitMQ" });
            panel.Children.Add(rabbit);
            panel.Children.Add(new TextBlock { Text = "Kafka" });
            panel.Children.Add(kafka);
            panel.Children.Add(new TextBlock { Text = "IBM MQ REST" });
            panel.Children.Add(mq);
            panel.Children.Add(apply);
            panel.Children.Add(new TextBlock { Text = $"In {_state.QueueInbound.Count(m => m.Status == "READY")} · Out {_state.QueueOutbound.Count} · Dead {_state.QueueDead.Count}", Margin = new Thickness(0, 6, 0, 6) });
            foreach (var msg in _state.QueueInbound.Concat(_state.QueueOutbound).Concat(_state.QueueDead))
            {
                var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 2, 0, 2) };
                row.Children.Add(new TextBlock { Text = $"{msg.Queue} · {msg.JobId} · {msg.Status} · {msg.Payload}", Margin = new Thickness(0, 0, 8, 0) });
                if (msg.Queue == "DEAD")
                {
                    var id = msg.Id;
                    var requeue = new Button { Content = "Requeue", Padding = new Thickness(8, 2, 8, 2) };
                    requeue.Click += async (_, _) =>
                    {
                        if (_state.RuntimeMode == "CENTRAL") await OrchestratorClient.Requeue(_state, id);
                        else
                        {
                            var item = _state.QueueDead.FirstOrDefault(m => m.Id == id);
                            if (item != null)
                            {
                                _state.QueueDead.Remove(item);
                                item.Queue = "IN";
                                item.Status = "READY";
                                _state.QueueInbound.Add(item);
                                var job = _state.Transfers.FirstOrDefault(t => t.Id == item.JobId);
                                if (job != null) job.Status = "QUEUED";
                            }
                        }
                        Commit();
                    };
                    row.Children.Add(requeue);
                }
                panel.Children.Add(row);
            }
            return Card(panel);
        }

        private UIElement BuildRegistry()
        {
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "File registry", FontSize = 16, FontWeight = FontWeights.Bold });
            panel.Children.Add(new TextBlock { Text = "Automatic catalog with metadata, classification, and sensitive-data detection.", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 8) });
            var search = new TextBox { Margin = new Thickness(0, 0, 0, 8), Padding = new Thickness(6) };
            panel.Children.Add(search);
            var list = new StackPanel();
            void Fill()
            {
                list.Children.Clear();
                foreach (var row in Registry.Search(_state, search.Text))
                    list.Children.Add(new TextBlock { Text = $"{row.Name} · node {row.NodeId} · {row.Path} · {row.Classification} · {(row.Sensitive ? string.Join(",", row.SensitiveKinds) : "ordinary")} · {row.Checksum[..Math.Min(16, row.Checksum.Length)]}", Margin = new Thickness(0, 3, 0, 3) });
            }
            search.TextChanged += (_, _) => Fill();
            Fill();
            panel.Children.Add(list);
            return Card(panel);
        }

        private UIElement BuildBackup()
        {
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "Backup and disaster recovery", FontSize = 16, FontWeight = FontWeights.Bold });
            panel.Children.Add(new TextBlock { Text = "Critical transfers create an encrypted backup. Restore verifies SHA-256 before putting the file back in the inbox.", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 8) });
            if (_state.Backups.Count == 0) panel.Children.Add(new TextBlock { Text = "No backups. Run a ghost or classified transfer." });
            foreach (var bak in _state.Backups)
            {
                var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 4, 0, 4) };
                row.Children.Add(new TextBlock { Text = $"{bak.FileName} · {bak.TransferId} · {bak.Storage} · {bak.RetentionDays} days · {(bak.Verified ? "verified" : "pending verification")}", VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 8, 0) });
                var restore = new Button { Content = "Restore", Padding = new Thickness(8, 4, 8, 4) };
                var id = bak.Id;
                restore.Click += (_, _) =>
                {
                    if (!Guard("backup.restore")) return;
                    try { Backup.Restore(_state, id); Commit(); }
                    catch (Exception ex) { MessageBox.Show(ex.Message); }
                };
                row.Children.Add(restore);
                panel.Children.Add(row);
            }
            return Card(panel);
        }

        private UIElement BuildGhosts()
        {
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "Ghost copies for transfer certainty", FontSize = 16, FontWeight = FontWeights.Bold });
            panel.Children.Add(new TextBlock { Text = "Before transfer, a ghost copy is created and the original file is locked. The ghost is transferred, SHA-256 is verified, and the lock is released only after verification.", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 8) });
            foreach (var ghost in _state.Ghosts)
                panel.Children.Add(new TextBlock { Text = $"{ghost.GhostPath} · {ghost.TransferId} · {ghost.OriginalPath} · {ghost.Checksum[..Math.Min(16, ghost.Checksum.Length)]} · {ghost.Status} · attempts {ghost.VerificationAttempts}", Margin = new Thickness(0, 3, 0, 3) });
            return Card(panel);
        }

        private UIElement BuildAudit()
        {
            var panel = new StackPanel();
            var chain = MftEngine.VerifyAuditChain(_state);
            panel.Children.Add(new TextBlock { Text = "Chained legal log", FontSize = 16, FontWeight = FontWeights.Bold });
            panel.Children.Add(new TextBlock { Text = "Each event includes the previous hash, actor, and signature. Verification recomputes the chain and the signatures." });
            panel.Children.Add(new TextBlock { Text = chain.Ok ? "Chain verification: OK" : $"Chain verification: FAILED {chain.BrokenAt}" });
            var export = new Button { Content = "Export legal log", Margin = new Thickness(0, 8, 0, 8), Padding = new Thickness(10, 6, 10, 6), HorizontalAlignment = HorizontalAlignment.Left };
            export.Click += (_, _) =>
            {
                if (!Guard("report.export")) return;
                var path = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Desktop), "ldp-legal-audit.log");
                File.WriteAllText(path, MftEngine.ExportLegalLog(_state));
                MessageBox.Show($"Exported to {path}");
            };
            panel.Children.Add(export);
            foreach (var ev in _state.Audit.AsEnumerable().Reverse())
                panel.Children.Add(new TextBlock { Text = $"{ev.At} · {ev.Actor} · {ev.Action} · {ev.Target} · {ev.Status} · {ev.LegalCategory} · {ev.Hash[..Math.Min(12, ev.Hash.Length)]} · {(ev.Signature ?? "")[..Math.Min(12, (ev.Signature ?? "").Length)]}", FontFamily = new FontFamily("Consolas"), FontSize = 12 });
            return Card(panel);
        }

        private UIElement BuildCompliance()
        {
            var report = MftEngine.RunCompliance(_state);
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "Compliance SOX, GDPR, PCI-DSS, HIPAA, Basel III, MiFID II", FontSize = 16, FontWeight = FontWeights.Bold });
            panel.Children.Add(new TextBlock { Text = report.Passed ? "Overall result: compliant with automated checks" : "Overall result: not compliant", Margin = new Thickness(0, 6, 0, 8) });
            foreach (var finding in report.Findings)
                panel.Children.Add(new TextBlock { Text = $"{finding.Framework} · {finding.Severity} · {finding.Message}", Margin = new Thickness(0, 3, 0, 3) });
            return Card(panel);
        }

        private UIElement BuildApprovals()
        {
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "Four-eyes approval", FontSize = 16, FontWeight = FontWeights.Bold });
            panel.Children.Add(new TextBlock { Text = "The operator who creates a Restricted/Secret job cannot approve it. Switch to operatore.b to approve.", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 8) });
            var pending = _state.Transfers.Where(t => t.Status == "PENDING_APPROVAL").ToList();
            if (pending.Count == 0) panel.Children.Add(new TextBlock { Text = "No jobs waiting." });
            foreach (var job in pending)
            {
                var box = new StackPanel { Margin = new Thickness(0, 8, 0, 8) };
                box.Children.Add(new TextBlock { Text = job.Name, FontWeight = FontWeights.Bold });
                box.Children.Add(new TextBlock { Text = $"Created by {job.CreatedBy} · {job.Classification} · {job.LegalBasis}" });
                var row = new StackPanel { Orientation = Orientation.Horizontal };
                var ok = new Button { Content = "Approve", Margin = new Thickness(0, 0, 8, 0), Padding = new Thickness(8, 4, 8, 4) };
                var no = new Button { Content = "Reject", Padding = new Thickness(8, 4, 8, 4) };
                var id = job.Id;
                ok.Click += (_, _) => { if (!Guard("transfer.approve")) return; MftEngine.ApproveTransfer(_state, id, _state.Operator); Commit(); };
                no.Click += (_, _) => { if (!Guard("transfer.approve")) return; MftEngine.RejectTransfer(_state, id, _state.Operator, "Rejected in console"); Commit(); };
                row.Children.Add(ok); row.Children.Add(no);
                box.Children.Add(row);
                panel.Children.Add(box);
            }
            return Card(panel);
        }

        private UIElement BuildAlerts()
        {
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "Alerts and incidents", FontSize = 16, FontWeight = FontWeights.Bold });
            if (_state.Alerts.Count == 0) panel.Children.Add(new TextBlock { Text = "No alerts." });
            foreach (var alert in _state.Alerts)
            {
                var box = new StackPanel { Margin = new Thickness(0, 8, 0, 8) };
                box.Children.Add(new TextBlock { Text = alert.Message, FontWeight = FontWeights.Bold });
                box.Children.Add(new TextBlock { Text = $"{alert.Source} · {alert.Severity} · {(alert.Acknowledged ? "acknowledged" : "open")}", Foreground = Brushes.SlateGray });
                if (!alert.Acknowledged)
                {
                    var ack = new Button { Content = "Acknowledge", Padding = new Thickness(8, 4, 8, 4), HorizontalAlignment = HorizontalAlignment.Left };
                    var id = alert.Id;
                    ack.Click += (_, _) => { Governance.AcknowledgeAlert(_state, id); Commit(); };
                    box.Children.Add(ack);
                }
                panel.Children.Add(box);
            }
            panel.Children.Add(new TextBlock { Text = "Incidents", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 12, 0, 6) });
            if (_state.Incidents.Count == 0) panel.Children.Add(new TextBlock { Text = "No incidents." });
            foreach (var incident in _state.Incidents)
            {
                var box = new StackPanel { Margin = new Thickness(0, 8, 0, 8) };
                box.Children.Add(new TextBlock { Text = $"{incident.Kind} · {incident.Status}", FontWeight = FontWeights.Bold });
                box.Children.Add(new TextBlock { Text = incident.Summary });
                box.Children.Add(new TextBlock { Text = $"{incident.Target} · {incident.At}", Foreground = Brushes.SlateGray });
                var row = new StackPanel { Orientation = Orientation.Horizontal };
                var id = incident.Id;
                if (incident.Status == "OPEN")
                {
                    var ack = new Button { Content = "ACK", Margin = new Thickness(0, 0, 8, 0), Padding = new Thickness(8, 4, 8, 4) };
                    ack.Click += (_, _) => { Governance.AcknowledgeIncident(_state, id); Commit(); };
                    row.Children.Add(ack);
                }
                if (incident.Status != "CLOSED")
                {
                    var close = new Button { Content = "Close", Padding = new Thickness(8, 4, 8, 4) };
                    close.Click += (_, _) => { Governance.CloseIncident(_state, id); Commit(); };
                    row.Children.Add(close);
                }
                box.Children.Add(row);
                panel.Children.Add(box);
            }
            return Card(panel);
        }

        private UIElement BuildReceipts()
        {
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "Transfer receipts and non-repudiation", FontSize = 16, FontWeight = FontWeights.Bold });
            panel.Children.Add(new TextBlock { Text = "Each completed job issues a receipt with checksum, ghost, approvers, legal basis, and the audit-chain tip.", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 8) });
            if (_state.Receipts.Count == 0) panel.Children.Add(new TextBlock { Text = "No receipts. Complete a transfer." });
            foreach (var receipt in _state.Receipts)
            {
                var box = new StackPanel { Margin = new Thickness(0, 8, 0, 8) };
                box.Children.Add(new TextBlock { Text = $"{receipt.Id} · {receipt.TransferId}", FontWeight = FontWeights.Bold });
                box.Children.Add(new TextBlock { Text = receipt.Body, FontFamily = new FontFamily("Consolas"), FontSize = 12, TextWrapping = TextWrapping.Wrap });
                var export = new Button { Content = "Export receipt", Padding = new Thickness(8, 4, 8, 4), HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 6, 0, 0) };
                var body = receipt.Body;
                var file = receipt.Id;
                export.Click += (_, _) =>
                {
                    if (!Guard("report.export")) return;
                    var path = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Desktop), $"{file}.txt");
                    File.WriteAllText(path, body);
                    MessageBox.Show($"Exported to {path}");
                };
                box.Children.Add(export);
                panel.Children.Add(box);
            }
            return Card(panel);
        }

        private UIElement BuildCustody()
        {
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "File chain of custody", FontSize = 16, FontWeight = FontWeights.Bold });
            foreach (var ev in _state.Custody.AsEnumerable().Reverse())
                panel.Children.Add(new TextBlock { Text = $"{ev.At} · {ev.FileName} · node {ev.NodeId} · {ev.Action} · {ev.Actor} · {ev.Checksum[..Math.Min(16, ev.Checksum.Length)]}", FontFamily = new FontFamily("Consolas"), FontSize = 12, Margin = new Thickness(0, 3, 0, 3) });
            return Card(panel);
        }

        private UIElement BuildQuarantine()
        {
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "Quarantine and release", FontSize = 16, FontWeight = FontWeights.Bold });
            panel.Children.Add(new TextBlock { Text = "Jobs isolated by the kill switch stay in quarantine until the nodes return to operation and an administrator releases them.", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 8) });
            var quarantined = _state.Transfers.Where(t => t.Status == "QUARANTINED").ToList();
            if (quarantined.Count == 0) panel.Children.Add(new TextBlock { Text = "No jobs in quarantine." });
            foreach (var job in quarantined)
            {
                var box = new StackPanel { Margin = new Thickness(0, 8, 0, 8) };
                box.Children.Add(new TextBlock { Text = job.Name, FontWeight = FontWeights.Bold });
                box.Children.Add(new TextBlock { Text = $"{job.FromNode} → {string.Join(", ", job.ToNodes)} · {job.LastError ?? "QUARANTINED"}" });
                var release = new Button { Content = "Release to queue", Padding = new Thickness(8, 4, 8, 4), HorizontalAlignment = HorizontalAlignment.Left };
                var id = job.Id;
                release.Click += (_, _) =>
                {
                    try { Governance.ReleaseQuarantine(_state, id); Commit(); }
                    catch (Exception ex) { MessageBox.Show(ex.Message); }
                };
                box.Children.Add(release);
                panel.Children.Add(box);
            }
            panel.Children.Add(new TextBlock { Text = "Retention", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 12, 0, 6) });
            panel.Children.Add(new TextBlock { Text = $"Network SLA: {_state.SlaMinutes} minutes. Retention archives files past the node threshold, except under legal hold.", TextWrapping = TextWrapping.Wrap });
            var retention = new Button { Content = "Run retention", Margin = new Thickness(0, 8, 0, 0), Padding = new Thickness(10, 6, 10, 6), HorizontalAlignment = HorizontalAlignment.Left };
            retention.Click += (_, _) =>
            {
                try { Governance.RunRetention(_state); Commit(); MessageBox.Show("Retention completed"); }
                catch (Exception ex) { MessageBox.Show(ex.Message); }
            };
            panel.Children.Add(retention);
            return Card(panel);
        }

        private UIElement BuildIdentities()
        {
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "LDP node identity registry", FontSize = 16, FontWeight = FontWeights.Bold });
            panel.Children.Add(new TextBlock { Text = "Profile fingerprint, annual expiry, and revocation. A revoked node raises a security alert.", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 8) });
            foreach (var id in _state.Identities)
            {
                var name = _state.Nodes.FirstOrDefault(n => n.Id == id.NodeId)?.Name ?? id.NodeId;
                var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 4, 0, 4) };
                row.Children.Add(new TextBlock { Text = $"{name} · {id.Profile} · {id.Fingerprint[..Math.Min(16, id.Fingerprint.Length)]} · {id.ExpiresAt[..Math.Min(10, id.ExpiresAt.Length)]} · {id.Status}", Width = 720, VerticalAlignment = VerticalAlignment.Center });
                if (id.Status != "REVOKED")
                {
                    var revoke = new Button { Content = "Revoke", Padding = new Thickness(8, 4, 8, 4) };
                    var nodeId = id.NodeId;
                    revoke.Click += (_, _) =>
                    {
                        try { Governance.RevokeIdentity(_state, nodeId); Commit(); }
                        catch (Exception ex) { MessageBox.Show(ex.Message); }
                    };
                    row.Children.Add(revoke);
                }
                panel.Children.Add(row);
            }
            return Card(panel);
        }

        private UIElement BuildReports()
        {
            var sla = Governance.SlaSnapshot(_state);
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "Reports, network definition, and auditor pack", FontSize = 16, FontWeight = FontWeights.Bold });
            panel.Children.Add(new TextBlock { Text = "Commercial suite export: network definition, legal log, receipts, incidents, and compliance.", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 8) });
            var row = new StackPanel { Orientation = Orientation.Horizontal };
            var net = new Button { Content = "Export network definition", Margin = new Thickness(0, 0, 8, 0), Padding = new Thickness(10, 6, 10, 6) };
            net.Click += (_, _) =>
            {
                if (!Guard("report.export")) return;
                var path = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Desktop), "synapsemft-network.json");
                File.WriteAllText(path, Governance.ExportNetworkDefinition(_state));
                MessageBox.Show($"Exported to {path}");
            };
            var pack = new Button { Content = "Export auditor pack", Padding = new Thickness(10, 6, 10, 6) };
            pack.Click += (_, _) =>
            {
                if (!Guard("report.export")) return;
                var path = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Desktop), "synapsemft-auditor-pack.txt");
                File.WriteAllText(path, Governance.ExportAuditorPack(_state));
                MessageBox.Show($"Exported to {path}");
            };
            row.Children.Add(net);
            row.Children.Add(pack);
            panel.Children.Add(row);
            panel.Children.Add(new TextBlock { Text = $"SLA: success {sla.SuccessRate}% · completed {sla.Completed} · failed {sla.Failed} · SLA breaches {sla.Breaches}", Margin = new Thickness(0, 12, 0, 0) });
            return Card(panel);
        }

        private string? _activeCaseId;
        private string _forensicQuery = "";
        private string _forensicSubjectId = "";

        private UIElement BuildForensics()
        {
            var grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition());
            grid.ColumnDefinitions.Add(new ColumnDefinition());
            var left = new StackPanel();
            left.Children.Add(new TextBlock { Text = "Forensic cases", FontSize = 16, FontWeight = FontWeights.Bold });
            left.Children.Add(new TextBlock { Text = "Open a case, collect write-once evidence, verify hashes, and seal the case file.", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 8) });
            var title = new TextBox { Text = "Forensic case", Margin = new Thickness(0, 4, 0, 4) };
            var subject = Combo("TRANSFER", "TRANSFER", "NODE", "FILE", "INCIDENT", "CHECKSUM", "NETWORK");
            var subjectId = new TextBox { Text = _forensicSubjectId, Margin = new Thickness(0, 4, 0, 4) };
            subjectId.LostFocus += (_, _) => _forensicSubjectId = subjectId.Text;
            left.Children.Add(new TextBlock { Text = "Title" });
            left.Children.Add(title);
            left.Children.Add(new TextBlock { Text = "Subject" });
            left.Children.Add(subject);
            left.Children.Add(new TextBlock { Text = "Reference" });
            left.Children.Add(subjectId);
            var open = new Button { Content = "Open case", Margin = new Thickness(0, 8, 0, 4), Padding = new Thickness(10, 6, 10, 6), HorizontalAlignment = HorizontalAlignment.Left };
            open.Click += (_, _) =>
            {
                try
                {
                    var created = Forensics.OpenCase(_state, title.Text, subject.SelectedItem?.ToString() ?? "TRANSFER", subjectId.Text);
                    _activeCaseId = created.Id;
                    Commit();
                }
                catch (Exception ex) { MessageBox.Show(ex.Message); }
            };
            var scan = new Button { Content = "Verify network integrity", Margin = new Thickness(0, 4, 0, 8), Padding = new Thickness(10, 6, 10, 6), HorizontalAlignment = HorizontalAlignment.Left };
            scan.Click += (_, _) =>
            {
                try { Forensics.VerifyIntegrity(_state); Commit(); }
                catch (Exception ex) { MessageBox.Show(ex.Message); }
            };
            left.Children.Add(open);
            left.Children.Add(scan);
            foreach (var item in _state.Cases)
            {
                var b = new Button { Content = $"{item.Title} · {item.Status} · {item.Subject}", Margin = new Thickness(0, 0, 0, 6), HorizontalContentAlignment = HorizontalAlignment.Left };
                var id = item.Id;
                b.Click += (_, _) => { _activeCaseId = id; Render(); };
                left.Children.Add(b);
            }
            left.Children.Add(new TextBlock { Text = "Node freeze", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 8, 0, 4) });
            left.Children.Add(new TextBlock { Text = "Freeze applies legal hold, blocks retention, and enables the write-blocker.", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 6) });
            foreach (var node in _state.Nodes)
            {
                var freeze = new Button { Content = node.ForensicHold ? $"{node.Name} · HOLD · unfreeze" : node.Name, Margin = new Thickness(0, 0, 0, 4), HorizontalContentAlignment = HorizontalAlignment.Left };
                var nodeId = node.Id;
                var held = node.ForensicHold;
                freeze.Click += (_, _) =>
                {
                    try
                    {
                        if (held) Forensics.UnfreezeNode(_state, nodeId);
                        else Forensics.FreezeNode(_state, nodeId);
                        Commit();
                    }
                    catch (Exception ex) { MessageBox.Show(ex.Message); }
                };
                left.Children.Add(freeze);
            }
            var leftCard = Card(left);
            Grid.SetColumn(leftCard, 0);
            grid.Children.Add(leftCard);

            var right = new StackPanel();
            right.Children.Add(new TextBlock { Text = "Case file and provenance", FontSize = 16, FontWeight = FontWeights.Bold });
            var active = _state.Cases.FirstOrDefault(c => c.Id == _activeCaseId);
            if (active != null)
            {
                right.Children.Add(new TextBlock { Text = $"Case {active.Id} · {active.Status}", Margin = new Thickness(0, 6, 0, 6) });
                var actions = new WrapPanel();
                void Act(string label, Action run)
                {
                    var b = new Button { Content = label, Margin = new Thickness(0, 0, 6, 6), Padding = new Thickness(8, 4, 8, 4) };
                    b.Click += (_, _) => { try { run(); Commit(); } catch (Exception ex) { MessageBox.Show(ex.Message); } };
                    actions.Children.Add(b);
                }
                Act("Collect transfer evidence", () =>
                {
                    var job = _state.Transfers.FirstOrDefault(t => t.Id == _forensicSubjectId) ?? _state.Transfers.FirstOrDefault() ?? throw new InvalidOperationException("No transfer to collect");
                    Forensics.CollectTransfer(_state, active.Id, job.Id);
                });
                Act("Collect file", () =>
                {
                    var file = _state.Files.FirstOrDefault(f => f.Path == _forensicSubjectId) ?? _state.Files.FirstOrDefault() ?? throw new InvalidOperationException("No file");
                    Forensics.CollectFile(_state, active.Id, file.NodeId, file.Path);
                });
                Act("Acquire network", () => Forensics.AcquireNetwork(_state, active.Id));
                Act("Seal case", () => Forensics.SealCase(_state, active.Id));
                Act("Verify seal", () => MessageBox.Show(Forensics.VerifySeal(_state, active.Id).Message));
                Act("Close case", () => Forensics.CloseCase(_state, active.Id));
                var export = new Button { Content = "Export forensic bag", Margin = new Thickness(0, 0, 6, 6), Padding = new Thickness(8, 4, 8, 4) };
                export.Click += (_, _) =>
                {
                    try
                    {
                        var path = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Desktop), $"{active.Id}-forensic-bag.txt");
                        File.WriteAllText(path, Forensics.ExportBag(_state, active.Id));
                        MessageBox.Show($"Exported to {path}");
                    }
                    catch (Exception ex) { MessageBox.Show(ex.Message); }
                };
                actions.Children.Add(export);
                right.Children.Add(actions);
                right.Children.Add(new TextBlock { Text = "Investigation journal", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 8, 0, 4) });
                var journal = new TextBox { Margin = new Thickness(0, 4, 0, 4) };
                var journalBtn = new Button { Content = "Add to journal", Padding = new Thickness(8, 4, 8, 4), HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 0, 0, 8) };
                journalBtn.Click += (_, _) =>
                {
                    try { Forensics.AddJournal(_state, active.Id, journal.Text); Commit(); }
                    catch (Exception ex) { MessageBox.Show(ex.Message); }
                };
                right.Children.Add(journal);
                right.Children.Add(journalBtn);
                right.Children.Add(new TextBlock { Text = "Evidence", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 8, 0, 4) });
                foreach (var ev in _state.Evidence.Where(e => e.CaseId == active.Id))
                    right.Children.Add(new TextBlock { Text = $"{(string.IsNullOrEmpty(ev.Exhibit) ? "E-?" : ev.Exhibit)} · {ev.Kind} · {ev.Label} · {ev.Sha256[..Math.Min(16, ev.Sha256.Length)]} · {(ev.Sealed ? "sealed" : "open")}", FontFamily = new FontFamily("Consolas"), FontSize = 12, Margin = new Thickness(0, 2, 0, 2) });
                right.Children.Add(new TextBlock { Text = "Reconstructed timeline", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 8, 0, 4) });
                foreach (var row in Forensics.Timeline(_state, active.Id, active.Subject == "TRANSFER" ? active.SubjectId : null).TakeLast(40))
                    right.Children.Add(new TextBlock { Text = $"{row.At} · {row.Source} · {row.Actor} · {row.Action} · {row.Target}", FontSize = 12 });
            }
            right.Children.Add(new TextBlock { Text = "Provenance search", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 12, 0, 4) });
            var query = new TextBox { Text = _forensicQuery, Margin = new Thickness(0, 4, 0, 4) };
            var search = new Button { Content = "Search", Padding = new Thickness(8, 4, 8, 4), HorizontalAlignment = HorizontalAlignment.Left };
            search.Click += (_, _) => { _forensicQuery = query.Text; Render(); };
            right.Children.Add(query);
            right.Children.Add(search);
            foreach (var hit in Forensics.Provenance(_state, _forensicQuery))
                right.Children.Add(new TextBlock { Text = $"{hit.Kind} · {hit.Label} · {hit.NodeId} · {hit.Checksum[..Math.Min(16, hit.Checksum.Length)]}", FontSize = 12 });
            right.Children.Add(new TextBlock { Text = "Integrity result", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 12, 0, 4) });
            var anomalies = _state.Integrity.Where(f => f.Status != "MATCH").ToList();
            if (_state.Integrity.Count == 0) right.Children.Add(new TextBlock { Text = "No verification has been run." });
            else if (anomalies.Count == 0) right.Children.Add(new TextBlock { Text = "Integrity verified: no anomalies." });
            foreach (var finding in anomalies)
                right.Children.Add(new TextBlock { Text = $"{finding.Status} · {finding.Message}", Foreground = Brushes.Firebrick });
            var rightCard = Card(right);
            Grid.SetColumn(rightCard, 1);
            grid.Children.Add(rightCard);
            return grid;
        }

        private UIElement BuildUseCases()
        {
            var wrap = new WrapPanel();
            foreach (var uc in Templates.UseCases)
            {
                var panel = new StackPanel { Width = 320 };
                panel.Children.Add(new TextBlock { Text = uc.Title, FontWeight = FontWeights.Bold, FontSize = 16 });
                panel.Children.Add(new TextBlock { Text = uc.Sector, Foreground = Brushes.SlateGray });
                panel.Children.Add(new TextBlock { Text = uc.Summary, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 6) });
                foreach (var flow in uc.Flows) panel.Children.Add(new TextBlock { Text = "• " + flow, TextWrapping = TextWrapping.Wrap });
                var open = new Button { Content = "Open this network", Margin = new Thickness(0, 8, 0, 0), Padding = new Thickness(10, 6, 10, 6), HorizontalAlignment = HorizontalAlignment.Left };
                var id = uc.Id;
                open.Click += (_, _) =>
                {
                    var session = _state.SessionOperator;
                    var op = _state.Operator;
                    _state = Templates.Apply(id);
                    _state.SessionOperator = session;
                    _state.Operator = op;
                    UseCaseBox.SelectedIndex = Templates.UseCases.FindIndex(u => u.Id == id);
                    Commit();
                    NavList.SelectedIndex = 1;
                };
                panel.Children.Add(open);
                wrap.Children.Add(Card(panel));
            }
            return wrap;
        }

        private UIElement BuildAssessment()
        {
            var summary = Assessment.Summary();
            var panel = new StackPanel();
            panel.Children.Add(new TextBlock { Text = "Does the existing code allow defining an LDP-based MFT server?", FontSize = 16, FontWeight = FontWeights.Bold, TextWrapping = TextWrapping.Wrap });
            panel.Children.Add(new TextBlock
            {
                Text = $"Yes: LDP-1 HybridPq1, UDP sockets, MFT server, DMZ gateway, IdP, and NTP clock are present. Present {summary.Present}, partial {summary.Partial}, missing {summary.Missing}. Every file transfer uses LDP-1. The console is a commercial governance suite on top of the open-source LDP core.",
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 8, 0, 8)
            });
            foreach (var row in Assessment.Rows)
                panel.Children.Add(new TextBlock { Text = $"{row.Area} · {row.Status} · {row.Component} — {row.Note}", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 4, 0, 4) });
            return Card(panel);
        }
    }
}
