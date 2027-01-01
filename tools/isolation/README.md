# Optional isolation in Kite for Windows x64 and macOS

Kite hosts a local Cage Direct engine and a sandboxed WebContentsView per
profile. Each VM has its own guest disk and proxy settings. Dedicated
profiles bind to one account. Multi-account workbenches keep the
upstream model of separate browser profiles inside the same VM.
The resources come from [Direct.3](https://github.com/Rsdvb/Cage-Direct/releases/tag/v0.2.9-rc-direct.3)
and [the upstream project](https://github.com/Lee-xeo/Claude-Cage). The bundled ACP bridge
derives from [the integration at 4e77977b](https://github.com/Rsdvb/Cage-Direct/tree/4e77977b/integrations/kite).
See LICENSE and the runtime notices in resources/kite-isolation.

## Models in an isolated chat

Selecting an eligible VM or resuming a bound conversation asks its CLI
for the model list and the effort levels of each model. The bridge sends only
the initialization control request. It leaves session persistence off and
does not pass the host's API keys. A catalog describes the CLI's options.
Availability for a specific request still depends on the account.

On the desktop or a paired owner's phone, turn on **Start VM on selection**
to start a stopped VM when choosing it for a new chat. Each device keeps its
own preference. To do this once, choose **Start and load models**. Refreshing
models keeps the draft and its session grants. Quota checks and resuming a
chat leave a stopped VM asleep. Complete setup and storage recovery in the
workbench before starting.

Closing a workbench window locks its account while the VM goes on running.
With **Remember me** on in that VM (Settings, Account), Kite unlocks it
without a window through the engine's own `cage start`: when a message is
sent, when the VM is chosen with **Start VM on selection** on, on **Start and
load models**, and when the models of a running VM are read. A message also
starts a stopped VM, says so in the chat and is sent once the VM is ready. An
account locked by hand stays locked until it is unlocked in the workbench.

The CLI shares its working directory. Discovery reuses a share only when the
current project was already confirmed for this account. Otherwise
it uses a fresh empty directory and requests its removal after the check.
If the guest is unavailable, the menu shows the last list read for this account.
The list stays in the adapter's runtime folder and holds only model identifiers,
labels and effort levels. Before the first read, the menu labels its choices as
presets. An automatic effort omits the CLI override. Opening the menu never
replaces the list of the chat's VM with that of a session without a VM.

## macOS 14 or later

On a Mac package with Direct included, open Settings → Isolation → Enable
isolation. The first activation verifies the local archive and stages its
signed Cage.app and native helper together. The receipt records the choice
of the bundled channel. Kite updates can replace this pinned runtime. A
build without the Direct source offers the external app picker only.
Disabling isolation keeps the VM disks and account data.

The external option accepts a full, trusted Cage.app. Kite verifies the
bundle identifier, signature integrity and CLI digest. A self-signed app
requires a trusted source. Select the app again after updating it. Choose
standard mode for upstream Cage. Accounts in a shared VM use the same disk
and network and each needs separate chat consent. Choose Direct only for
engines that enforce account-space.json. Dedicated chat requires the bound
identity and adds the host permission panel. Keep the guest architecture in
mind when importing disks. New profiles use ~/.kite-vm. Standalone profiles
under ~/.claude-cage are linked only on request.

### Building the Mac package

On the native Mac runner, stage the helper and engine **before** building
the main process with `bash tools/isolation/platform-mac.sh`. The release
workflow targets Apple Silicon. For local Intel builds Cage also needs its
Intel runtime prerequisites.

A release takes the engine an earlier release shipped, signed and notarized:
`--fetch-engine` downloads the Mac zip named in the script from the private
Rsdvb/kite-releases with `HULI_RELEASES_TOKEN`, and the script checks the
hashes of its `runtime.zip` and of `cage`. Keep that release. Cage compares
the hash of its own program, so an engine built anew for every release would
be a stranger to the VMs left running by the one before. Kite keeps it in
`~/.kite-vm/engine-<hash>`, which an update that brings the same one leaves
alone, and its helper, built for every release, in `helper-<hash>`.

To ship another engine, build it once from the reviewed commit of
Rsdvb/Cage-Direct named in the script: from `$KITE_CAGE_SOURCE` (default
`~/.kite-build/Cage-Direct`), from a short-lived archive link in the
`KITE_CAGE_ARCHIVE_URL` secret, or with a read-only `KITE_CAGE_READ_TOKEN`.
Any of the first two wins over the pinned engine. Then pin the release that
carries it. Releases set `KITE_CAGE_REQUIRED=1`, which stops a Mac package
without an engine; clear `require_mac_cage` to ship one on purpose.
Never include a working copy, user config or build credentials in runtime.zip.
An unconfigured build includes the helper for use with a locally selected
Cage.app. Without staging, development uses manual clipboard actions only.

### Host access on Mac

The native panel opens with /access in a dedicated Direct chat. It confirms
the exact account, folder and permissions. The local shell runs as the Mac
user with zsh and can read files and credentials outside the VM. A local
Keychain key protects remembered grants. /access status checks them and
/access off clears the grant in Kite. Selecting an SSH target remains a
session action. /host-ssh lists literal IPv4 SSH aliases and eligible peers
from /Applications/Tailscale.app. /direct-ssh uses a guest identity.
The helper pins the source address and interface. Failed route checks
stop the operation. Peer checks are samples and do not guarantee every
packet followed the same path. Neither command changes the model proxy.

The guest browser stays separate. Desktop tools need the normal macOS
permissions. File transfers require confirmation in the foreground and
clipboard sync stops in the background. For native acceptance, use temporary
profiles to check signing, first activation, launch, two independent browser
sessions, permissions, revocation, clipboard, SSH, storage, login, usage,
restart, and updates of both the built-in engine and an external one.

## Windows build

Follow tools/huli/README.md for Kite dependencies and Windows helpers. A regular
release runs `tools/isolation/platform.ps1` before the desktop build. It ships
the helper and ACP adapter, and lets the user add the VM engine on demand.
For an offline build, run
`tools/huli/stage-isolation.ps1 -Archive <Direct.3-win64.zip>` in PowerShell.
The pinned archive provides the engine, VM components and notices. Never put user
profiles, credentials, disks, browser state or subscriptions in the resources.
The staging script compiles Platform.cs and DirectLink.cs with the Windows
.NET Framework compiler and bundles the guest SSH adapter using Vite. Direct.3 looks for ../Cage.exe when opening a clone,
so this small Kite helper occupies that location. It notifies the local Kite
process about existing clones, serves private stdio requests for the clipboard
and recovery files, and handles the confirmation and socket for direct SSH.
There is no WebView2 desktop or Cage update installer in this package.
Run `pnpm build` and `pnpm exec electron-builder --win nsis --x64 --publish never`.
Both builds use the regular Kite application id, Huli desktop profile and
update channel. Use the normal rebrand step in a clean build directory.

Use `pnpm exec vitest run src/main/isolation src/main/ipc.test.ts src/agent-host/settings/tools.test.ts` for the desktop
and ACP account selection. After building, the
off-screen check `node tools/isolation/smoke.mjs` uses fresh temporary profiles,
the local fake agent, and no sign-ins. Include `src/main/browser/remote.test.ts`
when testing a change to browser routing. On Windows with WHPX,
`node tools/isolation/boot-check.mjs <cached-debian-13-amd64-base>` verifies
the pinned SHA-512 on a scratch copy and boots it with the bundled QEMU in
snapshot mode without networking or shares. This checks local boot only.

## Use

Choose Settings → Isolation. Enable the bundled engine or install it from the
pinned Direct.3 Windows x64 ZIP. Downloading requires the Windows GitHub CLI
with access to Rsdvb/Cage-Direct. Local import verifies the same size and
SHA-256. First-time guest installation is a separate step. Turning isolation
off after stopping all environments keeps the disks, accounts and grants.

Name your VM, register its local account, set up
storage and a proxy, install the guest and sign in. In a new
chat select 纸鸢虚拟机, choose the environment and review project access.
For dedicated VMs the first verified identity binds the profile.
Exit the standalone 0.4.0 app before enabling isolation. The installed app
uses its existing `%APPDATA%\Kite Isolation-Isolation` VM directory in place.
The previous desktop's chat history stays in its original profile. Main Kite
continues using `%APPDATA%\Huli`. Linking an original Cage profile is optional.

The workbench handles first installation and recovery. The settings list
reports installation phases and any available byte counts and speeds. Open
an installed environment before starting its stopped VM from Settings.
Finishing onboarding and passing the engine's network checks are still required.

In a new shared VM, each ready account starts with chat access off. Enable
it by number in Settings and refresh the agent options. A chat stays on one
account. Revoke access to block later turns. Active tasks and existing shares
remain until closed. Accounts in one VM share its disk, network and projects.
Use a dedicated VM per identity for separate storage and guest configuration.

Settings opens a docked workbench. Its pop-out control moves the same page
into a separate window. Choose Show in Kite to bring it back. Closing the view
may leave a running VM active. Use Stop to stop an environment explicitly.
The engine then also keeps the desktop gateway of that VM. Kite knows the ones
it opened, so the workbench opens again from Settings. Only a gateway of
another running program shows the VM as in use elsewhere.

The session browser menu opens an isolated workbench inside the side panel.
Verified environments also start a guest browser tab. Locked or unconfigured
environments open the setup or sign-in screen first. The active
workbench chooses the browser profile. Kite's browser tabs, host cookies and
current URL are never forwarded. Select the appropriate account inside a
multi-account workbench. Linked legacy profiles stay outside ACP.

Opening the panel alone leaves host browser tools selected. On local sessions
with a ready, dedicated Kite VM, switch tools explicitly in the side panel.
The guest must be in the foreground. Each HTTP(S) URL, blank tab or screenshot
requires confirmation. Navigation opens a new tab. For a screenshot, first
open a tab with the tool, then focus its account browser in the workbench.
Only its visible canvas can be shared. DOM tools, file transfers, port forwards
and remote control are blocked on this route. Detaching the guest pauses these
tools. Reattach and select it again or restore host tools from the browser
menu. Restarting Kite resets the selection to the host.

The sandboxed workbench has one origin-checked bridge and no Kite preload.
File selections are short-lived, single-use and bound to the current connection.
Clipboard sync asks per window and connection by default. For verified local
connections the user can remember allow or deny in the prompt or change it
in isolation settings. Preferences are scoped to the local clone directory,
outside exported VM files. Remote connections always prompt separately.
Clipboard sync operates only in the foreground. File pastes require a separate confirmation. Microphone use
also needs explicit approval. Hiding the view stops microphone tracks. Moving
it invalidates pending selections and clipboard consent. Chromium handles
IME composition. The upstream desktop installer cannot replace Kite resources.

## The client label

Claude Code puts a client label on its requests. A chat in a VM uses the same
one as a local chat: the test label of the Claude Code settings, else `kettu`.
Names of Claude Code's own clients, such as `cli` or `sdk-ts`, are not sent
from a VM and give `kettu`. The host sends the label with each prompt as
`kite/client`, so a change applies from the next message, and a quiet process
with another label is not reused. The adapter starts the engine with
`CAGE_CLIENT_LABEL`, and the engine sets `CLAUDE_CODE_ENTRYPOINT` for that
guest process and leaves Claude Code's Artifact tools off, as locally. The
guest files stay as they are. An engine without this support, Direct.4 and
earlier, ignores the variable and Claude Code keeps its `sdk-cli` label.

## Sub-agents, auto-compact and the prompt cache

A chat in a VM follows the computer's Claude Code settings. The host sends them
with each prompt as `kite/claude`, and `saving.mjs` turns the ones it knows into
settings for the CLI, which gets them with `apply_flag_settings` as it starts:
how many sub-agents run at once, whether they start their own, their model and
effort, the auto-compact windows and the prompt cache duration. Nothing else of
the message is used. A host that sends none gets 3 at once and one layer. A
quiet process started with other settings is not reused.

## Several chats in one VM

Chats of one VM run side by side. A start reads and changes which folders the
VM has, so starts follow one another until the CLI says its first word. A chat
that has to wait sends its message by itself afterwards, and Stop ends the wait.

Chats in the same project use the same share. For another project the VM gets
that folder as well, and the request to confirm it names the folders in use by
other chats. While both run, the VM tools of each can reach both. A share that no
running chat uses is revoked when a chat needs a folder the VM does not have,
unless a terminal or an editor of the workbench still has it open. A share made
in the workbench is never revoked. The request names it, and the chat can reach
it too. In a VM shared by accounts it stops the start instead.

## A chat held to one VM

Kite holds the chats of a guest that may use one folder alone (Guests on the owner's computer in
[tools/huli/README.md](../huli/README.md)) to the VM the owner gave it. It names that VM as
`kite/confined` in `_meta` of `session/new`, `session/load` and `session/prompt`; the adapter keeps it
in the chat's record and in every branch of it, and nothing takes it off again. Such a chat

- offers its VM as the only choice, and refuses another;
- has no tools on this computer, no permission panel and no `/access`, `/host-ssh` or `/direct-ssh`,
  and takes nothing from the grants the owner remembered for the project;
- works in a VM of its own guest disk only, with its folder as the VM's one shared folder. While
  another folder is shared there, by Kite or in the workbench, its turn does not start, and says why.

With `kite/guest-vms` a prompt lists the VMs guests have. A chat of the owner's in one of them is
refused, since the guest's agent could read what it leaves in the VM. Change the guest's VM or
remove the guest in Kite's settings to use the VM again, and rebuild it first.

## Sending a message during a turn

The adapter advertises ACP steering. Plain text and inline images go to the
existing CLI input stream with next-step priority. File staging and
slash commands use the front of the normal queue. While the turn is starting
or settling, the host keeps the queued message. Only Stop cancels a tool.
Result frames that identify older inputs cannot close a pending steer. A report
about background tasks that ended with the last process does not close a turn.

## Progress in an isolated chat

The bridge maps successful TodoWrite and TaskCreate, TaskUpdate,
TaskList and TaskGet results to the same plan the desktop and phone show for
a local conversation. A child agent's checklist stays separate. A resumed
CLI can restore its list with TaskList. A turn ending does not mark steps done.
Newer versions of Claude Code leave the task tools out of such a run, so the
bridge asks for them with `CLAUDE_CODE_ENABLE_TODO_TOOLS` in the CLI's flag
settings. A finished list gives way when a later turn starts a new one.

With no plan, the phone shows the running operation below the title. The
bridge sends tool categories, short descriptions, guest filenames and counts.
It does not import guest file contents, shell output or host file links for
progress. Approval requests still show the proposed action. Background tasks of
the VM are on the board while its CLI runs, which stops them and gives their
output when asked (`guest-control.mjs`). Commands end with the reply, since the
CLI does. Their ids start with `vm:`, so none passes for a command on this computer.
For the same reason a description never gives a call the title of a Kite tool.

When the CLI repeats a request, the chat says that it is reconnecting. When the
CLI gives up because the connection dropped, the bridge sends it one message to
go on, after 2, 8 and 20 seconds, up to three times in a row and ten in a turn.
The conversation and finished steps stay, and no tool call is sent again by the
bridge. Stop ends the wait. If the network stays away, the turn ends with that
reason. An expired sign-in, a used up limit and a failing service are named too
and are not retried. A call that got no result because of this shows as
cancelled, not failed.

A reply can end while subagents or workflows it started still run in the
background. The turn then goes on (`outlast.mjs`): the CLI tells the model as
each one ends, which replies once more, and the turn ends with the last such
reply. Stop ends them too.

A subagent has a chat of its own under the chat that started it, with its
prompt, tools and replies (`guest-agents.mjs`). The bridge asks for its text
with `forwardSubagentText` in the `initialize` request. Questions and plans of
the VM's Claude use the cards of Kite's own chats with Claude
(`guest-asks.mjs`, `src/agent-host/acp/isolation-cards.ts`). Nothing answers a
request for the person, however long it waits. Compaction, refused calls, a
changed model, a goal, failed hooks, recalled memories and warnings of the CLI
appear in the chat (`guest-notices.mjs`).

Work done through the host tools appears as in a local session. A command shows
what the agent says it is for, itself and its output, and a changed file shows
its lines before and after, up to 1 MiB of text. With full access, commands in
the VM show their text and output too, and the calls of Kite's own tools use the
names and so the cards they have in a local session, such as a started session or
a workflow. Background commands on the host are listed on the same board, which
can read their output and stop them. Thinking is shown when Kite asks for it and
the model provides it.

The context card fills in while a turn runs (`usage.mjs`). Each request of the
VM's Claude is reported as it starts, with the context it sent, and as it ends,
with what it wrote. The size of the context window comes with a turn's result,
so the bridge asks the running CLI for it with `get_context_usage` when it has
not seen one for that account and model yet. That sends no message. A turn that
was stopped counts by the requests that finished. What fills the context is asked
the same way while a turn runs and as it ends, so an idle chat still shows it.
Kite reads it with `_kite/isolation/context`.

## Going back and branching

Editing an earlier message or branching keeps the conversation inside the VM. The bridge
remembers which reply each message ended with, by its id only, and asks the CLI
to resume a copy up to there. The original stays as it was. Files are not turned
back. Kite falls back to a new chat that carries the earlier text when the VM
does not know the reply, as in chats from before this version, or when the
branch gets a worktree of its own.

A chat whose first message never reached a VM has no record there, for example
one that was moved to the VM agent with no environment picked. The bridge answers
its resume with ACP's code for something it does not have (-32002). Kite then
opens a new chat in the environment the session is set to and carries the thread
so far. The message that failed waits, and **Retry** sends it.

## Direct SSH in a dedicated VM

The workbench starts a session over internal SSH to the local VM and shares
its approved working directory over reverse SSHFS. Do not
open an SSH server on Windows to work in the project. A shell in the chat
runs in the VM. Windows commands require a separate local grant.

For remote commands, choose a dedicated environment. Send `/host-ssh` on its
own to open the local Windows picker. Selecting a target never runs a command.
Choose the **Windows** row to use that Windows SSH identity, or the **VM**
row of an online Tailscale peer to supply a guest username and key filename.
To specify a guest target manually, send
`/direct-ssh user@192.168.1.42:22 my_vm_key` with the desired address.
Use `/direct-ssh` for status and either `/host-ssh off` or `/direct-ssh off`
to disconnect. Opening the picker clears any previous target. Only one
selection is held in memory for a chat, account and project. It expires
on adapter restart or session resume. Shared VMs do not qualify.

Windows mode uses the system OpenSSH client in batch mode. It requires
an explicit, standalone Host alias in the user's `~/.ssh/config`, a literal
IPv4 HostName, User, optional Port and one IdentityFile in that same
`~/.ssh` directory. The key must work without prompts or an agent. Verify
the IP and port in the Windows `known_hosts` before use. Jump hosts,
proxies, includes, Match and complex patterns are unsupported. The client
runs with config loading disabled and uses the verified local socket helper.
No private key or agent socket goes to the VM. Windows process inspection
can reveal the command line, so keep secrets out of commands. If the chosen
profile, key or known hosts file changes, select the target again.

Guest mode keeps credentials in the VM.

- Use a least-privilege remote account. The optional final argument names
  one file in the **guest** user's `~/.ssh` folder, defaulting to `id_ed25519`.
  The guest needs Python 3, OpenSSH client tools, and a regular guest-owned
  private key usable without an interactive passphrase prompt. Independently
  verify the server key and save it in the guest's `~/.ssh/known_hosts` for
  that IP and port. Use `[IP]:port` for a non-default port. Do not paste a
  private key into chat. Windows identities and agent sockets are never a
  fallback. If the server knows only a Windows identity, enroll the guest's
  public key on that server separately.
- By default both modes ask for native confirmation per command, even in
  Full access mode. The optional project grant below applies to one selected
  destination. In guest mode a fresh agent loads the key for one authentication.
  The host SSH client receives host fingerprints, a public identity and a
  signature. It owns the SSH socket and runs only the confirmed command.
  No private key transfer, agent forwarding, general-purpose guest tunnel,
  interactive host shell or additional project share is required. The destination
  sees the source address of the selected connection. Standard output goes
  back to the model. Local diagnostics stay out of chat.
- Public and same-subnet LAN IPv4 use a physical Windows interface and
  bound source address. Tailscale IPv4 uses the local Windows Tailscale
  client. Discovery may involve DERP. SSH waits for a known, online peer
  with an active direct path. The client verifies both node identities and
  checks the path again before execution and periodically while connected.
  An observed relay, unknown state or changed peer stops the connection.
  Tailscale can change paths between samples, so this is not a per-packet
  guarantee. Ordinary guest SSH and model network policies are unchanged.
- Commands are noninteractive with a 60 second SSH timeout and a 64 KiB
  output limit. A disconnected command may have already run. Check its
  remote status before trying again. There is no automatic command retry.

## Local permissions and attachments

With the host command grant, the first message of a chat carries the CLAUDE.md
files of the user and the project and the list of skills in `~/.claude/skills`
and the project's `.claude/skills`. They are sent again when they change or the
chat was compacted. Hooks and sign-ins of a Claude on the host are not used.

The same grant offers the slash commands of the host: those in
`~/.claude/commands` and the project's `.claude/commands`, skills, and the
commands and skills of enabled plugins. The adapter fills in the arguments and
sends the text. A command that runs a shell line by itself (`!`) leaves that to
the model. `/compact` runs in the VM, and so do the commands Claude Code in the VM
brings or has installed. It lists them as it starts, and the adapter keeps the
list per account (`offers.mjs`). Those Kite's own controls replace are left out.

Open **Isolation permissions** beside the chat input after choosing a VM,
or choose the conversation under **Settings → Isolation**. The desktop and
paired devices use the same confirmation flow, and so does a guest of the
computer for sessions of its own. It loads running apps and SSH destinations
on demand. Check the account and project before saving.

The VM review selector controls guest tools. Auto review requires CLI
support and lasts for this session only. Access to this computer is a choice
of its own: none, limited to the browser and chosen apps, or full. Full access
is meant to match a Claude that runs on this computer. It enables local
commands, the file tools and, when connected, the host browser, all supported
apps and every tool Kite gives a local session. It also stops asking inside the
VM and, when one is selected, for the SSH destination. The other two keep what
was chosen for the VM and for SSH, and leaving full access puts those back.
Commands run as the desktop user and can reach files and credentials outside
the project. **Revoke all** clears every grant, resets guest review to asking
and disconnects the selected SSH destination. Shared folders keep their own
consent.

Only a change that allows more, or for longer, asks for a second look. Taking
access away saves at once. A remembered grant that can no longer be read
allows nothing. The panel still opens, says so and clears it on saving.

For a project collection the guest works in a separate directory under
`~/.kite-workspaces`. Changing permissions never shares the collection.
Choose an individual project to work on its files through a shared mount.

When host commands are authorized, use the original host path. The
Windows PowerShell or Mac zsh tool starts in the selected host project and
can process local files in place. It supports a noninteractive multiline
script up to 12,000 characters per call. The SSH tool keeps its separate
authorization and short single-line limit. Host output goes to the model,
including error output. A command stops after 10 minutes together with the
programs it started. It ends when its shell does, even if a program it started
with `&` goes on. Long output keeps its start and end.

The next command starts in the folder the last one ended in, for as long as
the chat is open. Variables are not kept. The file tools always resolve
relative paths from the project. Up to eight commands and reads of one chat run
side by side. Changes to files, work in windows and remote commands each
follow one another.

A command with `background` returns a task id at once and runs until it ends,
up to eight at a time. `host_task` reads its new output, waits for it
or stops it. It can outlive the reply that started it. Every three seconds the
adapter checks that the grant, account and project still hold, and ends it
otherwise. Stop ends only the reply. Closing the chat or quitting Kite ends the
task as well.

A command a reply waits for can be sent to the background from the chat. It keeps
running under a task id, past the limit of ten minutes, and the reply goes on.
Kite does the same when the user sends a message into the reply, and a
`host_task` that waits returns then, so the model reads the message at once.

When a background command ends that nobody stopped, the model is told: in the
running reply at its next step, else in a turn the chat starts by itself, as
Claude Code does on the host (`self-turn.mjs`). Kite hears of that turn with
`_kite/turn`. It never starts or unlocks a VM. A message sent at that moment
follows it. Until that turn begins the board lists the command as running, so a
chat waiting for this one does not take it for done. When the VM is locked or
the turn fails, the next message of the user brings the news.

`host_bash` is there when Git for Windows is installed. It runs Git Bash on the
host, as the Bash tool of Claude Code does on Windows, and otherwise works like
the PowerShell tool.

A Windows command also gets the variables and PATH entries set for the user and
the machine, as a new terminal does. Kite's own tokens stay out. On a computer
where no script policy was ever set, Windows refuses all scripts, including the
ones npm installs commands as. The tool sets RemoteSigned for its own process
there. A policy somebody chose stays as it is.

The same grant adds four file tools for text on the host. `read_host_file`
returns numbered lines or lists a folder, `search_host_files` finds names and
literal text, `edit_host_file` replaces exact text and `write_host_file`
creates a file or replaces one when asked to. They take absolute host paths or
paths relative to the project. An edit keeps line endings, the byte order mark
and the file's permissions, and stops when the file changed since it was read.
Only UTF-8 files can be edited. UTF-16 and GB18030 are read only. Network
shares work like local folders. Key and sign-in files open when they are named,
as in the shell. A search leaves them out so it never spills them into the chat.

For an image on the host, use `view_host_image` with its absolute path or one
relative to the project. The host returns the image to the model through
the session without staging a file in the shared directory. This requires
host command access. The reader accepts regular PNG, JPEG, GIF and WebP
files up to 64 MiB each. An image over 5 MiB or 2576 pixels on a side is
reduced on the host with the system decoder before it is sent, and the reply
says so. The file itself never changes. WebP depends on the codec installed in
Windows. Links and network shares are followed.

The same tool shows a PDF of up to 64 MiB, eight pages at a time, drawn on the
host by Windows or macOS. A PDF with a password to open it is refused.
Keep archives on the host and extract only the requested files there.

Cage shares the working directory of its CLI. New host-command chats use a
separate working directory unless the same project is already mounted with
confirmed access. Kite creates it empty and shares it without asking. The VM
can access files left there between turns. A resumed session keeps its guest
working directory independently of host grants. Turning off host access
does not mount the original folder. Files deliberately attached in chat
still follow the attachment rules below. To change the original, specify its
path instead of sending a copy.

Send `/access` in a dedicated VM chat to review permissions in a native
Windows dialog. Select the SSH destination first if you want to include it.
The dialog offers the same three choices for this computer. Review the
individual checkboxes before saving. **Revoke all** clears every grant,
including the SSH destination. The previously authorized project mount remains
writable.

- Limited access selects up to 16 running Windows applications. The selection
  covers all windows of each executable path, including future launches. The
  local adapter asks the desktop driver for background actions only. A
  selected app can still open files outside the project. The selection is a
  path check, not a guarantee about the binary or a sandbox for what the
  application itself can do.
- Full access selects all eligible apps, the local Kite browser, VM tools,
  Windows PowerShell and the selected SSH destination. With all of them on, the
  adapter lists the tools a local session gets, such as page scripts, uploads,
  terminals and other sessions, and the MCP servers of the Kite library that go
  to Claude Code, and Kite's gates treat its calls like those of a
  local session in Full access. Questions and plan approvals still wait for you.
  When the project is not mounted, the VM tools for editing and searching files
  are off, and a VM command that names a host path is sent to the host tools. Commands run as the desktop user and can
  access files, credentials, and the network independently of the application
  selection. Only enable this for trusted sessions. The desktop driver still
  blocks protected apps, requires separate approval for administrator control
  and honors the user's Stop action.

For browser tasks the adapter exposes separate guest and host tool names.
Guest tools require an explicitly attached, matching VM and retain the
confirmation and visibility rules above. Host tools require the browser
checkbox and the local built-in browser. Restore host tools in the panel
before using them. An expired or mismatched guest route never falls back to
the host. Granting desktop access alone does not enable the browser tools.
Under full access, host browser tools have no origin or upload confirmation.
The host adapter keeps its session token on the host. Screenshots, text and
command results requested via these tools can be sent to the model.

Selecting a preset does not turn on persistence. Check the separate remember option
to reuse approved permissions for this Windows user, machine, VM, account
and project. The receipt is protected by Windows DPAPI in the local isolation
runtime, outside the project and export packages. It does not protect against
other processes running as the same Windows user. A fresh chat must still
select the same SSH destination to use the remembered SSH grant. To switch
back to one session, clear remember and save the selected permissions again.
Use `/access status` to inspect them and `/access off` to clear the receipt,
reset this session and disconnect its SSH tool. Revocation blocks future uses
of the receipt. It cannot undo actions, end background tasks or revoke
separate one-session grants. Project mounts have their own consent.

Paste, drop or attach individual files in the ordinary Kite composer.
Send folders as archives. Only submitted attachments cross the boundary.
With the host command grant, attached files are also saved in the user's
temporary folder for a week and a folder is passed as its path. A file too large
for the VM is passed as its path as well.

Small text and supported still images are passed inline. Other files go to
a private, randomly named folder under `/tmp` in the dedicated VM, with
only the guest path sent to the model. Copies may remain until removed or
guest cleanup. This never mounts a parent folder or enables clipboard sync.
The chat payload budget applies after base64 encoding. Send at most 20 file
copies, 20 inline images and 15 MiB of attachments per message. Each inline
image can be up to 5 MiB. Short follow-ups may reuse a quiet CLI process
for up to 45 seconds after a successful turn. Reuse is disabled for shared
VMs, active SSH targets, host browser, desktop and Windows command grants. Project identity,
account and the network gate are checked on every turn.

While a call works on this computer, the bridge asks the engine for the state of
the VM every three seconds. A revoked grant, a changed share, a locked account, a
paused network or a fault of the gate stops the call and the turn at once, and
the turn names the reason. A state that says nothing final is asked for again:
no answer from the engine, or a way out that is closed while the engine looks
for its proxy. The last confirmed state then counts until its lease ends, for a
minute at most. New calls wait up to 45 seconds for a clear answer. The engine
downloads the subscriptions of its proxy by itself, every 15 minutes while that
fails. This job (`proxy-update`) is no reason to stop anything.

## Existing environments

Back up the original data and quit Cage before choosing Connect Cage under
Settings → Isolation. This links the default Windows profile and recognized
clones in place. It preserves their paths and account vault bindings. Changes
made in the linked workbench persist in the original data. A busy controller
or a replaced directory blocks access. Stop linked environments and disconnect
to remove Kite's link. Disconnecting keeps all changes and original data.
Avoid running the old desktop and Kite against the same environment.

## Engine updates

Automatic alerts are off by default. When enabled, opening the isolation
settings checks release metadata at most once per desktop launch. Download
and activation still require confirmation through Check for updates. The
download goes on when the settings close, and the page shows how far it is, or
how it ended, when it opens again. A whole-VM package
shows there too; how it ended is kept only while the window stays open.
The Windows GitHub CLI needs read access to
Rsdvb/Cage-Direct. Kite looks at the 50 latest releases for the same Direct
series. For compatibility with Direct.3 runtime files, the release maintainer
must review the CLI, guest files, storage and network gate, then attach
the standalone Windows x64 cage.exe under the name
`Kite-Engine-0.2.9-rc-direct.N-win64-r3.exe` to tag `v0.2.9-rc-direct.N`,
where N is the higher decimal revision. Only publish this asset when the
remaining bundled dependencies can stay unchanged. A regular desktop ZIP
does not qualify. The GitHub repository and its release permissions are the
trust boundary. SHA-256 checks the downloaded bytes against GitHub metadata.

After confirmation, Kite stages the engine beside a copy of the bundled
dependencies and saves the selected version and digest via Electron safeStorage.
If staging fails, Kite discards that attempt's temporary folder and keeps
the previous selection. On a new launch the desktop verifies the chosen engine and helper. Invalid
selections fall back to the built-in version. ACP checks the expected digest
independently. To restore the bundled engine use Settings → Isolation and
restart Kite after stopping all environments. A rollback changes the binary
only. It cannot undo data migrations. Keep a backup before an upgrade.

The same proxy can mean the same public IP. Shared writable projects affect
the host. Separate VM profiles do not protect against the Windows administrator.
Save work before stopping a VM. To roll back, return to your previous Kite
installation. Keep the separate data and VM folders for later use.
Do not remove the old app or its data until the new environment has been
verified with the intended accounts, guest storage, browser and network.

To update Kite, merge the desktop upstream. For incompatible Cage changes,
update the Direct branch and review the storage format, engine commands and
network gate before changing the archive and CLI digests. Rebuild the full
installer and repeat the isolation tests.
