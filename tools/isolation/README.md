# Optional isolation in Kite for Windows x64 and macOS

Kite hosts a local Cage Direct engine and a sandboxed WebContentsView per
profile. Each VM has its own guest disk and proxy settings. Dedicated
profiles bind to one Claude identity. Multi-account workbenches keep the
upstream model of separate browser profiles inside the same VM.
The resources come from [Direct.3](https://github.com/Rsdvb/Cage-Direct/releases/tag/v0.2.9-rc-direct.3)
and [Claude-Cage](https://github.com/Lee-xeo/Claude-Cage). The bundled ACP bridge
derives from [the integration at 4e77977b](https://github.com/Rsdvb/Cage-Direct/tree/4e77977b/integrations/kite).
See LICENSE and the runtime notices in resources/kite-isolation.

## Models in an isolated chat

Selecting an eligible VM or resuming a bound conversation asks its Claude Code
for the model list and the effort levels of each model. The bridge sends only
the initialization control request. It leaves session persistence off and
does not pass the host's API keys. A catalog describes the CLI's options.
Availability for a specific request still depends on the account.

On the desktop or a paired owner's phone, turn on **Start VM on selection**
to start a stopped VM when choosing it for a new chat. Each device keeps its
own preference. To do this once, choose **Start and load models**. Refreshing
models keeps the draft and its session grants. Quota checks and resuming a
chat leave a stopped VM asleep. Complete setup, unlock and storage recovery
in the workbench before starting.

The CLI shares its working directory. Discovery reuses a share only when the
current project was already confirmed for this account. With no active share
it uses a fresh empty directory and requests its removal after the check.
If the guest is unavailable or another project is active, the menu labels
the fallback choices as presets. An automatic effort omits the CLI override.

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
Intel runtime prerequisites. The script uses the reviewed commit of
Rsdvb/Cage-Direct from `$KITE_CAGE_SOURCE` (default
`~/.kite-build/Cage-Direct`) or a private checkout with read-only access.
The workflow can supply `KITE_CAGE_READ_TOKEN` as a secret for this step.
Set `KITE_CAGE_REQUIRED=1` to stop a package that lacks Direct source.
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
storage and a proxy, install the guest and sign into Claude inside it. In a new
chat select Claude · 纸鸢隔离, choose the environment and review project access.
For dedicated VMs the first verified Claude identity binds the profile.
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
The clipboard asks for permission per window and connection. It operates in
the foreground. File pastes require a separate confirmation. Microphone use
also needs explicit approval. Hiding the view stops microphone tracks. Moving
it invalidates pending selections and clipboard consent. Chromium handles
IME composition. The upstream desktop installer cannot replace Kite resources.

## Direct SSH in a dedicated Claude chat

Local work uses the existing authorized project mount. Cage starts Claude over
internal SSH to the local VM and serves the folder over reverse SSHFS. Do not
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
  back to Claude. Local diagnostics stay out of chat.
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

Open **Isolation permissions** beside the chat input after choosing a VM,
or choose the conversation under **Settings → Isolation**. The desktop and
paired owner devices use the same confirmation flow. It loads running apps
and SSH destinations on demand. Check the account and project before saving.

The VM review selector controls guest tools. Auto review requires Claude Code
support and lasts for this session only. The host presets keep that choice
and the separate SSH approval. Full host access enables local commands and,
when connected, the host browser and all supported apps. Commands run as the
desktop user and can reach files and credentials outside the project.
Strict isolation clears extra grants, resets guest review to asking, and
disconnects the selected SSH destination. Shared folders keep their own consent.

For a project collection the guest works in a separate directory under
`~/.kite-workspaces`. Changing permissions never shares the collection.
Choose an individual project to work on its files through a shared mount.

Send `/access` in a dedicated VM chat to review permissions in a native
Windows dialog. Select the SSH destination first if you want to include it.
The dialog offers three presets. Review the individual checkboxes before saving.

- Strict isolation clears the extra grants and disconnects the selected SSH
  destination. The previously authorized project mount remains writable.
- Smart integration selects up to 16 running Windows applications and allows
  common VM tools. The selection covers all windows of each executable path,
  including future launches. The local adapter asks the desktop driver for
  background actions only. A selected app can still open files outside the
  project. The selection is a path check, not a guarantee about the binary
  or a sandbox for what the application itself can do.
- Full access selects all eligible apps, the local Kite browser, common VM
  tools, the current SSH destination if any, and Windows PowerShell. Commands
  run as the desktop user and can access files, credentials, and the network
  independently of the application selection. Only enable this for trusted
  sessions. The desktop driver still blocks protected apps, requires separate
  approval for administrator control and honors the user's Stop action.

For browser tasks the adapter exposes separate guest and host tool names.
Guest tools require an explicitly attached, matching VM and retain the
confirmation and visibility rules above. Host tools require the browser
checkbox and the local built-in browser. Restore host tools in the panel
before using them. An expired or mismatched guest route never falls back to
the host. Granting desktop access alone does not enable the browser tools.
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
Small text and supported still images are passed inline. Other files go to
a private, randomly named folder under `/tmp` in the dedicated VM, with
only the guest path sent to Claude. Copies may remain until removed or
guest cleanup. This never mounts a parent folder or enables clipboard sync.
The chat payload budget applies after base64 encoding. Send at most 20 file
copies, 10 inline images and 15 MiB of attachments per message. Each inline
image can be up to 5 MiB. Short follow-ups may reuse a quiet Claude process
for up to 45 seconds after a successful turn. Reuse is disabled for shared
VMs, active SSH targets, host browser, desktop and Windows command grants. Project identity,
account and the network gate are checked on every turn.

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
and activation still require confirmation through Check for updates.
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
