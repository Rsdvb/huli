// Direct.3 launches ../Cage.exe to raise another clone. This Kite helper has
// no updater or shell. Only an existing clone ID goes to Kite. Direct SSH
// has a separate confirmation dialog and a fixed stdio socket transport.
using System;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using System.Collections.Specialized;

static class Platform {
    [DllImport("user32.dll")] private static extern uint GetClipboardSequenceNumber();

    static string Decode(string encoded) { return Encoding.UTF8.GetString(Convert.FromBase64String(encoded)); }
    static string Encode(string value) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(value)); }

    static int OpenClone() {
        string pipe = Environment.GetEnvironmentVariable("KITE_ISOLATION_PIPE") ?? "";
        string config = Environment.GetEnvironmentVariable("CLAUDE_CAGE_CONFIG") ?? "";
        if (!Regex.IsMatch(pipe, @"\Akite-space-[a-f0-9]{32}\z") || !Path.IsPathRooted(config)) return 2;
        var dir = new FileInfo(config).Directory;
        if (dir == null || dir.Parent == null || dir.Parent.Name != "clones" ||
            !Regex.IsMatch(dir.Name, @"\A[a-f0-9]{10}\z") || Path.GetFileName(config) != "config.json") return 2;
        using (var stream = new NamedPipeClientStream(".", pipe, PipeDirection.Out, PipeOptions.None, TokenImpersonationLevel.Anonymous)) {
            stream.Connect(3000);
            var id = Encoding.ASCII.GetBytes(dir.Name);
            stream.Write(id, 0, id.Length);
        }
        return 0;
    }

    // Create the recovery file with a private ACL before writing any key bytes.
    static void Save(string path, string key) {
        if (!Regex.IsMatch(key, @"\A[A-F0-9]{8}(-[A-F0-9]{8}){7}\z") ||
            !Regex.IsMatch(path, @"\A[A-Za-z]:\\") || !path.EndsWith(".txt", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
        var owner = WindowsIdentity.GetCurrent().User;
        var acl = new FileSecurity();
        acl.SetAccessRuleProtection(true, false);
        acl.AddAccessRule(new FileSystemAccessRule(owner, FileSystemRights.FullControl, AccessControlType.Allow));
        using (var file = new FileStream(path, FileMode.CreateNew, FileSystemRights.Write, FileShare.None, 4096, FileOptions.WriteThrough, acl)) {
            var data = Encoding.ASCII.GetBytes(key + "\n");
            file.Write(data, 0, data.Length);
        }
    }

    static string Request(string line) {
        string[] parts = line.Split(' ');
        if (parts[0] == "revision" && parts.Length == 1) return GetClipboardSequenceNumber().ToString();
        if (parts[0] == "files" && parts.Length == 1) {
            var list = Clipboard.GetFileDropList();
            if (list.Count > 100) throw new InvalidDataException();
            var encoded = new string[list.Count];
            for (int i = 0; i < list.Count; i++) encoded[i] = Encode(list[i]);
            return string.Join(" ", encoded);
        }
        if (parts[0] == "drop" && parts.Length >= 3 && parts.Length <= 102) {
            var files = new StringCollection();
            for (int i = 2; i < parts.Length; i++) {
                var path = Decode(parts[i]);
                if (!Regex.IsMatch(path, @"\A[A-Za-z]:\\") || (!File.Exists(path) && !Directory.Exists(path))) throw new InvalidDataException();
                files.Add(path);
            }
            if (GetClipboardSequenceNumber().ToString() != parts[1]) return "changed";
            Clipboard.SetFileDropList(files);
            return GetClipboardSequenceNumber().ToString();
        }
        if (parts[0] == "save" && parts.Length == 3) { Save(Decode(parts[1]), parts[2]); return "saved"; }
        throw new InvalidDataException();
    }

    [STAThread]
    static int Main(string[] args) {
        try {
            // Without this Windows draws the dialogs' controls in its oldest style.
            Application.EnableVisualStyles();
            if (args.Length == 0) return OpenClone();
            if (args.Length == 1 && args[0] == "--ssh-routes") return DirectLink.Routes();
            if (args.Length == 1 && args[0] == "--session-access") return DirectLink.Access();
            if (args.Length == 1 && args[0] == "--read-access") return DirectLink.ReadAccess();
            if (args.Length == 1 && args[0] == "--save-access") return DirectLink.SaveAccess();
            if (args.Length == 1 && args[0] == "--access-apps") return DirectLink.ListApps();
            if (args.Length == 1 && args[0] == "--pick-ssh") return DirectLink.Pick();
            if (args.Length == 1 && args[0] == "--confirm-ssh") return DirectLink.Confirm();
            if (args.Length == 5 && args[0] == "--ssh-link") return DirectLink.Run(args);
            if (args.Length == 4 && args[0] == "--ssh-tail") return DirectLink.Run(args);
            if (args.Length != 1 || args[0] != "--platform") return 2;
            using (var input = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII))
            using (var output = new StreamWriter(Console.OpenStandardOutput(), Encoding.ASCII)) {
                output.AutoFlush = true;
                string line;
                while ((line = input.ReadLine()) != null) {
                    try { output.WriteLine("ok " + Request(line)); }
                    catch (Exception) { output.WriteLine("failed"); }
                }
            }
            return 0;
        } catch (Exception) { return 1; }
    }
}
