// Fixed SSH stdio transport. No listener, shell, file transfer or route fallback.
using System;
using System.IO;
using System.Collections.Generic;
using System.Management;
using System.Security.Cryptography;
using System.Net;
using System.Net.Sockets;
using System.Net.NetworkInformation;
using System.Threading;
using System.Windows.Forms;
using System.Text;

static class DirectLink {
    [System.Runtime.InteropServices.DllImport("kernel32.dll")]
    static extern IntPtr GetStdHandle(int index);

    static bool TailAddress(IPAddress value) {
        var bytes = value.GetAddressBytes();
        return bytes.Length == 4 && bytes[0] == 100 && bytes[1] >= 64 && bytes[1] < 128;
    }

    static int InterfaceIndex(IPAddress source, IPAddress target, bool tail) {
        int index = 0;
        foreach (var adapter in NetworkInterface.GetAllNetworkInterfaces()) {
            var props = adapter.GetIPProperties();
            foreach (var address in props.UnicastAddresses) {
                if (address.Address.Equals(target)) return 0;
                if (!address.Address.Equals(source) || adapter.OperationalStatus != OperationalStatus.Up ||
                    adapter.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                if (tail != adapter.Description.Equals("Tailscale Tunnel", StringComparison.OrdinalIgnoreCase)) continue;
                if (!tail && adapter.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                if (index != 0) return 0;
                index = props.GetIPv4Properties().Index;
            }
        }
        return index;
    }

    // A guest, permission plugin or Full access session cannot approve this
    // dialog. No command is put on the local confirmation process command line.
    public static int Confirm() {
        using (var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8))
        using (var form = new Form()) {
            var label = input.ReadLine();
            var command = input.ReadLine();
            if (String.IsNullOrEmpty(label) || String.IsNullOrEmpty(command) ||
                label.Length > 320 || command.Length > 2048) return 2;
            form.Text = "纸鸢隔离 · SSH 直连";
            form.Font = System.Drawing.SystemFonts.MessageBoxFont;
            form.StartPosition = FormStartPosition.CenterScreen;
            form.AutoScaleMode = AutoScaleMode.Dpi;
            form.ClientSize = new System.Drawing.Size(680, 394);
            form.MinimumSize = form.Size;
            var header = new Label { Dock = DockStyle.Top, Height = 112, Padding = new Padding(12),
                Text = "允许这条命令在远程主机上执行一次吗？标准输出会发给 Claude。\r\n\r\n" + label.Replace("    ", "\r\n"),
                UseMnemonic = false };
            var body = new TextBox { Multiline = true, Dock = DockStyle.Fill, ReadOnly = true,
                WordWrap = true, ScrollBars = ScrollBars.Vertical, Text = command, TabStop = false };
            var actions = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 52,
                Padding = new Padding(8), FlowDirection = FlowDirection.RightToLeft };
            var no = new Button { Text = "拒绝", DialogResult = DialogResult.Cancel, AutoSize = true };
            var yes = new Button { Text = "允许一次", DialogResult = DialogResult.Yes, AutoSize = true };
            actions.Controls.Add(no);
            actions.Controls.Add(yes);
            form.CancelButton = no;
            form.AcceptButton = no;
            form.Controls.Add(body);
            form.Controls.Add(header);
            form.Controls.Add(actions);
            form.Shown += delegate { no.Focus(); };
            return form.ShowDialog() == DialogResult.Yes ? 0 : 1;
        }
    }

    // Bind the local receipt to the interactive Windows user and this machine.
    static byte[] Entropy(string scope) {
        if (scope == null || !System.Text.RegularExpressions.Regex.IsMatch(scope, "^[a-f0-9]{64}$"))
            throw new InvalidDataException();
        return Encoding.UTF8.GetBytes("Kite.Access.v1/" + Environment.MachineName + "/" + scope);
    }

    public static int ReadAccess() {
        using (var input = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII))
        using (var output = new StreamWriter(Console.OpenStandardOutput(), Encoding.ASCII)) {
            byte[] entropy = Entropy(input.ReadLine());
            var token = Convert.FromBase64String(input.ReadLine());
            output.WriteLine(Encoding.ASCII.GetString(ProtectedData.Unprotect(token, entropy, DataProtectionScope.CurrentUser)));
            return 0;
        }
    }

    // Kept out of the ACP permission path. A session's normal permission
    // mode, model output or a project setting cannot accept this dialog.
    public static int Access() {
        using (var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8))
        using (var form = new Form()) {
            string account = input.ReadLine(), project = input.ReadLine(), remote = input.ReadLine();
            if (String.IsNullOrEmpty(account) || String.IsNullOrEmpty(project) || remote == null) return 2;
            byte[] entropy = Entropy(input.ReadLine());
            string target = input.ReadLine(), previous = input.ReadLine();
            if (target == null || !System.Text.RegularExpressions.Regex.IsMatch(target, "^[a-f0-9]{64}$")) return 2;
            form.Text = "纸鸢隔离 · 项目权限";
            form.Font = System.Drawing.SystemFonts.MessageBoxFont;
            form.StartPosition = FormStartPosition.CenterScreen;
            form.AutoScaleMode = AutoScaleMode.Dpi;
            form.FormBorderStyle = FormBorderStyle.FixedDialog;
            form.MaximizeBox = false;
            form.MinimizeBox = false;
            form.ClientSize = new System.Drawing.Size(660, 530);
            var heading = new Label { Left = 20, Top = 16, Width = 620, Height = 24, UseMnemonic = false,
                Text = "隔离环境与会话  ·  " + account };
            var path = new TextBox { Left = 20, Top = 46, Width = 620, Height = 46, Multiline = true, ReadOnly = true,
                ScrollBars = ScrollBars.Vertical, Text = project, TabStop = false };
            var vm = new CheckBox { Text = "虚拟机工具免逐次确认，可改写已共享项目中的文件", Left = 20, Top = 106, Width = 620, Height = 26 };
            var ssh = new CheckBox { Text = remote == "" ? "指定电脑 SSH 免逐次确认（请先发送 /host-ssh 选目标）" : "此目标 SSH 免逐次确认  ·  "+remote,
                Left = 20, Top = 144, Width = 620, Height = 48, Enabled = remote != "", UseMnemonic = false };
            var host = new CheckBox { Text = "允许在这台 Windows 上运行 PowerShell 命令，无需逐条确认", Left = 20, Top = 203, Width = 620, Height = 27 };
            var warning = new Label { Left = 20, Top = 242, Width = 620, Height = 74,
                Text = "Windows 命令以纸鸢当前用户权限运行，能读写项目以外的文件、访问网络和本机凭据。"+Environment.NewLine+
                    "开启后，虚拟机隔离无法保护这些资源。命令输出会发送给 Claude。"+Environment.NewLine+
                    "只在信任当前会话和项目内容时授权。" };
            var remember = new CheckBox { Text = "永久开启所选权限  ·  仅此电脑、隔离环境、账号和项目", Left = 20, Top = 322, Width = 620, Height = 30 };
            var note = new Label { Left = 20, Top = 362, Width = 620, Height = 92,
                Text = "勾选后新会话也会生效，SSH 仍需选回同一目标。"+Environment.NewLine+
                    "不勾选则只授权本次会话，并清除本项目原先记住的权限。取消将保留原设置。"+Environment.NewLine+
                    "发送 /access off 可撤销后续授权，不会撤回已执行的操作或停止后台任务。" };
            var all = new Button { Left = 20, Top = 474, Width = 128, Height = 36, Text = "选中全部可用项" };
            all.Click += delegate { vm.Checked = true; ssh.Checked = ssh.Enabled; host.Checked = true; };
            var cancel = new Button { Left = 394, Top = 474, Width = 104, Height = 36, Text = "取消", DialogResult = DialogResult.Cancel };
            var yes = new Button { Left = 510, Top = 474, Width = 130, Height = 36, Text = "授权本次会话", DialogResult = DialogResult.Yes, Enabled = false };
            foreach (var box in new[]{vm,ssh,host}) box.CheckedChanged += delegate { yes.Enabled = vm.Checked || ssh.Checked || host.Checked; };
            remember.CheckedChanged += delegate { yes.Text = remember.Checked ? "永久授权" : "授权本次会话"; };
            form.Controls.AddRange(new Control[]{heading,path,vm,ssh,host,warning,remember,note,all,cancel,yes});
            int old;
            if (Int32.TryParse(previous, out old)) {
                vm.Checked = (old & 1) != 0;
                ssh.Checked = ssh.Enabled && (old & 2) != 0;
                host.Checked = (old & 4) != 0;
                remember.Checked = (old & 8) != 0;
            }
            form.AcceptButton = cancel;
            form.CancelButton = cancel;
            form.Shown += delegate { cancel.Focus(); };
            int result = form.ShowDialog() == DialogResult.Yes ? (vm.Checked ? 1 : 0) | (ssh.Checked && ssh.Enabled ? 2 : 0) | (host.Checked ? 4 : 0) : 0;
            string reply = result.ToString();
            if (result != 0 && remember.Checked) {
                byte[] data = Encoding.ASCII.GetBytes(reply + " " + ((result & 2) != 0 ? target : "-"));
                reply += " " + Convert.ToBase64String(ProtectedData.Protect(data, entropy, DataProtectionScope.CurrentUser));
            }
            using(var output = new StreamWriter(Console.OpenStandardOutput(),Encoding.ASCII)) output.WriteLine(reply);
            return 0;
        }
    }

    // The picker has no access to key contents. Only the row ordinal and
    // (for a VM identity) editable SSH fields can leave this window.
    public static int Pick() {
        var rows = new System.Collections.Generic.List<string[]>();
        using (var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8)) {
            string line;
            while ((line = input.ReadLine()) != null) {
                var fields = line.Split('\t');
                if (rows.Count >= 4096 || fields.Length != 6 || line.Length > 350) return 2;
                rows.Add(fields);
            }
        }
        if (rows.Count == 0) return 2;
        using (var form = new Form()) {
            form.Text = "纸鸢隔离 · 宿主机连接";
            form.Font = System.Drawing.SystemFonts.MessageBoxFont;
            form.StartPosition = FormStartPosition.CenterScreen;
            form.AutoScaleMode = AutoScaleMode.Dpi;
            form.ClientSize = new System.Drawing.Size(736, 502);
            form.MinimumSize = form.Size;
            var wide = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
            var bottom = AnchorStyles.Bottom | AnchorStyles.Left;
            var title = new Label { Left = 18, Top = 16, Width = 700, Height = 24, Anchor = wide,
                Text = "从本机 SSH 配置或在线 Tailscale 设备中选择一台。仅对当前会话生效。" };
            var caption = new Label { Left = 18, Top = 52, Width = 54, Text = "搜索" };
            var query = new TextBox { Left = 76, Top = 48, Width = 642, Anchor = wide, TabIndex = 0 };
            var list = new ListView { Left = 18, Top = 84, Width = 700, Height = 216, TabIndex = 1,
                Anchor = wide | AnchorStyles.Bottom, View = View.Details, FullRowSelect = true,
                HeaderStyle = ColumnHeaderStyle.Nonclickable, HideSelection = false, MultiSelect = false };
            list.Columns.Add("设备或配置", 218);
            list.Columns.Add("目标地址", 192);
            list.Columns.Add("线路", 126);
            list.Columns.Add("密钥来源", 128);
            var info = new Label { Left = 18, Top = 312, Width = 700, Height = 24, Anchor = bottom | AnchorStyles.Right };
            var fieldsPanel = new Panel { Left = 18, Top = 340, Width = 700, Height = 57, Anchor = bottom | AnchorStyles.Right, TabIndex = 2 };
            var user = Field(fieldsPanel, "远程用户名", 0, 215, 64);
            var port = Field(fieldsPanel, "端口", 230, 90, 5);
            var key = Field(fieldsPanel, "密钥文件名（仅限所选身份的 .ssh 目录）", 335, 365, 80);
            key.Anchor = wide;
            var note = new Label { Left = 18, Top = 399, Width = 700, Height = 42, Anchor = bottom | AnchorStyles.Right,
                Text = "每条命令均需在本机确认，标准输出会发给 Claude。只列出支持的直连配置。"+Environment.NewLine+
                    "Tailscale 在执行时核对点对点连接，检测到中继会断开。" };
            var no = new Button { Text = "取消", DialogResult = DialogResult.Cancel, Left = 508, Top = 450,
                Width = 96, Height = 34, Anchor = AnchorStyles.Bottom | AnchorStyles.Right, TabIndex = 4 };
            var yes = new Button { Text = "选用目标", Left = 614, Top = 450, Width = 104, Height = 34,
                Anchor = AnchorStyles.Bottom | AnchorStyles.Right, TabIndex = 3, Enabled = false };
            form.CancelButton = no;
            form.Controls.AddRange(new Control[]{title, caption, query, list, info, fieldsPanel, note, no, yes});
            int choice = -1;
            Action validate = delegate {
                int n;
                yes.Enabled = choice >= 0 && int.TryParse(port.Text, out n) && n > 0 && n <= 65535 &&
                    System.Text.RegularExpressions.Regex.IsMatch(port.Text, @"^[1-9][0-9]{0,4}$") &&
                    System.Text.RegularExpressions.Regex.IsMatch(user.Text, @"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$") &&
                    System.Text.RegularExpressions.Regex.IsMatch(key.Text, @"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$");
            };
            foreach (var field in new[]{user, port, key}) field.TextChanged += delegate { validate(); };
            Action reset = delegate {
                choice = -1;
                fieldsPanel.Enabled = false;
                user.Clear(); port.Clear(); key.Clear();
                yes.Enabled = false;
                info.Text = list.Items.Count == 0 ? "没有匹配的设备，请更换搜索词。" : "请选择目标以查看身份信息。";
            };
            list.SelectedIndexChanged += delegate {
                if (list.SelectedItems.Count != 1) { reset(); return; }
                choice = (int)list.SelectedItems[0].Tag;
                var row = rows[choice];
                bool host = row[0] == "Windows";
                fieldsPanel.Enabled = true;
                user.ReadOnly = key.ReadOnly = port.ReadOnly = host;
                user.Text = row[3]; port.Text = row[4]; key.Text = row[5];
                info.Text = host ? "使用 Windows 自带的 SSH 客户端和本机密钥。虚拟机无法获取该密钥。" :
                    "仅借用宿主机 Tailscale 网络。请填写远程用户名，使用虚拟机密钥。";
                validate();
            };
            Action filter = delegate {
                list.BeginUpdate();
                list.Items.Clear();
                string term = query.Text.Trim();
                for (int i = 0; i < rows.Count; i++) {
                    var row = rows[i];
                    var address = IPAddress.Parse(row[2]);
                    var item = new[]{ row[1], row[2] + (row[0] == "Windows" ? ":"+row[4] : ""),
                        TailAddress(address) ? "Tailscale" : "物理网卡", row[0] == "Windows" ? "Windows" : "虚拟机" };
                    if ((String.Join(" ",item)+" "+row[3]).IndexOf(term,StringComparison.OrdinalIgnoreCase) >= 0)
                        list.Items.Add(new ListViewItem(item) { Tag = i });
                }
                list.EndUpdate();
                reset();
            };
            query.TextChanged += delegate { filter(); };
            filter();
            string reply = "cancel";
            yes.Click += delegate {
                if (choice < 0 || !yes.Enabled) return;
                reply = choice.ToString(System.Globalization.CultureInfo.InvariantCulture);
                if (rows[choice][0] == "VM") reply += "\t"+user.Text+"\t"+port.Text+"\t"+key.Text;
                form.DialogResult = DialogResult.OK;
            };
            if (form.ShowDialog() != DialogResult.OK) reply = "cancel";
            using (var output = new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false))) output.WriteLine(reply);
            return 0;
        }
    }

    static TextBox Field(Panel owner, string title, int left, int width, int limit) {
        owner.Controls.Add(new Label { Text = title, Left = left, Width = width, Height = 22 });
        var field = new TextBox { Left = left, Top = 24, Width = width, MaxLength = limit };
        owner.Controls.Add(field);
        return field;
    }

    // Query the same live StandardCimv2 providers as Get-NetAdapter,
    // Get-NetIPAddress and Get-NetRoute without starting a PowerShell host.
    // Do not cache an interface match across approvals or include virtual NICs.
    static void Query(string query, Action<ManagementBaseObject> visit) {
        using (var search = new ManagementObjectSearcher(@"root\StandardCimv2", query))
        using (var records = search.Get())
            foreach (ManagementBaseObject item in records)
                using (item) visit(item);
    }

    public static int Routes() {
        var indices = new HashSet<uint>();
        var sources = new Dictionary<uint, List<string>>();
        Query("SELECT * FROM MSFT_NetAdapter", delegate(ManagementBaseObject row) {
            if (true.Equals(row["HardwareInterface"]) && false.Equals(row["Hidden"]) &&
                false.Equals(row["Virtual"]) && Convert.ToUInt32(row["InterfaceOperationalStatus"]) == 1)
                indices.Add(Convert.ToUInt32(row["InterfaceIndex"]));
        });
        Query("SELECT * FROM MSFT_NetIPAddress WHERE AddressFamily=2", delegate(ManagementBaseObject row) {
            uint id = Convert.ToUInt32(row["InterfaceIndex"]);
            // Store 1 is ActiveStore. AddressState 4 is Preferred.
            if (!indices.Contains(id) || Convert.ToUInt32(row["Store"]) != 1 ||
                Convert.ToUInt32(row["AddressState"]) != 4 || !false.Equals(row["SkipAsSource"])) return;
            if (!sources.ContainsKey(id)) sources.Add(id, new List<string>());
            sources[id].Add((string)row["IPAddress"]);
        });
        using (var output = new StreamWriter(Console.OpenStandardOutput(), Encoding.ASCII)) {
            Query("SELECT * FROM MSFT_NetRoute WHERE AddressFamily=2", delegate(ManagementBaseObject row) {
                uint id = Convert.ToUInt32(row["InterfaceIndex"]);
                if (!sources.ContainsKey(id) || Convert.ToUInt32(row["Store"]) != 1) return;
                string prefix = (string)row["DestinationPrefix"];
                if ((string)row["NextHop"] != "0.0.0.0" && prefix != "0.0.0.0/0") return;
                ulong metric = Convert.ToUInt64(row["RouteMetric"]) + Convert.ToUInt64(row["InterfaceMetric"]);
                foreach (var source in sources[id])
                    output.WriteLine("{0} {1} {2} {3}", id, source, prefix, metric);
            });
        }
        return 0;
    }

    public static int Run(string[] args) {
        bool tail = args[0] == "--ssh-tail";
        int port = int.Parse(args[args.Length-1]);
        IPAddress source = IPAddress.Parse(args[args.Length-3]), target = IPAddress.Parse(args[args.Length-2]);
        int index = InterfaceIndex(source, target, tail);
        if (source.AddressFamily != AddressFamily.InterNetwork || target.AddressFamily != AddressFamily.InterNetwork ||
            IPAddress.IsLoopback(source) || IPAddress.IsLoopback(target) || index <= 0 ||
            TailAddress(target) != tail || (tail ? !TailAddress(source) : index != int.Parse(args[1]))) return 2;
        using (var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp)) {
            // Winsock IP_UNICAST_IF requires an interface index in network byte order.
            const SocketOptionName UnicastIf = (SocketOptionName)31;
            int nic = IPAddress.HostToNetworkOrder(index);
            socket.SetSocketOption(SocketOptionLevel.IP, UnicastIf, nic);
            socket.Bind(new IPEndPoint(source, 0));
            var dial = socket.BeginConnect(new IPEndPoint(target, port), null, null);
            if (!dial.AsyncWaitHandle.WaitOne(8000)) return 3;
            socket.EndConnect(dial);
            // Unlike setsockopt, getsockopt returns a host-order index.
            if (!source.Equals(((IPEndPoint)socket.LocalEndPoint).Address) ||
                (int)socket.GetSocketOption(SocketOptionLevel.IP, UnicastIf) != index ||
                InterfaceIndex(source, target, tail) != index) return 4;
            socket.NoDelay = true;
            using (var stream = new NetworkStream(socket)) {
                // Closing the SSH client also closes the child's stdin. Drop the link
                // then instead of leaving a half-open session on cancellation.
                var writer = new Thread(delegate() {
                    try {
                        // The SSH client uses a pipe. The console reader can
                        // stall after the identification line on .NET Framework.
                        var handle = new Microsoft.Win32.SafeHandles.SafeFileHandle(GetStdHandle(-10), false);
                        using (var input = new FileStream(handle, FileAccess.Read, 1, false))
                            input.CopyTo(stream, 16384);
                    } catch {}
                    try { socket.Close(); } catch {}
                });
                writer.IsBackground = true;
                writer.Start();
                stream.CopyTo(Console.OpenStandardOutput(), 16384);
            }
        }
        return 0;
    }
}
