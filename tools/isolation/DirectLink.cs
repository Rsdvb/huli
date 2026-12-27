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

    public static int SaveAccess() {
        using (var input = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII))
        using (var output = new StreamWriter(Console.OpenStandardOutput(), Encoding.ASCII)) {
            var entropy = Entropy(input.ReadLine());
            var line = input.ReadLine();
            if (String.IsNullOrEmpty(line) || line.Length > 2048 || !line.StartsWith("v2 ")) return 2;
            var data = Encoding.ASCII.GetBytes(line);
            output.WriteLine(Convert.ToBase64String(ProtectedData.Protect(data, entropy, DataProtectionScope.CurrentUser)));
        }
        return 0;
    }

    // The UI only needs a display name and a stable identifier, never an executable path.
    public static int ListApps() {
        using (var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false))) {
            foreach (var pair in RunningApps())
                output.WriteLine(pair.Value+"\t"+Path.GetFileName(pair.Key));
        }
        return 0;
    }

    static SortedDictionary<string,string> RunningApps() {
        var files = new SortedDictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        foreach (var proc in System.Diagnostics.Process.GetProcesses()) {
            using (proc) {
                try {
                    if (proc.MainWindowHandle == IntPtr.Zero) continue;
                    var file = proc.MainModule.FileName;
                    if (String.IsNullOrEmpty(file) || !Path.IsPathRooted(file)) continue;
                    using(var hash = SHA256.Create())
                        files[file] = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(file.ToLowerInvariant()))).Replace("-", "").ToLowerInvariant();
                } catch (System.ComponentModel.Win32Exception) {}
                  catch (InvalidOperationException) {}
                  catch (NotSupportedException) {}
            }
        }
        return files;
    }

    static string PickApps(string previous) {
        var files = RunningApps();
        var saved = new List<string>();
        if (previous != "-" && previous != "*") saved.AddRange(previous.Split(','));
        using (var picker = new Form()) {
            picker.Text = "选择可操作的软件";
            picker.Font = System.Drawing.SystemFonts.MessageBoxFont;
            picker.StartPosition = FormStartPosition.CenterParent;
            picker.AutoScaleMode = AutoScaleMode.Dpi;
            picker.ClientSize = new System.Drawing.Size(660, 420);
            picker.FormBorderStyle = FormBorderStyle.FixedDialog;
            picker.MaximizeBox = false;
            var note = new Label { Left=18, Top=16, Width=624, Height=52, Text="授权同一路径软件的所有窗口，包括以后打开的窗口。最多选择 16 个软件。"+Environment.NewLine+"如没找到，请先打开软件再来选择。纸鸢禁止控制的软件仍不可用。" };
            var list = new CheckedListBox { Left=18, Top=70, Width=624, Height=284, CheckOnClick=true, HorizontalScrollbar=true };
            var keys = new List<string>();
            foreach (var pair in files) {
                keys.Add(pair.Value);
                list.Items.Add(Path.GetFileName(pair.Key)+"    "+pair.Key, saved.Remove(pair.Value));
            }
            foreach (string key in saved) {
                keys.Add(key);
                list.Items.Add("已授权 · 未运行   "+key.Substring(0,12), true);
            }
            var cancel = new Button { Left=402, Top=368, Width=110, Height=36, Text="取消", DialogResult=DialogResult.Cancel };
            var ok = new Button { Left=526, Top=368, Width=116, Height=36, Text="确认选择" };
            ok.Click += delegate {
                if (list.CheckedIndices.Count > 16) MessageBox.Show(picker,"最多选择 16 个软件。");
                else picker.DialogResult=DialogResult.OK;
            };
            picker.Controls.AddRange(new Control[]{note,list,cancel,ok});
            picker.CancelButton=cancel;
            if (picker.ShowDialog()!=DialogResult.OK) return previous;
            var selected = new List<string>();
            foreach (int index in list.CheckedIndices) selected.Add(keys[index]);
            return selected.Count==0 ? "-" : String.Join(",",selected.ToArray());
        }
    }

    // This local dialog is independent of guest tool permissions.
    public static int Access() {
        using (var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8))
        using (var form = new Form()) {
            string account = input.ReadLine(), project = input.ReadLine(), remote = input.ReadLine();
            if (String.IsNullOrEmpty(account) || String.IsNullOrEmpty(project) || remote == null) return 2;
            byte[] entropy = Entropy(input.ReadLine());
            string target = input.ReadLine(), previous = input.ReadLine(), apps = input.ReadLine();
            int old;
            if (target == null || !System.Text.RegularExpressions.Regex.IsMatch(target, "^[a-f0-9]{64}$") ||
                !Int32.TryParse(previous, out old) || apps == null ||
                !System.Text.RegularExpressions.Regex.IsMatch(apps, "^(-|[*]|[a-f0-9]{64}(,[a-f0-9]{64}){0,15})$")) return 2;
            bool connected = input.ReadLine()=="1";
            form.Text = "隔离权限";
            form.Font = System.Drawing.SystemFonts.MessageBoxFont;
            form.BackColor = System.Drawing.SystemColors.Window;
            form.StartPosition = FormStartPosition.CenterScreen;
            form.AutoScaleMode = AutoScaleMode.Dpi;
            form.FormBorderStyle = FormBorderStyle.FixedDialog;
            form.MaximizeBox = false;
            form.MinimizeBox = false;
            form.AutoScroll = true;
            form.ClientSize = new System.Drawing.Size(640, 600);
            var bold = new System.Drawing.Font(form.Font, System.Drawing.FontStyle.Bold);
            var quiet = System.Drawing.SystemColors.GrayText;
            Func<int, string, Label> title = delegate(int top, string text) {
                return new Label { Left=24, Top=top, Width=592, Height=24, Font=bold, UseMnemonic=false, Text=text };
            };
            Func<int, int, string, Label> hint = delegate(int top, int height, string text) {
                return new Label { Left=24, Top=top, Width=592, Height=height, ForeColor=quiet, UseMnemonic=false, Text=text };
            };
            var heading = title(18, account);
            // Read-only and scrollable, so a long path never hides which project this is.
            var path = new TextBox { Left=27, Top=44, Width=586, Height=36, Multiline=true, ReadOnly=true, BorderStyle=BorderStyle.None,
                BackColor=form.BackColor, ForeColor=quiet, ScrollBars=project.Length>150 ? ScrollBars.Vertical : ScrollBars.None, Text=project, TabStop=false };
            var hostTitle = title(92, "访问这台电脑");
            var none = new RadioButton { Left=24, Top=120, Width=190, Height=36, Text="不访问", Appearance=Appearance.Button };
            var some = new RadioButton { Left=225, Top=120, Width=190, Height=36, Text="部分访问…", Appearance=Appearance.Button, Enabled=connected };
            var full = new RadioButton { Left=426, Top=120, Width=190, Height=36, Text="完全访问", Appearance=Appearance.Button };
            foreach (var mode in new[]{none,some,full}) {
                mode.AutoCheck=false;
                mode.TextAlign=System.Drawing.ContentAlignment.MiddleCenter;
            }
            var info = hint(164, 40, "");
            var browser = new CheckBox { Left=24,Top=210,Width=592,Height=26,Text="本机浏览器  ·  可能用到网页内容和登录状态", Enabled=connected };
            var desktop = new CheckBox { Left=24,Top=242,Width=440,Height=26, Enabled=connected };
            var choose = new Button { Left=486,Top=238,Width=130,Height=32,Text="选择软件…", Enabled=connected };
            var host = new CheckBox { Left=24,Top=274,Width=592,Height=26,Text="Windows 命令和文件  ·  包括项目以外的文件和凭据" };
            var guestTitle = title(318, "虚拟机里的操作");
            var vm = new CheckBox { Left=24,Top=344,Width=592,Height=26,Text="自动允许常用工具，不再逐次询问" };
            var remoteTitle = title(386, "远程连接");
            var ssh = new CheckBox { Left=24,Top=412,Width=592,Height=40,Enabled=remote!="",UseMnemonic=false,
                Text=remote=="" ? "还没有选择 SSH 目标，可发送 /host-ssh 选择" : "连接此目标时不再询问  ·  "+remote };
            var remember = new CheckBox { Left=24,Top=466,Width=592,Height=26,Text="记住授权  ·  仅限这台电脑、当前账号和项目" };
            var note = hint(496, 40, "操作结果会发送给模型。不勾选「记住授权」时，会清除之前记住的权限。");
            var revoke = new Button { Left=24,Top=546,Width=110,Height=34,Text="全部撤销" };
            var cancel = new Button { Left=360,Top=546,Width=110,Height=34,Text="取消",DialogResult=DialogResult.Cancel };
            var yes = new Button { Left=482,Top=546,Width=134,Height=34 };
            Func<int> flags = delegate {
                return (vm.Checked ? 1:0)|(ssh.Checked && ssh.Enabled ? 2:0)|(host.Checked ? 4:0)|
                    (browser.Checked ? 8:0)|(desktop.Checked && apps!="-" ? 16:0);
            };
            Action update = delegate {
                int now=flags();
                desktop.Text = apps=="*" ? "本机软件  ·  全部" : apps=="-" ? "本机软件  ·  仅限所选" : "本机软件  ·  已选 "+apps.Split(',').Length+" 个，仅后台操作";
                full.Checked=(now&4)!=0;
                some.Checked=!full.Checked && (now&24)!=0;
                none.Checked=!full.Checked && !some.Checked;
                info.Text=full.Checked ? "和直接在这台电脑上运行的 Claude 一样：任何文件和凭据、命令、软件和其他机器。" :
                    some.Checked ? "只开放下面勾选的项目。" : "只在虚拟机里工作。已共享的项目仍可读写。";
                if(!connected) info.Text+=Environment.NewLine+"纸鸢工具未连接，暂时不能开放浏览器和软件。";
                info.ForeColor=full.Checked ? System.Drawing.Color.FromArgb(176,48,38) : quiet;
                remember.Enabled=now!=0;
                yes.Text=now==0 ? "撤销授权" : remember.Checked ? "授权并记住" : "授权本次对话";
            };
            desktop.Checked=(old&16)!=0;
            browser.Checked=(old&8)!=0;
            vm.Checked=(old&1)!=0;
            ssh.Checked=ssh.Enabled && (old&2)!=0;
            host.Checked=(old&4)!=0;
            remember.Checked=(old&32)!=0;
            foreach (var box in new[]{desktop,browser,vm,ssh,host,remember}) box.CheckedChanged+=delegate { update(); };
            Action pick=delegate { apps=PickApps(apps=="*" ? "-" : apps); desktop.Checked=apps!="-"; update(); };
            choose.Click+=delegate { pick(); };
            desktop.Click+=delegate { if (desktop.Checked && apps=="-") pick(); };
            // Full access also stops asking inside the VM and for the selected SSH target. The others keep what was chosen for those.
            bool vmBefore=vm.Checked && !host.Checked, sshBefore=ssh.Checked && !host.Checked;
            Action leave=delegate {
                if(!host.Checked) return;
                vm.Checked=vmBefore;
                ssh.Checked=ssh.Enabled && sshBefore;
            };
            none.Click+=delegate {
                leave();
                apps="-";
                desktop.Checked=browser.Checked=host.Checked=false;
                update();
            };
            some.Click+=delegate {
                string selection=PickApps(apps=="*" ? "-" : apps);
                if(selection=="-") return;
                leave();
                apps=selection;
                host.Checked=false;
                desktop.Checked=true;
                update();
            };
            full.Click+=delegate {
                if(!host.Checked) { vmBefore=vm.Checked; sshBefore=ssh.Checked; }
                if(connected) {
                    apps="*";
                    desktop.Checked=browser.Checked=true;
                }
                host.Checked=vm.Checked=true;
                ssh.Checked=ssh.Enabled;
                update();
            };
            revoke.Click+=delegate {
                apps="-";
                desktop.Checked=browser.Checked=ssh.Checked=host.Checked=vm.Checked=remember.Checked=false;
                form.DialogResult=DialogResult.Yes;
            };
            yes.Click+=delegate {
                if ((flags()&4)!=0 && (old&4)==0 && MessageBox.Show(form,
                    "将和直接在这台电脑上运行的 Claude 一样，可以运行任何命令、读写任何文件和凭据、连接其他机器，不再逐次询问。确认授权？",
                    "确认完全访问",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes) return;
                form.DialogResult=DialogResult.Yes;
            };
            form.Controls.AddRange(new Control[]{heading,path,hostTitle,none,some,full,info,browser,desktop,choose,host,guestTitle,vm,remoteTitle,ssh,remember,note,revoke,cancel,yes});
            form.AcceptButton=cancel;
            form.CancelButton=cancel;
            form.Shown+=delegate {
                var screen=Screen.FromControl(form).WorkingArea;
                if(form.Height>screen.Height) { form.Height=screen.Height; form.Top=screen.Top; }
                cancel.Focus();
            };
            update();
            string reply="cancel";
            if(form.ShowDialog()==DialogResult.Yes) {
                int result=flags();
                string selected=(result&16)!=0 ? apps : "-";
                reply=result+" "+selected;
                if(result!=0 && remember.Checked) {
                    byte[] data=Encoding.ASCII.GetBytes("v2 "+result+" "+((result&2)!=0 ? target : "-")+" "+selected);
                    reply+=" "+Convert.ToBase64String(ProtectedData.Protect(data,entropy,DataProtectionScope.CurrentUser));
                }
            }
            using(var output=new StreamWriter(Console.OpenStandardOutput(),Encoding.ASCII)) output.WriteLine(reply);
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
