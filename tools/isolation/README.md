# Kite Isolation for Windows x64

Kite hosts a local Cage Direct engine and a separate, sandboxed setup window
per profile. Each VM has its own account binding, guest disk and proxy settings.
The resources come from [Direct.3](https://github.com/Rsdvb/Cage-Direct/releases/tag/v0.2.9-rc-direct.3)
and [Claude-Cage](https://github.com/Lee-xeo/Claude-Cage). The bundled ACP bridge
derives from [the integration at 4e77977b](https://github.com/Rsdvb/Cage-Direct/tree/4e77977b/integrations/kite).
See LICENSE and the runtime notices in resources/kite-isolation.

## Build

Follow tools/huli/README.md for Kite dependencies and Windows helpers.
Run `tools/huli/stage-isolation.ps1 -Archive <Direct.3-win64.zip>` in PowerShell.
The pinned archive provides the engine, VM components and notices. Never put user
profiles, credentials, disks, browser state or subscriptions in the resources.
Run `pnpm build` and `pnpm exec electron-builder --win nsis --x64 --publish never`.
This edition uses a separate Windows application id and desktop profile.

Use `pnpm exec vitest run src/main/isolation/profile.test.ts src/main/ipc.test.ts src/agent-host/settings/tools.test.ts` for the desktop
and `node --test tools/isolation/adapter.test.mjs` for ACP. After building, the
off-screen smoke script uses fresh temporary profiles and no sign-ins.

## Use

Choose Settings → Isolation. Name your VM, register its local account, set up
storage and a proxy, install the guest and sign into Claude inside it. In a new
chat select Claude · 纸鸢隔离, choose the environment and review project access.
The first verified Claude identity binds the profile. Existing Cage and Kite
profiles are never migrated automatically.

The same proxy can mean the same public IP. Shared writable projects affect
the host. Separate VM profiles do not protect against the Windows administrator.
Save work before stopping a VM. To roll back, return to your previous Kite
installation. Keep the separate data and VM folders for later use.

To update Kite, merge the desktop upstream. For Cage, update the Direct branch
and review the storage format, engine commands and network gate before changing
the archive and CLI digests. Rebuild and repeat the isolation tests.
