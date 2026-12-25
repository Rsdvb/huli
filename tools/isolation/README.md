# Optional isolation in Kite for Windows x64

Kite hosts a local Cage Direct engine and a sandboxed WebContentsView per
profile. Each VM has its own guest disk and proxy settings. Dedicated
profiles bind to one Claude identity. Multi-account workbenches keep the
upstream model of separate browser profiles inside the same VM.
The resources come from [Direct.3](https://github.com/Rsdvb/Cage-Direct/releases/tag/v0.2.9-rc-direct.3)
and [Claude-Cage](https://github.com/Lee-xeo/Claude-Cage). The bundled ACP bridge
derives from [the integration at 4e77977b](https://github.com/Rsdvb/Cage-Direct/tree/4e77977b/integrations/kite).
See LICENSE and the runtime notices in resources/kite-isolation.

## Build

Follow tools/huli/README.md for Kite dependencies and Windows helpers. A regular
release runs `tools/isolation/platform.ps1` before the desktop build. It ships
the helper and ACP adapter, and lets the user add the VM engine on demand.
For an offline build, run
`tools/huli/stage-isolation.ps1 -Archive <Direct.3-win64.zip>` in PowerShell.
The pinned archive provides the engine, VM components and notices. Never put user
profiles, credentials, disks, browser state or subscriptions in the resources.
The staging script also builds tools/isolation/Platform.cs with the Windows
.NET Framework compiler. Direct.3 looks for ../Cage.exe when opening a clone,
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
runs in the VM. The feature below does not provide a Windows shell or desktop.

To send a remote command over a physical Windows interface, choose a dedicated
environment. In that chat send `/direct-ssh user@192.168.1.42:22 my_vm_key`
on its own, replacing the example destination. Then ask Claude to run the
command. Use `/direct-ssh` for status and `/direct-ssh off` to stop using it.
The selection is in memory only, bound to one chat, account and project.
It expires on adapter restart or session resume. Shared VMs do not qualify.

- Use a least-privilege remote account. The optional final argument names one
  key file in the Windows user's `.ssh` folder and defaults to `id_ed25519`.
  Windows OpenSSH must be able to use it in batch mode. Verify the host key
  independently and save it in that user's `known_hosts` first. Kite never
  accepts new keys or writes SSH config. Never paste passwords or keys into chat.
- Review the exact destination, key name and single-line remote command in
  the Windows prompt for each invocation, even in Full access mode. Decline
  commands that would disclose secrets, forward traffic, or open remote shells.
  The destination sees the physical connection's source address. Standard output
  goes back to the model. Local diagnostics and SSH credentials do not.
- Only numeric IPv4 on a physical LAN or via a physical default route is
  supported. The Windows OpenSSH stdio transport binds the source and interface.
  It creates no listener and does not consult jump hosts, SSH agents, user
  SSH config, Tailscale or relay services. A failed direct connection is not
  retried. Existing guest network policy and ordinary guest SSH are unchanged.
- Execution is noninteractive, with a 60 second limit and 64 KiB per stream.
  A cancelled or disconnected command may have already run on the remote
  machine. Check its status before trying again.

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
