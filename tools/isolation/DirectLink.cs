// Fixed SSH stdio transport. No listener, shell, file transfer or route fallback.
using System;
using System.IO;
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
                label.Length > 256 || command.Length > 2048) return 2;
            form.Text = "纸鸢隔离 · SSH 直连";
            form.Font = System.Drawing.SystemFonts.MessageBoxFont;
            form.StartPosition = FormStartPosition.CenterScreen;
            form.AutoScaleMode = AutoScaleMode.Dpi;
            form.ClientSize = new System.Drawing.Size(680, 394);
            form.MinimumSize = form.Size;
            var header = new Label { Dock = DockStyle.Top, Height = 112, Padding = new Padding(12),
                Text = "允许这条命令在远程主机上执行一次吗？标准输出会发给 Claude。\r\n\r\n" + label.Replace("    虚拟机", "\r\n虚拟机"),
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
