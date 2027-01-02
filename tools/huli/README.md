# Huli: a personal build of Kettu

Huli is Kettu (AGPL-3.0, https://github.com/KettuAI/Kettu) built for one person's own use, with
Kettu's cloud services cut off and its own name, so it installs beside an official Kettu without
sharing data with it. People see it as **Kite**, **纸鸢** in Chinese: the agent flies on the
computer, you hold the string on your phone. Huli stays its name inside (see Names).

## Names

Only what people see is named Kite. These stay Huli, so existing installs, pairings and syncs keep
working:

- Ids: the desktop appId and app user model id `local.huli.app`; the phone's bundle ids
  `io.github.rsdvb.huli*`, App Group `group.io.github.rsdvb.huli`, keychain groups, the `huli://`
  scheme, widget kinds and activity types.
- Data: `%APPDATA%\Huli` (and `~/Library/Application Support/Huli`, `~/.config/Huli`), which
  `PACKAGED_DATA_FOLDER` in `src/main/user-data.ts` pins now that the product name is Kite;
  `Huli Dev`; the home folder `~/.huli`.
- Services: the update channel (under a secret path, see Update channel) and Kite Cloud's host
  (`huli.132-145-200-0.sslip.io`), the server's `huli-cloud` command and `HULI_*` settings, the
  pairing, relay and push constants, the repository `Rsdvb/huli` and the `huli-*` workflows.
- The phone app's `expo.name`, which names its Xcode project, scheme and `Huli.app` that
  `tools/huli/ios` builds; the name people see comes from `mobile/plugins/appName.js` and
  `mobile/locales/zh-Hans.json`.
- Code identifiers (`HuliIcon`, `HuliLive`, `Huli*.swift`, …) and comments.

Chinese copy says 纸鸢 wherever it names the product; English copy, window titles, the installer,
shortcuts, the macOS menu bar, the tray's tooltip and file names say Kite; About says 纸鸢 Kite in
Chinese. The account service is Kite Cloud in both.

## Optional Windows isolation

Kite for Windows x64 includes an opt-in Claude environment under Settings →
Isolation. Run `tools/isolation/platform.ps1` before building on Windows.
The regular installer can fetch the pinned engine when requested or import
it offline. See [the isolation guide](../isolation/README.md) for bundling
the engine, reusing existing VM profiles and testing without real accounts.

Each computer keeps its own VMs, and Settings → Isolation lists only those of
the computer it runs on. Until that computer has one, the page says so and how
to use a VM of another computer: choose that computer in a new chat first.

## What differs from upstream

Code (kept small so upstream merges stay clean):

| File                                                                                                                                                   | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/settings.ts`                                                                                                                               | defaults: cloud off, relay on (Huli Cloud's, used only with the cloud on and signed in), discoverable (the account's phones and browsers may ask to be added; the owner allows each)                                                                                                                                                                                                                                                                                                                        |
| `src/remote-host/start.ts`, `src/shared/remote/relay.ts`                                                                                               | signed in to the relay, the host always sends its profile, so Huli Cloud registers it as the account's computer; `pairable: false` in it while it is not discoverable                                                                                                                                                                                                                                                                                                                                       |
| `src/main/update-keys.json`, `src/main/update-sources.ts`, `src/shared/updates.ts`, `src/daemon/update.ts`                                             | updates come from Huli's own channel on Huli Cloud's host, signed with Huli's own release keys (kept off the repository); its path is a placeholder the build fills in (see Update channel), and a build without it has no updates; nothing else, GitHub included, is a source (`updater.ts`, `use-github-only.ts`)                                                                                                                                                                                         |
| `src/shared/account-api.ts`, `src/shared/remote/push.ts`                                                                                               | the account service and push gateway are Huli Cloud, `https://huli.132-145-200-0.sslip.io` (see `cloud/`)                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/shared/kettu-hosts.ts`                                                                                                                            | Huli Cloud's host counts as one of the services the cloud switch governs                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/shared/remote/relay.ts`, `relay-regions.ts`                                                                                                       | `RELAY_URL` is Huli Cloud too (its relay, one region, Ashburn); `REGION_KEYS` are Huli's own region list keys (`tools/huli/region-list.mjs`, private halves in `~/.huli-keys`)                                                                                                                                                                                                                                                                                                                              |
| `src/shared/remote/pairing.ts`                                                                                                                         | `HOSTED_WEB_URL` is Huli's web client, `https://app.huli.132-145-200-0.sslip.io`; `PAIRING_URL` points at `huli.invalid`, which never resolves                                                                                                                                                                                                                                                                                                                                                              |
| `src/shared/storage.ts`, `src/agent-host/worktrees/git.ts`                                                                                             | home folder `~/.huli` instead of `~/.kettu`                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `src/main/user-data.ts`                                                                                                                                | development data folder `Huli Dev`; an installed build's, `Huli` (`PACKAGED_DATA_FOLDER`), which `src/main/app.ts` pins                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/main/app.ts`, `src/main/computer-use.ts`                                                                                                          | app user model id `local.huli.app`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `package.json`                                                                                                                                         | productName `Kite`, version 0.1.0                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `electron-builder.yml`                                                                                                                                 | appId `local.huli.app`, productName `Kite`, `publish` is Huli's update channel (generic), its path a placeholder as above                                                                                                                                                                                                                                                                                                                                                                                   |
| `stores/marketplace.ts`, `features/marketplace/{directory,plugin-directory}.tsx`, `agent-host/marketplace/plugin-{sources,catalog,directory}.ts`       | the Marketplace never reads Kettu's community marketplace (kettu.sh) and has no Published tab; its Community section lists the community skills on GitHub, and its Plugins tab the plugin repositories on GitHub that `plugin-sources.ts` names, Claude Code's converted on install (see The Plugins tab's directory)                                                                                                                                                                                       |
| `src/main/browser/{policy,views}.ts`, `src/shared/browser.ts`, `browser-pane.tsx`, `locales/*/browser.json`                                            | the side panel's browser saves a download through the system's save dialog, where the user picks, instead of dropping it; the pane then says whether it saved                                                                                                                                                                                                                                                                                                                                               |
| `features/settings/about-section.tsx`, `locales/*/settings.json` (`about.version.basedOn`)                                                             | About says Huli is a personal build based on Kettu under the AGPL-3.0; the rebrand keeps that phrase naming Kettu                                                                                                                                                                                                                                                                                                                                                                                           |
| `features/session/entries/refusal-end.tsx` and its uses, `locales/*/session.json` (`refusal`), `tools/fake-agent` (`/refusal`)                         | a turn the model declined (`stop_reason: "refusal"`) says the API gives no reason, quotes the model's own explanation when a longer reply holds one, and on the latest turn offers Try again (the same message through the queue; the host's retry resends only failed turns) and Edit message                                                                                                                                                                                                              |
| `styles/affect.css` (the sidebar list's scrollbar)                                                                                                     | App Shell hides the sidebar's scrollbar for good; it shows thin while the pointer or the keyboard is in the sidebar and hides at rest, on Windows in a gutter clear of the resize handle; macOS keeps its overlay scrollbar                                                                                                                                                                                                                                                                                 |
| `src/agent-host/{agents,sessions,host,start,validate}.ts`, `src/shared/{agent-host,host-request-limits}.ts`, `agents-section.tsx`                      | an agent's page offers Reset environment…, its sign-in, ids and caches removed and its history and settings kept (see Agent reset)                                                                                                                                                                                                                                                                                                                                                                          |
| `app/window-front.ts`, `turn-dots.tsx`, `styles/globals.css`                                                                                           | every loop of the window (the turn dots, any CSS animation that repeats forever) is held paused and stepped every 120 ms from one timer, only while on screen with the window visible and focused; the running labels' light sweeps stand still                                                                                                                                                                                                                                                             |
| `features/session/markdown/markdown-impl.tsx`                                                                                                          | streamed words show as they arrive, without affectUI's per-word fade                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `features/session/thread.tsx`                                                                                                                          | a thread resting at its end for 3 s with more than 72 items rendered keeps only the newest 24 (`TrimAtEnd`)                                                                                                                                                                                                                                                                                                                                                                                                 |
| `turn-status.tsx`, `turn-dots.tsx`, `styles/session.css`                                                                                               | a running turn's status label, dots, row of work and tool labels change at once instead of replaying an entrance at each step                                                                                                                                                                                                                                                                                                                                                                               |
| `markdown/{in-parts.ts,markdown-impl.tsx,live.ts}`, `thread.tsx`, `find/find-in-session.tsx`, `components/ui/message-scroller.tsx`                     | a written reply opens with its last chunks, about a window's height, the rest following a chunk a frame with the chunk in view held in place (a returning thread renders it whole; a find waits for it); a settling thread hides by opacity, since visibility restyled every element                                                                                                                                                                                                                        |
| `markdown/{chunks,in-parts,inline-svg,maths}.ts`, `markdown/{markdown-impl,code-frame,math}.tsx`, `styles/globals.css`, `shared/thread.ts`             | a reply being written renders its tail at most every 50 ms, the last text at once when it ends, and prepares and reads only that tail: settled chunks keep their elements, the `<svg>` and `\[` rewrites run chunk by chunk, each update takes just the text appended (`textStep`), code stays plain and a `$$` block shows its source until it closes, then Shiki or KaTeX draws it once, and the last block is marked, not found by `:nth-last-child`, until the reply is written                         |
| `markdown/markdown-table.tsx`                                                                                                                          | a table measures its overflow only near the view, after layout, through one shared pair of observers                                                                                                                                                                                                                                                                                                                                                                                                        |
| `features/session/{sideways-wheel.ts,thread.tsx}`                                                                                                      | a sideways wheel movement over a code block, table or formula that the browser gave the thread (a Mac trackpad swipe that starts with a vertical lean) scrolls the block, unless the browser moved it                                                                                                                                                                                                                                                                                                       |
| `stores/sessions.ts`, `features/overview/use-overview.ts`, `jump-to-latest.tsx`, `entries/run-group.tsx`                                               | in a burst of tool calls: summaries leave out `working` (the phone's) and keep their object when sent again unchanged, the Overview count is selected as a number, the hidden jump button follows no phase, a folded run keeps its steps' stubs                                                                                                                                                                                                                                                             |
| `src/main/window.ts`, `styles/tokens.css`                                                                                                              | the macOS window is opaque, without vibrancy, which no theme showed (`--desk-tint` was 100%)                                                                                                                                                                                                                                                                                                                                                                                                                |
| `eslint.config.mjs`, `.prettierignore`                                                                                                                 | lint and formatting reach the phone app in `mobile/` (see Workflows)                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/agent-host/{agents,host,validate}.ts`, `acp/connection.ts`, `src/shared/agent-host.ts`, `agents-section.tsx`, `mobile/src/app/settings/agent.tsx` | an agent added, turned on or whose page opens is started (never installed) to learn its sign-in methods and state (`agents.readSignIn`, `readingSignIn` while it runs), asked once without a session that would stay in an unchecked agent's history; a sign-in waiting on a browser or terminal is checked every 4 s for 3 minutes, at once when its page is done and when the window comes back, and a check that finds it signed in ends a pending `authenticate` as signed in (`sign-in-watch.test.ts`) |
| ----------------------------------------------------------------------------------------------------------------------------------------               | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------                                                                                                                                                                                         |
| `native/island/Sources/*.swift`, `src/main/island/{bridge,protocol}.ts`, `island-row.tsx`, `sections.tsx`                                              | the notch island's wings take only the room the menu bar leaves, let clicks through to it, and stay out of a menu bar without a notch; Settings › Notifications chooses `notifications.islandSides` (see The island beside the menu bar)                                                                                                                                                                                                                                                                    |
| `src/main/island/{bridge,notices,view}.ts`, `src/shared/plan-readings.ts`, `lib/plan-readings.ts`, `app.ts`                                            | the island's plan limits are each account's newest reading, without turned-off agents, and follow a reset with no word from a host (see Plan limits on the island)                                                                                                                                                                                                                                                                                                                                          |
| `src/agent-host/{agents,host,validate}.ts`, `src/shared/{agent-host,host-request-limits}.ts`, `agents-section.tsx`, `app/bootstrap.ts`                 | an agent's Remove… also offers to uninstall its program from the computer and to delete its own data there (see Removing an agent from the computer)                                                                                                                                                                                                                                                                                                                                                        |
| `src/agent-host/{agents,sessions,started-mode}.ts`, `agents-section.tsx`, `agent-sign-in.ts`, `sign-in-actions.tsx`, `new-session.tsx`                 | a signed-out agent's status leaves out the account, plan and balances an earlier sign-in read, which go once it names another account; a changed key or a reset reads the sign-in again (`readingSignIn`); a sign-in stops after 5 minutes; a session's sign-in notice leaves once it no longer waits (`signed-out-readings.test.ts`); New session and a waiting session offer the sign-in in place                                                                                                         |
| `src/shared/browser-host.ts`, `src/main/browser/native-messaging.ts`, `src/shared/browser.ts`                                                          | the desktop browser extension is Kite's own (`Rsdvb/kite-browser-extension`, see The browser extension): Native Messaging host `io.github.rsdvb.kite`, extension ID `mbbblhjfgcijakchiflmbiehekacgogl`, the host's folder `Huli/native-host` and socket `~/.huli/browser.sock`, so an installed Kettu's registration and connect file are never touched; the download and guide links point at its GitHub releases and README                                                                               |

### Import from agents

Brings every past session of Claude Code, Codex or an ACP agent on this computer over, across all
the folders it ran in, instead of a project at a time with the sidebar's Import sessions: Settings ›
General › Import from agents. Nothing is listed until its dialog opens; the agents' own files are
only read.

Huli's own files:

- `src/agent-host/agent-history.ts` (+ `.test.ts`): `agentHistory.list`. Claude Code's
  transcripts are read here, under its config folder's `projects/` (`CLAUDE_CONFIG_DIR` or the
  folder chosen for the agent): only each project folder's own `<uuid>.jsonl`, never
  `<session>/subagents/`, and of each only the first and last 64 KB, 16 at a time, kept by path,
  size and time so a second look reads only what changed. A session's folder is the `cwd` it
  recorded (a `relocated` one's new folder), never the lossy folder name; a copy Claude Code left
  in another folder when it moved a session is listed once, from the folder that fits. Its title
  is its custom title, else its AI title, else its first prompt. Codex's threads and an ACP
  agent's sessions come from the agent (`listAllSessions`: `thread/list` or `session/list` without
  a `cwd`), since Codex keeps most rollouts zstd-compressed and indexes them itself; so do
  OpenCode's (2.3's `GET /api/session` without a `directory`), Pi's (every folder's session files),
  Cline's (its SDK's `ClineCore.list`, unhydrated; one resumes without its history shown), Doubao's
  and DeepSeek Harness's. Sidechains,
  subagents' threads and sessions without a message are counted and left out; one whose id a
  session here has (`agentSessionIds`, with those of the Claude Code agents that read the same
  configuration folder, `sharingHistory`; the sidebar's Import sessions and `sessions.import`
  count the same) is marked imported, one whose folder is gone missing, and one deleted here whose
  agent keeps its copy (`state/deleted-sessions.json`, below) is left out. An agent not started at
  its version yet (`capabilitiesUnknown`) is asked too, in both imports, and left out once it
  says it cannot list (`CANNOT_LIST` in the error's data, as for an ACP agent that refuses
  `session/list` without a folder); one whose listing fails otherwise keeps its tab with the
  agent's words, Retry, from the page that failed when some were listed, and Sign in for one that
  asks for it. A Claude Code session a terminal holds fails with `reason: 'held'`, and the summary
  offers 复制一份, a copy imported with `fork`.
  What was listed keeps its title and times for `sessions.import`, which imports each as the
  sidebar does (adding its project if needed). A window's alone (`WINDOW_ONLY`): it names every
  folder an agent ran in, which a paired device otherwise learns only by naming a folder.
- `src/agent-host/agent-history-folder.ts` (+ `.test.ts`): another folder of an agent's kind,
  for the dialog's Choose folder… (`agentHistory.list` with `folder`, `agentHistory.planCopy`,
  `agentHistory.copy`), as a backup, a WSL home or a folder copied from another computer; the
  folders chosen last are kept per agent kind in the window's storage. Claude Code's: its
  configuration folder, `projects` or one project folder, read as above. Codex's: its home,
  `sessions` or a year, month or day folder, each rollout read up to its first prompt (at most
  1 MiB), compressed ones through `node:zlib`'s zstd, titles from the home's `session_index.jsonl`.
  An import copies each chosen session where the agent resumes it: Claude Code's transcript to
  `projects/<the cwd as Claude Code names it>/<id>.jsonl` with the files of its `<id>/` folder
  (subagents, tool results) that the agent's copy lacks, Codex's rollout to
  `sessions/<year>/<month>/<day>/` under its own name. Nothing is overwritten but a copy that
  holds less of the conversation (`compareTranscripts`; a byte prefix for Codex), kept as
  `.kite-bak-<time>` first; a fork, a whole rollout against a compressed one and a session whose
  folder is not here are left alone. The dialog shows every file first; the host runs only a plan
  it made, once, within 15 minutes, and leaves alone a file that appeared or changed since. The
  folder is checked in `validate.ts` (absolute, no `..` step, no Windows device path) and by the
  host (an existing folder, not the agent's own), and is only read. A WSL session's folder is a
  Linux path, so it shows as gone and is not imported into Windows' agent.
- `src/agent-host/claude-desktop.ts` (+ `.test.ts`): the Claude desktop app's Code sessions, the
  dialog's 「Claude 桌面版」 tab (`agentHistory.list` with `source: 'claude-desktop'` for a Claude
  Code agent), shown once the app's index holds a session. The app runs Claude Code itself (its own
  copy under `claude-code/<version>/`), with the configuration folder of `CLAUDE_CONFIG_DIR` from
  its own settings (kept encrypted, so not read), else the environment's, else `~/.claude`; it has
  no folder of its own for Code sessions, so their transcripts are under the agent's `projects/`
  like any Claude Code's. Its index is one JSON file per session under
  `claude-code-sessions/<account>/<organization>/local_<uuid>.json` in its data folder, found
  without naming a package suffix: Windows' Store app in
  `%LOCALAPPDATA%\Claude-Data\<package family>` (an older one virtualized under
  `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude`), the installer's
  `%APPDATA%\Claude`, `~/Library/Application Support/Claude` on macOS,
  `~/.config/Claude` on Linux, and the `-3p` builds' beside them; `KITE_CLAUDE_DESKTOP_DATA` (a
  list of data folders) replaces the search, for a test copy. Of each file only the folder
  (`cwd`, `originCwd`, `folderPlace.cwd`), the Claude Code sessions (`cliSessionId`,
  `lastAssistantCliSessionId`), the title (`titleSource` `user` becomes the session's own title),
  the times (epoch ms as numbers or strings) and `isArchived` are read; `deleted_<uuid>` markers
  leave a session out, `archived-sessions.idx` (version 1 only) marks one archived. Each is listed
  as the Claude Code session whose transcript is in the project folder of the folder it runs in
  (of the two, the one written last), marked 找不到记录 without one, and imported through
  `sessions.import` as any Claude Code session by the Claude Code agent whose configuration folder
  holds the most of them (the page's `agentId`; the app's own `CLAUDE_CONFIG_DIR` is in its
  encrypted settings), deduped as that agent's own tab is. The app's title, times and archive are
  kept only for a session chosen in this tab (`sessions.import` with `source: 'claude-desktop'`,
  which `keptFor` reads); chosen in the agent's tab, it keeps its transcript's.
  A session in one of the app's scratch folders
  (`scratch-workspaces/<account>/<organization>/scratch-*`) is No project here, still running in
  that folder, so its transcript, resume and outside sync stay as they are: `Sessions` lets
  `ScratchFolders` adopt such a folder at import and at start (`adoptOutsideScratch`), unless it is
  a project here, and an adopted folder is never removed. One that went on in the project it
  started in imports under that project.
- `src/agent-host/memory/codex-import.ts` (+ `.test.ts`): Codex's own memory for the memory
  import beside Claude Code's (`memory.importScan`, `memory.import`). Only the curated files of
  `$CODEX_HOME/memories`: each `# Task Group:` of MEMORY.md (without its lists of rollout files),
  placed by the folder its `applies_to` names when that is a project here, else global; and the
  profile, preferences and tips of memory_summary.md, global. `raw_memories.md`,
  `rollout_summaries/` (what those were made from), `extensions/` (notes already merged into them)
  and `skills/` are not memory. `memories_v2` is read only when `memories` has neither file. A
  re-run brings nothing new, as an entry whose title and body memory holds is skipped.
- `src/shared/agent-history.ts`: the listing's types.
- `src/renderer/src/features/agent-history/`: the dialog (agents as tabs, sessions by folder with
  search and the quick picks Last 30 days, All and None; three imports at a time with progress,
  Stop and a summary that offers the memory import and the latest session), its model and the
  Settings row.
- `src/shared/locales/*/agentHistory.json`: its copy.

Hooks into upstream files, one or two lines each:

- `src/agent-host/connection.ts` (`ListedEverywhere`, the optional `listAllSessions`), its
  implementations in `codex/connection.ts`, `acp/connection.ts`, `dsh/connection.ts`,
  `doubao/connection.ts`, `opencode/connection.ts`, `pi/connection.ts` (`listAllSessionFiles`)
  and `cline/connection.ts` (`session/list` of `cline/host-sessions.ts`).
- `src/agent-host/agents.ts` (`capabilitiesUnknown` in the status), `src/shared/agent-host.ts`.
- `src/agent-host/scratch.ts` (`adopt`), `src/agent-host/sessions.ts` (`adoptOutsideScratch`, and
  `importSession` adding no project for a scratch folder), `src/agent-host/host.ts` (the desktop
  app's folders, `adoptOutsideScratch` once loaded), for the Claude desktop app's sessions.
- `src/agent-host/sessions.ts` (`agentSessionIds`; `importSession` takes an optional `kept`, the
  title, times, pin and archive, and the `KeptField` type), `src/agent-host/host.ts` (the handler,
  and `sessions.import` taking over a listed session's title and times through `keptFor`; the
  Codex agents for memory).
- `src/agent-host/memory/service.ts` (`codexAgents`, Codex's sources in `importScan` and
  `import`), `src/shared/memory.ts` and `memory.import` (a source's `project` may be null: global
  memory), `features/settings/memory-rows.tsx` (a tick per source, its entries' titles, a source of
  global memory, and `MemoryImportDialog` for the summary).
- `src/agent-host/claude-copies.ts` (`compareTranscripts`), and for the folder picker
  `dialog:choose-history-folder` in `src/shared/ipc.ts`, `src/main/ipc.ts`, `src/preload/index.ts`
  and `src/renderer/src/web/api.ts`, with `locales/*/main.json` and `locales/*/host.json`
  (`agentHistory`).
- `src/shared/agent-host.ts`, `src/shared/host-request-limits.ts`, `src/agent-host/validate.ts`,
  `src/shared/remote/allow-list.ts`, `src/shared/i18next.d.ts`,
  `features/settings/section-defs.tsx` (the row), `locales/*/settings.json`
  (`memory.import.sourceGlobal`).

### Session folders

Folders the user makes to organize sessions, kept by the agent host so every window and paired
device shows the same ones. A folder only groups sessions: a session's project is unchanged, and
deleting a folder puts its sessions back among the ungrouped ones, never deleting a session.

Huli's own files:

- `src/shared/session-folders.ts`: `SessionFolder` (name, pinned, collapsed, its session ids) and
  helpers.
- `src/agent-host/session-folders.ts` (+ `.test.ts`): the store, kept in
  `state/session-folders.json`, and the validators of `folders.list`, `folders.create`,
  `folders.rename`, `folders.update` (pinned, collapsed), `folders.delete`, `folders.reorder` and
  `folders.move` (into a folder, or out with `folderId: null`). A change is broadcast as
  `folders.changed`; sessions that went away are left out as the folders are read. Paired devices
  may call them all.
- `src/renderer/src/features/session-folders/`: each host's folders (`store.ts`), the sidebar's
  Folders section above or below the projects (`folder-section.tsx`, the choice kept per
  device), naming and deleting (`folder-dialogs.tsx`), Move to folder › in the session menus
  (`move-menu.tsx`) and dropping dragged sessions on a folder, a project or the Folders label
  (`drag.ts`).
- `src/shared/locales/*/sessionFolders.json`: the desktop's copy.

Hooks into upstream files, one or two lines each:

- `src/shared/agent-host.ts` (the `folders.*` methods and the `folders.changed` event),
  `src/shared/host-request-limits.ts`, `src/agent-host/validate.ts` (spreads
  `folderValidators`), `src/agent-host/host.ts` (the store, its load and flush, the handlers).
- `src/shared/i18next.d.ts` (the namespace), `src/renderer/src/app/bootstrap.ts` (loading, the
  `folders.changed` event, another host connecting).
- `features/sidebar/app-sidebar.tsx` (the `FolderSection`s, `SessionFolderDialogs`, and in
  `ProjectGroup` the sessions left out because a folder holds them and the header's drop),
  `features/sidebar/session-menu.tsx` (two `MoveToFolderMenu`s), `features/sidebar/session-row.tsx`
  (a range selection in the order folders show), `features/split/session-drag.tsx` (a drop on a
  folder).

The phone app (`mobile/`) shows them on its home list, with the system's context menus and the
other paired computers' sessions (`mobile/src/fleet.ts`, `folders.tsx`, `homeList.ts`).

### Session order (会话排序、拖到别的项目)

A session row drags up or down within its group, a project's, No project's or a session folder's,
which keeps the user's order from then on; a row dropped on a project of another computer opens
搬到另一台电脑… with that computer picked.

- Order: dragging a row of a group that goes by latest activity turns it to the user's order, says
  so once with Undo, and from then on new sessions (and ones moved or put back in) come first and
  activity no longer reorders it. A folder's menu has 会话排序 › 按最近活动排序 / 手动排序 (back to
  activity with Undo), and a project's order goes by the heading's own sort menu; a session's menu has 上移 and 下移, as do Alt+↑ and Alt+↓ on a focused row.
  The picked rows move together, in their order. Groups never dragged keep their order as before.
- Stored on the host (`src/shared/session-order.ts`): a project's `sessionOrder` in
  `state/projects.json` (No project's as `noProjectSessionOrder`), the row ids in the order shown
  (sessions and tasks; an older Kite also kept best-of-N groups), at most `MAX_ORDERED_ROWS` ids of `ORDER_ID_CHARS`; a folder's
  is `manual` in `state/session-folders.json` with its `sessionIds` in order. No thread database
  migration. `projects.orderSessions` and `folders.order` (null back to activity) are validated in
  `validate.ts` and `session-folders.ts`; `Project.sessionOrder` and `NoProject.sessionOrder` are
  null while a group goes by activity and absent from an older host, `SessionFolder.manual` absent
  from one, which leaves dragging off there (`canOrder`). Tests: `storage.test.ts`,
  `validate.test.ts`, `session-folders.test.ts`, `session-order.test.ts`.
- The simulator's `87-session-order` flow checks the seeded project's order on the phone. A group
  there shows its first three rows, and in a run with other flows their new sessions land in that
  project (the new-session page picks the first project) and come first, so the flow opens
  显示全部 before it compares.
- The drag (`features/sidebar/row-drag.ts`): the split's drag drives it. Its start measures the
  row's group and the sidebar once (again only when the sidebar scrolls), each move hit-tests that
  geometry and slides the rows it passes by `translate` alone, rendering nothing; the dragged row's
  place shows a line, the chip moves to the pointer's lower right over the sidebar, and reduce
  motion drops the slide. A drop saves the order at once on the host and in the window. Over the
  sidebar the split takes no drop.
- Onto another project: its header and rows show as a target only where a move can go (another
  project, its computer online, the session idle, top-level, sent,
  not moved, and the window the desktop app's); elsewhere a drop says why. On another computer
  the dialog previews that computer at once and says when its project for the repository is
  another than the one dropped on; on the same computer it moves the session into that project
  (see Moving a session to another computer). Several dropped sessions move one after another.
- The sidebar's sortable lists (projects, hosts) now join the session drag's manager instead of
  opening their own, whose scope had taken the session rows inside a project away from the split's
  and the folders' drops; each list's groups take a type of their own.
- The phone lists a project's and a folder's sessions in the same order (`mobile/src/homeList.ts`);
  No project there still goes by activity, and the phone does not drag.

Hooks into upstream files: `src/shared/agent-host.ts`, `host-request-limits.ts`,
`src/agent-host/{storage,projects,validate,host}.ts`, `features/sidebar/sortable-list.tsx`,
`app-sidebar.tsx` (the group's rows, order, registry and drop attributes), `project-menu.tsx`
(`orderItems`), `session-row.tsx` (Alt+arrows, no hover card while dragging), `session-menu.tsx`
(`RowOrderItems`), `stores/sessions.ts` (`byGroupOrder`, `visibleOrder`),
`features/split/session-drag{,-model}.tsx` (the sidebar's drop, the chip's count) and
`styles/affect.css`.

### Retired features (2026-12-07 consolidation)

The owner asked for fewer, clearer features ("好多我也没用上 改合并合并"); the plan is
`产品优化\合并方案.md` in the owner's folder. These Kite features went, each for the upstream or
Kite feature that covers it, and none of their user data was deleted:

| Gone                                                                                 | Use instead                                                     | What stays on disk, unread                                                                                                               |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Undo this turn (`sessions.revert`, Codex `revertTurns`, desktop and phone buttons)   | Kettu's Edit from here, or Kite's Rewind to here on the message | nothing                                                                                                                                  |
| GitHub merge when green and PR watch (`sessions.setPrFlow`, chips, menu items)       | Kettu's autofix in the session's GitHub area                    | a session record's `prFlow`                                                                                                              |
| Chat apps (Feishu, DingTalk, WeCom, QQ, Telegram bridges; Settings › 聊天软件)       | Kettu's Bots with a channel plugin from the Marketplace         | `chat-bridge.json` (encrypted credentials, bound accounts); the backup still leaves it out                                               |
| Best of N (`groups.*`, the group page and row, New session's 同时交给几个 Agent)     | separate worktree sessions, or a workflow                       | a run's `group` in its session record; its branch and worktree as they were                                                              |
| Manager mode (`manager.*`, `projects.setManager`, the roster page, 工人 pane, strip) | Kettu's Bots (dispatch across computers) and workflows          | `manager` in `settings.json` (the roster), a project's `manager` in `state/projects.json`, a session's `manager`, `worker`, `managerOff` |

- Kept verbatim: `src/agent-host/storage.ts` reads each such field as `Retired` (any object, as
  written) and writes it back unchanged, so a rollback to an older Kite finds it; main keeps the
  roster in `settings.json` the same way (`settings-schema.ts`), takes no patch of it and sends it
  to no host. `storage.test.ts` and `settings.test.ts` check both.
- Old threads still show what these features wrote: a manager's report reads as a message from
  another session (`FromSession.digest` stays in the thread model), and a request the read-only
  guard answered keeps its line.
- A former manager session is an ordinary one: its agent may still be in its asking mode, which the
  user can change. Its workers stay its sub-sessions.
- Phones of an older Kite: `RETIRED_FEATURES` in `src/shared/features.ts` is always in the
  `featuresOff` the remote host sends, so an installed phone hides the manager switch, the
  manager banner and best-of-N rows instead of calling methods this host no longer has.
- Removed with them: `src/agent-host/{chat-bridge,groups,manager}/`, `src/main/chat-bridge.ts`,
  `src/shared/{chat-bridge,run-groups,manager}.ts`, `features/{groups,manager}/`, the settings
  sections' files, `mobile/src/components/{BestOfRow,ManagerBanner}.tsx`,
  `mobile/src/app/workers/[id].tsx`, the simulator's `95-manager` flow and its seed. The fake
  agent's `fake:/manager-demo` scenario is left in `tools/fake-agent`, unused.

### GitHub flow (议题、GitHub 触发)

After T3 Code's Issues page and JetBrains Air's triggers. Everything goes through the user's own
`gh` (no auth of Kite's own) and only reads. Its merge when green and PR watch were retired for
Kettu's autofix (see Retired features).

- `src/shared/github-flow.ts`: the inbox's issues, a session's linked issue, the routine events
  (`GithubEvent`) and a run's cause. `src/agent-host/github-flow/gh-api.ts`: the `gh` calls and
  their mapping; REST reads go through `gh api --include` with the last ETag in `If-None-Match`
  (gh exits 1 on a 304, read from the status line). `decide.ts` (pure, tested): issues and pull
  requests opened after the trigger was armed; checks, pushes and a branch behind the default
  branch count from the first read on, each event once.
- `flow.ts`: the reads. Only repositories that an enabled routine trigger needs are read, one
  timer each, at most once a minute, at the git service's cadence (60 s while checks run, else 5 min), three times slower while no window shows
  (`host:windows-visible` from `watchWindowsShown` in `src/main/window.ts`), backing off after
  failures up to 30 min, and not at all while the computer sleeps. With nothing turned on there
  is no timer. The issue inbox is read when its page opens or on Refresh, never polled.
- Sessions: `issue` in the session record. Routine triggers' cursors live in
  `state/github-flow.json`; a routine on an event keeps its schedule for older clients, and a run
  on an event gets the event appended to its prompt.
- Desktop: the project menu's 议题 opens `features/issues/issues-page.tsx`; the top bar's issue
  chip and the row's issue badge (`features/git/flow-chips.tsx`); the routine page's trigger
  (`features/routines/trigger-field.tsx`). Phone: the session's chips show the linked issue;
  routines show their event.
- Checking it without GitHub: a fake `gh.exe` (a C# launcher compiled with the .NET Framework's
  `csc.exe` that runs a Node script of recorded answers) first on the test copy's `PATH`, and a
  repository whose `origin` names a github.com repository nothing is pushed to.

### Task board (看板)

After Conductor 0.95's workspace board, Paradev and Nimbalyst: the user's own top-level sessions
sit in four columns of their own workflow, 待办 / 进行中 / 待审 / 完成 (`todo`, `in_progress`,
`review`, `done`), apart from what Kite marks by itself (working, waiting, done), which each card
still shows. A new session (forks included) starts in 进行中, and so does one from before the
board; an archived one leaves the board and keeps its column for a restore. A routine's runs, a
task's steps and sub-sessions are not on it.

- `src/shared/session-board.ts`: the columns, `SessionBoard` (`status`, and `at`, when it moved
  there, which orders a column the latest first) and `onBoard`.
- Host: `board` in the session record (`state/sessions.json`, parsed by `boardOf` in `storage.ts`)
  and in the summary (`boardOf` in `sessions.ts`, null for a session not on the board);
  `sessions.setBoardStatus` (validated in `validate.ts`; windows and paired phones alike) and the
  agents' `set_board_status` tool (`session-tools.ts`), which moves only the caller's own session.
  Kite's MCP instructions and the sessions guide topic tell agents to move theirs to review when
  their work is ready to check; `list_sessions` and `get_session` give `board_status`.
- Desktop: the Overview page's fourth view, 看板 (`features/task-board/`, chosen there rather than a
  sidebar entry so the nav keeps its rows and the page holds every view of the sessions), with a
  project filter (kept with the page's other choices in `kettu:overview`). Cards drag between the
  columns with `@dnd-kit/react` (`board-view.tsx`; a mouse press that moves, or Space), and their
  context menu sets the column too; `move.ts` moves a card at once and puts it back if the host
  refuses. Every read is a selector over the session list that returns a string (the columns'
  ids, the projects), so a card renders again only when its own session changes and a column only
  when its cards change; cards off screen skip layout (`content-visibility`). Sidebar rows carry
  the column's faint mark (`BoardRowMark`) and the session menus a 看板 › submenu
  (`BoardStatusMenu`, item `board` in `session-menu-model.ts`).
- Phone: a row's meta line says its column (`mobile/src/board.ts`, `SessionRow.tsx`), and the
  list's long-press menu and the session's title menu move it (`SessionActions.tsx`,
  `SessionMenu.ts`); flow `tools/huli/ios/sim/flows/85-board.yaml`.
- Measured in a test copy with 207 sessions on the board (development build): nothing runs at
  rest (0 ms of script in 10 s); while a card is dragged, frames stay under 7 ms; the drop itself
  takes one frame of about 34 ms.

### Worktree ports (KITE_PORT)

After Conductor's `$CONDUCTOR_PORT`: each session Kite makes a worktree for (New session's
worktree, a fork into a worktree of its own) holds a block of 10 ports that no
other live session holds, so the dev servers of parallel worktrees never collide. A sub-session
and a fork into the same worktree share their parent's block; a workflow task's worktree gets
none.

- The block is the first one from Settings › Git › 工作树端口 (`git.portBase`, 20000 by default,
  below every system's ephemeral range), on a step of 10, that overlaps no block a live session
  holds and none of whose ports can't be bound on 127.0.0.1 and on every address
  (`src/agent-host/worktrees/ports.ts`); Windows' excluded port ranges (Hyper-V, WSL) count as
  taken. Picks run one at a time, so runs started together never share a block. With no free
  block within 64 tries the session gets none and the log says so.
- It is kept in the session record as `ports` (`{ first, count }`) and held while the session is
  live: archiving it, removing its worktree or deleting it lets the block go. A restored session
  takes its block back unless a session of another worktree holds part of it meanwhile; then it
  shares its worktree's other block or gets a new one. Blocks survive a restart with the index.
- The worktree's setup command sees `KITE_PORT` (the first port) and `KITE_PORT_COUNT` (10),
  beside upstream's `KETTU_PROJECT_PATH` and `KETTU_WORKTREE_PATH`; the names follow Huli's own
  `KITE_*` variables. Claude Code sessions, each a process of its own, get both in their
  environment (`SessionOptions.env`), so their shell commands see them; agents whose process
  serves several sessions (Codex, ACP agents) cannot, and read the block from `get_session`'s
  `ports` (the sessions guide topic says so). A setup command that writes `.env` from them is the
  sure way for every agent: `echo PORT=%KITE_PORT% > .env` on Windows, `echo "PORT=$KITE_PORT" >
.env` elsewhere.
- Shown in the tooltip of the session's worktree chip and row mark (`WorktreeHint`) and on the
  row's card: 端口 20000–20009（KITE_PORT）.
- Tests: `worktrees/ports.test.ts` (no overlap, steps past ports in use, a block back once let go,
  the probe), `sessions.test.ts` (sessions started together, the setup command's and the agent's
  variables, archive, restart and restore), `storage.test.ts` (the stored block and column).

### Background processes on the session board (后台进程、转到后台)

The session's board (the rail beside its thread, `features/board/`) lists what the agent left
running with its process, CPU, memory and ports, moves what holds up a tool call to the
background so the turn goes on (转到后台), and cleans the list.

- Reading: `sessions.processes` (`processes` in `sessions.ts`, `src/agent-host/task-processes.ts`)
  runs one process listing (`ps`, or CIM through PowerShell on Windows, with command lines,
  working sets and CPU time) and one port listing (`listListeningPorts` of the remote host's port
  forwarding) for every running task of the session. The board asks when it opens, when a task
  starts or ends or something comes to hold up a call, when a turn ends, and on its refresh
  button; never on a timer. A task's process is the one its agent names (Codex's `osPid`, the fake
  agent's `pid`), else, for Claude Code, the process among the descendants of its Claude Code
  process whose command line holds the task's command. CPU is the system's percentage where `ps`
  gives one, else the CPU time used since the last reading (since the start on the first one).
- Ports: each task's ports are those its process tree listens on; one outside the session's
  block (KITE_PORT) is marked, and one inside another live session's block marked as colliding.
  A port of the session's block that a program outside the session holds shows as a warning at
  the board's top.
- Claude Code: `task_started` with `is_backgrounded: false` lists the command or subagent in the
  session's `foreground` until it moves (`task_updated` `is_backgrounded`), ends or the turn
  ends; 转到后台 (on its board row, its Bash row in the thread and the subagent's card) is
  `Query.backgroundTasks(toolUseId)` through `sessions.toBackground`. Clean (`sessions.cleanTasks`)
  forgets the ended tasks in the mapper. `agentProgressSummaries` is on, and `task_progress`'s
  `summary` becomes the subagent's `progress` on its summary (its card in the thread, its board
  row, the phone's rows) or a background MCP task's line. `memory_recall` is a quiet `recall`
  line (回忆了 N 条记忆) that opens on which, and the main thread's writes to a project's memory
  folder of Claude Code's own (`<config>/projects/<project>/memory/*.md`, the index left out) one
  `saved` line a turn (保存了 N 条记忆). `active_goal` is a notice like Codex's goal: 目标：…,
  how many checks it took and why the last found it unmet, and 目标已结束 once it is null.
- A message the user sends into a running turn moves what it waits for by itself
  (`sessions/steer-room.ts`): the calls under way as it was sent, or, sent while the agent was
  writing, the first ones that come of that. A subagent gets three seconds to end first; an agent
  that cannot move a task yet is asked again for 15 seconds. What the agent starts once it read the
  message stays. The queue, reports and other messages Kite sends move nothing.
- Codex: `thread/backgroundTerminals/list` gives the board its tasks with their process, CPU and
  memory (read only with the processes, as no notification lists them), `/terminate` stops one
  and `/clean`, Codex's own `/clean`, stops them all, so Clean reads 全部停止 there. A Codex
  without them answers that it has no such method, and the board says the version cannot.
  Output is what the command's row printed.
- The fake agent's `/processes` scenario speaks Kite's own ACP extension (`acp/kite-tasks.ts`):
  declared as `_meta: { 'kite/tasks': true }` in its capabilities, `_kite/tasks` carries the task
  list, what holds up a call and subagents' summaries, and `_kite/tasks/stop`, `/output`,
  `/background` and `/clean` are its requests. It starts real Node servers and a watcher.
- Phone: 后台任务 in the session's ⋯ menu (`mobile/src/app/background/[id].tsx`), read on open,
  on a pull and after an action: what holds up the turn with 转到后台, running tasks with their
  stats, ports, output and 停止, ended ones, and Clean.
- Tests: `sessions/steer-room.test.ts`, `claude/connection.test.ts` (foreground, moves, progress,
  Clean, recalls, saves, goals), `codex/connection.test.ts` (terminals listed, ended, missing),
  `acp/kite-tasks.test.ts`, `validate.test.ts`.

### A workflow's agents on the board (工作流、子智能体)

Claude Code's Workflow tool (asked for, or turned on by Ultracode) runs many agents in phases
inside one background task (`task_type` `local_workflow`). Those agents send no `task_started` of
their own and are no sessions; the task's `task_progress` carries them instead.

- What Claude Code sends (2.1.326; none of it is in the SDK's public types): `task_progress` for
  the workflow's task carries `workflow_progress`, the run's whole list of rows, each replaced in
  place: `workflow_phase` (`index`, `title`, `kind`) and `workflow_agent` (`index`, `label`,
  `phaseIndex`, `phaseTitle`, `agentId`, `model`, `state` `start`|`progress`|`done`|`error`,
  `queuedAt`, `startedAt`, `durationMs`, `attempt`, `lastToolName`, `lastToolSummary`,
  `promptPreview`, `resultPreview`, `error`, `tokens`, `toolCalls`, `cached`, `skipped`,
  `endedWithRun`). The list comes again whenever an agent is queued, starts or ends, and at most
  every ten seconds while agents only make progress; between lists its `description` names the
  latest agent and `summary` is the workflow's name, or the wait for a usage limit with
  `usage_limit_wait`. A run that hides its script withholds phase titles, prompts and errors. An
  ended task's `task_notification` may carry the list too, cut down to fit
  (`workflow_progress_omitted`). The Workflow tool's result names `runId` and `transcriptDir`
  (`<session>/subagents/workflows/<runId>/agent-<agentId>.jsonl`), and `parent_task_id` never names
  a workflow: an agent inside one has no task id of its own.
- Mapping (`claude/workflow-progress.ts`, used by `mapper.ts`): each workflow task keeps a
  `WorkflowRun`; the task's `BackgroundTaskView.workflow` lists phases and agents (`queued`,
  `running`, `done`, `failed`, `stopped`; a `start` row without `startedAt` is queued, an error the
  run itself caused or a skip is stopped), with a one-line progress (`lastToolSummary`) and error.
  A new list goes out only when what the board shows changed, and unchanged agents keep their
  objects. What an agent was asked and returned stays in the host: `sessions.workflowAgent`
  answers it, with the agent's last message read through the SDK's `getSubagentMessages` (which
  finds workflow transcripts too) once it ended, cut at 16 KiB and kept for 50 agents. When the
  task ends, agents still queued or at work become stopped.
- A subagent whose `parent_task_id` names a task this process never reported (the SDK says to take
  an unknown id as none) starts under the session instead of waiting for a parent that never comes.
- Board (`features/board/workflow-rows.tsx`): the workflow's row says the phases at work as
  审核 3/6 and how many failed; a click opens its agents by phase, made only once opened, each row
  memoized on its own fields; an agent opens to 任务, 最后的回复 (or the run's 结果 preview), 出错
  and its model, tokens and calls, read while open and again when its state changes, never on a
  timer. Ended workflows have a 工作流 group of their own under 已结束. The still-running line and
  the sidebar say 工作流 · N 个子智能体 (agents at work or queued), no longer counting the workflow as
  a command (`stillRunning.workflows`, `workflowAgents`).
- Phone: 后台任务 lists a workflow's agents by phase under its row, from the same task list.
- Fake agent: `/workflow` (`tools/fake-agent/workflow.ts`) runs three phases and eleven agents
  through Kite's task extension (`workflow` on a task, `_kite/tasks/agent` for the detail) and holds
  mid-run (`--hold <ms>`).
- Tests: `claude/workflow-progress.test.ts`, `acp/kite-tasks.test.ts`, `validate.test.ts`.

### A session's MCP servers (MCP 服务器…, 重新加载技能和插件)

The session's More menu opens MCP 服务器…, which lists the MCP servers the session's agent
really has: each one's state (connected, connecting, failed with its error, needs sign-in, off),
where it comes from (Kite, the user's settings, the project's, a plugin, an organization, the
account) and its tools, which a row unfolds. Marketplace › Installed still shows what Kite keeps
and where each agent keeps its own; the panel is the session's live view.

- Host: `sessions.mcp`, `sessions.mcpAct` (reconnect, disable, enable), `sessions.mcpLogin` and
  `sessions.reloadPlugins` (`src/agent-host/session-mcp/`, guards in its `validate.ts`; the
  connection methods `readMcp`, `reconnectMcp`, `toggleMcp`, `loginMcp` and `reloadPlugins`).
  `session.mcpChanged` goes to the ports watching the session when its agent reports a change
  (an `mcp` mapper effect) or after an action. Errors leave the host as one line with every
  address's query masked (`session-mcp/text.ts`); a server's configuration never does.
- Claude Code: `mcpServerStatus` (its `source`, else its `scope`), `reconnectMcpServer` one server
  at a time, `reloadPlugins({ refuseIfBusy: true })` then `reloadSkills`, between turns only.
  Kite's own servers (the names its last attach handed the agent, under the `dynamic` scope) turn
  off for the session alone: `setMcpServers` without them, and its later queries start without
  them too. The user's own go through `toggleMcpServer`, which Claude Code keeps in the folder's
  entry of its `.claude.json` (`disabledMcpServers`), so the menu says it lasts. 登录 runs the
  query's `mcpAuthenticate(server)`, which the SDKs Kite installs have though their published types
  do not (Kite's own type in `claude/sdk.ts`); a query without it shows no 登录 and the row points
  to `/mcp` as before. Claude Code answers with `authUrl` (http(s) only, opened through the
  window's link path), takes the browser's return on a loopback port of its own, stores the token
  and connects the server again by itself; `requiresUserAction: false` opens nothing. Neither the
  page, which carries the sign-in's state and challenge, nor the answer is traced or logged; a
  failure's text is masked like any error. Claude Code reports no end of a sign-in, so the panel
  reads the servers again when the window comes back (`focus`, `visibilitychange`) while one
  waits, and the read that finds the server connected or failed sends the `mcp` effect with
  `login`, as Codex's completion does.
- Codex: `mcpServerStatus/list` with the thread, `config/read`'s `origins` for each server's layer
  (user, project, managed), `pluginId` for a plugin's; Reconnect is one `config/mcpServer/reload`
  for every server (concurrent ones share it). 登录 runs `mcpServer/oauth/login` with the thread;
  its `authorizationUrl` must be http(s) and opens through the window's own link path, and
  `mcpServer/oauthLogin/completed` reloads the servers and tells the panel how it ended. No token
  passes through Kite. Its apps are `app/list`'s linked ones (`isAccessible`), at most five pages,
  listed read-only with 在 ChatGPT 设置里管理, which opens `https://chatgpt.com/`: OpenAI documents
  only the menu path (Settings › Plugins, help.openai.com articles 11487775 and 20001494) and
  `app/list` only each app's own page, so no deep link is guessed. Codex has no per-thread switch
  for a server, so none shows.
- Other agents (ACP, OpenCode, Pi, Cline, DeepSeek Harness) report no servers: the panel lists
  those Kite handed the session, their state unknown.
- Reload: 重新加载技能和插件 in the panel, and 重新加载 in the Marketplace's toolbar for every
  session whose agent runs (`sessions.reloadPlugins` without a session), so a skill or plugin
  installed meanwhile applies without a restart.
- Notices: the thread's notices that a server failed or needs a sign-in (Claude Code's from its
  init and `setMcpServers`, Codex's `mcpServer/startupStatus/updated`) carry `mcpServers`, the
  names as the agent gives them, which the panel lists by too. Under such a notice 查看 MCP 服务器
  opens the panel scrolled to the first and marks it; the phone's opens its MCP page at it.
  A server is told of once in a state per session: the agent reports its servers each time it
  starts (Claude Code after a refused key or a resume, Codex after its own restart), so the
  thread decides (`mcpNoticeSaid` in `shared/thread.ts`): a notice is added only when the latest
  notice naming the server does not tell of that state (`mcpState`), or it left that state since
  (connected or turned off, recorded on that notice as `mcpRecovered`). Codex's error text no
  longer makes a new notice. 关闭提示 (`sessions.dismissNotice`, either app) hides the notice
  (`dismissed`); the server is told of again only once its state changes.
- Nothing reads before the panel opens (its dialog is a lazy chunk); it reads again on Refresh,
  after an action, 250 ms after the last `session.mcpChanged`, and on the window's return while a
  sign-in waits; no timer otherwise.
- Feature switch 会话的 MCP 服务器 (`mcpPanel`): off hides the More menu's entry, the phone's,
  and the notices' 查看 MCP 服务器, closes an open panel, and the host refuses `sessions.mcp`,
  `sessions.mcpAct` and `sessions.mcpLogin`; the Marketplace's 重新加载 stays.
- Phone: MCP 服务器 in the session's ⋯ menu (`mobile/src/app/mcp/[id].tsx`): states, sources,
  errors and tools, with Reconnect; read on open, on a pull and on `session.mcpChanged`. Turning
  a server off and signing in stay on the computer: `sessions.mcpLogin` is refused to devices,
  the web client among them, whatever the agent, since the sign-in's return reaches this
  computer's loopback alone.
- Tests: `claude/connection.test.ts` and `codex/connection.test.ts` (Huli: a session's MCP panel,
  Claude's sign-in among them), `session-mcp/validate.test.ts`, `rpc.test.ts` (a device's
  sign-in refused), the notices' names and their once per state across restarts in
  `claude/mapper-huli.test.ts`, `codex/connection.test.ts` (warnings about Codex itself) and
  `thread.test.ts`.

### Risk levels and auto-approve (风险等级、自动批准低风险操作)

After Codex's risk before an action, Kiro's Approve for me and Claude Code's auto mode, without
a model: every permission request gets a level (低, 中, 高) and a one-line reason from a pure,
deterministic classifier, and the user may have the host answer low ones by itself.

- `src/agent-host/risk/`: `shell-words.ts` reads a command line as a POSIX shell, PowerShell or
  cmd.exe would (redirections, wildcards, `2>&1` and the null device; expansions, subshells,
  here-documents and anything unclear are refused), `places.ts` places a path (the project or its
  worktree, its `.git`, elsewhere, the system's folders, or a credential such as `.env`, `.ssh` or
  `*.pem`; Git Bash's `/c/...`, drive-relative and UNC paths, case-insensitively on Windows),
  `command.ts` judges each step by its program, and `classify.ts` judges requests (`RiskSubject`:
  a command, reads, edits, a fetch, an MCP tool, a sandbox grant) and decides `autoApproves`.
  Low: reads in the project, read-only programs and the project's tests, checks and builds run in
  the project. Medium: edits in the project, installs, the network, scripts. High: whatever
  `command-safety.ts` calls unsafe, deleting, Git's push/reset/rebase and the like, writes
  elsewhere, keys and system files, programs it does not know, lines it cannot read. A shell of
  unknown kind on Windows is read as all three and the highest kept. `risk.test.ts` holds the table.
- Drivers say what the tool entry cannot (`PermissionRequest.subject`): Claude Code's tool and
  its shell (Bash or PowerShell), MCP tools by server, Codex's command, `cwd`, network requests and
  sandbox grants; every other agent's request is read from its tool entry.
- `sessions.ts` puts `risk: { level, reason }` on `PendingPermission` (cards, the phone, the
  notification's line) and, when the setting allows, answers `allow_once` itself:
  `permissionResult.by === 'risk'`, folded as work with 已自动批准 · 低风险, and counted on a folded
  run's line. Never a medium or high request (except, at the edits level, an edit inside the
  project outside agents', editors', hooks' and CI's settings), never in plan mode, never a
  routine's run, never an `allow_always` option.
- Setting: `permissions.autoApprove` (`off`, `low`, `edits`; Settings › Agents › 批准), and each
  project's own in `projects.json` (`autoApprove`, the project menu's 自动批准; absent keeps the
  default). `projects.setAutoApprove` is the windows' alone, so neither a paired device nor a chat
  bridge can widen it, and agents' settings tools may only read the row. The edits level asks to
  confirm.
- Limits: string work only, so a link inside the project that leads out is not seen; running the
  project's tests runs its code, which edits allowed by the agent's own mode (or the edits level)
  may have changed.

### Allowing from the sidebar (一键允许)

Every session row of the sidebar (the project tree with its sub-sessions, folders, pinned rows,
other computers' rows, 等你处理 and the Activity view) answers plain requests without opening the
session, through the same host requests as the thread's cards, so another computer's sessions work
alike. Settings › Appearance › 侧栏一键允许 (`appearance.sidebarQuickAllow`, on by default) turns it
all off.

- A row whose session's oldest request (`permission-queue.ts`) is a plain one the host does not
  judge high shows 允许 on hover and keyboard focus, before More and the wait's count: allow once
  for that request (`permissions.respond`). Its tooltip and accessible label say what it allows and
  the risk level with the host's reason. With two or more plain requests waiting there, a second
  button lists them and offers 全部允许（N） through `permissions.respondAll`, which leaves high
  requests, questions, plans and forms for the user. A row whose oldest request is a question, a
  plan, a form or a high one shows no 允许, and a click opens the session as before.
- A parent whose sub-sessions wait (a project tree's parent, or its row in 等你处理) lists every
  session of its tree that waits instead: its second button, or 全部允许（N） in the pin's place when
  the row has no 允许 of its own, as when only its sub-sessions wait. The list names each session,
  what it allows and what it leaves, with the waits outside a queue (a site, a device, a
  suggestion) counted as left; nothing is sent before the confirming click, and the toast says how
  many are left. `allowAllOf` in the model splits them.
- 等你处理's title gets 全部允许 once two or more of its sessions wait, with the same list.
- Only a row with something waiting in its tree mounts the tools, and it reads its sessions
  (`sessions.requests`) only while the pointer or the focus is on it, again for each session that
  changes then; nothing is read or subscribed for idle rows or rows nobody points at.
- A tool that goes while focused, as 允许 once its request is answered, hands the focus to its row.
- A toast confirms, with no 撤销: the host hands an answer to the agent at once, so there is never a
  moment an undo could take it back.
- `features/sidebar/quick-allow.tsx`, `quick-allow-model.ts`, `use-quick-allow.ts`; the row's
  tools in `session-row.tsx`.

### Sandbox (沙箱)

Agents run commands with the user's rights. A session may instead run in a sandbox the user picks,
at three levels: Settings › Agents › 沙箱 (`sandbox` in the settings: `tier`, `network`,
`autoApproveEdits`, `gitWritable`), a project's menu (`sandbox` in `projects.json`, absent for the default) and New
session's chip, which is also the session's badge on the composer's tray (`sandbox` in
`sessions.json`, changed between turns with `sessions.setSandbox`, which starts its agent again).
Off is the default. Kite never picks or changes a tier by itself, and a tier that cannot run stops
the session's start with what to do; it never falls back to another or to none. `src/shared/sandbox.ts`
holds the choices, what each harness offers on each system and the measured costs the copy shows.

- 关闭 (`off`): as before.
- The network choice means what the tier holds. The harness's own sandbox holds only the agent's
  commands, while the agent still calls its model itself: `none` (命令不联网), `agent` (its commands
  only through its Agent network exit) or `open`. A container holds the whole agent, its model
  calls included, so it has no `none`: `model` (只允许模型接口, the default), `agent` or `open`. A
  stored `none` on a container reads as `model` and a `model` on the harness's own sandbox as
  `none`, each tier's strictest (`networkFor`).
- 允许在沙箱里提交 (`gitWritable`, off by default): off, a container mounts the project's `.git`
  read-only and Claude Code's sandbox denies writes to it, so the agent cannot commit or rewrite
  history; Codex always keeps `.git` read-only itself.
- Agent 自带沙箱 (`native`), `src/agent-host/sandbox/native.ts`: Claude Code gets the SDK's
  `sandbox` option (`failIfUnavailable`, `allowUnsandboxedCommands: false`, writes only in the
  session's folders, no reads of the key folders; network `none` is an empty strict allowlist,
  `agent` hands its proxy ports to the agent's mihomo listener, `open` lets Claude Code ask per new
  domain). It runs on macOS (Seatbelt), Linux and WSL 2 (bubblewrap and socat) and Windows, where
  `claude sandbox install` must have run once (one administrator prompt). Codex gets its turns'
  `sandboxPolicy` held to `workspaceWrite` (read-only stays read-only, full access is refused, the
  network on or off); on Windows the session starts only once `windowsSandbox/readiness` says
  `ready`. Only Claude Code's commands are held: its Read, Edit and web tools, hooks and MCP servers
  still go through the permission requests. Gemini CLI, Qwen Code, Copilot, Cursor, Droid, Qoder and
  Goose have sandboxes Kite does not drive yet (each turns its own on for a whole process, which Kite
  shares between sessions); the others have none.
- 容器 (`container`), `src/agent-host/sandbox/container.ts` and `runtimes.ts`: for an ACP agent Kite
  installs from npm (and the fake agent), the session gets an agent process of its own in a
  container: `--rm -i --init`, no capabilities, `no-new-privileges`, a read-only root with a private
  `/tmp`, half the cores and memory (at most 8 GB), the project at `/workspace` (its `.git`
  read-only unless commits are allowed), the agent's packages from the `kite-sandbox-tools` volume
  (installed once by a container that mounts no project) and a home volume of the agent's own, never
  the user's sign-ins: only the API key variables Kite holds for the agent go in, by name. The
  project's path is renamed in every message both ways, so the thread shows real paths; no MCP
  server, skill or plugin of the computer goes in. `mounts.ts` refuses a root, the home folder and
  what holds it, system folders, the key and settings folders in home, Kite's data folder, `.` and
  `..`, device paths and characters a mount option could be bent with, as written and again once
  links are followed. Network (`egress.ts`, `tunnel.ts`): with `open` the container is on the
  engine's bridge. Otherwise it is on a network of the session's own with no way out
  (`--internal`; a direct connection fails with `ENETUNREACH`), and its proxy variables (and
  `NODE_USE_ENV_PROXY=1`) name an egress proxy beside it, `kite-egress:3128`: a container of Kite's
  image on that network and the bridge, running `EGRESS_SOURCE` as `node -e`, with nothing mounted,
  no capabilities and 128 MB. For `model` it lets CONNECT and plain HTTP through to the model's
  addresses alone (`model-hosts.ts`: the hosts each harness's docs name, plus the hosts of the
  base-address variables Kite hands the agent; an agent with none cannot take `model`) and refuses
  everything else with 403. For `agent` it lets everything through, but only over a tunnel: its
  port is published on the engine's loopback, the agent host dials into it with a token of the
  session's, and each request goes on through the agent's own mihomo listener, which holds it to
  the exit Agent network picks (REJECT while it has none); with no dial-in to take, 503. Engines:
  Docker or Podman; on Windows Docker Desktop, else Docker inside WSL
  through `wsl.exe -e docker`, with paths from `wslpath` and keys passed in `WSLENV`. The image is
  `node:22-bookworm-slim` by digest (80 MB download, about 330 MB on disk), pulled only from
  Settings after a dialog that names its size, and removable there. Nothing of this loads until a
  container session starts or Settings asks (`sandbox.containerStatus`); the container and its
  proxy start with the session's agent, stop when the session lets it go (the idle-session rules),
  and the containers and networks a crashed Kite left are removed by their owner label before the
  next one starts. A container's
  sessions are never prepared on New session's screen, and a paired device can neither pass a
  sandbox nor set one.
- Measured on the owner's computer (2026-11-22; `npm ci`, `tsc` and `vitest run` of a 46-package
  project): 19.2 s on Windows on E:, 40.6 s in a container mounted from E: through WSL's file share
  (41.5 s in WSL itself, so the share and not Docker costs it), 7.4 s in a container on WSL's own
  disk (7.2 s in WSL itself). A search over 2,499 files took 0.71 s on Windows and 5.2 s through the
  share. `docker run` of an idle container through `wsl.exe` took 0.76 s, Docker's own socket start
  0.79 s; the session's network and egress proxy add 1.3 to 1.7 s. Docker's services hold about
  105 MB and each container about 11 MB beside its agent. Checked end to end against Docker in WSL:
  with `model` a container reached a stand-in model's address and got 403 for another port and for
  example.com, Node's own `fetch` went through the proxy, and direct connections failed; with
  `agent` a request reached a stand-in model on Windows through the tunnel and a stand-in listener,
  and one the listener refused got 503.
- With 沙箱里自动批准项目内修改 on, a sandboxed session's edits inside the project are allowed once
  as the edits level allows them; a high request is always asked.
- Not built: a VM tier (the measured cost and the no-bloat rule leave it for later, downloaded on
  demand), extra model addresses the user names, Antigravity's `--sandbox`, Codex's Windows
  sandbox setup from Kite (`windowsSandbox/setupStart`), and signing an agent in inside its
  container.

### Backup

A daily backup of Kite's own data folder into one zip a day, and restoring one: Settings › Backup,
this computer's alone (the web client has none). Claude Code's `~/.claude` has a backup of its own
and is not part of it.

- What it keeps and leaves out is `src/main/backup/plan.ts`: the settings, `state/` (the thread
  and usage databases, sessions, projects, agents, routines, workflows...), `memory/`,
  `artifacts/content/`, the threads' media under `state/thread-media/`, `attachments/`, themes,
  workflows and what the Marketplace installed. Left out: `remote/` (this computer's keys, its Kite
  Cloud sign-in and paired devices, encrypted by the system for this user here, so a copy opens
  nowhere else, and plain text on Linux without a keyring), `market-keys.json` and
  `published-artifacts.json` (keys and tokens, encrypted the same way), `agent-network/` (the
  subscriptions' tokens and nodes' passwords in plain text), and what is rebuilt or fetched again:
  the search index, thumbnails, the Marketplace's caches, logs, reports and Chromium's folders.
  A restore leaves all of those as they are, so pairings and the sign-in carry on.
- A backup runs in a utility process of its own below normal priority (`worker.ts`). The databases
  are copied with SQLite's `VACUUM INTO`, a consistent copy of a database the agent host has open;
  the content folders they name (`state/thread-media/`, `artifacts/content/`) are copied before
  them and topped up after, so every file a copy names is in the zip; one no copy names does no
  harm. The zip
  (`zip.ts`, streamed, zip64 past 4 GiB) is written as `Kite-backup-<local time>.zip.partial` and
  renamed once whole, with `manifest.json`: the app's version, when, each database's schema
  version, and each file's size and SHA-256. Then the oldest `Kite-backup-*.zip` past the count go; nothing else in the folder is
  touched.
- Main keeps the schedule (`service.ts`, `schedule.ts`) and the last runs in `backup-state.json`
  (never in a backup). A day whose time passed while the computer was off or Kite was closed is
  made up once, five minutes after the next start; while the agent host starts or reports
  `host:migrating` (`src/agent-host/migration-watch.ts`: its thread database opening at a new
  schema, then schema 9's pictures moving out into files), a backup waits ten minutes and looks
  again, a day at most, since the copy is consistent mid-move too. The default folder is
  `Documents\Kite 备份`; a development run uses `<data folder> backups` beside its own data folder.
  The folder and the file to restore come from main's dialogs; the page sends only a token.
- Restore (`restore.ts`) runs between stopping the hosts and starting again, through the quit
  flow's restart (`QuitFlow.restart(relaunch, afterStop)`), which asks first while agents work. It
  checks every file of the backup against its manifest's SHA-256 while unpacking it beside the
  data, saves the data in place as `Kite-before-restore-<time>.zip` in the backup folder (never
  pruned), then swaps what the backup covers by renames, moving everything back if one fails. The
  databases' journals, the search index and thumbnails go, to be rebuilt. Every file is in place,
  the media with the database that names them, before the app starts and opens the database.
- Settings: `backup` in `src/shared/settings.ts` (on, 03:00, 7 kept, the default folder), checked in
  `settings-schema.ts`; the folder is set only through the dialog (`setBackupFolder`), and a patch
  may only clear it. IPC: `backup:*` in `src/shared/ipc.ts`, `registerBackupIpc` in
  `src/main/ipc.ts`, `backup` in the preload. Page: `features/settings/backup-section.tsx`,
  `backup-rows.tsx`, `stores/backup.ts`; Advanced › Data has a row beside Storage that opens it.
  Tests: `src/main/backup/backup.test.ts`,
  `src/main/settings.test.ts`, `src/agent-host/migration-watch.test.ts`.

### Portable chats (.kitechat)

On the desktop, choose 导出会话包… on a local session and copy the file to another computer.
Open the destination project in Kite, choose 导入会话包… on that project, check the agent and
confirm. This creates a separate session with that computer's defaults. It takes no pairing,
Git operation or project transfer. It never marks the source as moved. Each import makes a new
copy. The first message you send carries the earlier conversation as for a takeover, within the
agent's context budget. No message goes out on import.

The file includes text and available pictures in the main conversation. Account settings,
approvals, tool calls, sub-sessions and project files stay behind. Export masks recognized
secrets in text. The file is unencrypted and pictures may contain private information.
Use a trusted transfer channel and only import files you trust.

Main owns both file dialogs. `src/main/session-package/` reads all pages, validates the
version and checksum in a worker, rebuilds only passive messages and stages the thread under
the registered project using the existing conversation-only move protocol. The checksum
detects a damaged file. It cannot establish who sent it. The package and staged thread each
have a 96 MiB limit, with at most 50,000 messages and 2,000 pictures per package.

### Session export

导出 in a session's menus (the row's and the top bar's More) is a submenu: 网页… and Markdown…
export at once with what the last export included, and 更多格式… opens the dialog, which saves the
session as one web page, as Markdown with its pictures in a `<name>.assets` folder beside it, the
same in a zip, or a PDF; it remembers the format and what to include: the agent's thinking, each
tool call's full input and output, and the sub-agents' sessions. The desktop app's alone
(`window.kettu.exportSession`). Every format starts with 改动, the files the session's finished
edits changed with the lines added and removed (an edit that failed or was denied counts not).
The web page (`html`) is one `.html` file with its pictures as `data:` URLs (no SVG, which shows
its text), its styles inline, `<details>` folds for each tool call's details, a CSP that allows no
script and no network, and dark colors when the reader's system is dark. The phone's session menu
has 分享为 Markdown (`mobile/src/sessionExport.ts`): it reads the whole thread, writes it with the
same exporter and Chinese words, masks it with the logs' redactor as main does, shows pictures by
their alt text, and hands the file to the share sheet.

- The page reads the whole thread and its pictures from the session's host, so a session of
  another computer exports too, and builds the Markdown with `src/shared/session-export.ts`
  (pure): the title and facts, each speaker's messages, a tool call as one line with its diffs as
  fenced `diff` blocks (paths relative to the session's folder), plans, questions with their
  answers, and the folded parts as `<details>`. Pictures are linked as `kite-export-asset:` names.
- Main (`src/main/session-export/`) checks the request (`request.ts`), asks where with its save
  dialog, masks secrets as the logs do (`mask.ts`: the log's redactor, but a value after a
  secret-like name masked only when it reads as a secret, so `token: Token` in code stays, and
  `‹redacted›` for the mark, which a Markdown viewer would hide as a tag), points the pictures'
  links at where they land, and writes. The PDF is `html.ts`'s page, every piece of text escaped
  but the export's own folds, links to http(s) only and pictures only the export's own, printed
  by Chromium in a hidden window with no script, in light colors whatever the theme. Its maths
  follow the app's rule (`fenceBracketMath` and the single-`$` test from
  `features/session/markdown/maths.ts`), so `$5 to $10` stays text in both.
- Tests: `src/main/session-export/session-export.test.ts`.

### After a crash or a shutdown (重启后自动继续会话)

`general.autoResumeAfterUpdate` (重启后自动继续会话) covers more than updates: a reply cut off when
the app crashed, was killed, or when the computer shut down goes on by itself at the next start,
within a day. `src/agent-host/sessions/unplanned-end.ts` decides from the last snapshot of the
running sessions and the note `src/main/system-ended.ts` leaves in `state/system-ended.json` as the
system ends the app. Not resumed: one that waited for an answer, any after the user quit the app
themselves (they may have meant to stop it), and one that had just gone on this way and was cut off
again within 10 minutes, as it may be what brings the app down. Those keep 继续 on their row.

### Recent sessions (Ctrl+Tab 切最近会话)

Ctrl+Tab goes to the session used before this one, and on through the last nine while Ctrl is
held; Shift goes back, Esc stays (`src/renderer/src/app/recent-sessions.ts`). The list shows only
once Ctrl is held for 120 ms. First come the sessions this window has shown since it opened, the
latest first, then the others by their last activity.

### The same message to other agents (也发给别的智能体)

The message a session starts with has 也发给别的智能体 beside Copy: up to three agents with their
models, each in a new session with the same words and attachments, each in a worktree of its own
cut from the current branch where the project can have one (what is not committed stays behind).
并排看 on the toast opens them beside the first. `sessions.copyMessage` gives the message with
records of their own for its attachments; `sessions.create` then starts each as New session does,
so its checks, a guest's among them, are the same. On the phone it is in the first message's
long-press menu (`mobile/src/components/AlsoAskDialog.tsx`), without 并排看.

### Read aloud (朗读)

Under a reply, 朗读 reads its words with a voice of the computer, passing over code blocks,
pictures and web addresses (`src/shared/spoken-text.ts`). Only a voice that runs on the computer is
used (`localService`): some that Chrome lists send the text to Google. The language goes by the
script of the reply. One reply is read at a time, and it stops when its session leaves the window.
On the phone it is in the reply's long-press menu, with a voice of the phone that works offline
(`mobile/src/readAloud.ts`, `expo-speech`); 停止 is above the composer while it reads.

### What an archive holds (压缩包预览)

The file panel lists the files in a zip, jar, apk, whl, vsix and the like with their sizes, in
place of 二进制文件, whatever the archive's size: `src/agent-host/archive-listing.ts` reads only the
list at its end, at most 16 MiB of it, and names the first 1,000 files. Nothing is unpacked. Names
not marked as UTF-8 are read as GBK when they are no UTF-8, as Windows in Chinese writes them.
tar, 7z and rar stay 二进制文件. The phone's file page shows the same list
(`mobile/src/components/ArchiveFiles.tsx`).

### A session that failed, on the phone (失败后接着聊)

Over the composer of a session that failed or needs a sign-in stands why, with 重试, and beside it
去登录, 新开对话接着聊 (where the agent may no longer have the session) or 换 Agent, which the model
menu allows there too. Send waits until then. A session of the VM names its environment above the
composer, and a tap changes it. A switch to the VM agent sends nothing before an environment is
picked: `lacksEnvironment` in `src/shared/isolation-connect.ts`, which the desktop uses too.

### Agent reset

Settings › Agents › an agent › Reset environment… puts an agent back the way a fresh install finds
it, for one whose sign-in is stuck or whose state broke: (1) its sign-in and credentials, the keys
Kite handed or keeps for it included; (2) the anonymous ids it made on this computer, which it
makes again on its next start; (3) its caches, logs and temporary files. Its history (Claude Code's
`projects/` and `history.jsonl`, Codex's `sessions/`, `history.jsonl` and thread databases,
Antigravity's `conversations/` and `brain/`, Kite's own sessions) and its configuration
(`settings.json`, `config.toml`, `CLAUDE.md`/`AGENTS.md`, skills, agents, commands, plugins, MCP
servers, memories, per-project permissions) always stay. It is no machine-wide wipe and touches no
system identifier (MachineGuid, MAC addresses, hardware ids).

- The host's `agents.resetPreview` lists what is there now, with sizes (names and key names, never
  contents), and `agents.reset` removes the categories ticked (`src/agent-host/validate.ts` checks
  both). It refuses while a session of the agent works; otherwise it runs the agent's own sign-out
  first where Kite has one (`codex logout`, `claude auth logout`, ACP `logout`), then lets the
  agent's sessions go (prepared ones removed, idle ones stored and closed), stops its process and
  keeps it stopped (`resetHold`), and removes the rest. It logs what went by category, paths and
  key names only. The window clears the keys Kite keeps for the agent (`setAgentEnv`).
- `src/agent-host/agent-reset/plan.ts` holds every path and key, from the agents' own code: Claude
  Code 2.1.326's bundled source (config folder `CLAUDE_CONFIG_DIR` or `~/.claude`; `.claude.json`
  in the home folder unless the folder was moved; its keychain services `Claude Code-credentials`
  and `Claude Code`, suffixed `-` and 8 hex of the SHA-256 of the variable's value as given when
  moved; Credential Manager `<service>/claude-code-user` and its `#` parts, as Bun.secrets names
  them, behind a flag), Codex 0.171's source (`auth.json`, `.credentials.json` for MCP sign-ins,
  three files of `secrets/` but not `local.age` or the passphrase they share, `installation_id`,
  the keyring entry `cli|<16 hex of the SHA-256 of the canonical folder>` under `Codex Auth`),
  agy 1.5.13's binary (go-keyring's `gemini`/`antigravity`, shared with the Antigravity app,
  `~/.gemini/antigravity-cli/installation_id`, its logs and caches), and Pi, Cline, DimCode and
  OpenCode's sources where they are sure; the others offer only their sign-out and Kite's keys.
  `.claude.json` and its backups lose only the keys named (`json-keys.ts`: every other byte kept,
  a file that does not parse left alone, written beside it and moved over it).
- An added Antigravity agent is reset in its own `<folder>/.gemini` alone, its sign-in's files
  there included: the keyring's entry and `~/.gemini` are the default agent's and the app's.
- Left alone on purpose: what every Claude Code shares whatever its folder (`%TEMP%\claude`,
  `claude-cli-nodejs` logs, `~/.claude/.device-keys.json`), Codex's MCP keyring entries (keyed by
  server, shared by every Codex folder), its Windows sandbox users and ACLs, and the Codex and
  Antigravity desktop apps' own files.
- `secrets.ts` reaches the Keychain with `security` (never `-w`/`-g`), Credential Manager with
  `cmdkey` (a name quoted after its switch; cmdkey exits with 0 even when it deleted nothing, so
  the list says whether it did) and the Secret Service with `secret-tool` (output thrown away). A
  test copy (`KITE_TEST_WINDOW=background`, unpackaged) uses names in `<data>/test-secrets.json`
  instead, so its reset reaches none of the owner's entries.
- The phone's agent page opens the same list as a page of its own
  (`mobile/src/app/settings/agent-reset.tsx`), which clears Kite's keys for the agent through
  `marketplace.setAgentEnv`.
- Tests: `src/agent-host/agent-reset/*.test.ts`, and the requests in `validate.test.ts`.

### Removing an agent from the computer

Settings › Agents › an agent › Remove… takes the agent out of Kite as before, and offers two more
options: uninstall its program from the computer the way it was installed, and (off by default)
delete its own data there. The host's `agents.removalPreview` plans both, with sizes; the dialog
lists every command, folder and file, and `agents.removeFromComputer` takes the steps the user
saw, by id (`part:kind:path`), which the host plans again and runs only where they match, so no
path or command a client sends is ever used (`src/agent-host/validate.ts` checks both). Like the
reset, a run is refused while a session of the agent works; otherwise its sessions are let go and
its process stopped, every process of the harness for its program, and each step's start and end
go to the asking port as `agents.removalProgress`. Files and folders go to the system's trash
through main (`host:trash-call`) unless the user unticks it; the daemon has none, so a step fails
there and the dialog's Try again runs it without. The agent leaves Kite when the dialog closes, and
an uninstall marks the harness `uninstalled`, as Settings › Harness's own uninstall does.

- Program (`agent-removal/program.ts`): Kite's own installs for the harness, `<harnesses>/<id>`,
  always go. The user's program goes by where it lives (its path and its launcher's, a `.cmd`
  shim's target on Windows): `npm uninstall -g --prefix <the prefix it lives under> <package>`
  (npm's `.cmd` on Windows, through cmd.exe, so a prefix with `%`, `!`, `"` or a control character
  is refused), `brew uninstall [--cask]` by its keg or cask folder, `winget uninstall --id <id> -e`
  by its `WinGet\Packages\<id>_` folder, `uv cache clean` for uvx, and the files a vendor's own
  installer wrote, where its docs or script say which: Claude Code `~/.local/bin/claude(.exe)` and
  `~/.local/share/claude` (the docs' Uninstall; on macOS and Linux the launcher only when it links
  into it), Codex's install.sh `$CODEX_HOME/packages/standalone` and its links in the bin folder
  (never `packages/app-server-daemon`), agy's install.sh/install.ps1 `~/.local/bin/agy` or
  `%LOCALAPPDATA%\agy\bin\agy.exe`, OpenCode 2's `~/.opencode/bin/opencode` and `opencode2`, and
  Doubao's runtime `<data>/doubao_cli/app` beside its npm package. Anything else (a program the
  user built or moved, a copy inside an app such as Antigravity's `agy`) is left, with its path and
  how to remove it by hand. Nothing is offered while other agents run on the same harness.
- Data (`agent-removal/data.ts`): the reset's folders taken whole, with the credential store
  entries the reset names: Claude Code's folder, `.claude.json` and its backups (its
  `.device-keys.json` kept while other Claude agents remain); Codex's folder but `packages` and, on
  Windows, its sandbox accounts' files; agy's `~/.gemini/antigravity-cli` (the Antigravity app's
  folder, sign-in and older token kept), or an added agy's own home, whose link to the user's
  `~/.gemini/config` is taken out first; dsh's folder (never `~/.agents`); Doubao's data folder but
  its program; Pi, Cline, DimCode, Codebuddy and OpenCode's XDG folders; an added agent's own
  folder (of a folder the user picked for agy or ZCode, only `.gemini/antigravity-cli` or
  `.zcode`). The dialog says where Claude's apps and the Codex app share the folder. The other
  agents' places come from their own docs and code, with sources and dates at the top of
  `data.ts`. Where the vendor ships an uninstall that deletes the data, that command runs with the
  agent's own CLI and environment, before any program step, and the dialog shows its line and,
  once it ran, its last lines of output: `devin uninstall --clean --force`, `kilo uninstall
--force`, `hermes uninstall --data --yes` (never over a folder the Hermes IBC relayer keeps keys
  in), `nova uninstall --force` (only over `~/.nova`, never `~/.compass`), CodeWhale's `uninstall
--yes --purge-data` for its receipted install, `cursor-agent logout` and `stakpak autopilot down
--uninstall`; a note says what else it takes, such as the program or what Devin Desktop or
  Kilo's extensions share. Otherwise Kite deletes what is provably the agent's own: Muse Code's
  XDG `muse` folders, CodeWhale's, siGit's, the GLM agent's, fast-agent's, VT Code's but its
  desktop app's, Stakpak's but `plugins`, OMP's but its worktrees, Poolside's and Minion Code's
  own files, Harn's caches, amp-acp's, and the Cursor CLI's own files in the editor's `~/.cursor`.
  A folder another program shares (Gemini CLI's, Qwen Code's, Grok's, Copilot's, goose's, Kimi
  Code's, MiniMax Code's, Junie's and the others the header lists) is never planned: the dialog
  names it and who shares it, and deletes nothing. An agent that keeps nothing, or whose folder is
  not there yet, has no data on this computer. Kite's own sessions of the agent stay.
- `agent-removal/guard.ts` checks every path as it is planned and again as it goes: inside the
  agent's folders, never a drive's root, the home folder or above Kite's data, the harnesses and
  the system's folders, and never at or above another agent's folder.
- Tests: `src/agent-host/agent-removal/*.test.ts` (fake disks of each platform, temp folders, a
  fake npm through cmd.exe), and the requests in `validate.test.ts`.

### Uninstalling without waiting (卸载不再卡住)

Settings › Harness › Uninstall… once deleted Kite's install of the harness before it answered: on
Windows with a virus scan, DeepSeek Harness's 95,000 node_modules files (1.4 GB) took about 40 s,
the confirmation sat on its greyed button, and a second click raced the first into EPERM. Now:

- The host (`AgentManager.uninstall`) stops the harness's processes, renames `<harnesses>/<id>` to
  `<harnesses>/.trash-<random>` in one step and answers; the files go in the background
  (`src/agent-host/discard.ts`): one folder after another, a subtree at a time rather than one
  `rm` that queues every delete at once, and EPERM, EBUSY or ENOTEMPTY are tried again after 1, 5,
  15, 30 and 60 s. A quit leaves the rest, which goes once the next host start has answered
  `host:ready` (`agents.sweepTrash`). Measured in a test copy: the request took 37.5 s before and
  about 55 ms after (the dialog to the uninstalled page about 150 ms); the delete behind it ran
  50-70 s.
- A second uninstall while one runs gets the first one's answer; an install, update, reinstall or
  start of the harness meanwhile is refused (`agent.uninstall.running`), and an uninstall while an
  install runs is refused as before. If a file stays held after the rename's ~3 s of retries (a
  program run from the folder outside Kite), the harness's processes are stopped again, those whose
  stop gave up too, it is tried for ~7 s more, and the user is told what holds it
  (`agent.uninstall.inUse`); the folder stays whole.
- The confirmation closes at once. The harness's page row and its line in the list say 正在卸载…
  (a renderer state in the host's agents store, `features/settings/harness-uninstall.ts`), then
  show it uninstalled, or the reason in the row; the button cannot be pressed twice. The page stays
  open and an uninstalled harness shows its own notice alone, without a second Install notice.
- The same route: older versions an update replaces (`removeStaleInstalls`, `removeStaleArchives`;
  one still in use stays whole for a later start rather than going half), a reinstall's install
  (`removeInstall`), Kite's own folder in Remove from this computer (never to the system's trash:
  it holds only what Install downloads again), and the Moli and Node.js removals. Install folders
  are listed without `.trash-` names. The removal and reset plans count a folder for at most 2 s
  (`sizeOf`) and show no size past that: counting the same harness had kept the Remove dialog on its
  loading lines for 25 s. The sandbox image goes through its engine and the recycle bin's purge
  already deletes checkpoints in the background, so neither changed; the phone's harness page
  already closed its confirmation and showed 正在卸载….
- Tests: `discard.test.ts` (the rename, its retries, the background delete's EPERM retries, links
  removed as links, the start's sweep), `harness-install.test.ts` (uninstalling a harness: answers
  before the delete, joined requests, refused installs, a file in use) and `agent-removal/run.test.ts`.

### Deleting the agent's own copy

A session deleted in Kite is deleted from the agent's own history too, so neither its own CLI and
app nor Import from agents bring it back. `src/agent-host/agent-copies.ts` (+ `.test.ts`,
`agent-copies-host.test.ts`) removes what the agent keeps past its own delete, only names that are
exactly the session's id, inside the agent's own folder; a link is removed as a link and never
followed. The log names the paths removed, never contents.

- Claude Code: the SDK's `deleteSession` (0.3.326) removes `<id>.jsonl` and `<id>/` from one
  project folder only. Kite then removes, under the agent's configuration folder, `<id>.jsonl`,
  `<id>/` and its own `<id>.jsonl.kite-bak-*` backups in every `projects/*/` (copies the Claude
  app left when it continued the session elsewhere), and Claude Code 2.1's per-session
  `file-history/<id>/`, `session-env/<id>/`, `tasks/<id>/`, `uploads/<id>/`, `todos/<id>*.json` and
  `debug/<id>.txt`. `history.jsonl` (prompt history, shared lines) stays.
- Codex: `thread/delete` (0.171) removes the rollout, its state rows and its `session_index.jsonl`
  entries itself; nothing is left to import, so Kite adds nothing.
- DeepSeek Harness (dsh 0.2.2, no delete in its SDK or ACP mode): under its home (`DSH_HOME` or
  `~/.dsh`), `sessions/--<project>--/<id>/` in every project folder and
  `storages/session_projcache/sessions/<id>.json`, and the same of the subagents' sessions its log's
  `subagent/catalog` rows name, each only when its own header names that parent. Its workspace
  registry (`storages/workspace.json`) drops a session whose log is gone as it loads, so it stays.
- Doubao CLI (2.37.2) has no delete or archive and keeps every conversation on its servers, where
  the app and `doubao --list` still show it. Such a session, and any whose copy stays (an ACP agent
  without `session/delete`, a removal that failed), goes into `state/deleted-sessions.json`
  (`deleted-sessions.ts`, + `.test.ts`: agent and id, at most 10,000, the oldest dropped first),
  and neither import offers it again; importing it by its id (`sessions.import`) takes it back.
- Antigravity (agy 1.5.13, no `session/delete`): in `~/.gemini/antigravity-cli` and the app's
  `~/.gemini/antigravity`, under the home folder agy runs with (`USERPROFILE`/`HOME` of its
  environment), `conversations/<id>.db` with its `-wal`/`-shm`, `brain/<id>/`,
  `annotations/<id>.pbtxt`, its row in `conversation_summaries.db` (through SQLite), its entries in
  the summary stores agy syncs that database from at every start (`jetbox_summaries_proto.pb`, the
  app's `agyhub_summaries_proto.pb`: maps keyed by the id as field 1, dropped entry by entry, a
  file of another shape left alone) and in `cache/conversation_metadata.json`; the same for its
  sub-agents' conversations (rows naming it as parent with `nesting_depth > 0`). agy lists only
  conversations whose `.db` is there. `implicit/` holds editor activity under ids of its own and
  stays. A `.db` another agy process holds open cannot be removed on Windows: that conversation is
  left whole and tried again 6 s later (past the session router's kill), then 20 s later, and once
  more as the host stops after its agents; a pass after a removal also catches a summary agy wrote
  back as its process exited. Checked against agy's own `session/list` on a copy of `~/.gemini`.
  agy 1.5.21 also keeps the conversation's text in a search index in `conversation_summaries.db`
  (`conversations_fts`, chunks keyed by the id), sub-agents' parents in `conversation_parents`, and
  an open conversation's `presence/<id>.lock`; their rows and the lock go too. An added agy agent's
  files are under its own folder (`--gemini-dir <folder>/.gemini`), where they are looked for.
- A prepared session (New session) or a hidden options session of agy that Kite lets go before its
  first prompt leaves an empty conversation; it goes the same way, unless agy's summary shows
  steps.
- Side questions (侧聊) of an agy session, from agy 1.5.21 (`LATER_REMOVALS` in
  `acp/hidden-sessions.ts`, removal `close-wipe`): agy has no `session/delete`, its close keeps a
  prompted session listed, and its own `agy conversations clean <id>` (1.5.19) leaves the session's
  `brain/<id>/` transcript (the whole question and answer) and its summary store entry, from which
  agy writes its summary row back at the next start; Kite's removal above leaves nothing, as checked
  on 1.5.21 with one prompted session in a scratch home and a fresh agy's `session/list`,
  `session/load` and `agy conversations list`. So the question goes to a hidden session (purpose
  `side`) in Kite's `agent-reports` folder, given a text copy of the conversation; after the answer
  the session is closed (the router ends its agy process) and its files go in the passes above.
  Only side questions prompt such a session (`promptsHidden(removal, 'side')`), never lightweight
  tasks, reports or another agent's side questions, since each starts an agy process of its own.
  The ACP connection tells the agent host through `keptHidden` (opened, removed);
  `AgentCopies.holdHidden` keeps the id in `state/hidden-leftovers.json` (`hidden-leftovers.ts`, +
  `.test.ts`), and `recoverHidden`, once the agents are detected after a start, runs one pass for
  each id earlier runs kept (never one of this run): it removes what a crash or a quit left, and a
  summary another agy process wrote back. That happens: an agy process that read the summaries
  while the side session existed (one started then, or a `session/list`) writes its in-memory
  summary store back with its own (checked on 1.5.21), and agy's next start puts that summary row
  (title, workspace) back into its database, though it lists nothing whose `.db` is gone. An id
  leaves the ledger once a pass finds nothing of it, or after 7 days. What stays: the
  agy process's own diagnostic log (`log/acp-server-*.log`) names the session's id and generated
  title, not the question or answer. Tests: `hidden-sessions.test.ts`, `side-chat.test.ts`,
  `acp/antigravity.test.ts`, `agent-copies.test.ts`, `agent-copies-host.test.ts` (a fake agy that
  keeps its sessions on disk: `FAKE_AGENT_AGY_FILES` in `tools/fake-agent`).
- Hooks: `Sessions.delete` (and `deletedIds`, `listImportable`, `importSession` for the deleted
  ones) and `dropPrepared`/`removeLeftovers` in `src/agent-host/sessions.ts`,
  `readInHiddenSession` and `deletesCopy` in `agents.ts`, the service in `host.ts` (flushed at
  shutdown), `AgentStatus.deletesCopy` in `src/shared/agent-host.ts`; the delete confirmations in
  `features/sidebar/session-menu.tsx` and `mobile/src/components/DeleteSessionDialog.tsx` say so
  (`row.deleteRemovesAgentCopy`), keeping `row.deleteKeepsAppCopy` for an agent whose copy stays;
  `FAKE_AGENT_UUID_IDS` in `tools/fake-agent`.

### DeepSeek Harness's sign-in and balance

dsh signs in through its own page (`dsh web`, which never exits), so neither the agent nor a
finished terminal told Kite of a sign-in, and an agent page read while dsh was not running stayed
at 「登录方式 — 未提供」. The agent host now reads the route itself from the home's files
(`$DSH_HOME/.credentials.yaml`, else `~/.dsh`): at start, on the agent page, the model menu and the
background limits read, and whenever the file changes (`dsh/credentials-watch.ts`, the home
watched from its parent until dsh makes it). A DeepSeek account shows as 登录方式 DeepSeek 账号 with
the phone or email DeepSeek masks, a key as DeepSeek API key, another provider's route as 自定义模型服务商,
and neither as signed out, so the sidebar's notice and New session agree. DeepSeek's own routes,
which dsh lists signed in or not, no longer count as another provider's (`reportedRoute`).

The balance shows in 套餐用量, in the model menu's last row (`余额 ¥…`) and on the phone's 余额 group:

- Account sign-in: what dsh's own `@deepseek-ai/dsh-deepseek-account` (0.2.2-rc.5) asks, `GET
https://platform.deepseek.com/api/v0/users/get_user_summary` (`normal_wallets` topped up,
  `bonus_wallets` granted, decimal strings) and, once per sign-in, `/auth-api/v0/users/current`
  for the masked contact, with the grant's token in `x-dsh-auth-token` and dsh's client headers.
  A grant whose issuer is not `https://platform.deepseek.com`, or dsh's mock one, is never sent.
- API key: `GET https://api.deepseek.com/user/balance` with `Authorization: Bearer`.

Both go through `askVendor` (HTTPS to the listed origin only, no redirects, a bounded reply,
errors that quote nothing). The token and key are read for the request and dropped; only a short
hash stays in memory to tell a new sign-in. A read is due at most once a minute (10 s when the
user presses refresh); a file change reads DeepSeek only for a new sign-in. A refused token keeps
the last balance with 「DeepSeek 不再接受这次登录」; dsh itself drops a refused grant, and the watch
then signs the agent out.

Huli's own files: `src/agent-host/dsh/account.ts`, `credentials-watch.ts`,
`src/agent-host/vendor-usage/deepseek.ts` (+ tests and scrubbed `fixtures/deepseek-*.json`),
`features/settings/agent-balance.tsx`. Hooks: `dsh/credentials.ts` (`readAccountGrant`, the home's
`.env` key), `dsh/connection.ts`, `dsh/options.ts`, `agents.ts` (`refreshBalance`, `readBalance`,
the start's read), `ProviderBalance.granted` in `src/shared/agent-host.ts`, `agents-section.tsx`,
`model-menu.tsx`, `composer.tsx`, `new-session.tsx`, `mobile/src/app/settings/agent.tsx`,
`mobile/src/ui/session/limits.ts`, and `dsh.account`/`dsh.balance`, `agents.balance`/`agents.phone`
and `controls.balance` in the locales.

### Plan usage and balances

What the agent page, the model menu, the usage page and the session's usage show beyond upstream's
reads (checked on 2026-11-21):

- OpenCode's providers, with the key OpenCode stores, over HTTPS to the listed vendor only (no
  redirects, a bounded reply, one generic error), at most every minute and every 10 s when the user
  presses refresh: OpenRouter's `GET https://openrouter.ai/api/v1/key`, the key's own limit as a
  window (its `/api/v1/credits` takes a management key, which OpenCode never holds); SiliconFlow's
  `GET https://api.siliconflow.cn/v1/user/info` (`siliconflow-cn`, yuan) and `api.siliconflow.com`
  (`siliconflow`, dollars), `totalBalance` with `balance` as the granted part when the parts add
  up; DeepSeek's `/user/balance` through dsh's parser, its granted part kept; Z.AI's and Zhipu's
  quota rows, the newer `CREDIT_LIMIT` ones too (`vendor-usage/glm.ts`).
- GLM Agent (glm-acp-agent 1.16.0 and later): its own ACP extension `_glm/usage`, which it
  advertises in its capabilities and answers with the key it keeps, so Kite never reads that key.
  Its 5-hour and weekly windows show; the MCP allowance is left out, as a used-up one stops no model.
- Copilot: `account.getQuota`'s `quotaSnapshots` (`entitlementRequests`, `usedRequests`,
  `resetDate`), as `@github/copilot-sdk` types it, and GitHub's own `quota_snapshots` and
  `quota_reset_date`.
- Claude Code: a limits read that fails on a subscription is a `LimitsReadFailed`, which the page
  shows, instead of no windows that kept the last ones as current.
- A window without a reset date (Junie's, Qoder's, Auggie's monthly ones) holds for one period from
  when it was read, a month when the period is not known (`limitHolds` in
  `src/shared/plan-limits.ts`), then leaves the status, the plan quota and the restart's windows.
- The balances beside the windows and DeepSeek Harness's balance are kept in `state/agents.json`
  with when they were read, and show as an earlier run's (`balancesStale`, a `stale` balance) until
  a read replaces them; a sign-out, a gateway or new credentials clear them with the windows.

Huli's own files: `src/agent-host/vendor-usage/glm.ts` (+ test) and the scrubbed fixtures
`openrouter-key.json`, `siliconflow-user-info.json`, `copilot-get-quota.json`, `glm-usage.json`
and `zai-quota-limit.json`. Hooks: `opencode/provider-usage.ts`, `vendor-usage/copilot.ts`,
`agents.ts` (`readGlmLimits`, `setBalances`, `PROVIDERS_FORCED_MS`, the restore), `agents/glm.ts`,
`claude/connection.ts`, `connection.ts` (`LimitsReadFailed`), `storage.ts` (`RememberedBalances`),
`dsh/account.ts`, `src/shared/agent-host.ts` (`balancesAt`, `balancesStale`, `stale`),
`src/shared/plan-quota.ts`, `agent-parts.tsx`, `agent-balance.tsx`, `agent-providers.tsx`,
`composer/usage.tsx`, the renderer's window filters, and `agent.glmUsage`/`agent.limitsReadFailed`
and `agents.usageNoReset`/`agents.balance.kept` in the locales.

### Agents in a terminal

An agent's own CLI, its interactive UI rather than the protocol Kite speaks, runs in a terminal of
Kite's: 在终端中启动 on an agent's page (in the folder the pane in focus works in, else one picked
with Open project's dialog), 在终端中启动 Agent › in a project's menu, and 在终端中继续 in a
session's menus, in its folder. 复制继续会话的命令 copies the same resume after
`Set-Location -LiteralPath '<folder>';` on a Windows host (PowerShell, whose 5.1 has no `&&`) or
`cd '<folder>' &&` elsewhere, by the host's platform.

- The agent host writes every line (`src/agent-host/agent-terminal.ts`): the user's CLI as found on
  PATH (`InstalledCli.launcher`, npm's `.cmd` shim on Windows, where PowerShell refuses the `.ps1`;
  Doubao's launcher, which offers its updates), a package Kite installed as `node <entry>`, a
  program as detection found it; the arguments the definition's `terminal` names, from each CLI's
  reference (checked on 2026-11-21); the configuration folder's variable as the sign-in sets it, a
  session's own folder (`configDir`) for a resume, and an added agent's `addedEnv`. A resume id
  is one line of an id's characters (or Pi's session file), and a line with a control character is
  never written.
- It runs only lines the agent host allows: `host:auth-commands` now lists each agent's start
  (`AgentStatus.terminal`) beside the sign-ins, and `sessions.terminalCommand` with `run` adds that
  resume for 2 minutes (`TerminalGrants`, the newest 32); the terminal host presses Enter only for
  a line on the list exactly, typing any other without it. The request takes a session id alone,
  refuses a sub-agent's session and one at work here, and lets the session go first, so two
  processes never hold it.
- Resumes: Claude Code `--resume <id>`, Codex `resume <id>`, Doubao `--resume <conversation>`,
  Gemini CLI and Qwen Code `--resume <id>`, OpenCode `--session <id>`, agy `--conversation <id>`,
  Pi `--session <file>`. Starts only: DeepSeek Harness (`dsh --profile web`: dsh ships no terminal
  UI, so its own web UI opens in the browser), Copilot, Cursor, Kimi, Kilo, goose (`goose session`),
  Grok, Droid, Cline, Auggie, Codebuddy and Qoder, whose resume ids no source ties to their ACP
  sessions'.
- A Claude Code session resumed so is followed shown or not until its CLI lets it go (`inTerminal`
  in `sessions.ts`): held while the CLI works, open in a terminal while it waits, and what it wrote
  comes in as each turn ends, as for any terminal's. Kite follows no other agent's CLI: their turns
  go on in the agent's own history, which Kite's thread shows only after an import.
- The fake agent's `--terminal [--resume <id>]` (`tools/fake-agent/terminal.ts`) stands in for a
  CLI. It runs on the `node` of the terminal's PATH (`nodeOnPath`): Electron's own is a Windows GUI
  program, which PowerShell does not wait for, so the shell would take its input.
- Tests: `agent-terminal.test.ts`, the allow-list in `terminals.test.ts`, `validate.test.ts`.
- Hooks: `catalog.ts` (`TerminalCli`), the agents' definitions, `agents.ts` (`terminalOf`,
  `resumeCommand`, `sendRunnable`), `installed-cli.ts`, `sessions.ts` (`terminalTarget`,
  `resumingInTerminal`), `host.ts`, `validate.ts`, `src/shared/agent-host.ts`,
  `host-request-limits.ts`, `features/agents/agent-terminal.ts`, `agents-section.tsx`,
  `project-menu.tsx`, `session-menu(-model).ts(x)` and `locales/*/{host,settings,sidebar}.json`.

### Idle agent terminals (空闲的 Agent 终端)

An agent's `terminal_run` types its command into an interactive shell, which stays open after the
command ends (on Windows it never exits by itself), so agents' terminals piled up until their
session was archived: 34 in one session, and the update dialog listed every one as running.

- What runs under a shell comes from one listing of the system's processes
  (`src/terminal-host/processes.ts`: `ps` on macOS and Linux, a CIM query through PowerShell on
  Windows, about a second): a shell with a child is running something, its whole tree followed
  and a process older than the shell (a reused pid) left out, zsh's `gitstatusd` too. A shell's
  check is kept until it prints or is typed into, and a listing is shared and reused for 5 s, so
  the quit and update dialogs' polls list rarely. node-pty's console list, used before, always
  holds the agent node-pty forks to read it, so every Windows shell counted as running.
- Windows tells no foreground process, so a command that runs inside PowerShell (Start-Sleep) has
  no child: an agent's terminal remembers the prompt its command was echoed after (PSReadLine
  redraws the line after each key and ConPTY repaints on a resize, which the reading skips) and
  counts as running while its last line with text does not end with that prompt's mark.
- Idle (`idleState` in `terminals.ts`): opened by an agent's tools, never typed into or taken over
  by the user, not used by the running turn, no command waiting to be typed, no password prompt,
  nothing running, and no output for Settings › 终端 › 自动关闭空闲的 Agent 终端 (5, 10 or 30
  minutes, or 关闭; 10 by default, `terminal.idleAgentMinutes`, a host setting). Typing is told
  from the terminal's own answers (cursor reports, focus, colours) by `isTyping`.
- When: no timer while idle. A turn's end schedules one check per session a minute after the limit
  (so shells started together close together), which waits again for terminals that printed
  later; the 21st agent terminal checks every session (at most once a minute); and the tab list's
  count menu checks its session as it opens (`terminals.activity`). Closed terminals' names and
  last lines go to the session's thread as one notice (`terminalsIdleClosed` in `sessions.ts`,
  joined with the previous one while nothing came between).
- The count menu shows each terminal as running or idle for how long, and offers 关闭空闲的 Agent
  终端（N 个）(`terminals.closeIdle`, idle for a minute). The update and quit dialogs list only
  terminals that run something, under their session, with folder and run time, in a capped box
  with a filter past 8 rows.
- Tests: `idle.test.ts`, `processes.test.ts`, `validate.test.ts`, `terminal-idle.test.ts`, the
  setting in `settings.test.ts`.

### File preview on the phone

A document an agent made on the computer opens on the phone with a tap: PDF, Word, Excel and
PowerPoint files, Keynote, Pages and Numbers, RTF, OpenDocument, EPUB, pictures, audio, video and
zip archives, in Quick Look on iOS and in the app that opens it on Android. Text and code keep the
app's own viewer.

- `files.readBytes` (`src/shared/files.ts`, `src/agent-host/files.ts`, `agent-files.ts`): up to
  4 MiB (`FILE_BYTES_PART`) of a file from an offset, with the file's size and mtime and the part's
  SHA-256, of files up to 100 MiB (`FILE_BYTES_LIMIT`); a larger one answers `too-large` and is
  not read. A project's file is checked as `files.read` checks one (relative, no `..`, its real
  path inside the project, so no link leads out), an agent's own file as `files.readAgentFile`
  does, and `validate.ts` takes one or the other, never both. With `expect`, the first part's
  stamp, a file that changed since answers `changed`, as one that changed while a part was read
  does. Paired devices may call it, as nothing in `allow-list.ts` keeps it from them; the result's
  bytes reach a device as a byte stream inside the encrypted channel, over the network, Tailscale
  or the relay alike, and the request log counts it among the reads.
- `src/shared/file-download.ts`: a client's download through it, 1 MiB at a time with three parts
  asked ahead, each checked against its hash, offset and length before it is written in order; a
  file that changes meanwhile starts over, twice at most.
- `mobile/src/preview/`: `preview.ts` downloads into the cache through expo-file-system's
  `FileHandle` (never the whole file in memory) with expo-crypto's SHA-256, then opens it with
  expo-file-system's own `File.preview()`, Quick Look's `QLPreviewController` on iOS and an
  `ACTION_VIEW` intent on a `content://` URI on Android, and a PDF Quick Look declines in a web
  view of the copy (`app/pdf.tsx`); it shares through React Native's `Share` on iOS and
  `HuliShare` on Android. `cache.ts` keeps each copy under a hash of the computer, the
  folder and the path (`<cache>/huli-preview/`): one whose size and mtime the computer still
  reports opens at once, and while the computer cannot be reached (or takes over 4 s to say) it
  opens with a note that it may be old; copies not opened for a week go, then the oldest past
  512 MB. `kinds.ts` names the extensions that open in the viewer and their MIME types.
  `PreviewSheet.tsx` is the sheet a download that takes over 350 ms shows, with its progress and
  取消, and why a file could not open, with 重试 or 用其他 App 打开 / 分享.
- `mobile/modules/huli-system/android/` (`HuliShareModule.kt`): Android's share sheet for a file
  by expo-file-system's content URI, which React Native's `Share` cannot hand over there.
- Where a file opens: `openFile` (`ui/session/fileRefs.tsx`) sends a document to the viewer and
  anything else to the file screen, so file links and paths in replies and prompts, mentions and
  carried references follow it. A tool call's card lists the files it read or wrote
  (`toolFiles`), the turn's changed files open the file at the end of their row, the Files browser
  and the changes list open documents and offer 用系统预览打开 and 用其他 App 打开 / 分享 on a long
  press, the file screen offers the viewer for a binary, media or too-large file and sharing for
  any, and a binary diff offers the viewer. The session screen reads its folder's files again as a
  turn ends, so a file the turn made is a link in its reply; a session with no project lists the
  files of its own folder, as the desktop does.
- Tests: `validate.test.ts`, `files.test.ts`, `agent-files.test.ts` and `file-download.test.ts`.
  The fake agent's `/documents` writes a PDF, a Word document and a 24 MB PDF for the simulator's
  `60-preview` and `61-preview-word` flows and the emulator's `preview` (see Workflows).

### What the phone draws of a reply (手机上的图、公式和卡片)

The phone drew a reply's text, code and tables, and showed the source of everything else the desktop
draws. It draws these too:

- `mermaid` and `svg` blocks, and an `<svg>` written into the text. `DrawingHost` (mounted in
  `app/_layout.tsx`) keeps one hidden web view with Mermaid in it, made at the first diagram and let
  go when idle; `ui/session/drawings.ts` queues what it draws and keeps the pictures. The page is
  written by `mobile/scripts/build-drawing-page.js` from the `mermaid` package when Metro starts
  (`drawing-page.generated.js`, not committed), runs with no network by its Content-Security-Policy,
  and is styled by `src/shared/mermaid-theme.ts`, as the desktop's are. A diagram too wide for the
  screen scrolls sideways, a tap shows it full screen, 看代码 shows its source, and one that cannot
  be drawn shows its source and why.
- Formulas (`$`, `$$`, `\(`, `\[`, bare environments, and a paragraph of TeX with no marks, as
  `src/shared/markdown-bare-tex.ts` finds it), by MathJax in the app's own engine
  (`ui/session/tex.ts`, loaded at the first formula) as paths (`texShape.ts`) that react-native-svg
  draws, so none needs a web view. `src/shared/markdown-formulas.ts` tells a formula from money, for
  the phone and the desktop alike.
- GitHub's alerts, footnotes, `<details>`, reference links, common HTML tags and entities, `:short:`
  codes, and the citation marks of Codex and its web search (`src/shared/codex-citations.ts`).
- Pictures: a file of the session's folder shows in place, downloaded as File preview does, and so
  does one written into the text. A picture on the web stays a link, since loading it would tell its
  server that the reply was read.
- The cards agents draw (`ui` blocks, all 20 kinds) and the findings of a review (`kite-review`), in
  `mobile/src/components/cards/`. What a card says is read by `src/shared/reply-cards/`, moved there
  from the desktop's folder and used by both, so a card reads the same on each. A card that asks
  (choice, ask, form, todo, draft) sends its answer as the session's next message, in the words the
  desktop sends, and folds once answered; in a session shared for reading, and in a subagent's, it
  only shows. An `app` card runs after a tap, in a sandboxed frame of a web view with no network. A
  marketplace card shows as its table, with a note that says so.
- The file screen shows `.md`, `.svg` and `.mmd` files as what they describe, with 预览 / 源码 above
  (`components/FilePreview.tsx`): a file's links and pictures start from its own folder, its lines
  run together as Markdown has them, YAML before the text shows as code, and an `#anchor` link goes
  to its heading even before the list has drawn it. A link to a line, or a file past 600,000
  characters, opens as text.
- 复制 and 选择文本 give the words as shown (`ui/session/plainText.ts`), and 朗读 reads what a card
  says, on the desktop as well.
- `mobile/test` runs without `mobile/node_modules`, so it covers the parsers and not MathJax or
  Mermaid: `mobile/test/markdown.test.ts`. The cards' readers are covered by the desktop's
  `smoke/reply-cards.render.test.tsx`.

### Comments on a diff's lines

The lines of an agent's diff take comments that go back to the agent together, as Claude
desktop, Warp, Conductor and Vibe Kanban have them. On the desktop it is the Files pane's diff,
whichever way it opened (the Changes list, a turn's changes card, the branch popover); on the phone
the diff screen, for a working-tree or commit diff and for a turn's or a tool's edit.

- `src/shared/diff-notes.ts`: a note (file, commit, the lines' numbers on one side or none for an
  edit's partial diff, up to 40 quoted lines with their `+`/`-`/space mark, the comment), its
  check for stored drafts, and the message they go as: for each, `path:start-end`, the quoted
  lines in a `diff` fence, the comment. The desktop words it in the interface's language
  (`files:notes.message.*`), the phone in Chinese.
- Kept in the session's draft beside its text and attachments (`notes`): the desktop's
  `composer/drafts.ts` (`draft:<session id>` in localStorage), which the composer's Send sends
  after its message (their screenshots numbered after its own pictures) and drops once the send
  went, and `forgetDraft` drops them with a deleted session, and the phone's `drafts.ts`,
  whose composer writes leave them. At most 50 a session.
- Desktop (`features/diff-notes/`): a + by the line number the pointer rests on (120 ms), or
  Comment for lines picked by their numbers, opens a box under the lines; comments mark their rows'
  numbers, show a pin to edit them and gather in a tray under the diff and over the composer
  (`NotesTray`), whose Send to agent puts them in one message through `sessions.queue`, which sends
  at once when the session is free and queues it during a turn. Nothing in the diff renders for a
  comment: the marks are a `data-note` attribute on a few number cells, styled by paint alone, and
  the pins, the box and the + sit on a layout-contained layer over the scrolled diff. The library's
  own gutter + is not used: it moves into the hovered row's cell, and every row lays the whole
  grid out again (over 100 ms a row on 7,000 rows). The diff's scroller is layout-contained, so a
  change elsewhere in the window (the composer growing) no longer lays out its rows.
- Phone (`components/DiffNotes.tsx`, `DiffView.tsx`): a tap picks a line and a second stretches
  the pick, a long press comments, a bar under the diff has 写意见 or the comments' count, 发送给
  Agent and 清空, and a strip over the session's composer does the same. Rows stay memoized and
  take only booleans for their state, so a pick redraws the rows it changed. A turn's or a tool's
  edit opens with the session's id; its comments name the file alone.
- The simulator's `80-diff-notes` flow walks the phone's part.

### Review findings on the diff (审查改动)

A review of a session's uncommitted changes gives findings pinned to file lines, which show on the
diff as GitHub's review comments do, after Codex's `/review`, CodeRabbit and Claude desktop's code
review.

- Sources. Codex: its review mode (`review/start`), run on an ephemeral read-only fork of the
  thread beside the session (`reviewChanges` in `codex/connection.ts`; this app-server's schema
  delivers reviews `inline` only, so a separate thread is how a review runs detached), and the
  user's own `/review`, a turn of the session; either ends with `exitedReviewMode`, whose text the
  mapper hands the host (`review` effect). Every other agent, Claude Code included (its SDK reports
  no review findings, and structured output is per query, not per turn): Kite's review prompt
  (`agent-host/review.ts`), sent as Kite's own message, whose reply ends with a `kite-review` JSON
  block, read when that turn ends.
- Untrusted input (`src/shared/review.ts`, tested): Codex's rendered items (`- [P1] title — path:
start-end` and the indented body) and the JSON block alike; each finding's severity, title,
  lines and path are checked on their own, a path outside the session's folder (relative with
  `..` or absolute elsewhere, case-insensitively on Windows) or a bad one is dropped and counted,
  at most 30 are kept, text is cut. The host reads each finding's first line from the file (only
  inside the folder, after `realpath`) as its anchor: a diff places the finding where that line
  still reads the same, follows it to the nearest copy when it moved, and shows it as outdated when
  it is gone.
- Stored with the thread: `review` in the session view, kept in the thread database's
  `session_json` (`threads/model.ts`), so a restart keeps it; a review still running then reads as
  stopped. One review a session; a new one replaces it. Host requests `sessions.review`,
  `sessions.reviewStart`, `sessions.reviewStop` and `sessions.reviewAct` (dismiss, restore, fix:
  the findings go to the agent as one message of the user's, worded in the user's language, through
  the queue).
- Desktop (`features/review/`): 审查改动 on the changes card and the Files pane's diff bar; the
  card then shows the open findings' count, which opens the first. Findings on lines the diff shows
  are `@pierre/diffs` annotations under the last of their lines: severity, title and tags drawn by
  CSS from attributes, so acting on one changes no node in the slot (each node added to a slot of a
  7,200-line diff cost ~300 ms of its style and layout); a finding's detail opens on a
  layout-contained layer over the diff, as the comments' editor does. Findings on folded or gone
  lines are listed above the diff. A strip under the bar counts them, steps through them across
  files, sends all open ones (全部让 Agent 修), shows the dismissed ones on request, and runs the
  review again. A reply's `kite-review` block shows as one line in the thread. Measured on a
  7,200-row diff: opening it is ~100-300 ms slower with a finding on it (the library measures its
  columns once it has annotations), none without; opening a finding's detail takes ~0.2-0.4 s
  there and 25-50 ms on a 160-line diff.
- Phone (`components/ReviewFindings.tsx`): the diff screen reads the review as it comes into view
  and shows the file's findings in a card over the diff, one at a time with arrows that scroll to
  its row, with 让 Agent 修 and 忽略; the rows carry a bar of the severity's color, passed to the
  memoized rows as one string. The changes screen has 审查改动. The simulator's
  `88-review-findings` flow walks it in a repository `seed-review.mjs` seeds.
- `tools/fake-agent/review.ts` answers the review prompt with findings on the lines `git diff`
  says changed, and one outside the folder for the host to drop.

### AI text for pull requests, titles and branches

Kettu already drafts a commit message (`git.commitMessage`), a pull request's title and
description from the branch's commits (`git.pullRequestDraft`, once per base as the form opens)
and a new worktree's branch name from its first message (`writeBranchSlug`). Kite adds, through
the same small-model hidden sessions (`light-model.ts`), and each only fills a field for the user
to read and edit before anything is saved or sent to GitHub:

- The pull request form: 重新生成 by the title, AI 写 by the description. With the side panel's
  session, `git.pullRequestDraft` takes `sessionId` and `part`: the branch's diff (24,000
  characters at most) and the session's conversation (`conversationBrief`: the user's messages, the
  first kept, and the agent's last reply, 6,000 characters) go in the prompt, written by that
  session's agent.
- The session title's rename field: 根据对话重新生成标题 (`sessions.suggestTitle`), from the first
  and latest two messages; nothing changes until Enter.
- New branch: AI 建议, from the uncommitted changes; a new worktree's branch name page: AI 建议一个,
  from the task in the message box (`git.suggestBranch`); the reply is cleaned to a slug.

### Picking page elements (点选元素)

The browser pane has one button for pointing the agent at elements of a page: Kettu's Annotate
(标注, #2990), in the address row. Kite's own Pick element toggle, which wrote a comment at each
element with its screenshot, was a second button beside it until 2026-11-29; it is gone, and
Annotate takes over what it gave the agent beyond Kettu's reference.

- Kettu's engine (`src/main/browser/annotate.ts`, `views.ts` `setAnnotate`): a script in an
  isolated world draws the hover box and takes the click without the page acting on it; the
  element's selector, tag, role, name, text and box become a reference chip in the session's
  composer (`browser-annotations.ts`, `browser-annotation-chips.tsx`), at most 10, which the
  message carries as a block the agent reads and the thread shows as chips again. Escape, in the
  page or the pane, Done, another tab, a navigation or the agent taking the page end the mode.
- Kite's additions: right after the reference is made, main finds the element again by its
  selector in an isolated world of Kite's own and reads its key computed styles and, from a dev
  build, its source (`annotate-extras.ts`, `source-location.ts`: inspector attributes, React's
  `_debugSource` or, since React 19, `_debugStack` mapped through the script's source map, read
  from the page's own origin, or Svelte and Vue's records). They come as a second
  `browser:annotated` with `update`, which fills the chip already made and never adds one; the
  block gives them as `Source:` and `Styles:` lines, and the chip's card shows the source.
- The selector is plain CSS, unique in the page when it was picked, so an agent can pass it to
  `browser_wait_for` or use it in `browser_evaluate` on the same page.
- Settings › Features › 浏览器点选元素 (`pickElement`) hides the button, main refuses
  `browser:set-annotate` and every page leaves the mode.
- A draft may still hold comments written with the old Pick (`pageNotes`, `@shared/page-notes`):
  the tray lists them and Send to agent sends them with their screenshots as before; nothing makes
  new ones. Its own screenshot and per-element comment are not carried over: the composer's text
  says what to change, and the agent can take a screenshot of the page itself.

### Browser tools, second batch (浏览器工具第二批)

Nine more `browser_*` tools for agents testing web apps, and what the user sees of them.

- Arguments: `src/shared/browser-args.ts` parses them (with tests); the agent host checks a call
  with it and forwards what the agent gave, and main (`BrowserCdp.call`) parses it again, since
  another computer's host sends calls too.
- `browser_emulate` (`src/main/browser/emulation.ts`, `views.ts`): a device's size, pixel ratio,
  touch and mobile user agent (presets in `DEVICE_PRESETS`, or `viewport`), color scheme, reduced
  motion, locale, time zone, location and network (slow 3G, fast 3G, 4G, offline) over CDP
  `Emulation`/`Network`, per tab and applied again when a released tab's page is made anew. A
  device's size becomes the tab's viewport, which `size()` lays out at. The pane's chip
  (`emulation-chip.tsx`) shows it with Reset (`browser:reset-emulation`). Only a tab emulating a
  location gets the geolocation permission (`policy.ts`), and turning it off leaves the override
  at "position unavailable", so the computer's own position never reaches a page.
- `browser_route` (`routes.ts`, tests): rules of a session (fixed response, delay or abort, by URL
  pattern and method, at most 50), answered through CDP `Fetch`, which a tab enables only while its
  session has rules and the agent used the tab. A document of a site that needs the user's allow
  is never mocked. Mocked requests carry `mocked` in `browser_network_requests`.
- `browser_hover`, `browser_drag` (HTML drag and drop through `Input.setInterceptDrags`, or the
  mouse held down for pointer-based ones), `browser_click_at` (inside the viewport, with a reason
  the thread's tool row shows).
- Downloads and PDF (`downloads.ts`): a download of the agent's tab during its turn goes to
  `<session folder>/.kite/downloads/` (a `.gitignore` of `*` keeps it out of git), above 50 MB only
  after the pane's Allow (`download-bar.tsx`, `browser:answer-download`); the user's own keep the
  save dialog. `browser_downloads` lists them; `browser_pdf` prints with `webContents.printToPDF`
  (Electron's debugger has no `Page.printToPDF`). The host sends main the session's folder with
  each call (`host:browser-call` `folder`); another computer's calls get neither tool.
- `browser_trace` (`trace.ts`): CDP `Tracing` for a few seconds, read back as a stream, summed up
  as long tasks, the longest scripts, style, layout and paint time, LCP and FCP (the page's own
  reports when the trace has no navigation). No Lighthouse.
- Cross-origin iframes (`cdp.ts`): from a tab's first snapshot, `Target.setAutoAttach` with
  flatten; a frame target's nodes join the outline under their iframe with ids in a slot of their
  own (`SLOT`), commands on them go to their target, and clicks go to the frame's own target at its
  CSS pixels, since the page's input does not reach into it here.
- Profiles and saved sign-ins (`views.ts`, `saved-states.ts` with tests, `state-tools.ts`): Settings
  › 浏览器 › 每个会话的浏览器数据 (`browserProfiles.mode`): shared, each worktree
  (`persist:kite-wt-<hash>`) or each session (in memory). A session takes its partition with its
  first page. `browser_storage_state` and the pane's browser data popover (`browser-data.tsx`)
  save the shown site's cookies and local storage under a name and restore them into another
  session's partition; `state/browser-states.json` keeps them sealed with the system encryption
  (as `market-keys.json`), never without it, and Settings lists them with Delete.
- Picked elements (`annotate-extras.ts`, `source-location.ts`) carry their key computed styles
  and, from a dev build, their source; see Picking page elements.
- `.claude/launch.json` (`src/shared/launch-configs.ts`, host `sessions.launchConfigs`): the
  session folder's configurations as presets in the browser pane (`launch-presets.tsx`) and the
  phone's 开发服务器 when opened from a session; Start runs the command with `sessions.runCommand`
  and the pane opens the page, again on a failed load for a few tries.

### Ports of other computers (端口转发)

A computer added over SSH (or any other host) runs dev servers on its own loopback, which this
computer's browser cannot reach. As T3 Code's and Conductor's port forwarding do, a port of the
host is forwarded to this computer and opens in the session's browser.

- No new SSH process: a forward is the remote host link's existing `ClientForwards` listener on
  this computer's 127.0.0.1, at the host's own port number when free, whose connections go as
  byte streams over the encrypted channel the host's session already runs on (the one an agent's
  navigation to the host's localhost uses). The host's remote host grants the port
  (`ports.forward`, `ports.unforward`, scope a session's id or none) and lists its user's listening
  ports above 1024 with each program's name and folder (`ports.list`, from
  `src/remote-host/listening-ports.ts`: /proc on Linux, lsof on macOS, netstat on Windows),
  Kite's own left out.
  Only main asks these (`hosts:ports`, `hosts:forward-port`, `hosts:stop-forward`, checked in
  `src/main/port-forwards.ts`); a window cannot send them to a host.
- Main keeps the forwards (`PortForwards`, `ForwardBook`, `hosts:forwards` event): one listener a
  port of a host; a session's forward goes with the session, every forward with the host's session.
- Where: the browser pane of a session on another host has Ports (forwarded ports, and those
  listening there, read when it opens and on Refresh); its address field and a remote terminal's
  link open the host's `localhost` through a forward; Settings › 远程与电脑 › the host has Ports.
  Its switch forwards on their own the dev servers a session's terminals print on that host,
  watching the terminals only while some host has it on (`stores/forwards.ts`).

### Whose browser a remote session uses (远程会话用哪台电脑的浏览器)

Upstream runs a session's browser calls on the desktop app that sent its latest turn. Watching a
session of one computer from another then made its agent drive the viewer's browser, with the
viewer's sign-ins, and lose the tabs it had opened on its own computer. In Kite a desktop host's
agent always uses that host's own browser, whoever sent the turn and from where; only the daemon,
which has no browser, still uses the sending app's.

- Host: main's `host:init` says `hasMainBrowser` (upstream's flag, which upstream uses only to
  fall back to main once the sending app has gone), and `browserTarget`
  (`src/agent-host/device-browser.ts`, tests) then answers main for every call, upstream's hidden
  host window serving it while no window is open; paired apps' `browser.reportTabs` for its
  sessions are ignored. The agent's guide (Kettu's browser, Availability) says so. `HostInfo.ownBrowser` tells viewers (true from the desktop app, false from the daemon,
  absent from older hosts, whose calls still come to the viewer).
- Viewer: `features/browser/browser-place.ts` reads it. The browser pane of such a session shows
  "浏览器在 {host} 上" and the tabs open there (`browser-elsewhere.tsx`), never a local page, while
  the host has not said yet too; a link in its thread opens in the default browser rather than the
  session's; the sign-in and new-site cards name the host, and offer no sign-ins from this
  computer's browsers.

### Moving a session to another computer (搬到另一台电脑)

As Codex moves a chat with its Git state to a remote host, a session's menu offers 搬到另一台电脑…:
an idle session in a Git project moves to any other computer this one connects to (a paired Kite
or a machine added over SSH), or from one back to this computer, and goes on there with the same
kind of agent.

- Main runs it (`src/main/session-move.ts`, `SessionMover`), never a window: this computer's agent
  host through main's own messages (`host:main-call`, `PortHub.callFromMain` with `MAIN_PORT`),
  another host as this computer's desktop device of it over its existing encrypted channel. The
  hosts refuse `moves.*` to window ports and to devices that are no desktop app (a phone), and
  `isOtherHostMethod` keeps them off the windows' relay. IPC: `sessions:move-preview`,
  `sessions:move-start`, `sessions:moves`, event `sessions:move-progress`.
- Steps: check both sides (`moves.inspect`, `moves.check`: the target's agent of the session's
  harness installed, on and signed in; its project whose remote is the same repository, matched by
  `remoteKey`, else a clone into `~/.huli/projects/<repo>` with its own Git sign-in, only of an
  address Clone from Git takes (`cloneUrlProblem`: HTTPS, SSH or `user@host:path`, checked by
  `isClonable`, the `moves.prepare` guard and `cloneRepo`) and with its git flags from
  `src/agent-host/git/clone.ts`), prepare the project (`moves.prepare`, which sends back the
  target's branch tips), pack on the source (`moves.pack`), carry the pack in 8 MiB parts
  (`moves.part` → `moves.receive`, SHA-256 checked), apply on the target (`moves.apply`), then mark
  the source (`moves.finish`) and commit (`moves.commit`). A failure at any step has the target
  undo all it did (`moves.undo`) and the source drop its pack (`moves.abort`); the session stays
  where it was, working.
- Git (`src/agent-host/session-move/git.ts`): the uncommitted changes become two commits made aside
  through copies of the index (staged, then the whole working tree with `git add -A`, so ignored
  files stay behind), bundled with the branch's commits the target lacks under temporary
  `refs/kite-move/<id>/*` refs removed right after; nothing is pushed and the source's index, files
  and branches are untouched. The target unbundles (no refs), makes the branch (`-2`... when taken)
  in a new worktree under the project's worktree root, or checks it out in a clone made for a
  session that had none, restores the working tree and index with `read-tree`, and sets the
  upstream when its remote has the branch. Remote URLs lose any user name and password first.
- Conversation (`service.ts`, `transcript.ts`): Claude Code's transcript and its `<id>/` files go to
  `projects/<the target folder as Claude Code names it>/`, Codex's rollout to its day folder, every
  `cwd` and path inside the source's folder rewritten to the target's across Windows and POSIX
  (`mapPath`); an id the target already has gets a new one. Other agents, or a session whose
  transcript is missing, get Kite's copy of the thread carried as a takeover's (`adoptMoved`).
- Undo: the target journals each step in `<data>/moves/<id>/journal.json` and takes them back in
  reverse (session, files, folders it made only while empty, worktree, branch only at the oid it
  set, project, clone only inside the clone folder); a journal a crash left is undone at the next
  move. Afterwards the local session shows 已搬到 <computer> in place of its composer
  (`movedTo` in its record), with Open, Clean up local worktree… and 在这台继续
  (`sessions.clearMoved`). The phone does not offer moves.
- Within one computer (a session dragged onto another project of its own computer): main runs the
  same steps on the one host, the source's and the target's sides under ids of their own, with the
  project named (`project` in `moves.check`, `sessions:move-preview` and `sessions:move-start`).
  A project of the same repository takes the branch and changes into a new worktree, as another
  computer does. Another repository, or a session without Git, takes the conversation alone
  (`conversationOnly`: no bundle, `git: null`), into the project's own folder: Claude Code's
  transcript under that folder's project folder, Codex's rollout, each under a new id as the
  session here holds the old one, else Kite's copy; the code stays where it was. A session that
  works in a worktree is refused there (`worktree`), as the work in it would stay behind, and
  so is a move into its own project (`sameProject`). The session left gets `movedTo` with
  `sameComputer` and is archived (its sub-sessions stay listed); it says where it went, opens the
  new one, and 在原项目继续 unarchives it and clears the mark.
- Tests: `src/agent-host/session-move/*.test.ts` (Git transfer with temp repositories, transcript
  rewriting, validation, Claude Code and Codex placement, crash undo) and
  `src/main/session-move.test.ts` (two whole agent hosts on temp folders, with rollbacks).

### Clone or create a project (从 Git 克隆、新建空项目)

The sidebar's Add project button is a menu: 打开文件夹… (as before), 从 Git 克隆… and 新建空项目…;
New session's project menu offers the same two for this computer, and the phone's Settings › 项目
› 添加项目 all three. The agent host does the work (`src/agent-host/project-create.ts`, shared
checks in `src/shared/project-create.ts`):

- `projects.places`: the folders a new project may go in: the one last chosen
  (`newProjectParent` in `state/projects.json`), the home folder and the folders the latest 40
  projects are in, each resolved and there now, at most 12. A paired device (the phone, a browser,
  another desktop) may name only one of these; this computer's window names any folder its system
  dialog picks (`dialog:choose-new-project-parent`).
- The target is `<parent>/<name>`: the parent resolved with `realpath`, the name one folder that
  no platform refuses (no separator, `..`, reserved device name or trailing dot), and an existing
  target refused unless it is an empty folder that is no link or junction. A failed or cancelled
  run removes what it made, or empties the folder it found empty.
- `projects.clone` accepts only `https://`, `ssh://` and `user@host:path` (no `file://`, `::`
  helpers such as `ext::` and `fd::`, local paths, leading `-`, passwords in the address), checked
  in the request's validator and again in the service. git clones with `--progress`,
  `--no-recurse-submodules`, `--` before the address, `protocol.ext.allow=never`,
  `core.hooksPath` set to a folder that is never made (no hook runs during the clone) and
  `GIT_ALLOW_PROTOCOL=https:ssh`, in the agents' environment, so Advanced › Proxy applies as to
  the rest of Kite's git. Sign-in is the computer's own credential helper; Git Credential Manager
  may show its window only for a request from this computer's window, never a device's. git's message reaches the user without
  any URL sign-in (`withoutUrlCredentials`); the log notes only the exit code. Progress goes to
  the asking port as `projects.cloneProgress` (at most four a second, read from git's
  `--progress` lines as they come), `projects.cancelClone` ends git's process tree, a clone ends
  after 30 minutes, and four may run at once.
- `projects.create` makes the folder, runs `git init` and writes a `README.md` and a
  `.gitignore` from one of five presets if asked.

### Recap, one-tap compact and image markup (离开期间摘要、一键压缩、图片标注)

Three small things Claude Code, Cursor and Moshi have, on the desktop and the phone alike.

- Recap: a session that comes back into view after half an hour away, with something new in it,
  greets the user with one quiet bar ("你离开期间：改了 4 个文件（+120 −30），跑了 12 条命令，2 次
  需要你批准，最后回复：……") and 跳到离开处, which brings the first new item to the top.
  `src/shared/recap.ts` works it out from the entries after the one the device last saw, with no
  model: distinct files of completed edits and their lines (a Myers count, bounded, or a digest's
  own counts on the phone), commands that ran, requests that asked the user, errors and the latest
  reply's first line; counts that start on a page not loaded read "16+". Time in view counts as
  seen (`recapStep`): a visit steps through view, leave and done, each writing the mark, and only
  a view after a leave can show a recap, so a long look never comes back as one. In view means, on
  the desktop, a pane shows the session and the window is not hidden (blur alone is not leaving:
  the user can watch it beside another app); on the phone, the session screen is in front and the
  app is not in the background (Control Center does not count), a return waiting for the read
  of what happened meanwhile (`ThreadView.reads`). Closing the bar, its jump and a message sent
  are done with it. Each device keeps its marks (300 at most): the desktop in localStorage
  (`session-seen`, `features/session/recap/`); the phone in `<documents>/huli/seen/<computer>.json`
  (`mobile/src/seen.ts`, through `seenBook`). A host that keeps marks too has one per session,
  the latest any device reported (`SessionRecord.seen`, `SessionSummary.seen`, null before any,
  absent from older hosts): each device sends it every mark it writes, when later than the host's,
  through `sessions.setSeen` (a time, clamped to the host's clock, and the entry or null), at most
  one per session every 5 s (`seenReporter`, whose timer runs only while a mark waits, sent at
  once as the window closes or the app goes to the background); the mark arrives with the
  session's summary, and coming into view a device starts from the later of its own and the
  host's (`laterMark`), so the phone does not recap what the desktop showed. An older host keeps
  each device on its own marks. Neither covers the conversation: the desktop's bar
  sits above the message scroller, which gives it its room; the phone's is a solid surface under
  the header, the chips, a banner and the plan's pill (`RecapBar`, drawn by the session screen
  from the conversation's `recapSlot`), and the conversation adds its height to its top room while
  the header's scroll edge reaches under it. Nothing runs between.
- Compact: the context card on the desktop (`composer/usage.tsx`) and the context sheet on the
  phone offer 压缩上下文 for an agent that lists `/compact` (Claude Code, Codex, OpenCode, Pi, agy)
  or `/compress` (Gemini CLI, Qwen Code), only while the session is free (`ready`, nothing
  queued). It goes as an ordinary message through `sessions.queue`, so no host call is new and the
  thread's compaction divider shows it running.
- Markup: an image tile in the desktop's composer has a pen button (or E on a focused tile) that
  opens `features/session/markup/`, a lazy chunk: pen (perfect-freehand), arrow, box, label, crop,
  four colors (`--markup-*`, alike in every theme), undo (Ctrl/Cmd+Z, tool keys P A R T C). Done
  draws the picture and its marks on an OffscreenCanvas cut to the crop and replaces the tile's
  record with the PNG under the same name. On the phone a photo tile's sheet has 标注
  (`components/MarkupEditor.tsx`, lazy): the same tools in SVG over a copy no larger than
  `IMAGE_SIDE`; Done takes react-native-svg's own `toDataURL` snapshot (the view's size at the
  screen's scale) and crops it with expo-image-manipulator, and a crop alone cuts the photo
  itself. `src/shared/markup.ts` holds the marks both draw.
- The simulator's `85-recap-compact-markup` flow walks the phone's part and `86-recap-return` the
  recap's returns (the bar, its jump, a short absence in the background that shows nothing, a long
  one that counts only the new work, closing it); a developer build's `-huliRecapAwayMs` launch
  argument shortens the half hour for them.

### Dev servers on the phone (开发服务器预览)

The phone previews the computer's dev servers, which usually listen on the computer's loopback
alone, in a web view of the app, as Moshi's and Replit's phone previews do.

- List: 开发服务器, from a session's ⋯ menu (that session's first) and the computer's page
  (Settings › 线路), is `ports.list` read when it opens and on a pull, never on a timer
  (`mobile/src/devServers.ts`). Each port is named by the worktree session whose folder or
  `KITE_PORT` block it is in, or by its project.
- Proxy (`src/remote-host/previews.ts`, contract in `src/shared/dev-preview.ts`): `preview.open`
  `{ port }` lists the ports again and takes only one a program of the computer's user listens on
  above 1024, on the loopback or every interface; the preview then connects to 127.0.0.1 or ::1
  alone. It opens a listener of its own on the address the phone's direct connection came in on
  (one per device and port, the same port again while free, so the dev server keeps its origin and
  what its pages stored) and answers `{ port, path, idleMs }`. Its own listener, not a path under
  the direct port, gives the dev server an origin apart from the web client's, so its absolute
  paths and HMR socket work as on localhost.
- Who gets through: `path` is `/__kite_preview/<ticket>`, a one-time ticket good for 2 minutes
  that the entry trades for the preview's cookie (`kite_preview_<port>`, 32 random bytes,
  HttpOnly, SameSite=Lax) and a redirect to the preview's own path. Every request then needs that
  cookie, a Host as a browser sends one, and to come from the preview's own pages (Origin, and
  `Sec-Fetch-Site` same-origin or none), since another preview's page shares the site and so the
  cookies. Only origin-form requests pass: an absolute URL, `*` or `CONNECT` is refused, so it is
  never a forward proxy.
- Headers: Host becomes `localhost:<port>`, the preview's Origin and Referer localhost's, which
  Vite's and Next.js's host and origin checks accept; the preview's cookies, hop-by-hop headers
  and `X-Forwarded-*` stay behind. A redirect to the dev server's own address becomes a path; a
  Set-Cookie loses its Domain and Secure, and one naming a preview's cookie is dropped.
- Streams both ways, a WebSocket upgrade (HMR) becomes a byte tunnel; 64 MiB a request body, 1 GiB
  a response, 48 connections a preview, 8 previews a device, 32 in all.
- Ends: unused for 30 minutes (a request or WebSocket bytes are use), 8 hours in any case, the
  phone leaving the preview (`preview.close`), the device removed, direct connections off, or the
  remote host stopping. Nothing listens until a phone opens one.
- The relay carries no preview: the phone's web view needs an address of the computer to load a
  page from, and tunnelling it over the encrypted channel would need a local HTTP listener on the
  phone (a native module) for the web view, so the phone says 需要直连（同一 Wi-Fi 或 Tailscale）才能
  预览 and the host answers `needs_direct`. A computer behind a port-based firewall needs the
  preview's port open too; Windows' and macOS' per-app rules already allow it.
- iOS: `NSAllowsLocalNetworking` lets the web view load the computer's address over http. The
  simulator flow `90-dev-preview` checks a page, a fetch and a WebSocket through it against
  `tools/huli/ios/sim/dev-server.mjs`, which `run.sh` starts for it.

### Doubao (豆包)

ByteDance's Doubao CLI (`@bytedance/doubao-cli`, checked on 2.37.2) as the agent 豆包 / Doubao,
free with a Doubao account; Windows x64, macOS arm64 and Linux x64 only. Kite runs the user's own
install: npm installs a launcher whose install script downloads the native program into
`%LOCALAPPDATA%\doubao_cli\app\current` (Application Support, or `XDG_DATA_HOME`/`~/.local/share`),
and Kite runs that program itself, never cmd.exe or the PowerShell shim. The install plan is
`npm install -g --allow-scripts=@bytedance/doubao-cli @bytedance/doubao-cli` (`allowScripts` in
`binary-install.ts`), since npm 11 blocks the install script.

- One process per turn: `doubao -C <folder> [--resume <id>] -p - --output-format stream-json
--model <id> --effort <level> --permission-mode <mode>`, the prompt on stdin. Stop ends the
  process tree; the next turn resumes the conversation. The stream has text deltas, whole
  messages (again when completed or replaced), tool calls and results, and a result with the
  confirmations the CLI refused; no thoughts and no token counts.
- `-p` cannot answer the CLI's confirmations: it rejects each one itself. The mode menu offers the
  CLI's own modes and says so: 沙箱 (`ask_always`, the default: a sandbox that writes only in the
  folder), 拒绝风险操作 (`ask_risky`: no sandbox, risky actions refused) and 完全访问
  (`always_allow`). A refused call shows as denied, and the turn ends with a notice that lists
  what was refused. The agent's page takes one as the mode new sessions start in; a session
  another agent starts never takes full access from it (`startedStartMode`), since Kite does not
  rank Doubao's modes.
- Every `doubao` process uses one shared service per account, the child of whichever process
  started it; ending that process's tree (Stop, or the host reaping an exited process) ends every
  other run. So `doubao/gate.ts` runs one turn or sign-in at a time per account, and a read
  (listing, export, models, status) alone or beside a turn already at work. A waiting turn shows
  「豆包同一时间只能运行一个会话，前面还有 N 个」 until it starts.
- Doubao names a conversation only once its first turn runs: a session Kite creates gets an id of
  its own (`doubao-…`), mapped to the conversation in `harnesses/.extensions/doubao/
conversations.json`, so it resumes after a restart and lists as imported.
- Sign-in: `doubao login --qr=png` in the host; each `QR_IMAGE=<path>` picture goes to the asking
  client as `agents.signInImage` (Settings' agent page, a session's sign-in, the phone's agent
  page) until the CLI exits. `auth status` reads the sign-in, `logout` signs out. The phone,
  which usually runs the Doubao app that must scan it, offers to save or send the picture
  (`mobile/src/system/shareImage.ts`, the share sheet's Save Image needing
  `NSPhotoLibraryAddUsageDescription`) and says to scan it from another device or sign in on the
  computer; Doubao documents no link that opens a sign-in in its app, so none is offered.
- Import: `--list --all --json` lists every unarchived conversation, from every folder and device;
  one with no folder (the app's, another device's) comes under the home folder. The sidebar's
  Import sessions reads `--list --limit 100 --json` pages on with `--cursor` until one is the
  folder's, at most five a time (an empty `next_cursor` ends them). Its history comes
  from `--export` (each turn's question and answer, as text), and it continues with `--resume`.
- The models and levels come from `model list --json`, kept 10 minutes.

Huli's own files: `src/agent-host/doubao/` (+ tests and scrubbed `fixtures/` of real 2.37.2
output), `src/agent-host/agents/doubao.ts`, `src/agent-host/testing/fake-doubao.ts`, and the marks
`components/agents/marks/doubao.tsx` (a neutral bean, not ByteDance's logo). Hooks: `catalog.ts`,
`drivers.ts`, `installed-cli.ts` (`resolve` gets the agent's environment), `binary-install.ts`,
`agent-details.ts`, `connection.ts` and `agents.ts` (`SignInClient.showImage`), `host.ts` and
`src/shared/agent-host.ts` (`agents.signInImage`), `src/shared/agents.ts` (the harness,
`always_allow` as full access), `stores/agents.ts`, `app/bootstrap.ts`,
`features/session/sign-in.tsx`, `features/settings/agent-parts.tsx` and `agents-section.tsx`,
`locales/*/host.json` (`doubao`) and `session.json` (`signIn.scan*`); on the phone
`mobile/src/app/settings/agent.tsx`, `agentName.ts`, `manage/agents.ts` and `ui/agent-marks.tsx`.

Generated before a build (not hand edits, never committed):

- `node tools/huli/rebrand.mjs` swaps the display name Kettu to Kite, and to 纸鸢 in Chinese copy
  (`ZH_NAME`), dropping the spaces that set a Latin word off from Chinese, and puts Kite's artwork
  in place. Idempotent; the build workflow runs it, and so must a local build (see Build).
  `pnpm dev` needs none (see Kite in development). What it swaps in text, and how, is in
  `brand-text.mjs`; the script reads and writes the files.
  - Every locale but `star.json` (the prompts to star Kettu's repository) has its values
    rewritten: the word Kettu, except in `KettuAI/Kettu` and in the phrases `KEEP` lists (the
    attribution and Star Kettu); first, where the copy names Kettu's service after the app (its
    account, relay, cloud and published pages), Kite Cloud in both languages (`SERVICE`), so 纸鸢
    and Kite name only the app; Kettu's service copy (`COPY`), `kettu.sh`, the home folder
    `.kettu/` and the phone app's platforms (Android too); and pairing-link placeholders
    (`LINKS`), which are swapped even though they are URLs.
  - `ZH_APP_NAME` lists the Chinese strings whose `{{name}}` is the app's own (the macOS app menu,
    the quit dialog, the tray's menu), which main fills with `app.name`, Kite: in Chinese they say
    纸鸢. `ADD` adds the keys rebranded code reads: About's title, 纸鸢 Kite in Chinese.
  - `CODE` lists the exact display strings swapped in code: window titles, About, the update cards,
    the account menu's version line, the built-in theme's name, the Marketplace's own server, the
    first run's pictures, the Linux login item and the sign-in pages. When upstream changes one of
    those spellings the script warns `no longer holds …`; add the new spelling there.
  - It never touches tests: they read the constants the code uses (below).
  - `ARTWORK`: it copies `tools/huli/brand/assets/desktop/`, a mirror of the repository, over
    Kettu's icons (`build/icon.png`, `build/icon.ico`, `build/icon.icon`, emptied first), the
    tray's images (`resources/tray`), the renderer's icon, mark and glyphs
    (`src/renderer/src/assets/kettu-*.svg`) and the first run's pictures
    (`assets/onboarding/fox-*.webp`, now paper kites). The tree keeps Kettu's, so Kettu's own icon
    changes merge cleanly; it warns about a tray image or brand file upstream adds that Kite lacks.
  - Last it runs `update-path.mjs` (below), unless given `--no-update-path`, as
    `deploy-cloud.ps1` does: the hosted web client is public, so the path stays out of it.
- `node tools/huli/update-path.mjs` fills in the update channel's path (see Update channel). The
  rebrand runs it; the phone builds run it alone, before bundling.

### Computer use: administrator apps, text recognition, the foreground (电脑操作增强)

Cua Driver (pinned in `tools/install/cua-driver.mjs`) keeps to the background and refuses windows
of programs run as administrator, which Windows' UIPI keeps a normal process from driving. Kite adds
`native/computer-helper` (see its README): on Windows C# built with the .NET Framework compiler
Windows ships, on macOS Swift; `tools/install/cua-driver.mjs` builds it beside the driver. The
agent host starts it on a session's first call that needs it and ends it with the hold
(`src/agent-host/computer/helper.ts`); nothing runs at startup or while idle.

- **Elevated apps up front.** On Windows `computer_list_apps` asks the helper for each process's
  integrity level (`PROCESS_QUERY_LIMITED_INFORMATION`, `TokenIntegrityLevel`, `TokenElevation`)
  and marks those above Kite's own as run as administrator ("管理员权限运行，普通权限无法操作");
  an action in one is refused before the driver is called, with code `elevated`. A read still
  goes through, with a note.
- **Blank screenshots.** A screenshot that is one solid color (or transparent), or missing when it
  was asked for, gives way to a placeholder (a crossed-out picture, no words) and a note, so the
  agent does not act on an empty frame (`screenshot.ts`).
- **Text recognition.** `computer_get_window_state` reads the screenshot's text with the system's
  OCR (Windows.Media.Ocr, Apple Vision) when the agent passes `ocr: true`, or by itself when the
  tree holds no more than the window's frame (5 elements or fewer, no `query` or `since`). Lines
  come back with boxes in screenshot pixels, which `computer_click` takes as x and y. On Windows two
  engines read when installed, the user's first language's and one of the other script family,
  merged line by line. No model is downloaded; cua-perception and OmniParser's detector are AGPL,
  and OmniParser's MIT icon weights were not worth a download yet.
- **The foreground once.** An action the driver refuses as `background_unavailable` (or
  `effect: refused` with a foreground escalation) is sent once more with `delivery_mode:
foreground` while Settings › Computer use › 允许必要时切到前台操作 is on (the default); the thread
  notes it once a turn per app, and the floating label notes each time. Off, the agent hears it was
  not tried. An agent may ask for the foreground on any action, which the same switch allows. An
  action the driver delivered in the foreground by itself (Windows menus) is noted the same way.
- **Administrator use** (操作以管理员身份运行的程序, Windows, `computerUse.elevated`, `access:
'read'` so agents never change it, a computer setting a paired device cannot change): 关闭
  (`off`, the default, and what any older file reads as; the old `allowElevated` switch is
  dropped) or 始终允许（高风险） (`always`). Turning it on opens a short dialog: an agent outside a
  sandbox runs as the user and could imitate the prompt or the helper's windows; once on, any
  session may ask, and the approved program's Open and Save dialogs can change any file as
  administrator; what the design cannot fix (another program can raise an identical prompt for its
  own command, or slip code into the helper while the prompt is open); and that it is the user's
  call, with turning it off leaving the helper installed for Remove. Nothing changes until they
  confirm. `always` counts as on only while the install in Program Files is current
  (`ElevatedInstall.ready` in `elevated-install.ts`, kept while the installed files' sizes and
  times stay the same, so the 33 MB driver is not hashed on every call), so a value written into
  the settings file does nothing without an install only the user's prompt makes. Off, computer use
  is exactly as without the helper: the same refusal and list notes and the guide unchanged; turned
  off, a running helper ends. Settings asks the helper how the install stands whatever the setting
  (it reads the system's Program Files folder, not an environment variable), so Remove stays
  reachable. A
  choice limited to sandboxed sessions was tried and dropped: a container's agent gets none of
  Kite's MCP tools, so it had no session to serve. Settings › 功能管理 lists it under computer use
  with a link to its row.
  - The helper is installed only when the user presses Install while the setting is on (the host
    refuses it otherwise), never by an update. The warm helper stages itself and the driver in a
    temporary folder, holds the folder (no delete sharing) and the files (read-only, read sharing
    alone) open and hashes the held handles; that only keeps them from changing in passing, as a
    program of the user's can close another's handles. What holds is the record: the prompt starts
    Windows' `cmd.exe`, which makes `%ProgramFiles%\Kite Computer Helper`, writes `install.txt`
    itself (one ASCII line: the protocol, both files' SHA-256 and Kite's program as UTF-8 hex, all
    fixed in the command line the owner approves) and then runs Windows' `robocopy.exe` to copy the
    two files. The record is in a folder only administrators write, and the installed files are
    checked against it at every look and start, whatever robocopy's exit code was: a copy that is
    not the staged one, or one that failed on a file, reads `tampered` for as long as it is there.
    Remove runs `cmd.exe` `rd`, whatever the setting and whatever .NET variables are set, as no
    .NET program runs for it. So no program from the user-writable app folder runs as
    administrator, and a newer Kite of the same protocol (`Layout.Protocol`) keeps using the
    installed copy; only a new protocol asks for a new install. Every start also checks that only
    administrators, SYSTEM and TrustedInstaller own or may change the folder, its parent and the
    files.
  - Every prompt goes through `ShellExecuteEx` with `SEE_MASK_CLASSKEY` on
    `HKLM\SOFTWARE\Classes\exefile` (`Shell.cs`), so the user's `HKCU\Software\Classes` cannot put
    a command of its own behind the prompt; a test build asks the same way with the open verb. The
    install's prompt is cmd.exe too ("Windows Command Processor"), whose details show robocopy.exe
    and `…\Kite Computer Helper\install.txt`, as the install note in Settings tells. To
    check this on a test machine (never on the owner's own), remember the guard below refuses first
    while `HKCU\Software\Classes\exefile\shell` exists, so a plain run tests only the guard:
    either create the harmless override after the guard passed and before the prompt is asked, or
    call `Shell.Start` directly from a scratch program compiled with the helper's sources, using
    csc's `/main` option to pick its entry point, with a harmless override in place, and see that
    the prompt still runs the program asked for. Also try the route the guard does not look at: a
    user `.exe` mapped to a ProgID of its own (`HKCU\Software\Classes\.exe` set to `KiteVmTest`,
    with `HKCU\Software\Classes\KiteVmTest\shell\runas\command` running something harmless);
    pressing Install should still show the "Windows Command Processor" prompt with Kite's line under
    Show more details, and run it.
  - Before install and every start the warm helper refuses while a variable that makes .NET load
    code (`COR_*`, `COMPlus_*`, `CORECLR_*`, `APPDOMAIN_MANAGER_ASM`/`_TYPE`, `DOTNET_*` but the
    SDK's own) is set in its own environment, in `HKCU\Environment`, in `HKCU\Volatile Environment`
    or any of its per-session subkeys, or in the machine's; while
    `HKCU\Software\Microsoft\.NETFramework` holds a knob that loads code (`AltJit`, `JitName`,
    `InstallRoot`, ...); while `HKCU\Software\Classes\exefile\shell` exists; or while the user
    set their own `SystemRoot` or `windir` (`Guard.cs`). The prompt then starts Windows' `cmd.exe`
    (`/d`, no AutoRun), which is no .NET program; it clears the fixed code-loading names it can name
    and sets `SystemRoot` and `windir` from `GetSystemWindowsDirectory`, `PATH` to System32 and
    `TEMP` to the install folder's, then starts the broker, whose `Main` checks its own environment
    and the user's registry again and refuses to go on with any such name or another Windows folder.
    What is written into the registry, or under a name cmd.exe cannot clear, while the prompt is
    open still reaches the runtime before `Main`. `connect` checks the pipe's server is that
    launcher's child, started after it, running the installed helper as administrator.
  - An action or read of an elevated app shows a card naming it, which says the program's Open and
    Save dialogs can change any file as administrator (only this computer's window can answer).
    Programs that start other programs or run what is typed into them (consoles and terminals,
    Task Manager, Explorer, process tools, script hosts and interpreters, msiexec, mmc, regedit,
    editors with a terminal or macros: `startsPrograms` in `policy.ts`, `Launchers` in
    `Broker.cs`) are refused here and in the broker, by the image's own file name.
  - The broker trusts nothing it was started with: it matches the program's image exactly as
    Windows names it (no trailing dot or short name) and its start time, requires it to run as
    administrator and to have no programs of its own running, then shows its own window naming
    the program, its window and the process that asks, with its command line and parent; it says
    that process claims to be Kite. Its pipe's DACL names Kite's user by SID with a medium
    no-read-up/no-write-up label. Its client must be the installed helper's `connect` mode, a
    child of the agent host whose image is the recorded Kite program, as that user, with the
    session's token (only the SHA-256 is on the command line); any process can run Kite's program,
    so this binds the broker to Kite only loosely and its own checks are what holds.
  - While it runs, the program sits in a job whose process limit (set before it joins) lets it
    start nothing directly; the limit is lifted when the broker ends. The driver runs from the
    install folder in a kill-on-close job that lets it start nothing, with Windows' folders from
    the system, its home and temporary folders under the install folder (administrators and SYSTEM
    only) and a PATH of System32 alone.
  - It relays only the read and input tools, with only Kite's arguments, each of its type, choice
    and range, an element token or a point but not both, keys from a fixed set, `initialize` and
    `_meta` held to what Kite's client sends, `delivery_mode: "background"` on every action, one
    tool call at a time (released only by that call's own answer), scoped to the program's windows,
    re-serialized; a request whose id is no whole number within ±2^53 or short string of
    printable ASCII, or that uses an id again, ends the session. (The JSON reader turns a lone
    surrogate into U+FFFD, and what goes to the driver is written as strict UTF-8, which would
    refuse one.) It confirms every step in its
    own window but plainly harmless ones (`Risk.cs`): a click only on an element of a focusing or
    selecting role from the snapshot that gave its token, with one left click and a label that
    commits nothing; typing only into the edit field the last step clicked (no element token, or
    that field's), with no line break or tab. Typed text with any other control character
    (U+0000-U+001F, U+007F-U+009F), which a field takes as a command such as paste, is refused.
    Every question shows the whole window with a red box
    at the step (both ends of a drag), typed text in full with control, direction and invisible
    characters made visible, and what went through unasked since the last question; in a window
    that shows files (one holding the shell's folder view or folder tree, as Open, Save and Browse
    for Folder dialogs do, or a popup menu of a program that has such a window) it says a step there
    can change any file as administrator, and drags there are refused. Paste is refused on the
    routes the broker can tell, not every route: its shortcuts, a menu item or a click on an element
    named Paste in English, Chinese, Japanese, Korean, German, French, Spanish, Italian, Portuguese,
    Russian, Dutch, Polish, Turkish or Swedish, and, while a context menu or the menu bar is open
    (after a right-click, a click on a menu item, the menu key with or without Shift, Shift+F10,
    Alt, F10 or Alt with a letter), a letter, Enter, typed text or a click by a point, so its items
    are clicked by their element and their names are checked; besides the steps it tracked, it asks
    the program's thread whether it is in a menu (`GetGUIThreadInfo`). The clipboard itself is
    never shown.
    Clicks it cannot place and text longer than
    1,000 characters are refused too. Its Allow button works only after the window has been in
    front for a second with no other program's window over it, the second starting again after a
    window covered it. No answer in two minutes is a no. The broker ends with the hold (turn end,
    idle, Stop), after three refused steps, when the driver delivered in the foreground, after
    thirty minutes, or when the program or the agent host exits. No UIAccess.
  - Not fixed, as it needs a broker that is no .NET program, a secure desktop or a per-machine
    install: `.NETFramework` knobs and unlisted `COMPlus_` names written while the prompt is open
    reach the runtime before the broker's `Main` sees them; any program of the user's can raise the
    same Microsoft-signed cmd.exe prompt for its own commands; a process with a
    borrowed UIAccess token can still click the broker's windows; the install copies what the
    per-user app folder holds at that moment; the broker's binding to Kite is a speed bump; the
    approved program's own dialogs can change files as administrator; and services the program asks
    (WMI, Task Scheduler, installers) can still start programs outside its job.

A test copy (`KITE_TEST_WINDOW=background`) keeps computer use's floating label and light off every
display and registers no stop shortcut. To try computer use there, start a window of your own and
drive it through the fake agent's `fake:/computer <tool> <json> ; ...` turns (see
`tools/fake-agent/computer.ts`). `src/agent-host/computer/elevated.test.ts` builds a test helper
(`build.mjs --test`: installs into a folder of its own, starts with no prompt, answers its own
windows and may read a private registry hive file in place of the user's) and runs the install, the
environment checks, the broker and its checks end to end without elevation or touching the real
registry.

### Protocol converter shipped with the app (协议转换组件随应用安装)

Kettu downloads its protocol converter (`native/bridge`, Go: `kettu-protocol-bridge`, which turns
an agent's API protocol into the one its model provider speaks, such as Gemini's) from its own
servers through the signed native plugin manifest. Kite publishes no such manifest and its fetcher
refuses everything, so every desktop build ships the bridge it compiled, as it ships the island's
helper, and installs that copy:

- **Build.** `huli-build.yml`'s desktop and macOS jobs set up the Go `native/bridge/go.mod` names
  and run `tools/huli/build-bridge.mjs` for the target (Windows x64, Linux x64, macOS arm64) before
  `pnpm build`. It calls Kettu's `native/bridge/build.mjs` (static, `-trimpath`, stamped with
  `version.json`'s version) into `resources/protocol-bridge/`, and writes `notices.json` there: the
  Go standard library's license and each module `go list -deps` links in, with its license files.
  A module without a license file or under GPL, LGPL, AGPL or MPL stops the build.
  `tools/build/third-party-notices.ts` adds them to the app's `third-party-notices.txt`, and
  `electron-builder.yml` copies the binary alone to the resources' `protocol-bridge/` (signed
  with the app on macOS). A build without Go (a local `pnpm package`) ships none, and a provider
  that needs conversion fails as before.
- **Install.** `src/main/native-plugins/bundled-bridge.ts` names the shipped file (a development
  run's `pnpm build:bridge` in `out/native-plugins/`), which main's `bundledSource` hands the
  component host. Its entry's digest is Kettu's placeholder, the manifest it asks for first is
  refused, so it installs from the shipped file and records that file's SHA-256 and size, as for
  the island (`trustBundledDigest`): the first session whose provider needs conversion copies it
  into `<data>/native-plugins/` and the agent host's supervisor starts it from there. An install
  of the pinned version (`version.json`) is used as it is, so an update that keeps the version
  keeps the copy; Kettu bumps the version when the bridge changes. Settings › model providers say
  正在安装 rather than 下载.
- **Network.** The bridge listens on 127.0.0.1 alone, on a port the supervisor picks, and refuses
  any other host (`main.go`); each session holds its own lease token, and the bridge forwards only
  to that session's provider, through the agent's proxy. Windows shows no firewall prompt for a
  loopback listener.
- **Who.** Guests and demo devices stay refused `protocolBridge.*`; the daemon (the demo computer
  among them) is given no shipped bridge and still installs none.
- **Licenses.** The bridge links CLIProxyAPI (MIT) and its modules; `huli-checks.yml`'s Protocol
  bridge job prints each module's license.

### The island beside the menu bar (灵动岛避开菜单栏)

Kettu's notch island drew wings beside the notch while something needed a mark (the agent's marks
on the left, the turn's dots and a fact such as "2/5" on the right) and caught the pointer over
them, so on a MacBook the status icons right of the notch and the app's last menus left of it were
hidden and could not be clicked. Kite's island takes only the room the menu bar leaves free:

- **Measuring.** The helper (`native/island/Sources/MenuBar.swift`) reads the window list
  (`CGWindowListCopyWindowInfo`, no permission needed) for the status items, which are windows of
  their own at the status level inside the menu bar's band, other than its own; the right room ends
  10 pt before the first of them. The left room ends 10 pt after the menu bar owner's last menu,
  read through Accessibility only when `AXIsProcessTrusted()` already says yes (Kite has it once
  computer use was allowed; the helper is Kite's child, so it shares the grant) and never asked
  for; without it the left side counts as taken. A menu bar with no status item on it (hidden, as
  in a full-screen app, or unreadable) and one that hides itself (`_HIHideMenuBar`) leave no room.
  The arithmetic is `native/island/Sources/Layout.swift`, pure, with `swift test` cases in
  `native/island/Tests` (`Package.swift` builds that file for them, with the store's two and no
  views).
- **When.** On events only, never on a timer: the active app or Space changing (and once more
  0.5 s later, as menus settle), the screens changing, an app launching (1.5 s later, when its
  status item is up) or quitting, the island about to collapse or grow, Settings' choice changing,
  and the pointer coming into or leaving the menu bar, at most once a second, so an item that
  appeared under a wing since comes out before the pointer reaches it. Each measurement runs off
  the main thread, one at a time, and Accessibility gives up on an app after 0.25 s.
- **Collapsed.** The marks go left and the signal with its fact right while both sides have room
  (both wings as wide as the wider when both fit, else each its own); otherwise all go to the side
  with room, the marks dropped first, then the fact; with no room on either side the island stays
  in the notch, drawn as at rest, and the pointer resting on the notch or a click on it opens it.
  The open panel's top then shows the fact beside the signal.
- **Clicks.** Beside the notch the island never takes the pointer: the menu bar under a wing gets
  every click, and resting there opens nothing. The notch itself, a pop's body under the menu bar
  and the open panel answer as before.
- **Pops.** A grown island's band narrows to its content on a side with less room, or stops at the
  notch, and the mark or the state moves under it beside the session's title; its body steps out
  under the menu bar.
- **No notch.** Collapsed, the island stays out of the menu bar altogether, and the menu bar icon
  shows the sessions as at rest. A pop meets the menu bar only where both its wings are free, which
  needs Accessibility to know where the menus end; otherwise it hangs just below the menu bar for
  its few seconds. A pill sitting under the menu bar while agents run would cover the front
  window's tabs and toolbar for as long as they run, which is worse than a pop now and then.
- **Setting.** Settings › Notifications › 灵动岛两侧显示状态 (`notifications.islandSides`,
  validated in main): 自动避开菜单栏 (`auto`, the default), 只在刘海里 (`notch`: no wings, and pops
  that stop at the notch) or 关闭灵动岛, which turns `notifications.island` off. Main sends the
  choice in the helper's `hello` and `appearance` as `sides`; an older helper ignores it.

`huli-island.yml` builds and runs the helper on GitHub's macOS runner (see Workflows); its
`fakenotch` and `room=L:R` debug switches draw a notch on a screen without one and give the room.

### Plan limits on the island (灵动岛的用量)

The island's plan limit notice (the fullest window at 90% or more, with its ring) and a session
row held by a used-up window stood still while the window's numbers moved: main built them only
when a host said something, took the fullest reading of every agent on every host, and kept a
turned-off agent's last one. So a window that reset while the agents sat idle stayed used up on
the island, and an older reading another host or agent kept outranked the account's newest.
Now `src/main/island/notices.ts` takes each account's newest reading on any host, as the window
does (`src/shared/plan-readings.ts`, which the renderer's `lib/plan-readings.ts` re-exports),
leaves out turned-off agents and windows that no longer hold (`limitHolds`), and names when the
view next changes by time alone: the soonest a window at 90% or more stops holding. The bridge
keeps one timer for that moment and none while no window is that full, and builds the view again
when the island opens and when the Mac wakes (`powerMonitor` `resume`), since timers stand still
while it sleeps. No read is added: the island still asks only running agents, at most once a
minute, when it opens.

### Kite in development

`pnpm dev` runs the tree as committed, yet looks like Kite: `tools/huli/dev-brand.mjs`, a Vite
plugin in `electron.vite.config.ts`'s main and renderer builds that applies only in development
mode (`electron-vite dev`), makes the rebrand's swaps from the same tables in `brand-text.mjs` as
each file loads. Locale files get `brandLocale`, the files `CODE` lists get their swaps (the HTML
pages through `transformIndexHtml`), and an import of Kettu's artwork that Kite has its own of in
`ARTWORK` resolves to Kite's. The window's icon (`resources/app-icons`, which `main/app-icon.ts`
reads) and the tray's images (`resources/tray`), which an unpackaged run reads from the tree, point
at Kite's in `ARTWORK`. The
name in the taskbar and the tray's tooltip is `app.name`, the `productName` Kite; the data folder
stays `Huli Dev` (or `KETTU_USER_DATA`). It never fills in the update channel's path, so a dev run
has no updates, as before. A spelling upstream changed shows as a Vite warning,
`… no longer holds …`, as the rebrand's does.

### Testing without disturbing the owner

Agents that run the app to check a change do so on the owner's own computer, while he may be using
it. A test copy never shows anything on his screens, takes the focus, touches his data or his
agents' sign-ins, or finds his own programs. `KITE_TEST_WINDOW=background` keeps the window away;
the rest is up to the environment the copy starts in. Each rule here comes from a copy that broke
it:

1. **Scratch folders only, made first.** Point the data folder and every home and config folder at
   a scratch folder of the task's own: `KETTU_USER_DATA`, `HOME`, `USERPROFILE`, `APPDATA`,
   `LOCALAPPDATA`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `DSH_HOME`, `GEMINI_CLI_HOME` and
   `KITE_CLAUDE_DESKTOP_DATA`. Create each folder before the launch: a missing `APPDATA` crashed a
   copy at start with a modal error box on the owner's screen. Never write to his real
   `%APPDATA%\Huli`, `~\.claude`, `~\.codex`, `~\.gemini`, `~\.dsh` or `~\.config`.
2. **The fake agent, and no real one to find.** Claude Code is the default agent, so the New
   session page prepares it, and it finds the owner's `claude.exe` whatever `PATH` says. Seed the
   data folder's `settings.json` with `"general": { "defaultAgent": "fake-agent" }` before the
   first launch (missing keys take their defaults), set `CLAUDE_CODE_EXECUTABLE` and `CODEX_PATH`
   to paths that do not exist, and leave the owner's own program folders (`~\.local\bin`,
   `%APPDATA%\npm`) out of `PATH`. A task that needs a real agent uses scratch config folders
   alone, never the owner's sign-in.
3. **No system dialogs.** Save and open dialogs (an artifact's or a page's download, Save as, an
   export, a backup, a folder picker) are the system's own windows: they open on the owner's screen
   and take the focus whatever `KITE_TEST_WINDOW` says. Never trigger one in a copy; check that
   flow through its IPC with a path given, or in a test. The browser pane's downloads go into the
   session's folder without one.
4. **npm only inside scratch.** Beyond the repository's own scripts in the worktree
   (`npx --yes pnpm@10.11.1 test` and the like), never run npm, npx or an installer in the owner's
   real environment: no `npm config`, `npm prefix -g` or `npm i -g`, nothing that reads or writes
   his `%APPDATA%\npm`, global packages or `.npmrc`. What a copy installs (Settings › Harness)
   lands in the scratch folders above. Backticks in a double-quoted shell string run what they
   quote: a Markdown-style `` `npm prefix -g` `` inside one ran it once.
5. **One copy, through CDP alone.** Give it its own `REMOTE_DEBUGGING_PORT`, check that CDP answers
   within about 20 s and kill it if not, drive it through CDP only (no real mouse or keyboard on the
   owner's desktop), and stop it as soon as its screenshots are taken. Never the owner's installed
   Kite.

In PowerShell, from the worktree:

```powershell
$s = "$env:TEMP\kite-test-1"
foreach ($d in 'userdata', 'home\AppData\Roaming', 'home\AppData\Local', 'claude-config', 'codex-home', 'dsh-home', 'claude-desktop') {
  New-Item -ItemType Directory -Force "$s\$d" | Out-Null
}
if (-not (Test-Path "$s\userdata\settings.json")) {
  [IO.File]::WriteAllText("$s\userdata\settings.json", '{"version":1,"initialSetup":{"done":true},"onboarding":{"done":true},"general":{"defaultAgent":"fake-agent"}}')
}
$env:KITE_TEST_WINDOW = 'background'; $env:KETTU_USER_DATA = "$s\userdata"; $env:REMOTE_DEBUGGING_PORT = '9333'
$env:HOME = "$s\home"; $env:USERPROFILE = "$s\home"; $env:GEMINI_CLI_HOME = "$s\home"
$env:APPDATA = "$s\home\AppData\Roaming"; $env:LOCALAPPDATA = "$s\home\AppData\Local"
$env:CLAUDE_CONFIG_DIR = "$s\claude-config"; $env:CODEX_HOME = "$s\codex-home"; $env:DSH_HOME = "$s\dsh-home"
$env:KITE_CLAUDE_DESKTOP_DATA = "$s\claude-desktop"
$env:CLAUDE_CODE_EXECUTABLE = "$s\no-claude.exe"; $env:CODEX_PATH = "$s\no-codex.exe"
$env:PATH = ($env:PATH -split ';' | Where-Object { $_ -notmatch '\\\.local\\bin|\\AppData\\Roaming\\npm' }) -join ';'
.\node_modules\.bin\vite.CMD build -c vite.viewers.config.mts; .\node_modules\.bin\electron-vite.CMD dev
```

Its main window then shows without taking the focus, past the right edge of every display and out
of the taskbar, and every later show (a second launch, the quit dialog) leaves the focus alone too.
It has no tray icon and shows no notifications (Settings' test notification still does). The page
still paints at the display's full rate, so CDP's `Page.captureScreenshot` and `capturePage` see
it as on a screen; measured on Windows, a minimized or never-shown window instead paints only when
captured and throttles its animation frames, so it is not used. An installed build ignores the
variable. Stop the copy by ending its process tree (`taskkill /PID <electron-vite's node> /T /F`);
it saves no window position. `src/main/test-window.ts` holds it; hooks in `src/main/window.ts`
(the place and `keepInBackground`), `src/main/app.ts` (no tray), `src/main/notifications.ts` and
`src/main/computer-overlay.ts`: computer use's floating label and light go off every display too,
and the copy registers no stop shortcut. `src/main/test-crash.ts`, imported first, logs an
exception thrown while the copy starts and quits, where Electron would show its modal error box.
Its agent host never reads Windows' PATH from the registry again, after an install or on Reload
environment (`src/agent-host/start.ts`), so it keeps the PATH it started with and finds none of
the owner's programs that PATH left out, such as their own `claude.exe` in `~\.local\bin`.

The test suite keeps off the owner's data the same way: every test file runs in a process with a
home folder of its own (`tools/test/home.ts`, a vitest setup file), made in a folder for the run
(`tools/test/homes.ts`, a global setup that removes it at the end). It sets `HOME`, `USERPROFILE`
and, on Windows, `HOMEDRIVE`, `HOMEPATH`, `APPDATA` and `LOCALAPPDATA` before the file's modules
load, and drops the variables that move an agent's folder (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`,
`DSH_HOME`, `GEMINI_CLI_HOME` and the like) and `XDG_*`. Before it, a test of Antigravity's
account switch read the owner's own `~\.gemini` summaries database on every run, and its timing
followed what his agy was doing. `PATH` stays as the run got it, so a test that looks for a program
still finds the owner's; such a test runs it with the test home.

Checks a worktree passes but the release run does not: a worktree whose `node_modules` are
junctions to the main checkout's resolves packages through `src/shared/node_modules` and the
root's, which the release's phone jobs, installing `mobile/` alone, never have (`@lezer/markdown`
passed locally and failed there). Before reporting a change to `mobile/` or `src/shared/`, run
`node tools/huli/check-like-release.mjs`, which type-checks the phone app as the release does, in a
temp copy of the working tree (or of `--ref <commit>`) with a fresh `npm ci` in `mobile/` and an
npm cache of its own. Pushing the branch runs the same checks in `huli-checks.yml` (Workflows).

### Memory at rest (空闲内存)

What keeps the processes small while the app sits idle. Measured on the built app (2026-11-24,
Windows, a test copy with 2 projects, 304 sessions and a 300 KB reply; private bytes 75 s after
launch plus 5 minutes idle, medians of 3 to 5 alternating launches): the agent host went from 159
to 98 MB and main from 96 to 84 MB, the app without its GPU process (which varied from 125 to 311 MB
between launches either way) from 419 to 349 MB; the renderer and network processes did not change
beyond their noise. The agent host loads its code in 80 ms instead of 105 and is ready about 30 ms
sooner, and the window is interactive as soon as before (17 launches each).

- Entry files are stubs. Electron loads main's entry file and each utility process's through
  Node's ESM loader, which keeps a second copy of the file's text, and for a utility process its
  bytes too, for as long as the process runs: 20 MB in the agent host. So `src/main/index.ts` only
  imports `app.ts`, and each host's `entry.ts` only its `index.ts`, which `require()` loads and
  keeps once. Put no code in them.
- The bundles are ASCII. V8 keeps a script's text at one byte a character only when all of it is
  ASCII, and a single Chinese word or `—` makes the whole file two bytes a character. Main's build
  (which the hosts' `?modulePath` builds inherit) and the daemon's escape non-ASCII text and leave
  out doc comments (`asciiSources()` in `tools/build/ascii-source.ts`, `output.comments`); the
  renderer's escapes it too, which took
  the scripts' text the window holds from 13.5 to 8.1 MB.
- A worker thread costs 15-20 MB however little it does. The usage worker and the thread reader
  stop after a minute without a request (`IDLE_MS` in `agent-host/usage/store.ts`,
  `READER_IDLE_MS` in `agent-host/threads/store.ts`) and the next request starts another; the
  writer answers reads meanwhile. The thread writer runs for good, as it keeps the search index and
  the media. An ended worker gives back about two thirds of what it held; the allocator keeps the
  rest for the next one.
- An agent's connection code loads when one of its agents first starts: each driver's `load()`
  (`lazyCode` in `agent-host/driver.ts`), which the launcher awaits, reads its `connection.ts`,
  with the ACP SDK and its schemas for ACP. Import a `connection.ts` elsewhere only as a type.
- Code for rare actions is `import()`ed where it runs: toml-patch and jsonc-parser (an agent's
  config file, `launch.json`), JSZip (Marketplace bundles, session export) and main's session
  export with its Markdown parser.
- The words of the settings rows (the `settings`, `usage`, `huliAccount` and `agentHistory`
  catalogs) are in `agent-host/settings-words.ts`, which only the host loads: main and the usage
  worker share host modules that write the host's own text and load `host.json` alone.
- The device host (60 MB) stops two minutes after its last use (`DEVICE_HOST_IDLE_MS` in
  `main/device-host.ts`), as after the side panel's + menu read the devices once. It is in use
  while a session holds a device, a stream, boot, recording, runner probe or agent call runs, a
  request is in flight, a paired device's port is open, or a window shows the device list: the
  Devices pane and Settings › Devices send `devices.listen` (`listenDevices()` in
  `stores/devices.ts`), and the host lists every 5 s only then or while a device is held, no
  longer for good once a window connected. Idle, the host tells main (`device-host:idle`); main
  asks it to rest, it agrees only if still unused and from then serves nothing, and main stops it
  (`UtilityHost.rest()`). Windows get an `idle` reset: their `PortClient` connects again with the
  next request, which starts the host, and sends again what crossed the stop; main does the same
  with agent calls.

To look into a process, run a copy with `KETTU_DEBUG=1`: `logs/debug-ports.json` lists each
host's inspector, whose `process.memoryUsage()`, `v8.getHeapStatistics()` and heap snapshot show
what it holds, and its `NodeWorker` domain reaches the worker threads. Still loaded at launch:
`tldts` (300 KB, for sign-ins, site icons and the MCP registry's publishers) in main and the host,
and `yaml` in the host; the renderer bundles both languages' catalogs.

### Lean threads for phones and other computers (精简会话内容)

What a phone or another computer reads of a session, which goes through the relay and the owner's
proxy. Before it, a session of a workflow with many sub-agents pulled 10-18 MB per sub-agent,
five at once on the phone (which froze it) and again after every reconnect of the Mac (10-24 MB an
hour idle, 736 MB in an hour of work); a thread past the channel's 32 MiB limit never arrived and
was asked for again on each reconnect.

- **Lean pages.** `lean` on `sessions.open`, `sessions.snapshot` and `sessions.page`
  (`leanEntries` in `agent-host/threads/digest.ts`): Kettu's tool digests (`ToolContentDigest`,
  outputs past 1 KB, diffs past 8 KB, inputs past 2 KB), each output's with its first and last
  five lines (`head`, `tail`, 384 bytes each at most), a large diff's with `created`, and titles
  cut at 240 characters (`titleSize`). A call that waits for an answer stays whole. A card reads
  the step whole with `sessions.entry` when it opens.
- **Screenshots by hash.** A device that reads image refs gets a live thread's images larger than
  `INLINE_MEDIA_LIMIT` by the hash the store keeps them under, in pages and in patches
  (`agent-host/threads/live-images.ts`), as it would once the thread is stored; `sessions.blob`
  finds them in the live thread until a checkpoint stores them. Windows and devices without image
  refs get the bytes as before.
- **Nothing new, no entries.** Every snapshot names its `epoch` (the host's run, the store's changes
  made outside the sessions such as clearing pictures, the session's token, live or stored). A
  reader that names `known: { epoch, seq }` of the thread it holds gets `unchanged: true` and no
  entries when it is still the same; it keeps its own and takes `session` and `seq`. The phone
  names it for the six sessions closed latest as well (`mobile/src/heldThreads.ts`), so going back
  to one that did not change sends no page.
- **VM limits.** The phone asks for them once in five minutes, not with each session that shows
  (`mobile/src/limitsRead.ts`): a read starts work in the VM and sends the agents to every device.
- **Sub-agents' rows.** `sessions.stats` tells up to 100 sessions' tool calls and latest run,
  from the live thread or the store's kind index, so no client reads a child's thread for two
  numbers.
- **Compatibility.** The welcome names `lean-threads` (`LEAN_THREADS_FEATURE`). An older host drops
  the unknown parameters and has no `sessions.stats`: clients then read as before, and the phone's
  sub-agent rows read nothing and show what the summaries say. The phones before this named
  `tool-digests` (the shared hello did) but could not draw a digest, and expanding one closed the
  app: a hello of kind `ios` or `android` gets digests only with `lean-threads` too
  (`drawsDigests`).
- **Appended output.** Kettu's `tool-output-append` (#2958) is negotiated apart from
  `lean-threads`: a window, or a device whose hello names it (the shared hello does, so the phone
  and the web client), gets a running command's new output as `entry.appendOutput`; any other
  device gets the same batch as full `entry.update`s (`legacy()` in `host.ts`), each send keeping
  `hashedBatch`. So appends always add to real text, a running call's text output is never
  digested (`leanEntry` in `threads/digest.ts`, up to its 64 KiB cap while it runs); it is once it
  ends. Windows read digests too since that merge (#2794), opening a step whole with
  `sessions.entry` as phones do.
- **Clients.** The phone reads lean pages, names `known` when the same screen reads its thread
  again (back from the background, a new connection; a screen opened anew reads it whole), asks
  `sessions.stats` in one request for the rows that mount together, draws digests (a preview, an
  edit's counts, a picture by hash; a large edit opens as git has the file's change) and reads a
  step whole as its card opens (`mobile/src/ui/session/fullEntry.ts`); a memory warning drops the
  threads kept for reopening, the steps read whole and the sub-agents' numbers. The desktop reads a
  session on another computer, and the web client every session, lean with `known`, and a
  reconnect reads the watched sessions again one at a time (`rewatchAll`).
- **Checks.** `lean-threads.test.ts` reads a session as the phone does, lean and then by `known`
  after leaving it, and sends into it: a message, one queued while a permission waits and the
  answer, and an edit sent again, each with its reply. The simulator's `86-lean-thread` flow opens
  a long command whole and a screenshot by hash, sends after coming back from the background and
  opens the session again from the list.

Measured with the fake agent's `heavy-tools` scenario (`KITE_MEASURE_LEAN=1` on
`agent-host/lean-threads.test.ts`), 740 commands of about 64 KB and a screenshot every fourth:
opening the session 43.3 MB to the phone and 70.6 MB to the Mac before, 488 KB lean; the whole
thread 64.1 and 104.7 MB, 723 KB lean; read again with nothing new, 9.8 KB; five screenshot-heavy
sub-agents' rows on the phone 33.5 MB, 461 bytes with `sessions.stats`; the Mac's reconnect with
four watched sessions that did not change 32.6 MB, 39 KB.

### A remote view that fell behind (远程会话画面卡住)

From the owner's Mac on build .94 (12-09): a session on the Windows computer with about 340
sub-agents kept the message just sent last on the Mac while Windows already showed the reply.
The Windows `remote-host.log` showed why: every return to that session read each finished
sub-agent's whole thread for its row, some 200 lean snapshots and 75 MB (`READS_KEPT` of 100
pushed half of them out each time), so the Mac's outbox held 10-15 MB, its patches waited up to
200 s and were dropped for a `resync`. The resync's read then joined a snapshot already in
flight, answered before the drop, and the view stayed there until another patch came.

- **Catching up** (`stores/threads.ts`): a read asked for while a snapshot is in flight (a
  resync, a reconnect's `rewatchAll`, patches that overflowed, a batch past a gap that waited
  behind the snapshot) follows that snapshot instead of joining it (`readAgain`, `readAfter`).
- **Safety net**: a `session.summary` of a watched session on another computer that stays ahead
  of its replica for 2 s (a later `updatedAt`, or an ended turn the replica has not seen) reads
  its tail again by `known`, which costs a few bytes when the replica is current (`followSummary`;
  one timer per session, set by a summary only).
- **Sub-agents' numbers**: a finished sub-agent on another computer is read by `sessions.stats`, a
  hundred in a request, which is all its rows show; an older host (`unknown_method`) is read whole
  as before. Reads of another computer's sub-agents go two at a time (`subagent/progress.ts`).
- **What a listing, a title and an update check no longer waste**: git is never sent through an
  untracked `node_modules` (`file-list-git.ts`), whose folder is listed once, as ignored, even in a
  repository whose `.gitignore` lacks it: there one listing took git 12 s twice and timed out. Luna
  counts as a small model (`SMALL_MODEL`), as Codex offers no mini; titles had fallen to the default
  of Codex's own config, which an account may no longer have. A host that refuses `updates.check`,
  as it does a guest, is not asked by itself again until it reconnects (`fleet-updates.ts`).
- **File lists by hash**: the desktop names `known` on `files.list` for a project on another
  computer, as the phone does, so its up to 3 MB list goes again only once it changed.
- **Checks**: `threads.test.ts` (a resync behind an older snapshot, a batch past a gap behind a
  snapshot, the summary's net), each failing first.
- **On an older build**: switching to another session and back does not help (the replica stays
  watched and is not read again), nor does a Reconnect the host resumes; quitting and reopening
  Kite on the Mac reads the session afresh.

### Keepalive behind large sends (大消息不再掉线)

A connection's ping (`shared/remote/keepalive.ts`) goes on the channel after everything its side
sent before, and the other side reads it only once all of that arrived. Through the relay and the
owner's proxy a large send took longer than a ping's 5 s wait, so a live Mac was dropped ("Device
… stopped answering" on the host, "A host stopped answering" on the Mac), resumed, got the same
message again and was dropped again.

- **A ping's wait starts once it left.** The keepalive counts what its side handed to the
  transport and reads `Transport.buffered`: while bytes sent before the ping still leave, the
  connection is alive; it is given up once none left for `stallMs` (15 s), and a ping hears
  nothing for at most `limitMs` (60 s). A ping that left behind a backlog waits `stallMs` for its
  answer, for what the relay and the proxy still hold ahead of it. Without a backlog it is 5 s, as
  before, so a network that went is still noticed within 15 + 5 s on the host and 10 + 5 s on a
  device.
- **Devices hear every transport message.** The device channel tells the keepalive of each one
  as it comes (`DeviceChannel.watch`), not of each whole message, so a long message keeps the
  link alive while it arrives; the host always heard them so.
- **Devices speak.** A device also pings after 10 s without writing anything, so a host, older
  ones too, keeps hearing a device that only listens to a long message. Such a ping's round trip
  waits behind that message, so only pings after a quiet spell time the route.
- **A late check looks again.** A check that runs more than a second late, after a busy spell or
  sleep, looks once more a second later, so an answer that came meanwhile is read first.
- **Compatibility.** Nothing changes on the wire. An older device still drops itself when one
  message takes longer than 15 s to reach it; a newer one with an older host is kept by its pings.
- **Answers too long for the channel** are logged with their request's method or event's type.

### Big files to another computer (大附件发到另一台电脑)

A file attached in a session on another computer went from main's memory, at most 20 MB, so a
38 MB archive failed with "too large" and "can't be read". The phone and the web client already
streamed files up to 2 GB (`UPLOAD_FILE_BYTES`); the desktop now does too.

- **From disk, never whole.** A file over 20 MB of any type, dropped, pasted or picked with a path
  on disk, goes by the grant main made for it: the window names `{ $grant }` as the bytes, main
  (`host-sessions.ts`, `GrantedFiles` in `main/attachments.ts`, file grants kept six hours) puts
  the path in a `files` list beside the request and `{ $file: 0 }` in its place, and the remote
  host's `LinkRequests` reads 256 KB at a time and sends it as an upload (`upload-files.ts`). Main
  never takes a ref or a list from the window, so a window names only files the user chose.
  Pictures and texts within 20 MB keep their own handling.
- **Progress, cancel, retry.** The remote host tells main how far a file got (at most every
  500 ms, with the route and the restarts) as `progress` under the request's id, and main tells
  the window that asked. Removing the tile sends `cancel`; the host deletes what came. One request's
  files stream at a time. A failure carries `data.upload` (`older_host`, `no_space`, `dropped`,
  `changed`, `unreadable`, `busy`, …), which the tile words, with Retry where it may help.
- **Drops.** The host keeps no partial upload across a connection, so after a drop or a move the
  file starts over from its first byte, at most three times (`MAX_RESTARTS`), and the tooltip says
  it started over.
- **Routes.** Before a streamed file goes, the window asks `hosts.uploadRoute`: a session on the
  relay probes the host's direct addresses (4 s) and moves to the best that answered, however
  slower, within 6 s in all; no answer leaves it on the relay, and none is probed again for a
  minute. While a file streams, the link moves only off the relay or off a failing path. The
  tooltip names the route (局域网、Tailscale、SSH、Kite 中转); a file over 200 MB that would still
  go through a relay asks first.
- **Compatibility.** A host from before 2 GB uploads refuses an upload over 20 MB at `stream.open`
  with its limit, which comes back as `older_host` and today's "Over 20 MB" message. Nothing
  changes on the wire, and the phone and web client are unchanged.

### Sleep and Power Nap (睡眠时断开、Power Nap 里不重连)

A Mac that slept left its links open, so the host logged "Device … stopped answering" about 20 s
later. Its dark wakes (Power Nap, maintenance, network wakes) then ran the timers: the link saw the
dead connection, reconnected, resumed, pulled what had piled up and was cut again as the Mac slept.
The owner's PC logged 337 such drops in a week, at every hour, most followed by 5–30 minutes or
more of silence.

- **What fires.** Electron's `powerMonitor` takes `suspend` and `resume` from Chromium's
  `base::PowerMonitor`. On macOS that registers with `IORegisterForSystemPower` and emits `suspend`
  on `kIOMessageSystemWillSleep` and `resume` on `kIOMessageSystemWillPowerOn`
  (`base/power_monitor/power_monitor_device_source_mac.mm`). The kernel sends those to such
  clients only as the system leaves full wake and as it enters it again: in xnu's
  `IOPMrootDomain.cpp` a wake into dark wake leaves `_systemMessageClientMask` without
  `kSystemMessageClientLegacyApp`, `willEnterFullWake()` adds it and sends
  `kIOMessageSystemWillPowerOn`, and `tellChangeDown` notes that legacy apps "were already told in
  the full->dark transition". So a dark wake, and the sleep after it, say nothing to the app; a lid
  opened during one promotes it to full wake, which sends `resume`. Apple's DTS confirms that dark
  wake is not "on" and has no public API (developer forums thread 770517). `unlock-screen` is the
  distributed `com.apple.screenIsUnlocked`, which needs a user. Since Electron 35.5 (#47162) the
  mac module no longer emits suspend and resume of its own. On Windows `suspend` is
  `PBT_APMSUSPEND` and `resume` `PBT_APMRESUMEAUTOMATIC`, which comes on every resume, also an
  unattended one (`power_monitor_device_source_win.cc`); on Linux they are logind's
  `PrepareForSleep(true/false)` (Electron's `power_observer_linux.cc`).
- **On `suspend`** main sends `remote-host:suspend`. The client (`HostClient.suspend`) closes every
  host's connection at once and keeps what the host keeps of the session (`RESUME_MS`), and its
  links try nothing until the wake: retries, nudges, the network check and the retry after a
  sign-in all wait (`HostClient.asleep`). The server (`RemoteServer.suspend`) drops its devices'
  connections without a word, so they hear at once that the host went and resume once it is back;
  its relay sign-in is left to reconnect as before. A remote host process started while asleep is
  told so in its init.
- **The wake** is `resume`, or, should one go unheard, a focused window, an unlocked screen or a
  Reconnect the user presses: the hosts are tried at once and the session resumes as after any
  drop, or starts anew when the host no longer kept it. Windows and Linux reconnect on every
  `resume`, as before; only what happens between suspend and resume changed. `lock-screen` alone
  changes nothing: a locked Mac that stays awake keeps its links.
- **The relay** (`cloud/src/relay.ts`) stops reading a sender while more than 1 MiB waits toward
  its slow peer, so that sender's pong cannot be read; it is kept while its peer answers, and any
  message counts as an answer, which a device that keeps speaking gives.

### What the phone reads on connecting (连接时少读)

The phone read the whole session list (340 KB for the owner) three times on each connect, the
agents (90 KB with the catalog) as often, and the hidden tabs' lists on every reconnect, all
through the relay.

- **The session list by revision.** Kettu's `sessions.list` takes `since` (#2960) and answers what
  changed after that revision, but its revisions start again with each run of the host, so a
  `since` kept from before a restart could pass for a current one and miss what changed. Kite's
  host names its run (`epoch`, the session manager's `runId`) in every delta and reads the whole
  list for a `since` of another run; its welcome says so with `session-list-epoch`
  (`SESSION_LIST_EPOCH_FEATURE`). The phone sends `since` and `epoch` only to such a host
  (`shared/remote/host-lists.ts`) and keeps the cursor beside the cached list (`cache.ts`), so a
  cold start reads only what changed.
- **Agents by hash.** A host whose welcome names `agent-list-known` takes `known` on
  `agents.list`, the hash of each status the phone holds by id (`itemHash`, the start of the
  SHA-256 of its JSON), and answers every id in order with only the statuses not as held
  (`agent-host/known-list.ts`). A phone that held one the answer names but no longer holds reads
  them all.
- **One read per connection.** `refresh()` in `host.tsx` runs one read at a time; the connect and
  the Live Activity bridge join the one under way, which reads the session list alone. A
  connection the host resumed, after a drop or on a move to another route, keeps its number
  (`linkSession`) and got every event it missed, so the lists, the tasks, the push registration
  and an open session's thread are not read again for it. Control Center and Face ID make the app
  inactive, which is no return to the front.
- **Hidden tabs wait.** The tabs all mount at start; Artifacts (both lists and the cards' previews)
  and Usage (a year of figures) read once their tab shows, and again only after a change or a new
  connection (`useWhenShown`).
- **Compatibility.** An older phone names neither and gets arrays as before. A newer phone with an
  older host (Kettu's deltas alone, or none) sends plain requests: an older `agents.list` refuses
  any params, and Kettu's `since` alone is unsafe across restarts.
- **The first page** of a very long turn stays at up to 500 entries (about 0.5 MB lean). A smaller
  one would not save its bytes: the turn's steps fold into one run row whose counts need them all,
  and the list asks for older pages as soon as it is short, so the same bytes would come in more
  round trips with the counts changing as they arrive. Reading a run's counts from the host
  instead would.

Measured on the agent host with 384 sessions (a 340 KB list) and the fake agent's catalog
(`KITE_MEASURE_LEAN=1` on `agent-host/session-list-epoch.test.ts`): a connect 1.29 MB before, 591
bytes after with the cached cursor and agents (431 KB on a first connect ever, 1.4 KB after a
session changed); back in front with the link up 430 KB before, 72 bytes after; a reconnect the
host resumed 862 KB before, 72 bytes after.

### The phone's link, sends and screens (手机连接、发送和会话画面)

What kept the phone's sessions from going stale or doubled, from the 12-05 audit of `mobile/`.

- **The link's life** (`shared/remote/link.ts`, which the web client shares). A link stopped while
  it connects closes the connection after each step and never takes the welcome; `stop()` fails
  every request and download in flight, as the host's own stop does, so nothing awaits it
  forever; each raced route has 10 s to finish its handshake (`HANDSHAKE_TIMEOUT_MS`); a stop the
  host gave for an update or another account is tried again on a wake (`reconnectNow` or `wake`:
  Retry, the app in front), while `removed` and the owner's `stop()` are final.
- **Away.** Every phone link, the fleet's too, follows AppState with `setPace` as the web client
  follows visibility (`followAppPace` in `mobile/src/connection.ts`), so the computer counts the
  phone in the background as away: notices and Live Activity pushes go out, and it keeps the
  session 5 minutes for a resume. Fleet links also try again when the app comes to the front.
- **Sent once.** `sessions.queue` and `sessions.create` take a `clientId`; the agent host runs a
  device's request sent again under the same id once (`agent-host/client-ids.ts`: 30 minutes,
  2,000 ids, per device, a failure forgotten) and answers the first's result. The welcome names
  `client-ids` (`CLIENT_IDS_FEATURE`). The outbox sends each item's id; a failure that may pass
  (`retry` in `outboxPolicy.ts`) waits for that item alone, 2 s doubling to 2 minutes, with one
  timer while something waits, and a new connection sends everything at once. The link marks a
  request that failed before it went (`failedUnsent`); one that went and lost its answer is sent
  again only to a computer that keeps ids, and to an older one is marked as maybe delivered
  (连接中断，这条可能已经送达…) for the user to retry or withdraw. The session, New session and
  share screens send with an id too (`sendOnce.ts`) and ask again once after a lost answer, on a
  later host session only (never on the connection that lost it, whose drop the link may not have
  noticed yet) and only to a computer that keeps ids. Changes have a 30 s send deadline
  (`requestPolicy.ts`): one that could not go by then fails with `timeout`, never having gone;
  reads have 45 s, so a screen waiting on one while the computer is away says so and asks again
  rather than spinning for as long as the link is down.
- **One owner of watched and shown sessions** (`sessionViews.ts`). Screens count their watches per
  link, and the last to close unwatches; the shown list is the session of the session screen
  focused last (the iPad pane counts as one), so a diff or file pushed over it keeps it shown and
  Back from a sub-session shows the parent with no empty list between, while the app is in front;
  it goes on change and on each new host session. The host's watch sets stay per port, uncounted:
  each port has one owner.
  `openSession()` (`openSession.ts`) goes back to a screen already showing the session, uses the
  iPad pane while it listens, and switches computers for another computer's session; every place
  that opened a session screen uses it.
- **Re-reads keep older pages** (`threadMerge.ts`): a snapshot that overlaps the pages the user
  loaded keeps them and their cursor; batches taken in are applied before a read names its `seq`;
  an older page whose cursor moved meanwhile is dropped.
- **Start and unpair.** The start's Keychain read is tried again each time the app comes to the
  front (it fails before the first unlock after a reboot). Unpairing a computer out of reach keeps
  a pending removal in the Keychain (`pendingRemovals.ts`), finished with
  `notifications.set {target:null}` and `remote.removeDevice` on a later start or return to the
  front, for a month. Writers skip computers removed this run (`removedComputers.ts`). Each
  computer keeps the APNs token it was last given (`SavedHost.pushToken`); a new one reaches the
  others in the background (`syncPush(link, { background: true })`), without touching the shown
  computer's Live Activity state, which resets when the shown computer changes or goes.
- **Every entry kind drawn.** `EntryView`'s switch is exhaustive (`never`), so a kind added
  upstream fails the phone's type check. Routine, settings, MCP and terminal or tab access
  requests are answered from the phone; a blocking GenUI card is filled in and submitted when its
  form is one the phone can draw (text, numbers, switches, choices; dates as text), and can be
  skipped; the kinds left to the computer (Bot, SSH, delegation cards) say 这一步需要在电脑上处理
  and name it and the computer.
- **Checks.** `link-lifecycle.test.ts` and `client-ids.test.ts` (both written failing first);
  `mobile/test/` runs the phone's React-free rules and a contract test: every method the phone
  calls is served to devices and not refused, and every `ThreadEntry` kind has a case in
  `EntryView`. `huli-checks.yml` runs them for a change to `mobile/` alone. The simulator's
  `91-same-session-link` flow opens a session already on the stack from a link.
- **Compatibility.** An older host drops `clientId` (its validators keep only known fields) and
  names no `client-ids`: the phone then never sends again what may have gone. An older phone sends
  no id and is served as before; `pace` and the shown list are messages every host takes.

- **The plan's panel** (`components/entries/PlanPanel.tsx`, `ui/session/plan.ts`). The pill under
  the header counts what is done (`0/4`) and says how many steps run at once (等 3 项). Its panel,
  任务进度, has the count, a bar with a part per step (joined past 16) and the steps down one line;
  the finished start of a long plan folds, and a step left in progress by a turn that ended shows
  as not started, as on the desktop.
- **A command's row** names what it runs (`commandHead` in `ui/session/work.ts`): past a change of
  folder, and for a PowerShell here-string the program it goes to and the text's first line, where
  it showed `@'` alone. Opened, the row has the whole command; a permission card shows it as it is.

### Secret cards on the phone (手机上的密钥卡片)

From the owner's iPhone on build .91 (12-08): a `request_secrets` card could not be filled in, and
went away before it was.

- **The keyboard goes away.** The cards above the composer kept 55% of the screen's height with the
  keyboard up, so they and the composer covered everything between the header and the keyboard:
  no conversation was left to drag, and dragging the cards did nothing. Their scroll
  (`mobile/src/components/WaitingScroll.tsx`) now takes its share of the room left above the
  keyboard (as the pinned plan cards did), dismisses the keyboard on drag, and scrolls the field
  in focus to the top of that room once as the keyboard comes up, so its card's buttons show
  under it. Single-line card fields (a secret, a form's
  text, a publisher's name, a secret answer) have a Done key that blurs.
- **The card outlives the turn.** request_secrets returns within 45 s while the card waits, saying
  to call it again; Claude Code sometimes ends its turn instead, and the turn's end closed the card
  (`ended`), on the computer and the phone alike. A secret card now waits past the turn as a late
  card (`lateCards`, as a Bot target card does), counted as waiting but not holding the session,
  until it is answered, its 10 minutes run out, or the session is closed or stopped. A later
  turn's call with the same arguments takes its answer, once.
- **Where values go.** The phone sends a value only in `secrets.answer` over the encrypted channel
  to the computer's `SecretTools`, which writes it to its target; the thread, the result, logs
  (`summarizeParams`) and notifications hold the names alone. Devices may answer (`secrets.answer`
  is not in `WINDOW_ONLY`); the review demo computer refuses it, as everything outside its list.
- **Checks.** `secrets/tools.test.ts` (a later call takes a late answer) and
  `integration/secret-card.test.ts` (the fake agent's `/secret-wait --end` leaves a card waiting
  past its turn, a phone answers it), both failing first; the simulator's `95-secret-card` flow
  types into the card with the keyboard up while `/secret-wait` writes new messages, drags the
  keyboard away, and keeps the card through the 45 s return and the agent's next message.

### Remote and computers in one place (远程与电脑)

The owner could not tell where pairing, guests and other computers lived: Settings had both
远程访问 and 电脑, and the add-computer link, the phone's QR code and the LAN guest's code looked like
three things. Since 12-09 they are one section, `remote` (`remote-section-def.tsx`; the old `hosts`
section is gone, its catalog entries keep their ids under `remote`):

- **这台电脑可以被谁连接**: the switch, each way in with a dot and a plain reason (局域网直连,
  Tailscale, Kite Cloud 中转, 自建中转; `remote-reach.tsx`, read from the remote host's report), this
  computer's row (rename, version, load), prevent sleep.
- **我的设备**: devices paired as the owner (`PairedDevice.guest` unset), and 添加设备.
- **访客**: Kite Cloud and pairing-code guests in one list; 添加访客 picks 配对码 (the same code,
  pairing the device as the named guest) or Kite Cloud 账号. A pairing-code guest's row has 添加设备
  for their next device; an account's devices join by themselves.
- **我连接的其他电脑**: the computers this one connects to, the account's computers it may add, and
  添加电脑…, whose one field takes a code, a link or an SSH address (`sshDraftOf`).
- **高级 · …**: relay, the client's relay nodes, direct connections and port, discovery, port
  tunnels, the file inbox, SSH daemons' updates, then the danger zone.

**One code.** The pairing link is the same whatever pairs with it; the side showing it decides what
it grants (an owner's device from 添加设备, a named guest from 添加访客), and the copy says so.

**Item ids.** A computer's page is `host:<id>` under `remote` (`remote-places.ts`), since a computer
can be both a paired device and a host by the same key; a device keeps its plain id. Links from
elsewhere (account menu, fleet update, file preview, errors) call `openRemote(part)` or
`openHostPage(id)`, which land on this computer's scope at the part's group (`data-setting-group`).
Another host chosen in the picker shows its own remote access alone, with a way back.

**Routes, live and kept.** `dial` reports each route as it starts and ends (`onRoute`, causes in
`shared/remote/route-diag.ts`, shared with the phone's `routeDiag.ts`), and waits up to 30 s in all
while a pairing route still tries (`graceMs`). Add computer lists the routes live (`RouteList`) and,
once failed, copies diagnostics (`diagnosticsText`: kinds, addresses, causes, never the link, a key or
a token). A link with addresses that fails everywhere is `unreachable` with its routes; the relay's
`signed_out` or `wrong_account` alone is the reason only for a relay-only link. The client keeps
each host's last try per route (`HostClient.routeDiag`); `hosts:routes` reads them and, with `test`,
probes all, the direct or the relay routes once to a finished handshake without a hello and closes
them. A computer's page shows them under 连接诊断. Nothing polls: the page reads on open, on a
connection change and after a test.

**Route names.** The sidebar's host group and the composer's host chip name the route (内网,
Tailscale, 直连, 中转, 自建中转, SSH; `routeName`, `routeTip` in `host-text.ts`); Tailscale addresses
were shown as 内网 before.

**Phone.** The pairing screen lists each route's try as it ends (`pairWith`'s `note`) with the same
causes, and its copy points to 设置 › 远程与电脑.

Checks: `src/remote-host/dial.test.ts` (routes and the grace), `src/shared/remote/route-diag.test.ts`
(diagnostics hold nothing else, route reports and pairing states parse strictly).

### Connection stability (连接稳定性)

From the 12-07 study of nine days of `remote-host.log` (`产品优化/连接稳定性.md`): 64% of the
iPhone's drops came in bursts of a connection every 60–120 s, each living tens of seconds and
taking up to a minute to come back; the log could not say which route dropped, or whether the
phone had only gone to the background; the relay had one way in, a name whose DNS lives abroad.

- **What the logs say.** The host logs each device connection's route (`lan`, `tailscale`,
  `direct`, `relay`, `loopback`, from the address of this computer it came in on), lifetime, end
  (`silent` after a ping, `closed`, or the host's reason), bytes unsent, front or background, how
  long the session waits, and on its return how long it was away and whether it resumed
  (`server.ts`). The desktop logs its own links to other hosts the same way (`Host <id>: up over
relay ash after 41s, 2 failed tries, resumed`, `client.ts`). The phone and the web client's
  `HostLink` report each event (`onEvent`, worded by `shared/remote/link-log.ts`, never an address
  or key); the phone keeps the last 200 lines (`mobile/src/linkLog.ts`) and sends what its computer
  has not heard once connected to one whose welcome names `link-log`, logged there as `Device <id>
link: …` (40 lines a message, 200 an hour, printable ASCII cut to 200 characters).
- **Why a route failed (连接诊断).** The phone notes each route's try with its cause
  (`mobile/src/routeDiag.ts`): `none known` (the computer never named a relay), not signed in to
  Kite Cloud or no relay token (the relay dial gives up before any socket, so the server sees
  nothing), DNS, TLS, an HTTP status such as 403, the relay's refusal, timeout; iOS says the cause
  only in the close reason. The relay's name and its IP entry are reported apart. Each failure goes
  into the link log once a disconnection (`relay: DNS failed (name), TLS failed (address)`),
  standing ones once a run. Settings › a computer › 连接诊断 shows the routes, whether a relay is
  known and the phone signed in, each route's last try, and 测试中转 (`testRelay` in
  `mobile/src/relay.ts`), which dials the relay once by name and once at its IP and closes what
  joined. A welcome without a relay never drops the one known (`mobile/src/hostRecord.ts`).
  Checks: `mobile/test/relay-routes.test.ts`.
- **The relay at its address.** A relay named by an sslip.io name is also dialed at the address
  the name spells (`relayIpAlias`: `https://132.145.200.0`), 0.5 s after the name, and the first to
  join wins; a join still names the relay by its name, so routes, regions and drains are unchanged
  (`shared/remote/relay-device.ts`). The token goes nowhere new: the name only ever points there.
  The desktop checks that address by the signed list's `ipPin` for the region when it has one,
  else (and the phone always) by the system's trust store, so it needs an IP certificate; the
  relay takes the address as a WebSocket `Origin`, which iOS sends. A host whose sign-in by the
  name fails tries the address next, signing the relay's own origin (`relay-host.ts`). The hosted
  web client keeps to the name its page policy allows. Deploy steps: `cloud/README.md` (中转的 IP
  入口这一版).
- **A second socket beside a slow one.** A relay socket that has not joined in 2.5 s gets a fresh
  one beside it, two at most a try, rather than waiting the try's 15 s out on a socket a lossy
  route stalled; each relay counts once in the day's report.
- **A new network.** The phone tells networks apart by kind, whether they are up, and its own
  address (read again on coming to the front), so another Wi-Fi or a new cellular address counts
  too. A change gives up the tries under way, whose sockets went out on the interface that went
  (dials take an abort signal), and dials again at once; a connection is pinged and given up within
  3 s unless it answers, and resumes on the new network (`HostLink.networkChanged`). The desktop
  does the same when its interfaces' addresses change (`HostLink.networkChanged` in `client.ts`).
- **Backoff.** It starts over only once a connection lasted 30 s (`STABLE_MS`), on the phone and
  the desktop, so a route that drops at once is redialed after a growing wait. Coming to the front
  and a new network still start it over at once.
- **Keeping the session.** The host keeps a dropped session three minutes (`RESUME_MS`, was one),
  five for a phone in the background as before; the phone's link keeps its token for the time
  its pace asked for, so a phone back after two minutes in the background resumes.
- **Lists not read again.** A connection the host resumed reads nothing again (`linkSession`, the
  thread screens' host session, above). `files.list` takes `known`, the hash of the list held, and
  answers `{ unchanged, hash }` while the list still has it; the phone names it, so a project's
  up to 3 MB list goes again only once it changed.
- **Kept as they were.** Pings every 10 s from a quiet device, 15 s from the host and 30 s from the
  relay, well within NAT and firewall idle cuts; the seq/ack resume, the outbox and `clientId`
  sends were there already.
- **Near and far routes (2027-01-02).** Kettu's pings while a request waits (2 s + 3 s, 3 s + 6 s
  on a relay) came in with v0.1.65, though this page said they were left out. They took Tailscale
  for a direct route, so one that goes through a DERP relay abroad was dropped after 5 s without a
  word; on the owner's that lost one ping in five, several in a row, and a Mac in front was dropped
  every few minutes. `deviceKeepalive` and `hostKeepalive` (`shared/remote/keepalive.ts`) now go by
  `routeKindOf`: the local network, SSH and the loopback keep Kettu's times; a relay, Tailscale and
  a public address compare the other routes at 5 s and are given up after 18 s (22 s idle), and the
  host waits longer (30 s) so the device decides first. While the host keeps the session a try
  waits at most `KEPT_RETRY_MS` (5 s), not up to a minute. On a merge keep these over Kettu's.
- **Compatibility.** Everything is negotiated or ignored: an older host drops `link.log` and
  `known` (it sends the list), and keeps a session one minute (a later resume gets a new session,
  as before); an older phone sends neither. An older relay refuses the address's `Origin` with 403,
  which only loses that race. Older clients ignore `ipPin`.
- **Checks.** `relay-device.test.ts` (the address and the second socket), `relay-host.test.ts`
  (signing in at the address), `relay-regions.test.ts` (`ipPin`), `link-recovery.test.ts` (a new
  network, the backoff, the events, the host's lines and a device's `link.log`),
  `keepalive.test.ts` (the shorter wait), `files-known.test.ts`, and `cloud/test/relay.test.ts`
  (the address as `Origin`).

### Kite's artwork

`tools/huli/brand/` holds the masters, SVG on a 1024 grid: `kite-light.svg` (the icon, white kite
on orange), `kite-dark.svg`, `kite-tinted.svg`, `kite-glyph.svg` (one color, for themed icons),
`kite-tray.svg` (the 18 pt tray glyph) and the first run's `scene-flying.svg` and
`scene-resting.svg`. `render.mjs` renders the rest, all committed: the desktop's files into
`assets/desktop/` (above) plus `assets/icon.icns` for a Mac without Xcode 26, and the phone's
straight into `mobile/assets`: `kite.icon` (Icon Composer: ground, kite and string layers with
their dark appearances, which iOS 26 draws in Liquid Glass and derives tinted and clear from),
`ios/icon-{light,dark,tinted}.png` (the same flat, for `ios.icon` as an object should the
`.icon` not build), `icon.png`, the splash, the favicon and Android's adaptive layers. After
changing a master:

```powershell
npm i --no-save --no-package-lock --prefix tools/huli/brand @resvg/resvg-js sharp
node tools/huli/brand/render.mjs ..\ref\kite-preview.png   # the optional sheet of every icon
```

### Agent network

Each agent can reach the network through a node of the user's proxy subscriptions (机场订阅)
instead of the system's network, which may be a Clash or Karing TUN. The agent host runs mihomo
(`tools/install/mihomo.mjs`, GPL-3.0, a separate program) with one `mixed` listener on 127.0.0.1
per agent of the host, whatever its choice, so a change of choice never changes that mihomo, and
gives an agent that uses a node or an interface only its listener in `HTTP_PROXY`, `HTTPS_PROXY`
and `ALL_PROXY`, with loopback, the private ranges and Tailscale in `NO_PROXY`; the group of an
agent on the system's network stays on REJECT. Kite's own traffic keeps Advanced › Proxy.

It fails closed: every group starts on REJECT, lists it and falls back on it (an empty group
would fall back to DIRECT), the rules reject everything, and the host picks each group's node
through the API; a node that left its subscription leaves its group on REJECT. While mihomo is
starting, stopped or crashed (it is restarted on the same ports) the listener refuses
connections. Nodes and their DNS (DoH by address) are bound to the physical interface of the
default route, found with the system's tools and checked every minute, or named in Settings.
Only programs that follow the proxy variables are held to the node; one that ignores them still
goes out on the system's network.

An agent can instead be bound to one network interface (选择网卡), any the computer has, such as a
proxy client's TUN or Wi-Fi: `{ interface: <name> }` beside `'system'` and a node. Its listener
stays the same, in the nodes' mihomo, whose group for each agent also holds a hop: a `socks5`
proxy to 127.0.0.1 on a port of the agent's own, signed in with a password the host makes at
start, and bound to the loopback interface (mihomo binds no socket to 127.0.0.1, but on Windows
and macOS it looks the interface up first, so the physical one would fail the hop while gone).
Behind the hop the host runs a mihomo of that agent's own (`interfaceConfig`, in
`agent-network/mihomo/interfaces/<n>/`), whose one `socks` listener on 127.0.0.1 takes only the
hop's user (`skip-auth-prefixes: []`), and whose group holds REJECT first and a `type: direct`
proxy with `interface-name`, and nothing else; the global DIRECT is in no group. Binding an agent,
unbinding it or moving it to another interface so starts or stops that agent's mihomo alone, on
the same hop port, and picks its group through the API: the nodes' mihomo, the other agents'
mihomo processes and every connection through them carry on. The nodes' group picks the hop only
while the agent's mihomo answers and the interface is up, else REJECT; that mihomo's group picks
the direct proxy under the same rule. mihomo binds that proxy's sockets to the interface
(IP_UNICAST_IF on Windows, IP_BOUND_IF on macOS, SO_BINDTODEVICE on Linux) and a dial fails when
the interface is gone (`interface not found`) or down (unreachable), never on another interface.
While an agent is bound, the host reads `os.networkInterfaces()` every 2.5 s (`InterfaceWatch`:
a few ms, no child process; Node lists an interface only while it is up with an address, by the
name mihomo uses), puts the agent's groups on REJECT as soon as its interface is gone, and when it
is back starts the agent's mihomo anew, since mihomo keeps its interface table for 20 s, and
picks the hop again: measured with the pinned mihomo, cut off 2.1 to 2.7 s after the interface
went and through again 1.3 to 3.0 s after it came back. The full list (`interface.ts`:
`Get-NetAdapter`, `ifconfig` with `networksetup`, `ip -o link`) is read for the windows, on
`agentNetwork.interfaces` and after such a change, and decides only while that read fails. A
direct proxy resolves names with mihomo's process-wide `direct-nameserver`, which is why each
bound agent needs its own mihomo: there names go out as plain UDP DNS (223.5.5.5, 119.29.29.29)
bound to the same interface, which a TUN's DNS hijack answers, with a fake IP in fake-ip mode, so
the TUN sees the name and routes by its domain rules; DoH would hide the query from it.

Subscriptions are downloaded by Kite, not mihomo (`download.ts`): the way Kite's own requests go,
through Advanced › Proxy or the environment's `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY` (HTTP,
HTTPS or SOCKS5, honouring `NO_PROXY`), else directly, which a Clash or Karing TUN still catches,
since many providers cannot be reached in China without a proxy. The list of nodes says nothing
about who uses them; the agents' traffic still goes only through the nodes on the physical
interface. The request sends `User-Agent: clash.meta mihomo/<pinned version>` so providers answer
with Clash YAML, follows at most 5 redirects and only to http(s), takes at most 10 MiB and 30 s,
and reads `subscription-userinfo` for the traffic and expiry. `content.ts` refuses content without
a node, keeps YAML as it came and writes a list of node links back as standard base64 (mihomo's
v2ray parser takes no URL-safe or wrapped base64), and the result goes atomically to
`agent-network/mihomo/providers/<id>.yaml` (0600). mihomo reads it as a `file` provider (with
the interface override, the name prefix and the health check) and is told to read it again with
`PUT /providers/proxies/<name>`; it never downloads anything, so no provider or rule names DIRECT.
A subscription is added only once its first download gave nodes; Kite downloads each again every
12 hours while the network is on (30 minutes after a failure) and on 更新. A failed download keeps
the last nodes and shows why and when, beside when it last succeeded. A subscription can also be
imported from a file (`agentNetwork.importSubscription`, `reimportSubscription`): stored the same
way with no link, never refreshed, imported again with 重新导入.

The exit check (`agentNetwork.exitIp`, `exit-ip.ts`) proves the path: the agent host fetches
`https://www.cloudflare.com/cdn-cgi/trace` through the agent's own listener with HTTP CONNECT
(or, for an agent on the system's network, through its HTTP proxy variable or directly) and
reads `ip=` and `loc=`. A check stands a minute, runs again after the agent's node changes, and
shows 无法连接 when the listener refuses the tunnel, which is the fail-closed case. A SOCKS or
HTTPS system proxy is reported as unsupported rather than gone around.

Huli's own files:

- `src/shared/agent-network.ts`: the settings' part (on, the default way out, each agent's
  choice, the interface nodes dial out on), the status and node types, `NODE_NO_PROXY`. The
  default (`defaultNode`, Settings' 默认出口) is a node or one interface, as with no subscription
  an agent's way out may be a proxy client's TUN; `agentRoute` gives an agent that follows an
  interface default that interface, so it is bound just as one that chose it.
- `src/agent-host/node-proxy/`: `config.ts` (the configuration, pure, + `config.test.ts`),
  `api.ts` (mihomo's REST API on 127.0.0.1 with a random secret), `interface.ts`, `files.ts`
  (`agent-network/subscriptions.json`, which alone holds the links, and
  `state/agent-network.json`, the listener ports, the running mihomo, to stop one a crash
  left, and each subscription's last download), `download.ts` and `content.ts` (the download
  and what it may hold), `service.ts` (the process, its restarts, the picks, the downloads, the
  exits), `exit-ip.ts` (the trace request through a listener), `validate.ts`,
  `network.test.ts` and `subscription.test.ts`.
- `src/renderer/src/features/settings/agent-network-section.tsx`, `agent-network-rows.tsx`,
  `src/renderer/src/stores/agent-network.ts`: Settings › Agent network and the agent page's
  Network exit row; `network.*` in `locales/*/settings.json`.

Subscription links carry tokens: they never go into settings.json, a status, an event or a log
(each link and its parts are log secrets), and the `agentNetwork.*` methods are refused to paired
devices (`src/shared/remote/allow-list.ts`), whose ports never hear `agentNetwork.changed`, but
for two device-safe ones: `agentNetwork.deviceStatus` (on, state, problem, interface name, the
computer's interfaces as name, state and TUN mark, subscriptions as id, name, node count and
traffic, nodes as subscription id, name and latency, the default node, each agent's choice and
the exits; `network.test.ts` checks no link, host or token is in it) and `agentNetwork.deviceLatency`. A device changes the default node and an agent's
choice through the admin calls `settings.setDefaultNode` and `settings.setAgentNetwork`
(`src/shared/remote/host-admin.ts`, `src/main/host-admin.ts`, `withDefaultNode` and
`withAgentNetworkChoice` in `settings-schema.ts`); the generic `settings.update` still refuses the
section, so its switch and interface stay the computer's, as adding, removing and refreshing
subscriptions do.

Hooks into upstream files: `src/shared/settings.ts` and `src/main/settings-schema.ts` (the
`agentNetwork` section, a client's own like `computerUse`), `src/shared/agent-host.ts`,
`host-request-limits.ts`, `host-control.ts` (`mihomoPath`), `src/agent-host/host.ts`, `start.ts`,
`validate.ts`, `rpc.ts` (`sendToWindows`), `shell-env.ts` (`applyNodeProxy`), `agents.ts`
(`networkChanged`: an idle agent's process stops so its next start takes the new variables),
`src/main/computer-use.ts`, `agent-host.ts`, and in the renderer `bootstrap.ts`,
`settings-page.tsx`, `web-sections.ts`, `agents-section.tsx` and `stores/view.ts`. The phone app
shows it in `mobile/src/app/settings/network.tsx` (设置 › Agent 网络), `network-node.tsx` (the
node picker with latencies), the 网络出口 group of `settings/agent.tsx`, and
`mobile/src/manage/network.ts`.

### Agents yield to you (让 Agent 让着你)

Builds and tests start bursts of short processes, and on Windows the antivirus scans each, so the
whole computer stuttered while agents ran them. With `general.lowerAgentPriority` on (the default,
Settings › Agents › Performance), the agent host lowers its own priority to below normal
(`os.setPriority`, a niceness of 10 on macOS and Linux) when `host:init` arrives, before it starts
anything, and every agent, MCP server, mihomo and command it starts inherits it: Windows'
`CreateProcess` passes the below normal and idle classes on, and a forked process keeps its
niceness. Given the processor alone they run as fast as before. Main, the window and the terminal
host keep their priority, so the user's own shells, Kettu's `terminal_run` tool, an agent's CLI
opened in a terminal and sign-ins in a terminal run at normal priority. A change applies at once to
the host and to what it starts afterwards; programs already running keep theirs. Turning it off
raises the host back on Windows; macOS and Linux refuse an unprivileged raise, so there it stays
low until Kite (or the daemon) restarts. A host that started that low or lower, as under `nice`, is
left alone. The daemon's agent host does the same from the same setting.
`src/agent-host/priority.ts` (with its test) and `start.ts` hold it; the row is in
`section-defs.tsx` and `settings-catalog.ts`.

### Keeping the computer awake (Agent 干活时不让电脑睡眠)

With `general.keepAwake` on (the default, Settings › General › Sessions), main holds one
`powerSaveBlocker` of the `prevent-app-suspension` kind, which stops idle system sleep but not the
display's, while any session's turn runs or waits on a permission (the tray's `running` count from
`host:busy-changed`) or a routine run works (`host:routines-working`), and lets it go once all are
idle. A session paused at a plan limit holds none. The system's lid and battery rules still apply.
It is all events, nothing polls. `src/main/power-save.ts` (with its test) holds it, wired in
`src/main/app.ts`. The `kettu` daemon holds nothing: Node.js has no portable way to, and it
mostly runs on machines that do not sleep.

### Anthropic's own API as a profile (Anthropic 官方（Console API 额度）)

Claude Code's API profiles (`src/shared/provider-profiles.ts`) have an `anthropic` preset:
`https://api.anthropic.com`, no model (Claude Code's own defaults and model menu), and a key from
the Claude Console. Its key goes in `ANTHROPIC_API_KEY`, which Claude Code sends as `x-api-key`,
while the other presets' go in `ANTHROPIC_AUTH_TOKEN` as a bearer token; both are set empty on the
command line and the key follows over the control channel, as before. A key of the Console
organization linked to a Max, Ultra or Team plan spends the plan's monthly API credits
([Anthropic's article](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan));
signed in with the plan instead, the SDK draws on the plan's own limits. The Claude Code page's
API profiles group says so, side by side and neutrally (`agent-profiles.tsx`).

### What sub-agents may use (子代理省额度)

Each sub-agent spends the plan on its own, and Claude Code lets 64 run at once, three layers deep.
Kite starts its Claude Code sessions with 3 at once that start none of their own. A Claude Code
agent's page changes it, on the computer and the phone (`claude-subagent-rows.tsx`,
`ClaudeSubagentGroup.tsx`): how many run at once, up to Claude Code's own limit, whether they start
more, and the model and effort they all run at. The choices are four optional keys of
`claudeRuns[agent]` (`src/shared/claude-subagents.ts`), left out at the default.

`src/agent-host/claude/subagent-limits.ts` puts them in the process's environment
(`CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`, `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`,
`CLAUDE_CODE_SUBAGENT_MODEL` with `_FORCE`, `CLAUDE_CODE_SUBAGENT_EFFORT`). Kite's defaults give
way to the user's own variables of those names; a choice in Kite goes before them, also before the
`env` of Claude Code's `settings.json`. The model is left out with another provider's API. Hidden
sessions take none of it. Workflows and agent teams have limits of their own in Claude Code.

A chat in a VM follows the `claude-code` agent of the computer: the same four, and the auto-compact
window and prompt cache duration of its `settings.json` (`claude/vm-settings.ts`), sent with each
prompt as `kite/claude`. Settings › Isolated environment says so and opens that page.

A window of a plan that runs out well before its reset at the pace so far is said once per period
(`runsOutEarly` in `plan-quota.ts`, level `soon` of `LimitNotices`): from half used, when it would
run out a tenth of its length and 20 minutes early at least. The accounts VMs use
(`isolationPlans`) have the same notices, once with an agent of the computer on the same account,
which is told by two windows that reset together.

### A ChatGPT plan's allowance used up (ChatGPT 套餐额度用完)

An agent signed in with a ChatGPT plan stops when the plan has no allowance left for it, and each
says so its own way: OpenCode's session error `provider.chatgpt-limit` (its name for OpenAI's 429
`subscription_sharing_usage_limit_exceeded`, with `retryAfterMs` when the provider gave one), Pi's
"You have hit your ChatGPT usage limit (... plan). Try again in ~N min." (pi-ai's `openai-codex`
provider for any 429 of the ChatGPT backend), that error code anywhere in an agent's words or data,
and Codex's `usageLimitExceeded` whose words name `chatgpt.com/` (since December's allowance that
ChatGPT and Codex share), not a workspace's credits or spend cap. `src/agent-host/chatgpt-limit.ts`
matches them (with its test); such a turn counts as a plan limit stop (`limit-resume.ts`), so it
pauses and goes on by itself, at the wait given or else after the growing checks, and its notice
says where the cap is raised (ChatGPT Settings › Usage › App limits, or the plan's usage page for
Codex) or to use an API key. OpenCode's `retryAfterMs` now reaches the turn's error
(`opencode/connection.ts`).

### Allowing what Codex's auto-review denied (仍然允许)

Codex 0.171's app-server takes back a denial of its auto-review (`thread/approveGuardianDeniedAction`
with the core's `GuardianAssessmentEvent`), adding the user's approval of that exact action to the
thread; the model's retry still goes through the review. The Codex mapper (`codex/mapper.ts`,
`deniedEvent`) turns a denied `item/autoApprovalReview/completed` into that event, in the core's
snake_case, and keeps it as JSON on the call's `review.appeal` (`ToolAppeal` in
`src/shared/thread.ts`, so it survives a restart or an idle release), for commands, execve,
patches, network access and MCP calls; input to a running command and a permissions request are
not carried over. The connection offers appeals only from Codex 0.171.0 on, read from
`initialize`'s user agent; an older Codex shows the denial and its reason only. An `appeal`
effect has the host judge the call's risk as a permission request's (`assessRisk` of the tool
entry). `sessions.allowDenied` checks the appeal, needs `confirmed` when `appealConfirms` (the
host's level high, or the review's high or critical), hands Codex the event, marks it allowed,
and with no turn running sends a short message asking the model to retry. The desktop shows it in
the denied call's card (`denial-appeal.tsx`), the phone in the call's screen (`mobile/src/app/tool.tsx`),
both with the risk and a confirmation for a high one. Tests: `codex/mapper.test.ts`,
`codex-appeal-host.test.ts`, `validate.test.ts`.

### Agent controls (选项预览、输出风格、`!` 命令、换模型提示、节奏刻度、Codex 设置)

- **Question previews.** Claude Code's AskUserQuestion asks for option previews only when the host
  names a format, so `claude/connection.ts` passes `toolConfig.askUserQuestion.previewFormat:
'markdown'`. `claude/tools.ts` keeps an option's `preview` (left out past 32 KiB),
  `PendingQuestion` carries it, and the answer sends `annotations` with the picked option's
  preview, as Claude Code's own dialog does. The desktop card shows the preview of the option
  pointed at or picked beside the options (under them below a 600 px column), the phone the
  picked one's under the options with 展开 for a sheet; `src/shared/question-preview.ts` fences a
  preview with no fenced block, since Claude Code shows them in a monospace box. Markdown renders
  without raw HTML (Streamdown's `skipHtml`).
- **Output style.** The SDK's initialize answer lists `available_output_styles` and the
  `output_style` in use; the session's options carry them as `__outputStyle` with `place: 'menu'`,
  which keeps it out of the composer and puts it in the session's More menu
  (`features/session/menu-options.tsx`); a change goes through `applyFlagSettings({ outputStyle })`,
  which Claude Code tells the model of with the next request. Settings › Claude Code saves the
  style new sessions start in as `claudeRuns[agent].outputStyle` (optional, so older files still
  load), passed as the flag settings' `outputStyle`; its list is the built-in styles plus the
  user's own `output-styles/*.md` beside the agent's settings file, read only
  (`claude/output-styles.ts`).
- **Codex `!command`.** A Codex prompt of text alone that starts with `!` runs through
  `thread/shellCommand` in the turn it opens (`commandTurn`), so Codex adds the command and its
  output to the conversation. Codex runs it outside its sandbox, so unless the mode is full access
  Kite asks first with a command card the host's approval rules answer (risk auto-approve
  included); it never runs in a sandbox Kite holds, and a Codex without the method fails the turn
  saying so. The composer shows a line while such a message is typed. The side question (`/btw`)
  was already there, on an ephemeral `thread/fork`.
- **Model change and refusals.** After a model change mid-session, Claude Code's and Codex's
  composers say the prompt cache starts over (`composer/cache-restart.ts`; other agents' providers
  say nothing to go by), until the next request. A refused turn offers 换个模型重试, the session's
  other models, which sets the model and sends the same message.
- **Pace tick.** `evenPacePercent` (`src/shared/plan-limits.ts`) is where a window's use would be
  now if spread evenly, for windows of a fixed length (5-hour, daily, weekly, counted); the
  composer's plan bars, the agent page's, the tray's and the phone's mark it, computed as they
  render.
- **Codex settings.** The Codex agent's page reads memories (`features.memories`), the workspace
  sandbox's network access (`sandbox_workspace_write`), `default_permissions` with
  `permissionProfile/list`, and the beta features of `experimentalFeature/list` through
  `config/read`, and writes one key with `config/value/write`, which edits config.toml in place
  and keeps comments (`codex/settings.ts`). A key a managed layer sets shows locked. Kite's
  workspace turns take the user's network access and writable folders, read before a turn and
  again after a config write.
- **A provider's quota.** Off a ChatGPT plan, Codex's `usageLimitExceeded`, a 402 or a provider's
  billing words end the turn as out of credit rather than a plan limit
  (`codex/provider-quota.ts`), naming the provider from `config/read`'s `model_providers`, in the
  notice's title and the composer's strip. The Anthropic Console preset was already a profile.

### Kite's own Node.js

Agents that run on Node.js (most package agents; DeepSeek wants ≥ 24.9) said 「需要 Node.js」 and
only linked nodejs.org. Kite now installs Node.js itself, the same on Windows, macOS and Linux:
no administrator rights, no package manager, nothing written to the system's PATH or shell
profiles.

- What: the newest release of `index.json` with `lts` set that has this computer's official
  archive (`win-x64`/`win-arm64` `.zip`, `darwin-arm64`/`darwin-x64` and `linux-x64`/`linux-arm64`
  `.tar.gz`; none on musl) and meets every built-in agent's `requiresNode`
  (`strictestRequirement`), into `<userData>/runtimes/node/<version>/` with its `kite-node.json`.
  The newest two installs stay.
- Where from: `https://nodejs.org/dist/`, unless its `index.json` fails or takes more than 3 s;
  then `https://npmmirror.com/mirrors/node/` races it and whichever answers first serves the
  archive; a failed download tries the other. The archive's SHA-256 is checked against
  `SHASUMS256.txt` from nodejs.org, or from the mirror when nodejs.org does not answer (a weaker
  trust path: the mirror then vouches for its own file). A mismatch deletes it.
- How: the requests go the way Kite's own do, as subscriptions download (Advanced › Proxy, else
  the environment's proxy variables, else directly, which a TUN still catches), never through an
  agent's node. The archive streams into `.partial-<random>/`, is extracted there by the system's
  tar (Windows' own `System32\tar.exe`, which reads `.zip`; Git's GNU tar takes `C:` for a host),
  with only paths Kite made as arguments and no shell, its `node --version` must say the version,
  and the folder is renamed into place last. A stall of 30 s fails the download.
- The harnesses' own downloads go the same way (`transport.ts`, `AgentManager`'s `downloads`):
  a release archive from the ACP Registry, the Registry's listing and the harness manifest, which
  upstream fetches with Node's bare `fetch`, past every proxy. An archive that receives nothing
  for 30 s fails at once, not at its 15-minute limit. Tests: `src/agent-host/downloads.test.ts`.
- Which runs: `EnvironmentService` (`shell-env.ts`) probes the user's node on PATH, then
  `chooseNode` picks it while it meets the agents' needs, else Kite's; `kite` in
  `state/node-runtime.json` (`环境` › 始终用纸鸢的 Node.js) takes Kite's whenever installed.
  When Kite's runs, `agentEnv()` puts its folder first on PATH (`withNodeBin`), so agents' launches,
  npm installs, git and commands, and `ctx.node` in detection all use it. After an install, an
  update, a removal or a change of choice the host probes again, detects every agent again (a
  `node-missing` agent becomes installable without a restart) and stops idle agents' processes so
  their next start takes the new PATH.
- Requests: `environment.installNode` (resolves when done; `installed: false` when that version is
  there), `environment.cancelNodeInstall`, `environment.removeNode` (refused, with the rest kept
  whole, while an agent still runs on it: Windows cannot move a folder whose node runs) and
  `environment.setNodeChoice`, checked in `node-runtime/validate.ts`; paired devices may call them.
  Progress comes in `environment.changed` as `node.task` (at most every 250 ms, and at each phase).
- Where it shows: an agent's page, the harness row and page (Settings › Harness), New session's
  line while no agent can start, and the environment lines under Settings › Harness, which say
  which Node.js agents use and offer 更新, 移除 and the choice: 「一键安装 Node.js」 with its
  progress and error, and a small 「手动安装」 link to nodejs.org. The phone's 设置 › Agent › 环境
  offers the same, and so do its agent and harness pages and New session wherever an agent waits
  for Node.js (`mobile/src/manage/node.tsx`).

Huli's own files: `src/agent-host/node-runtime/` (`release.ts`, `install.ts`, `transport.ts`,
`service.ts`, `validate.ts`, with `release.test.ts`, `install.test.ts`, `environment.test.ts` and
`fixtures/index.json`), `src/renderer/src/features/agents/node-install.tsx` and `node-runtime.ts`,
and `features/settings/node-runtime-lines.tsx` (the lines under Settings › Harness).
Hooks into upstream files: `src/agent-host/shell-env.ts` (`ManagedNode`, `chooseNode`,
`withNodeBin`, `setNodeSetup`, `info().node`), `src/agent-host/host.ts` (the service, its load
before the first detection, `nodeSetupChanged`, the handlers, `ownProxy`),
`src/agent-host/node-proxy/download.ts` (`request` exported with headers),
`src/agent-host/validate.ts`, `src/shared/agent-host.ts` (`NodeRuntimeInfo`, the methods),
`src/shared/host-request-limits.ts`, `features/agents/readiness.ts`, `agents-section.tsx`,
`harness-section.tsx`, `new-session.tsx`, `mobile/src/app/settings/agents.tsx` and the
`node`/`nodeRuntime` keys of `locales/*/{agents,settings,host}.json`.

### Snooze, settle and Undo (稍后提醒、自动收起、撤销)

A session's menu (and several selected ones') has 稍后提醒 › with 1 小时后, 今晚 (20:00, offered
while more than an hour away), 明天早上 (9:00), 下周一, 额度恢复后 and 自定义… (a day and a time; on
the phone, 更多时间 with a few more choices), plus 收起 and 永不收起. A snoozed session leaves the
projects, Pinned and its folder for 已推迟 at the foot of the sidebar (the soonest back first, its
row saying when) and comes back at its time, or at once when it needs an approval or an answer or
its turn fails. 额度恢复后 snoozes until a minute after the agent's used-up plan window resets, from
the stopped turn's pause or the agent's limits; the host refuses it while no reset is known.
Settled sessions sit in 已收起, closed by default; 移回列表 brings one back and keeps the rules off
it until the user's next message, and writing to a snoozed or settled session brings it back too.
A session taken out of the archive comes back to its project the same way, however long it was idle.
Only the user's own top-level sessions are snoozed or settled.

Settings › 通用 › 会话 holds the rules (`tidy` in the settings, on by default): settle a session
idle for 1, 3, 7 (default), 14 or 30 days, and one whose pull request merged (its branch's, else
the latest it opened) after an hour of quiet, once per pull request. Pinned sessions, ones at work
(a turn, a wait, a limit pause, background work) and
ones set to 永不收起 never settle by a rule; a parent older than the rules sends none, so nothing
settles.

The state is the session record's `tidy` (`snooze`, `settled`, `never`, `keptAt`, `merged`;
`src/agent-host/session-tidy.ts`, parsed leniently in `storage.ts`), shown in the summary as
`snooze`, `settled` and `neverSettle` while the feature is on. One timer is set for the next
moment anything is due, a snooze's end or a session's settle; each summary change of a session
looks at its own state, and the agent host's `attention` (a request or a failure) wakes it. Nothing
polls.

Archive, settle and snooze show Undo for five seconds (`features/sidebar/undo.ts`; the phone's
notice too, and its archive); Ctrl/Cmd+Z runs the latest while it shows, unless a text field with
text has the key for its own undo.

### Recycle bin (回收站)

Deleting a session (with its sub-sessions), a session folder, a project (Kite's record and
settings; its folder on disk was never touched), a task, a routine, a workflow or a memory entry
moves it to the recycle bin instead, and so do Remove all sessions and the one-time removal of
empty sessions. Archive is not delete and stays as it was. Each delete shows 「已移到回收站」 with
撤销 for five seconds, as archive does (`features/recycle-bin/undo.ts`, the phone's
`mobile/src/recycleBin.ts`). Artifacts keep their own Recently deleted, which the bin lists as one
more kind and whose days now follow the bin's.

- The page: Settings › 回收站 on the desktop (beside 已归档, also from the project menus' 打开回收站)
  and 设置 › 回收站 on the phone. Newest first, a kind filter, search, when each went and when it
  goes for good, its size on disk where known (a session's stored thread, a memory or workflow
  file, an artifact's latest version); 恢复, 彻底删除 with a confirmation, several at once, and
  清空回收站. The phone asks twice before deleting for good. It reads `bin.list` only while it
  shows, and again on `bin.changed`.
- A restore puts each thing back where it was. A session whose project is in the bin or gone is
  held back (`held` in the result) until the user picks: bring the project back too (or add its
  folder again), or list the session under No project in the folder it had (`noProject` on its
  record, which adopts that folder as a scratch one until it is a project again).
- Retention: Settings › 通用 › 回收站 keeps 7, 30 (default) or 90 days, or never empties
  (`recycleBin.keepDays`). The host purges once it has settled after its start (30 s), then on one
  timer for the next item due; a shorter keep applies a minute after it is chosen. A purge deletes
  what a delete did before the bin: for a session, its agent's own session (`session/delete`) and
  what agents keep past it (`AgentCopies`), its thread, files and checkpoints, except for sessions
  that went with Remove all, a project's removal or the empty-session removal, which always left
  the agents their copies (`deletedKeepsAgent`). A session another listed session took up meanwhile
  keeps its agent's copy. Routines' runs past the sessions they keep are still deleted for good.
- Stored data, marked rather than moved: `deletedAt` on the record in its own file
  (`sessions.json` with `deletedWith`, the bin item a session went in with: its top-level
  session's, `project:<folder>`, `task:<id>` or `routine:<id>`; `projects.json`;
  `session-folders.json`, the folder kept in its place holding its sessions; `routines.json`;
  `workflows.json`, the YAML file and pins kept; a task's JSON row in the thread database). A memory
  entry is renamed in its layer to `<id>.<deletedAt>.deleted`, which no read of a layer takes. No
  thread database migration. An older Kite reading these files ignores the marks.
- Out of every list and lookup: each store keeps binned items in a map of their own from load, so
  list, search, `read_session_history` and the session tools, the board, unread counts, session
  moves, routine schedules and triggers, the memory index and tools, `list_workflows`, folders and
  project matching never see them; the phone hears `session.removed`, `routine.removed`,
  `task.removed` and the rest as for a delete. A binned session's id stays in its folder, and both
  imports leave out a binned agent session, which an import by its id restores.
- Older hosts: a host says it has the bin in its `HostInfo` (`recycleBin: true`, from the desktop
  app and the daemon), which `binSupported` reads. Another computer whose Kite is older says
  nothing, deletes for good, and gets the old words everywhere: the delete dialogs say it cannot be
  undone, no 撤销 toast or notice follows, and the bin page (desktop and phone) names that host
  as having no bin instead of asking for its items. While a host's info is unknown it counts as
  older. This computer's desktop app always has it (`features/recycle-bin/support.ts`, the phone's
  `linkHasBin` asking `host.info`).
- Requests: `bin.list`, `bin.restore` (`keys`, optional `project`), `bin.purge`, `bin.empty`,
  validated in `validate.ts` (keys `kind:id`, at most `MAX_BIN_KEYS`), open to paired devices;
  `memory.remove` now answers its `binKey`.
- The simulator's `89-recycle-bin` flow taps 撤销 within the toast's five seconds, which one
  Maestro tap outlasted on a runner busy with work earlier flows left running (no `bin.restore`
  reached the host). A developer build's `-huliNoticeMs` launch argument (`ui/NoticeBar.tsx`)
  keeps a notice with an action longer for it, and the flow waits for one to go before it opens
  the bin page.

Huli's own files: `src/shared/recycle-bin.ts`, `src/agent-host/recycle-bin.ts` (the bin and its
timer), `recycle-bin-sources.ts` (each kind), their tests (`recycle-bin*.test.ts`),
`features/settings/recycle-bin-section.tsx`, `features/recycle-bin/`, `mobile/src/app/recycle-bin.tsx`,
`mobile/src/recycleBin.ts`, `tools/huli/ios/sim/flows/89-recycle-bin.yaml`.

Hooks into upstream files: `src/agent-host/{sessions,projects,storage,host,validate}.ts`,
`session-folders.ts`, `artifacts/{store,tools}.ts`, `memory/service.ts`,
`workflow/{library,engine,model}.ts`, `routines/{manager,hooks}.ts`, `threads/{db,store,service,
protocol}.ts` (`sizes`), `src/shared/{agent-host,artifacts,settings,settings-catalog,
host-request-limits}.ts`, `src/main/settings-schema.ts`, `src/remote-host/outbox.ts`, the delete
dialogs and toasts (`session-menu.tsx`, `folder-dialogs.tsx`, `task-menu.tsx`,
`delete-routine-dialog.tsx`, `workflow-listing.tsx`, `memory-page.tsx`, `remove-project.tsx`,
`sections.tsx`), `section-defs.tsx`, `settings-page.tsx`, `project-menu.tsx`, `bootstrap.ts`, the
artifacts' days (`features/artifacts/{model.ts,artifact-card.tsx,artifact-viewer.tsx}`) and the
phone's delete sites.

### Mentioning another session (@ 会话)

Typing `@` and part of a title in the composer lists the user's sessions of the box's host (not
its own, nor subagents) over the files, with agent and project; choosing one, or dropping a
session's row from the sidebar onto the box, writes `@session:<short id>` as a chip. The message
carries a `session` content ref, and the agent gets one line, in the host's language: 参考会话「X」:
id …，用 read_session_history 读取. The host keeps each session's referenced sessions (`refs` on the
record, the latest 50, from the user's own messages only), and `read_session_history` reads those
wherever they are. Since the 2026-12-04 merge Kettu's tools read any session on this computer
(#3537), so the references only name the session to the agent. The phone's
`@` list does the same, its box showing `@<title>`, and sent messages show the chip or a tile that
opens the session.

### Reports of started sessions (回报直接插入当前回合)

Kettu delivers a started session's report on its own inter-session channel, apart from the user's
queue (#3232, so a paused queue never holds one). Kite (`deliverReport` in
`src/agent-host/sessions.ts`) steers it from there into the running turn where the agent steers,
as a notice: `steer(..., { notice: true })`, which
Claude Code sends at priority `next`, folded in between the turn's steps as its own news of an ended
background task is, while the user's own steering stays `now`, which stops the part that runs. A
turn held on a blocking question or approval keeps it queued and takes it once answered
(`stopWaiting`), or once a turn's prompt reached the agent; a report never skips a question
(`skipQuestions` is the user's steering alone). Reports of this computer that go in together are
one thread entry, `from.reports` listing each turn, while the agent reads Kettu's combined text;
archiving a session takes its reports off the channel. A worker never reports, and a manager's turn
never reports back to the worker its digest names. The thread shows a report as
「标题」的回合已结束 · 已告诉 Agent (desktop `ReportLine` in `entries/session-origin.tsx`, phone
`ReportLine` in `entries/NoteEntries.tsx`). Waiting reports are no longer rows of the composer's
queue; a 回报 row with 现在就告诉它 and 移除 shows only for one an older version stored there. The
fake agent's `/delegate --count <1-3> --ask`
starts sessions and reads on; simulator flow `86-reports`.

### Long replies between sessions (长回复分段读取)

Upstream's `get_session` cuts another session's latest reply to 8 KB and says only in the result's
text, which agents that take the structured value never see, that `read_session_history` reads
more; that tool cuts each turn to 24 KB in turn. An agent then asked the other one to send its
review again in parts, spending that session's turns and the user's quota. Kite gave a long reply
in parts; since the 2026-11-28 merge `get_session` pages it with Kettu's parameters (#2946):
`reply_offset` and `reply_limit` (8 KB by default, up to 32K characters), returning
`next_reply_offset` and `reply_length`, and the reply in the result's text behind a data note.
Kite keeps `read_more` (the call that reads the next part, with the session id and a number,
never the reply's text) in the structured value and the text alike. `read_session_history` takes
`turn` and `offset` to read one long turn in parts (`textPart` in
`src/agent-host/session-tools.ts`); a page that shortened a turn marks it `cut`. The sessions topic
and the MCP server instructions tell agents to read on rather than ask for a resend. Tests in
`session-tools.test.ts`.

### Concise thread (简洁视图)

A session's More menu › 工具调用 (kept on this device) and Settings › 通用 › 对话 (the default,
`thread.toolCalls`) choose 全部显示, 隐藏成功的工具调用 (completed calls drop out of their runs) or
只看结论 (each turn's message, its final replies, changes card and footer, and what waits for the
user, with one "N 个步骤已隐藏" line that opens the turn; a running turn shows its status only).
Requests, questions and errors always show; Find shows every step while its bar is open, and a jump
to a hidden item opens its turn. It is a view derived from the thread's built items
(`features/session/zen-items.ts`), with a second signature read only while something is hidden.
The phone's title menu has the same, per session (`ui/session/zenRows.ts`).

Measured in the test copy (fake agent, one session, 8 s of a turn): all 1536 ms of renderer task
time, 542 ms of script, 299 layouts; conclusions only 559 ms, 264 ms, 21 layouts. Idle, 10 s:
0 ms either way.

### Rewinding to a message (从这里重新编辑、回退到这里)

Upstream Kettu's Edit from here (KettuAI/Kettu #2271) is the conversation half, taken whole:
`sessions.rewind` (`{ sessionId, entryId, draft }` → `{ content }`) sets the turns from a message
aside, gives the message back to the composer, and cuts the agent's own session there at the next
send (Claude Code by a fork before the prompt, Codex by `thread/revert`); Put back
(`sessions.putBack`) returns them until then. Huli's Undo this turn, which stood beside it, is
retired (see Retired features). On it Huli adds:

- 回退到这里 (Rewind to here) beside 从这里重新编辑 under the message (`useEditFrom(…, 'rewind')`
  in `edit-from-here.tsx`): the message and its reply stay, `sessions.rewind` goes at the next
  message that started a turn (`rewindTarget` in `shared/rewind-target.ts`, `rewindToMessage` in
  `app/actions.ts`), and the composer keeps what it holds. It always asks.
- The confirmation (`EditConfirm`, `rewind-files.tsx`) asks `sessions.rewindPreview`: how the agent
  takes it, and, with 同时还原文件, every file a restore would change (还原, 删除 or 恢复, with its
  lines). Going on, the window calls `sessions.restoreFiles` with the preview's token first, then
  `sessions.rewind`; the toast offers 撤销还原 (`sessions.undoRewindFiles`). Files go back to the
  checkpoint of the first message taken out: for 回退到这里, the next message's.
- An agent that cannot cut its own session (no `rewind` capability, or an older Codex thread with
  `noRewind`) is no longer refused: the edit marks the cut with a `takeover` entry of the same agent
  with `rewound` (在新的 X 会话里继续) and keeps `record.rewound.carry` with `rewound`; at the next
  send `cutAgentSession` leaves the agent's session and a new one is given the conversation kept, as
  a takeover's agent is (`attachStored` keeps the session's own values for it). Put back drops the
  line. `lastSwitchAt` steps over such lines, so an edit can still go back past them.
- The phone has both in a message's menu (`RewindDialog.tsx`), between turns, with the same preview,
  switch and undo; it has no Put back yet.
- Files: Kite's own checkpoints (`src/agent-host/file-checkpoints/`), for every agent. Claude Code's
  (`enableFileCheckpointing`, `Query.rewindFiles`) know only what its edit tools changed, not what
  its commands did, and a fork, as upstream's cut for an edit makes, starts without them.
  As a turn starts and before its prompt goes, the host lists each of the session's folders (its
  own and its project's further ones): in a repository one `git status` (the paths that differ from
  HEAD, every other one being HEAD's blob), elsewhere a walk that leaves out `node_modules` and the
  like. The changed and untracked files are then copied by SHA-256 into
  `<data>/checkpoints/<folder key>/objects`, beside the turn if need be: a file whose change time is
  past the listing is not copied but named as skipped. A snapshot per message (`snapshots/<session>/
e-<entry>.json.gz`) names them. Nothing is written into the user's repository or index.
  Limits: 16 MiB a file, 5000 files and 128 MiB of new copies a checkpoint, 8 s for the listing
  (a turn waits no longer and goes without one) and 1.5 s more for the copies, which then go on
  beside it; 100 checkpoints and 5 backups per session and folder, 30 days, 2 GiB per folder.
  Settings › 功能管理 › 回退时还原文件 (`fileCheckpoints`) turns Kite's checkpoints off with the
  dialog's files part and `sessions.restoreFiles` / `sessions.undoRewindFiles`. Trimming and sweeping follow a checkpoint, a restore and a
  session's delete, never a timer.
- Safety: a restore touches only paths both snapshots know; one either did not keep (ignored, too
  large, changing while copied) stays as it is, and so does anything in the way (a folder, a link).
  It refuses while another session's turn runs in an overlapping folder, and when the files changed
  since the preview (`ChangedSincePreview`, by the token). Before writing it keeps the files as they
  were as a backup snapshot, which 撤销还原 restores (`sessions.undoRewindFiles`). Files are written
  beside themselves and renamed into place; a clean file of HEAD comes back from the stored blob
  with the line endings the file has now, or through `cat-file --filters` when it is gone or Git
  LFS keeps it.
- Cost, measured on this repository (3366 files, Windows, Defender on): a checkpoint in a
  repository lists in 80 to 140 ms and keeps under 1 KiB when little changed; outside a repository
  the first copies everything (5.8 s for 35 MB, beside the turn), the next ones about 250 ms.
- Files: `src/agent-host/file-checkpoints/{git,snapshot,plan,store}.ts` (+ `store.test.ts`), the
  `sessions.rewindPreview`, `sessions.restoreFiles` and `sessions.undoRewindFiles` requests
  (`shared/agent-host.ts`, `validate.ts`, `host.ts`), the fallback in `sessions.ts` (`rewind`,
  `putBack`, `cutAgentSession`), `features/session/entries/rewind-files.tsx`, `edit-confirm.tsx`,
  `edit-from-here.tsx`, `message-actions.tsx`,
  `takeover-entry.tsx`, `rewind` in `locales/*/session.json`, and on the phone
  `components/RewindDialog.tsx`, `UserMessage.tsx` and `app/session/[id].tsx`. Tests: `store.test.ts`
  (round trips on temp folders, refusals, sweeping), `session-revert.test.ts` (files through the
  host), `session-rewind.test.ts` (the new session for an older Codex thread) and
  `validate.test.ts`.

### Feature switches (更多选项, formerly 功能管理)

Since the 2026-12-07 consolidation the page is Settings › 更多选项 (More options, section id
`features`): it opens with General's rows few people change (继续时发的话, 卡住提醒, 大纲摘要, the
prompt cache notice, auto-expand depth, collapse after a turn, link previews; their catalog entries
keep their `general.*` ids with `section: 'features'`, group `features.groups.more`), so General keeps
what most people set, and the web client shows those rows but not the switches (`web-sections.ts`).
Below them it lists Kite's big optional features, each with a switch and one line. A feature
turned off has its entry points hidden, in the window and on paired phones, and its code neither
loaded nor run; agents are not offered its MCP tools and the agent host refuses its methods. Every
feature is on by default but 后台读网页, which downloads a program and so waits for the user's own
yes (`offByDefault`), and each takes effect at once, both ways, without a restart (code a
feature already loaded leaves memory at the next launch).

| Feature (id)                           | Off, it stops                                                                                                                           |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 看板 (`board`)                         | the Overview's board view (now lazily loaded), the rows' column mark, the session menus' 看板 ›, `set_board_status`                     |
| 定时任务 (`routines`)                  | the sidebar row, its pages and palette entries, the schedule's timer, event runs and the webhook listener; windows and phones read none |
| GitHub 自动化 (`github`)               | the issue inbox, the issue chips, routine triggers; the flow reads nothing, so no timer                                                 |
| 沙箱 (`sandbox`)                       | where a sandbox is chosen (Settings, project menu, New session); see below                                                              |
| Agent 同步 (`agentSync`)               | the Marketplace's Sync tab and `sync.*`                                                                                                 |
| 端口转发 (`portForwarding`)            | the browser's and the host page's Ports, a remote localhost through a forward, the terminal watch; forwards stop                        |
| 手机预览开发服务器 (`devPreview`)      | the phone's 开发服务器 entries; the remote host refuses `preview.open` and closes open previews                                         |
| 移动设备 (`devices`)                   | Settings › 移动设备, the devices pane and tabs, the `device_*` tools; main parks the device host and its polling                        |
| 浏览器点选元素 (`pickElement`)         | the browser pane's Annotate button; main refuses `browser:set-annotate` and every page leaves annotation mode                           |
| 密钥卡片 (`secrets`)                   | `request_secrets` and its line in Kite's MCP instructions                                                                               |
| Agent 改主题 (`agentTheme`)            | `read_theme`, `set_theme_colors` and their line                                                                                         |
| Agent 主动通知 (`agentNotify`)         | `notify` and its line in Kite's MCP instructions                                                                                        |
| 回退时还原文件 (`fileCheckpoints`)     | Kite's file checkpoints as each turn starts, the rewind dialog's files part, `sessions.restoreFiles`                                    |
| 后台读网页（Moli） (`webReader`)       | `read_web_page` and its line; off by default, and turning it on downloads Moli (below)                                                  |
| 稍后提醒与自动收起 (`sessionTidy`)     | the menus' 稍后提醒, 收起 and 永不收起, the 已推迟 and 已收起 groups, the settle rules; the host's timer and `sessions.snooze`/`settle` |
| 在输入框里引用会话 (`sessionMentions`) | sessions in the composer's `@` list and a row dropped on the box, on both apps                                                          |
| 简洁视图 (`zenView`)                   | the More menu's 工具调用, its Settings row and the phone's; every thread shows all                                                      |
| 会话的 MCP 服务器 (`mcpPanel`)         | the More menu's and the phone's MCP 服务器, the notices' link to it; `sessions.mcp`, `sessions.mcpAct`, `sessions.mcpLogin`             |

Computer use (电脑操控) already has its own switch (`computerUse.enabled`), so the page links to it
rather than repeating it. Next-message suggestions (建议下一条消息, `general.promptSuggestions`) have
their one row in Conversation and none here. These stay on for good, as Kite's core: sessions, the terminal, the
browser, Git, the Marketplace (it holds the workflow library, the only page for installed MCP
servers and skills and the Kettu MCP switch, and the code that hands agents Kite's own skills) and
artifacts (Kite's MCP server is the artifacts service itself, and workflow steps hand in their
documents and sharing are artifacts). A project's further folders stay
too: they are the project's own data, which a session works in, with nothing running at rest.

- One source of truth: `src/shared/features.ts` lists each feature with its id, its entry points
  (`<where>.<what>`, `phone.` for the phone's), the MCP tools by name or group, and the agent host
  methods it gates. Its name and line are `features.items.<id>.name` / `.description` in
  `locales/*/settings.json`; `FEATURE_GROUP` in `settings-catalog.ts` places its row on the page.
- The switches are `features` in the settings (`FeatureSettings`, one boolean an id), validated in
  main like every section (an unknown id or a value that is no boolean is refused; on load, an id
  the registry no longer has is dropped and a file from before has all on), sent to the agent host
  in `HostSettings.features` (absent from an older parent: all on). They are this computer's: a
  device's `settings.update` is refused as a client key. Paired phones read them, never change
  them: the remote host gets `remote-host:features`, puts `featuresOff` in each welcome (left out
  while all are on) and sends `{ type: 'features', off }` when they change.
- The sandbox's switch may turn off only while the default sandbox is 关闭 (main refuses it, the page
  holds the switch with why): hidden, new sessions would still start in it. A project or session
  that keeps a sandbox of its own keeps its menu and badge, so a sandbox is never invisible.
- Agents: `ArtifactService` takes `features`; `listedTools` leaves out a feature's tools and a call
  of one is refused with why; the guide's flags (`board`, `devices`, `secrets`, `theme`) drop their
  lines, the board's part of the sessions skill and the devices skill. A change replaces the
  prepared sessions, whose agents started with the old list. The catalog's rows of a feature that is
  off (`feature` on an entry, or its whole section) leave what the settings tools list, and each
  switch is a row agents may change, always through the user's card.

Adding a feature: add its entry to `FEATURES` (id, entries, tools or tool groups, methods) and its
two lines to both locales, place it in `FEATURE_GROUP`, then gate each place it shows with
`useEntry('<entry>')` (`entryShown` outside React; `useEntryOn` / `entryShownOnPhone` on the
phone), read heavy code with `import()` behind it, and stop what runs for it in the host's
`featuresChanged` (or main's `features` branch of `settings.onChange`). The type of `useEntry`
takes only entries the registry lists; the tools and methods follow from the registry alone, and
`service.test.ts` checks every tool it names is a real one.

Measured on the built app (2026-11-23, a test copy with 3 sessions and a routine, 3 launches each,
after 30 s idle and a GC): the shell came up in 1.3–2.1 s with all optional features off and
1.5–2.2 s with all on (median 1.30 s against 2.00 s, within the noise of the first launch);
renderer heap 20.3 MB off against 20.6–20.7 MB on, renderer private 113 MB against 117 MB, agent
host private 154 MB against 153 MB (no difference). At rest the features already cost little,
since most loaded lazily; what the switches save shows once one is used: the device host, which
starts once Settings › 移动设备 or the devices pane opens and polls for simulators every 5 s, holds
about 60 MB and never starts with 移动设备 off.

### Background web reading (后台读网页)

Agents' own web fetch tools read the HTML a server sends, so a page that renders with JavaScript
comes back as an empty shell. `read_web_page`, a tool of Kite's MCP server, reads such a page in
the background with [Moli](https://github.com/lexmount/moli), a headless browser for agents in Rust
(Apache-2.0 OR MIT; its archive also carries Chromium's BSD-3-Clause and Selenium's notice), and
returns it as text. Kite's visible browser stays the way to check the user's own app or a page that
needs a sign-in; agents are told to use their own web tools first.

- Fetched on demand, never bundled: `src/agent-host/web-reader/release.ts` pins v1.1.27's archive
  for each system (Windows, macOS, Linux; x64 and arm64; none on musl) with its size and SHA-256 as
  GitHub lists them. Nothing is downloaded until the user turns 后台读网页 on, from Settings ›
  功能管理 or Settings › 浏览器 › 后台读网页 (both ask first in a dialog that names the 42 MB and
  where it comes from), or an agent proposes the switch with `change_settings`, which always asks
  in the user's card (the switch's line names the size too). `install.ts` streams the archive from
  github.com the way Kite's own downloads go (Advanced › Proxy, else the environment's proxy, else
  directly; never an agent's node) into `<userData>/runtimes/moli/.partial-*/`, refuses one whose
  SHA-256 or size differs from the pinned ones (deleted, nothing installed), extracts it with the
  system's tar, requires `moli --version` to say 1.1.27 and renames it into
  `runtimes/moli/1.1.27/` with its `kite-moli.json` (about 104 MB on disk on Windows x64).
  Progress reaches the windows in `webReader.changed`; `webReader.remove` (删除 Moli，释放 X MB)
  deletes it and the page turns the switch off. The `webReader.*` methods are the windows' alone.
- Nothing runs at rest: the status is read from the record when Settings first asks, and each read
  is one `moli fetch` process that ends with it (about 0.1 s to start and read a local page), at
  most two at a time. A warm `moli serve` was not needed.
- The tool: `url` (http or https only, no credentials in it), `format` (`markdown`; `text`, the
  visible text; `semantic`, Moli's semantic tree without its node ids), `selector` (only the
  matching elements, handed to the page as a JSON string on stdin), `max_chars` (40,000 by
  default, 1,000 to 200,000; Moli's output is read up to 4 bytes a character and the process is
  ended past it), `wait_for_js` (true: `--wait domstable`; false: `--wait load`),
  `wait_for_selector` and `timeout_seconds` (10 by default, 3 to 60; a page still changing then is
  returned as it is). The answer says what it is and holds the page between
  `<untrusted-web-page boundary="<random>">` markers, labelled as untrusted data from the web, not
  instructions; an HTTP error status is said with the page the server sent.
- Network: Moli's environment loses every proxy variable and `MOLI_*`, and the flags name the
  agent's own way out, read from the agent's environment as its commands get it: its Agent network
  node's listener, else Kite's proxy, else directly. The local network's ranges (10/8, 172.16/12,
  192.168/16, 169.254/16, 100.64/10, 0/8, fd00::/8, fe80::/10) and this computer (127/8, ::1) are
  blocked with `--block-cidrs` for every request the page makes, its redirects included, by the
  address a name resolves to. Not Moli's `--block-private-networks`: it also blocks
  198.18.0.0/15, which a Clash, sing-box or Karing TUN answers every name with in fake-ip mode, so
  every read through one failed (seen on the owner's computer).
- What it may read (`policy.ts`): Moli runs on the computer outside any sandbox, with the user's
  network position, where Kite's MCP server, mihomo's API and other local services listen. So the
  tool refuses this computer and the local network, as addresses (also `127.1`, a decimal or a
  mapped IPv6 one) and as names (`localhost`, a name without a dot, `.local`, `.lan`, `.internal`,
  `.home.arpa`, `.ts.net`), but for the session's own worktree ports (KITE_PORT), where its dev
  servers run; those reads may reach the loopback, still not the local network. Another local page
  goes to Kite's browser (`browser_navigate`), as the refusal says. A container session is refused
  (Moli would go around the container's network limits; such a session gets no MCP servers
  anyway), and so is a sandbox whose commands are off the network (`none`); with `agent` the read
  must go through the agent's node and reaches no local port.
- Agents: the tool is in the `browser` group, listed only while the switch is on (a change replaces
  the prepared sessions), never allowed without asking, and the MCP instructions get one line
  (the `webReader` guide flag): read_web_page for a page the agent's own fetch fails on.
- Measured on the owner's computer (2026-11-23, Windows 11, Moli 1.1.27 against Kite's built-in
  browser in a test copy driven by the fake agent; 10 local test pages and 5 public documentation
  pages: MDN Array.map, react.dev useState, Python asyncio-task, Node.js fs, Electron
  WebContentsView). Both read all 15. Moli's default (`domstable`): local pages 0.47–0.50 s, 1.4
  and 1.7 s for the two that render late, peak working set 30–42 MB; public pages 3.3–5.5 s and
  10.2 s on react.dev, peak 55–103 MB but 474 MB on react.dev, whose scripts keep running to the
  limit. With `wait_for_js: false`: 0.09–0.13 s locally (missing what renders after the load) and
  1.9–2.9 s for the public pages, with the same text but on MDN (26.7k against 35k characters).
  Kite's browser (navigate and snapshot): 0.63–1.47 s locally and 1.7–5.5 s for the public pages;
  its page's renderer held 135–148 MB (28–41 MB private) locally and 161–248 MB (54–142 MB private)
  for the public pages, kept while the tab is open; its snapshot stops at 2,000 lines (79k
  characters of Node's fs page, of which Moli read 465k). Moli leaves out what is inside an iframe
  and, in Markdown, the kinds of a form's fields (`semantic` keeps them). So it is not faster than
  the visible browser for documentation; what it brings is a read in the background that needs no
  tab, no site card and no visible pane, in plain Markdown, at a lower memory cost that ends with
  the read.

Huli's own files: `src/shared/web-reader.ts`, `src/agent-host/web-reader/` (`release.ts`,
`install.ts`, `policy.ts`, `fetch.ts`, `tools.ts`, `service.ts`, `web-reader.test.ts`),
`src/renderer/src/stores/web-reader.ts` and `features/settings/web-reader-rows.tsx`. Hooks:
`features.ts` (`webReader`, `offByDefault`), `settings-catalog.ts` (`browser.web-reader`,
`FEATURE_GROUP`), `agent-host.ts`, `host-request-limits.ts`, `remote/allow-list.ts`,
`agent-host/validate.ts`, `host.ts`, `sessions.ts` (`webReadPlace`), `artifacts/service.ts`,
`guide/guide.ts` and `topics.ts`, `bootstrap.ts`, `section-defs.tsx`, `features-section.tsx`, and
the `webReader` keys of `locales/*/{settings,host}.json`. Tests: a download refused on a SHA-256 or
size mismatch, the arguments and addresses, the command line and environment, the cut and the
untrusted wrapping, and the feature gate (`web-reader.test.ts`, `service.test.ts`).

### Agent notifications (Agent 主动通知)

Kite's MCP server has `notify` (`src/agent-host/notify-tool.ts`): a title and a short body, which
the host raises as the session's attention of kind `note` (`sessions.noteToUser`). It so goes
where a finished turn's notice goes: main's desktop notification (under Settings › 通知 › Agent
主动通知, `notifications.agentNotes`, on by default and shown while the feature is), the phones'
push (`choices.turnEnded`, the notification extension's `note` with the reply action of a
finished turn) and the island, unless the session is muted (below).

The session's mute (静音通知, in the desktop's row and More menus and the phone's): the host keeps
it with the session (`SessionRecord.muted`, `SessionSummary.muted`, absent from older hosts,
set by `sessions.setMuted`) and drops a muted session's `turn-ended` and `note` attention at
the source (`SessionManager.attention`), so no window, island, web client, phone push or chat
bridge hears of them; approvals and questions (`permission`), errors and stalls still notify, as
the menu's line under the item says. A muted row in the sidebar shows a small bell. The phone
mutes on the computer when it keeps mutes, else on its own list as before
(`mobile/src/push/muted.ts`, quiet in the notification extension, every kind); a session of that
list on a computer that keeps mutes moves to the computer after a sync (`liftMuted`) and leaves
the list. A muted session never takes the Lock Screen's activity on the phone, as before. Tests:
the stored fields (`storage.test.ts`, `sessions.test.ts`), the requests (`validate.test.ts`) and
the later mark (`recap.test.ts`).
The text is cut to one plain line (80 and 300 characters, control and reordering marks out) and is
never drawn as Markdown. A session may send 3 a minute and 30 an hour (`WindowLimiter`, which runs
nothing between calls); a refused call says how long to wait. Kite's instructions say to use it
only when the user asked to be told or long work finished. Settings › 功能管理 › Agent 主动通知
turns the tool and its line off. Tests: `notify-tool.test.ts`.

### Routine webhooks (定时任务 Webhook)

A routine's trigger may be `{ kind: 'webhook', schedule }` (the schedule kept for older clients and
a switch back; the phone keeps the trigger and edits only the schedule). The agent host's
`WebhookListener` (`src/agent-host/routines/webhooks.ts`) listens on `127.0.0.1` alone, on
Settings › 高级 › 定时任务 Webhook 端口 (`webhooks.port`, 47811 by default), and only while an enabled
routine runs on its webhook and routines are on: `routineTriggersChanged` syncs it, so nothing
polls. A request is `POST /routines/<id>`; it is refused with an `Origin` header (a web page) or a
`Host` other than the loopback's (a rebound name), and needs the routine's secret in
`X-Kite-Secret` or `sha256=` and the HMAC-SHA256 of the body in `X-Kite-Signature-256` (or
GitHub's `X-Hub-Signature-256`), compared in constant time. Bodies are capped at 64 KiB (413),
each routine takes 6 requests a minute and 60 an hour (429 with `Retry-After`), and 20 wrong
secrets a minute make every request wait. The run's prompt is the routine's own and then the body
between `<untrusted-webhook-body boundary="...">` markers with a random boundary, after a line
that says it is untrusted data (`routines.webhookHeader`); a body that is not UTF-8 shows its size.
A run already active answers 409.

Each routine's secret is 32 random bytes in base64url, made by the host on
`routines.webhookSecret` (windows only: `WINDOW_ONLY` in `remote/allow-list.ts`), answered that once
and shown in the routine page's dialog, then sent to main as `host:webhook-secret`, which keeps it
in `market-keys.json` (`webhookSecrets`, encrypted by the system, as API keys are) and pushes it
back with `host:market-keys`; the daemon keeps it in its own key file. A routine deleted or moved
off its webhook forgets its secret. The routine page shows the address, whether it listens or why
not, and Make secret / Make new secret.

Out of scope, a follow-up: reaching a webhook from the internet, as through the Kite Cloud relay;
today only programs on the same computer can.

Tests: `webhooks.test.ts` (secret, signature, the refusals, the limits, the untrusted block and
the listener), `validate.test.ts`, `allow-list.test.ts`, `market-keys.test.ts`.

### Keyboard shortcuts (快捷键)

Since the 2026-12-10 merge the engine is Kettu's (#4757): `src/shared/shortcuts.ts` lists the
rebindable shortcuts (`CUSTOMIZABLE_SHORTCUTS`), `settings.shortcuts.overrides` holds the rebound
ones, and Kettu's validation, conflict check against the built-in keys, menu accelerators and focus
rules run them. Kite adds five rebindable ids: side panel (Mod+Alt+B), find in session (Mod+F),
add files (Mod+U), the + menu (Mod+Shift+A) and new terminal (Ctrl+Shift+`), taken off Kettu's
built-in list; Mod+R everywhere and Mod+Space on macOS stay reserved. Kettu's focus rules apply to
them too, so Mod+Alt+B no longer runs inside a text field, the Files pane's editor or a macOS
terminal.

Settings › 快捷键 (`shortcuts-section.tsx`) is Kettu's section with Kite's global screenshot hotkey
first and the keys that stay last (`shortcut-rows.tsx`). The screenshot hotkey needs two modifiers
or a function key and refuses keys any shortcut, rebindable or built-in, or the computer-use stop
key holds; no shortcut may take its keys either (`findShortcutConflict`'s `screenshot`). It lives in
`keyboard.screenshot`, written to this computer's settings only, and the page is the desktop's
alone. A file with Kite's old `keyboard.shortcuts` is read into `shortcuts.overrides` unless it
already has overrides (`parseSettingsFile` in `settings-schema.ts`). Artifact and browser pages pass
Kite's five on to the window only once rebound (`FORWARDED_WHEN_CUSTOMIZED` in
`artifacts/guards.ts`), so a page keeps Mod+F by default. `lib/shortcut-keys.ts` is a thin Kite
adapter over Kettu's `lib/shortcuts.ts` for the menus, tooltips and handlers that read it. Tests:
the settings check (`settings.test.ts`) and the guards (`guards.test.ts`).

### Screenshot to session and the mini window (截图发到会话、小窗)

The global screenshot hotkey (`keyboard.screenshot`, off until set in Settings › 快捷键, two
modifiers or a function key) is registered with `globalShortcut` only while set, and never in a
test copy (`src/main/screen-capture.ts`). A press captures the display under the pointer with
`desktopCapturer`, freezes it in a window of Kite's own over that display (`capture.html`, plain
DOM, its own preload `src/preload/capture.ts`, CSP), where the user drags out a region; Esc, a
right click or leaving the window cancels. Main crops the capture itself (the page only shows a
JPEG of it), and sends the PNG to the main window (`capture:shot`), which attaches it to the
session in view, or opens New session and attaches it there
(`features/session/composer/screenshots.ts`). macOS asks for screen recording the first time; an
empty capture is logged and dropped.

The mini window (`src/main/mini-window.ts`, page `mini.html` and `features/mini/`) is a small
always-on-top window that follows one session: its status (working, waiting for you, needs
attention, done), its last reply's first line, and a box to reply in (`sessions.queue`, so a reply
during a turn waits; Enter sends, never mid-composition). It opens from a session's menu
(在小窗中打开) and the tray (小窗, on the latest session), is made only then and destroyed on close.
Its preload (`src/preload/mini.ts`) exposes settings and themes, three host methods
(`MINI_HOST_METHODS`) and its own calls; main takes from its page only `MINI_CHANNELS`, by its
window (`markOwnPage`) or its URL, and from the overlay only `CAPTURE_CHANNELS`; the window's page
may open the mini window but never send those pages' calls. It reads the session on open and
then follows `session.summary` events. Tests: `ipc.test.ts`, `capture.test.ts`.

### The Plugins tab's directory (插件页的社区插件)

The Plugins tab lists plugin repositories on GitHub, a section each with its trust label (官方 /
社区) and repository, searchable together; what is installed shows its check. Since 2026-12-09 the
Kettu Marketplace's own plugins follow them (see Kettu's public Marketplace below), after the ones
that install; its official ones may also be in KettuAI/plugins, and the two are listed apart.

- Sources: `src/agent-host/marketplace/plugin-sources.ts`, a list the owner may edit, each checked
  to exist, be maintained and be licensed for listing. On 2026-11-26: KettuAI/plugins (MIT,
  Kettu's own plugins, a folder each with its plugin.json), anthropics/claude-plugins-official and
  anthropics/claude-plugins-community (Apache-2.0, Claude Code's official and community
  marketplaces, the ones Kite added to Claude Code before Kettu's #2466), obra/superpowers-marketplace
  and wshobson/agents (MIT). openai/plugins, Codex's own marketplace, has no license at its root,
  so it is left out.
- Reading (`plugin-directory.ts`): only when the tab opens, at most once every ten minutes
  (`CHECK_MS`), or on 刷新. Each repository's branch commit is asked of GitHub's API with the last
  ETag; only a moved commit downloads the list again: `.claude-plugin/marketplace.json` from the
  raw host at that commit, or the tarball for Kettu's folders. Requests go through the host's
  proxy (`proxyFetch`). The lists are kept in `state/market-plugin-directory.json` (2 to 3 MB)
  and in the host's memory for two minutes after the last request; the tab drops its copy when it
  closes. The module loads at the first request.
- Parsing (`plugin-catalog.ts`) treats a marketplace file as untrusted: 8 MB at most, every field
  checked and cut, a relative source joined under the repository and refused if it could leave it,
  and only github.com sources kept (`owner/repo`, `url`, `github` and `git-subdir`), at the
  commit the marketplace pins, else its ref; a relative one is pinned at the marketplace's commit.
  npm and command sources are left out and counted.
- Install: Install runs `plugins.inspect` with `catalog` naming the entry, which the host reads
  from its own copy; the folder is a GitHub tarball at that commit, unpacked in memory with
  `tarball.ts`'s checks (no link, nothing outside its folder, bounded in size and count). A Claude
  Code or Codex plugin is converted in memory by `plugins/convert.ts`: a marketplace entry with
  `strict: false`, or a folder without `.claude-plugin/plugin.json`, gives the manifest. The
  consent card lists what it adds, its MCP servers' commands, and what the conversion left out
  (hooks) or changed; one that carries nothing keeps Install off. Nothing runs before the user
  installs it. A plugin installed at a commit never auto-updates; installing it again from the tab
  replaces it.
- Add › A plugin from GitHub is Kettu's dialog since 2026-12-27 and takes one plugin's link; a
  marketplace's plugins are picked in the directory, 24 a page. A folder that is a skill or a marketplace says so instead of
  failing with invalid_params (the owner's failed Add on 11-26 was most likely a skill folder).
- The phone's Marketplace has no plugin pages since the 11-25 merge; it still lists none.

### Device recordings and diagnostics (录屏、截图对比、诊断)

Beyond Kettu's `device_*` tools, agents get agent-device's (0.21.41) recording, screenshot diff,
network and memory commands, and a few readings of the platforms' own tools, for an app under test
on an iOS simulator, an Android emulator or phone (and, where noted, an iPhone).

- `device_record_start` / `device_record_stop`: `record start` into
  `<session folder>/.kite/device/recordings/<name or time>.mp4` (the app's scope once the session
  launched an app, the whole screen before). The device host stops it itself after 3 minutes
  (`MAX_DEVICE_RECORDING_MS`, a timer that exists only while recording), when the session ends,
  when the device is closed, moved or shut down, and when the host quits (waiting 3 s). The stop
  links the video as a `resource_link` with a `file:` URI, which `toolMedia` in `named.ts` shows
  under the call as it shows a diff's files.
- `device_screenshot_compare`: `screenshot --normalize-status-bar` (simulators and Android) into
  `.kite/device/shots/`, then agent-device's own `diff screenshot` against a baseline .png the
  agent names in the session folder (saved from this shot when it does not exist yet; `update`
  replaces it) or the session's previous shot. It answers the share of differing pixels and the
  regions, with the diff image from `.kite/device/diffs/` inline up to 4 MB. No pixel code of
  Kite's own: agent-device's diff scales a shot of another size and runs on Windows too.
- `device_logs` reads the file `logs path --json` names, from its end, and adds the crash reports
  of the app the session launched, since its launch: Android's crash buffer (`adb logcat -b crash
-d -v epoch -t 2000`, grouped by pid, kept when they name the package), an iOS simulator's
  `.ips` files in `~/Library/Logs/DiagnosticReports` (its bundle id, and its process path naming
  the simulator's UDID). An iPhone's crash reports are not read.
- `device_network` is agent-device's `network dump` (requests parsed from the app's log, so only
  an app that logs them shows any; the first call starts the capture). `device_perf` is
  `perf memory sample` plus a CPU reading of Kite's own over one second: on Android two reads of
  `/proc/<pid>/stat` and `/proc/uptime` in one `adb shell` built from the pid alone, on a simulator
  `ps -o time=` of the app's process on the Mac. No CPU for an iPhone. `device_push` is `push`
  (simulators and Android; iPhones refuse), `device_reset_app` is `settings clear-app-state` (and
  `reset-keychain clear` for a simulator), `device_set_permission` takes `reset` and `all`.
- What may be written: only under `.kite/device` in the folder the session works in, made with a
  `.gitignore` of `*`, and the baselines the agent names there. `captures.ts` resolves every path
  through the folder's real path and refuses one a link leads out of. The agent host checks every
  argument first (`tools.ts`): names and baselines are plain relative names, payloads are checked
  for the device's platform (an APNs payload with `aps`, or an Android broadcast's action,
  receiver and plain extras; 4 KB at most), and the agent's words go after `--`.
- Answers are capped at 48 KB of text with a `structuredContent` copy. Tests: the arguments, the
  command lines, the session folder's bounds (`tools.test.ts`, `agent.test.ts`).
- agent-device's own files go to `<data>/agent-device`: its config and plugins
  (`AGENT_DEVICE_HOME`) and its daemon, the daemon's log and the sessions' request logs
  (`AGENT_DEVICE_STATE_DIR`). Two stay in the user's home: the CLI's failure logs, hard-coded to
  `os.homedir()/.agent-device/logs` (only `HOME` or `USERPROFILE` moves them, which adb, the
  emulator and Xcode read too), and the device claims, shared on purpose with other agent-device
  users.

### Traffic with images in the context (流量估算算上图片)

The traffic estimate (`src/shared/traffic.ts`, its formula in the comment at the top) counts the
images in the agent's context by their size as base64 rather than by the ~1.6K tokens an image
counts as: a request uploads `max(0, tokens - images x 1600) x 4 + the images' base64`.

- The agent host counts them (`imagesInContext`): the prompts' sent image attachments, the tool
  results' and replies' images since the latest completed compaction (or a takeover). An inline
  image is its base64's length; one the thread store keeps by hash takes the size its `media` row
  (or a version 9 `blobs` row's `length(data)`) records, which `ThreadDb.load` reads with the thread
  (`imageSizes`), never the bytes. It counts again only for a patch `touchesImages` says can change
  them, after a replay and when a stored thread goes live; no timer.
- Each `request` effect adds the images in the context then to `SessionView.images.sent` and
  `sentBytes`, stored with the session view; a turn whose agent reports no request counts one.
- The usage database's version 4 adds `images` and `image_bytes` to its rows and buckets: Kite's
  record puts a turn's on its first row, and the Claude Code log reader gives each request the images
  its log's context held then (prompts and tool results since the last `compact_boundary`, not a
  sidechain's), its cursor keeping them between reads. Rows before version 4, other agents' logs and
  a log's images before its cursor at the upgrade count none.
- Shown in the context card (per request, its images apart), the composer's hint (also from 2 MB
  per request, offering to compact, which drops old images, or hand off), the Usage page's
  traffic, and the phone's context sheet. Limits: images Claude Code clears from old tool results
  on its own, and a session's images before it went live with this host, are not seen.
- The fake agent's `/image-context --shots <n>` puts screenshots of ~640 KB of base64 in the context.

## Merging Kettu

What every merge of Kettu's main follows, whether the nightly `huli-sync.yml` makes it or, after a
conflict, someone on a branch:

- `src/main/update-keys.json` keeps Kite's `release` and `sources` keys and takes Kettu's
  `harnesses`.
- `git grep` for Kettu's domain (`kettu` dot `sh`) must find no more lines than
  before: 185 after the 2026-11-23 merge and again after the 2026-11-24 and 2026-11-25 ones, 184
  after the 2026-11-26 one and 185 after the 2026-11-28, 2026-11-29, 2026-12-04 and 2026-12-05 ones and 180 after the 2026-12-06 and 2026-12-09 ones, 181 while Kettu's public Marketplace was read (`KETTU_MARKET_URL`), 179 after the 2026-12-10 one (190 when the pattern leaves its dot unescaped, which also matches `window.kettu.shell` and `.sharing`), 170 after the 2026-12-12 one (182 unescaped), 221 after the 2026-12-15 one (236 unescaped, 112 outside tests; only the latter must not grow since, see that merge's notes), 245 after the 2026-12-16 one (265 unescaped, 113 outside tests, the new one a `window.kettu.shell` call) and 279 after the 2026-12-18 one (299 unescaped, 122 outside tests: two partner links for `hrouter`, two unused `sourceMetaMirror` locale strings, two `COMMUNITY_PUBLISHING`-gated publish URLs, and one `window.kettu.shell` call), its dot also matching the code's `window.kettu` shell calls and names such as the sharing partition's. New code that calls
  Kettu's services points at Kite Cloud or stays off, except what the owner opened on 2026-12-15
  (the provider presets, the partner links) and the public Marketplace reads below; a test that spells out its download service
  as a place of its own takes one of its own (`downloads.example`); Kettu's own Android download
  lines stay out of the READMEs.
- `node tools/huli/rebrand.mjs --no-update-path`, then the tree put back: a `no longer holds …`
  warning means upstream changed a spelling `CODE` lists; add the new one there.
- Kettu's scheduled workflows run only in `KettuAI/Kettu` (`if: github.repository == ...`).
- Test `HostSettings` objects carry every field of both sides (Kite's `claudeTestEntrypoint`,
  `claudeRuns`, `promptSuggestions`, `agentNetwork`, …; Kettu's `continueAfterLimit`,
  `agentPasswords`, …).
- The thread database: Kite's schema 10 is `MEDIA`, so each of Kettu's migrations takes the next
  number up, and `SCHEMA_VERSION` with them (Kettu's 10–15 are Kite's 11–16: `ORIGINS`,
  `SET_ASIDE`, `ARTIFACT_SEEN`, `TOKENS_APART`, `ARTIFACT_OWNER`, `ARTIFACT_COMMENT_SENT`; Kettu's
  16 is Kite's 17, `AUTOFIX_WATCHES`; Kettu's 17 is Kite's 18, `MAINTENANCE_STATE`; Kettu's 18 and
  19, the comment batches, are Kite's 19 and 20; Kettu's 20 is Kite's 21), and so does a
  test that builds a database at the version before one (`schemaAt(16)` for `AUTOFIX_WATCHES`,
  `schemaAt(17)` for `MAINTENANCE_STATE`). Never renumber a migration an installed Kite has run.
- The usage database: Kite's schema 4 is the image columns (`addImageColumns`), so a usage migration
  of Kettu's takes the next number up, and `SCHEMA_VERSION` with it (Kettu's 4, the cost column, is
  Kite's 5, `UPGRADE_4`, its 5, Antigravity's placeholder models, Kite's 6, and its 6,
  Antigravity's accounts, Kite's 7; Kettu's 7, the local gateway, was never Kite's, and its 8,
  which removes it, is Kite's 8; from 9 on both count the same, 11 since the 2026-12-30 merge);
  `addImageColumns` and the cost upgrade each add only what is
  missing, so a Kite 3 to 7 file and a Kettu 4 to 8 file all upgrade.
- Code of Kettu's that lists the kinds of a union Kite extended drops Kite's: `coalescePatches`
  dropped Kite's `entry.remove` until it got its case. Read such switches in a merge's diff.
- `src/main/index.ts` ↔ `src/main/app.ts` parity: Kite keeps `src/main/index.ts` as a thin
  `import('./app')` wrapper and puts desktop startup in `src/main/app.ts`. After every merge, diff
  upstream's `src/main/index.ts` across the merged range and propagate every new optional callback,
  guard or startup hook into `src/main/app.ts` (except Kettu-only `betaVerification.start()`),
  since optional deps fail silently when omitted.
- `HostContract` / `HostEvent` ↔ guest & demo parity: audit every new host method and event against
  `src/shared/remote/guest.ts`, `src/agent-host/guests.ts`, `src/shared/remote/demo.ts`, and any
  new interactive confirmation service (owner-only cards must use `PortHub.ownerInteractivePorts()`
  and `isOwnerInteractivePort()` rather than generic `interactivePorts()`).

Where both had built the same thing, as the 2026-11-23 merge settled it:

- `src/shared/run-groups.ts` is best of N's; `src/shared/session-groups.ts` is Kettu's (the menu
  bar panel and the notch island). `src/agent-host/claude/mapper-huli.test.ts` is Kite's beside
  Kettu's `mapper.test.ts`.
- `src/shared/turn-phase.ts` serves both: `TurnPhase` has `question`, while `TurnWork`, the
  summary's `working` that phones read, keeps `approval`.
- Plan limits: Kettu's `notifications.planLimits` is the one switch (a file's old
  `notifications.limits` carries into it). Kettu's `LimitNotices` send the notification and the
  island's pop; Kite's `PlanAlerts` only broadcast `agents.limitAlert`, the window's toast with
  View usage and Switch agent and the phone's alert. `pushedAttention` pushes a limit at 90%,
  used up or running out early to phones (Kettu's pushes none), its window read from the notice's
  key.
- DeepSeek Harness's balance is Kite's (see its section); Kettu's `dsh/balance.ts` and its rows
  are left out.
- A file chip's menu is Kite's `FileLinkMenu`; Kettu's `FileChip` menu is left out.
- A session's sign-in notice is Kite's, gone once the session no longer waits; Kettu's "Signed in
  to …" notice is left out.
- The Git pane of a project with further folders shows one repository, picked at its top
  (`git/pane/git-repos.tsx`, `useViewStore.gitRoot`); a further folder's branch link opens it.
- Sidebar pages: a hidden page only leaves the sidebar and stays in search; a page whose feature
  is off (`sidebar.routines`) is never listed, and Settings › Appearance holds its switch off with
  a link to 功能管理 (`lib/features.ts` `pageFeatureOn`).
- Comments: Kettu's passage comments and Kite's diff and page notes are separate lists over the
  composer, and its Send sends both.
- Maths: the app's rule (Kettu's single `$`, `\(` and `\[`) is the PDF export's too.
- Edit from here is Kettu's, and a refused turn's Edit message uses it; Kite's Undo (reverting the
  latest turn) was retired on 2026-12-07.
- The notch island (macOS) never runs in a test copy (`KITE_TEST_WINDOW`).
- `.github/ISSUE_TEMPLATE` leaves out Kettu's lines on earning points with a Kettu account.

And as the 2026-11-24 merge settled it:

- Antigravity's sub-agents are Kettu's (`acp/agy-subagents.ts`: agy's conversation store and a
  `session/load` of each child in its parent's process, agy 1.5.15 on); Kite's reader of agy's
  brain folder is gone. Its questions are Kettu's `acp/agy-questions.ts` (1.5.15 on); Kite's
  `acp/elicitation.ts` keeps the form and page cards of every other form, an older agy's ask
  among them, so every agent is told it takes forms.
- agy's own tools are named as the thread draws them (`entries/agy-tools.ts`, Kettu's), which
  also names `define_subagent`, `generate_image` and `finish` for Kite; the host keeps agy's
  "Run <tool>" title and adds the message, prompt or result as the call's content when it shows
  none, and `toolSummary` as its description.
- The Risky label: the host marks `risky` as Kettu does; the card follows Kite's level
  (`permission.risk`, high as destructive) where the host gives one, since its high level holds
  every request `risky` marks, and `risky` otherwise.
- The composer's model picker is affectUI's as Kettu restored it, without Kite's plan and balance
  note; Kite's rows (`actions`, such as the API profile) come before Switch agent.
- A device in the foreground is Kettu's `foreground` (the server's `inFront` is gone); the
  notifier's Live Activities read it. A turn's Live Activity never goes to a browser's Web Push.
- After a plan limit, Kite's resume (`limit-resume.ts`, `supervisor.resumeAfterLimit`) is the
  one engine: `hostSettings` hands the agent host `continueAfterLimit: false`, so Kettu's
  continuation never runs, and its Settings row and catalog entry are left out.
- `claude/sdk.ts` imports nothing of Kite's either (the harness checks compile it alone), so it
  holds `ClaudeSandboxOption`, which `sandbox/native.ts` takes from it.

And as the 2026-11-25 merge settled it:

- Main's entry `src/main/index.ts` only loads `./app`: Kettu's changes to its `index.ts` go into
  `src/main/app.ts` (three-way, with the merge base's `index.ts` as base).
- The side panel is Kettu's one tab row (#2390) with files, diffs and artifacts as tabs (#2408).
  Kite's workers pane is a tab of the row (`SINGLE_TABS`, `surface-rows.ts`) and, in a manager
  session, the bar's first button; the devices and workers rows follow Settings › Features; the
  side chat's row shows its rebound keys. The board and the side chat are tabs, so Kite's rails
  beside the thread are gone; the board's pane keeps the processes' refresh.
- A diff tab keeps Kite's review findings, line comments and Review changes: `DocPane` hands
  `DiffPreview` the panel's session. Kettu's Open file replaces Kite's Diff/File toggle.
- A project's further folders: a file or diff tab opened from the Files or Git pane's other folder
  carries that folder as `root` (`DocTarget`, `docRoot` in `stores/view.ts`; `panelIn` in
  `stores/files.ts` takes the panel whose `filesRoot` or `gitRoot` it is), and reads from there.
- Next-message suggestions (#2412) are Kite's engine (`claude/connection.ts` `suggested`, the
  `PromptSuggestion` with its id, the ghost in the composer, the phone's chip); Kettu's effect,
  `SessionOptions.suggestions` and its editor facet are left out, and so are its tests of them.
  Its Conversation row and catalog entry are the one switch (`general.promptSuggestions`); Kite's
  row on Claude Code's page is gone.
- Plan limits are Kettu's cards (#2483) with its Used/Left switch; Kite's pace tick sits on each
  card's bar, and another provider's account shows no plan chip.
- Kettu plugins (#2466) are taken whole. Kettu removed Claude Code and Codex plugins from the
  Marketplace (`claude-plugins.ts`, `codex-plugins.ts`), so Kite's Anthropic community
  marketplace went with them and the Community section lists the community's skills alone;
  `CodexRequest` moved to `codex/settings.ts`. A plugin's secrets are a fourth kind in the key
  store beside the profiles, project and webhook secrets. A plugin's denial runs before Kite's
  auto-approval of low risk; the composer's `@` list has sessions, then files, then plugin items.
  An agent's own note reaches a plugin's channel as a turn's end (`noticeKindOf`).
- A relay of its own (#2444): `remote.relay` is `'kettu' | 'own' | 'off'`; `'kettu'` is Huli
  Cloud's relay (`RELAY_URL`), the default, and a file's old `true` reads as it. Huli Cloud's
  address is never taken as the owner's own relay, as Kettu's is not.
- `session-router` keeps Kite's one read of `--help` for both flags; as Kettu's fix does, a read
  that failed, timed out or was killed is not kept.
- The thread database took no migration (still 14). New dependencies: `quickjs-emscripten-core`
  and `@jitl/quickjs-wasmfile-release-sync` (the plugin host); the lockfile keeps SheetJS's
  integrity, which Kettu's lost.

And as the 2026-11-26 merge settled it:

- Next-message suggestions beyond Claude Code (#2533) fill Kite's `PromptSuggestion`
  (`offerSuggestion` in `sessions.ts`: one cleaned line, an id). Only routes that send no request of
  their own stay (2026-12-27): Claude Code's own engine, and the hidden line that ends a Codex or
  Antigravity reply (`next-message.ts`). Kettu's forks, Codex's `thread/sample` and the
  `suggest_next_message` tool are out, and with them `general.otherAgentSuggestions`; other agents
  give no suggestion. A session pinned to one of those routes gets none until its context is new.
- Work that runs on after a turn (#2645) is Kettu's line, dots and row status (`stillRunning`);
  Kite's board, background tasks and the away host's status stay, and the concise thread never
  hides the line. Its dots are Kite's stepped Web Animations, not CSS animations.
- Codex releases a thread with `thread_unload_delay_secs: 0` on every thread (#2648), which is
  Kite's desktop-only MCP unload made one mechanism (`closedOrAfter` in `codex/connection.ts`).
- Claude Code's flag settings go in a file (#2642, `claude/flag-settings.ts`). The SDK refuses a
  `sandbox` option beside a settings path, so Kite's sandbox goes in that file
  (`flags.sandbox`) with the output style and the profile's variables; the folders stay a query
  option.
- Archived sessions (#2669) are Kettu's page with Kite's recycle-bin delete and Undo. Conversation
  export (#2531) is Kite's 导出 submenu; Kettu's single Markdown item is left out (its files stay,
  for `modelName`), so the web client has no export.
- A changed-file row's menu (#2681) is Kite's `FileLinkMenu` over Kettu's path model
  (`change-row-menu.ts`), so a chip and a row show one menu; Open in editor is Kettu's submenu.
- Side by side diffs (#2527): Kite's line notes read both gutters (`diff-notes/notes-layer.tsx`).
- Routine tools behind cards (#2649): an agent's delete sends the runs it drops to the recycle bin
  (`routine:<id>`), the tools keep webhook and GitHub triggers, and Settings › Features' Routines
  switch gates `create_routine`, `update_routine` and `run_routine`. A new routine waits at a plan
  limit (`DEFAULT_ON_LIMIT`).
- The browser's page size (#2554) and Kite's `browser_emulate`: an emulated device first, then the
  picked size, then the default. A dead window page (#2646) quits a test copy instead of asking.
- The usage page is Kettu's grid (#2621) with Kite's ranked sessions as a card, its pace tick,
  reset and balances; Kettu's cards show the prompt cache's saving, so Kite's footer went.
- Antigravity's Auto policy (#2697) gives a request its own risk, which the host folds into Kite's
  level (`withAgentRisk`: the higher of the two) and which Kite's auto-approval never allows alone;
  `PendingPermission` keeps Kite's `risk` and `reason` alone.
- Reports per message (#2640) are Kettu's `startedSessions.reports` limit in place of Kite's
  `REPORT_LIMIT`; delivery is still Kite's steering at `next` with merged reports.
- Remote offers (#2560): Huli Cloud lists no account's clients, so `RemoteOffers` is never
  eligible and reads nothing (`app.ts`) until it does.
- About's contact rows (#2501, #2570) are Kite's issue link alone; Kettu's email, X and WeChat rows
  and their catalog entries are left out. Kettu's contributors wall and app-label workflows run in
  `KettuAI/Kettu` only.
- Downloads through the proxy (#2535, #2551): archives, the ACP Registry and the harness manifest
  keep Kite's `node-runtime/transport`.
- Codex's fast mode (#2674) works through Kite's tiers (`priority` reads as a fast tier).
- The thread database took no migration (still 14). No new dependencies; the `@shadcn/react` patch
  changed, so a worktree needs its own install.

And as the 2026-11-28 merge settled it:

- The composer's live dock (#2959) is Kettu's; `computer-bar.tsx`, `still-running-line.tsx` and
  `control-label.tsx` are gone. Kite's elevated helper (a red `computer-elevated` row with its Stop),
  the administrator waiting card and a workflow's agents ("a workflow · 12 sub-agents") are rows and
  text of the dock (`live-dock-model.ts`, `session-live-dock.tsx`); its dots are Kite's stepped Web
  Animations. The status label's shimmer is left off, since it repaints all turn long.
- `liveTokens` (`src/shared/turn-usage.ts`): Claude's totals come only with a turn's result, so the
  context card of the desktop and the phone adds the finished requests of the turn that runs, from
  the turn's cache totals (`TurnCacheTotals.output` is Kite's). Its traffic showed dashes until then.
- The context popover (#2739) is Kettu's compact parts with Kite's traffic, image traffic, Compact
  link and plan rules; the plan cards (#2937) are Kettu's wave fill with Kite's pace tick as a line
  across each card and its end line.
- Waiting on background work (#2873, #2947) is `waiting_background` in `turnPhase()` only; the
  summary's `TurnWork`, which older phones read, stays `working`. Phones since tell it from the
  summary's `phase` and `stillRunning` (`turnRuns`, `backgroundOnly` in `mobile/src/sessions.ts`),
  as they do Claude Code's work left running after its turn: 后台运行中 · 2 条命令 on the row and
  at the conversation's end, the composer idle, out of 正在运行 and the Live Activity, whose
  host-kept progress ends too; flow `86-background-only`.
- Kettu's five-state Live Activity (#2935), its quick options (#2952) and `host:live-activity` are
  left out: they draw Kettu's own iOS app, and Kite's phone reads any other content as a waiting
  state. Kite's progress and waiting activities are the one engine. Kettu's plan-limit push (#2957)
  only adds `limitLevel` to Kite's `plan-limit` push; Kite's `limits` switch is the only one.
- Output appended to a running call (#2958): see Lean threads. Optimistic echoes (#2897) match by
  device and fingerprint in `stores/threads.ts`, beside Kite's `rewatchAll`.
- Report rounds (#2987): `ReportedTurn` extends `FromSessionEnded`, so Kite's merged reports carry
  the round; the thread's line is Kite's `ReportLine`, a single report's queue row Kettu's
  `QueueReportRow`.
- `get_session` pages a reply with Kettu's `reply_offset` (#2946), with Kite's `read_more`.
- A project's further folders and Kettu's project folders (#2761) are one stored list
  (`record.folders`). The wire keeps Kite's `Project.folders` (the further folders, with name and
  state, which phones and older hosts read) plus Kettu's `missingFolders`; `projectFolders()` in
  `stores/projects.ts` gives Kettu's code its primary-first list. The project menu has Kettu's Edit
  and Kite's Folders; a folder may be in several projects (2026-12-27, as Kettu has it).
- Archived projects (#2895) sit beside the recycle bin, which Remove still uses.
- Codex speeds (#2769, #2822) are Kettu's `serviceTier`, replacing Kite's tiers (a stored tier of
  Kite's menu still reads); its config warnings (#2914) are Kettu's labeled notices, which replace
  Kite's per-session "Codex config" notice.
- Claude Code's MCP servers go in a `--mcp-config` file (#2862); Kite's `addSecretServers` went with
  Kettu's, and `toggleMcp` still uses `setMcpServers`.
- `session-router` takes Kite's `--dir-flag=` and Kettu's `--session-arg=` (#2726) together.
- The browser's annotation mode (#2990) and Kite's pick mode were two buttons, turning one on
  turning the other off, until a follow-up made Annotate the one (Picking page elements).
- A Changes row opens its diff inline (#2970); review findings and line notes are in the diff tab.
- A file link has Kettu's hover preview and Mod+click (#2969, #2905) with Kite's `FileLinkMenu`,
  which gains Open with default app.
- The app icon picker (#2968) is left out (row and catalog entry): its other icons are Kettu's fox.
  Kite's icon is the mirror's `resources/app-icons/kettu.*`, and the five variants' SVGs are copies
  of Kite's icon.
- The hosted client's one-click pairing through the relay (#2816) is not wired; Huli Cloud's
  computers list stays.
- Port forwards (#2758) try the host's own port first, skipping reserved ones, which replaces Kite's
  `samePort`.
- Terminal busy detection (#2872) is Kite's process listing; Windows console hosts no longer count
  as a command.
- agent-device stays Kite's 0.21.41 (batch commands); Kettu's patch to 0.21.36 (#2757, no
  `xcdevice wait`) and its tests are dropped until it is ported.
- Vendor release checks (#2892) go through Kite's transport (`downloadsFetch` in `agents.ts`).
  Plugins' requests to reserved local names are refused on direct connections too.
- The harness capability matrix (#2996) has Kite's kiro, fx and doubao.
- Thread database 15 (`ARTIFACT_OWNER`), usage database 5 (cost). No new dependencies; a
  `pdfjs-dist` patch came in.

And as the 2026-11-29 merge settled it:

- Bots (#3091 and on) and GenUI (#3142, #3143, #3213, its `kettu-genui://` frames) are taken as
  Kettu ships them; the Bots entry shows in the sidebar and Cmd+K. Plugins get no
  `connector.session`: the host passes no `connector`, and main's `account_context` Bot call hands
  out no token, since Kettu's connector service would get Kite Cloud's access token. A Bot channel
  whose plugin holds `kettu.connector` (Kettu's GitHub Bot) never starts (`needsConnector` on its
  view, `channels/manager.ts`), and its row on the Bot page says it is not available in Kite. The
  Bot copy names no GitHub channel or `@kettu-bots`.
- Multi-repo projects (#3139, #3150, #3148, #3151): Kite's further folders are Kettu's added
  folders, the same `record.folders`, so nothing was migrated. The wire keeps Kite's
  `Project.folders` (further folders with name and state) and Kettu's code reads its primary-first
  list through `projectFolders()`; `stores/project-repos.ts` reads `folder.path`. The project menu
  has one Edit project…, Kettu's dialog, with Kite's Add all for the workspace suggestions and Kite's
  hint; Kite's Folders dialog is gone, and `projects.addFolder`, `removeFolder` and `suggestFolders`
  stay for the phone. Worktrees in such a project are Kettu's task folders, which replace Kite's
  refusal; a worktree session gets no further folders (`agentFolders`). The connections merge
  Kite's `folders` with Kettu's `additionalDirectories`, and Kite's folder note leaves out the
  folders the session's `<kettu-workspace>` notice names.
- The Files and Git panes are Kettu's multi-root tree and repository switcher; Kite's folder
  pickers (`git-repos.tsx`, `filesRoot`, `gitRoot`, `docRoot`) are gone, and `furtherOwner()` in
  `stores/files.ts` sends a caller that names a further folder to its project.
- Relays (#3054, #3078, #3088): `remote.relay` is the official relay, which is Huli Cloud's
  (`RELAY_URL`), beside `ownRelayEnabled` and `ownRelay`, the host's `relayRegions` and the
  client's `relayPreference`; a stored `'kettu' | 'own' | 'off'` reads as before. Region lists and
  latency pings go to Huli Cloud's relay alone (`/v1/regions`, `/v1/ping`), checked with Kite's
  `REGION_KEYS`; `trustedFor()` in `remote-host/client.ts` keeps Kite's stricter trust, and Huli
  Cloud's address is never an own relay (`parseRelayOwn`). `cloud/` is unchanged.
- Remote security (#3144, #3145, #3100) is Kettu's: a paired device no longer pairs, answers a
  discovery, changes the remote switches or removes another device. Kite's host names
  `remove-self-only` in its welcome (`REMOVE_SELF_ONLY_FEATURE`), and the phone's Settings › 设备
  then offers 移除 on no other device and says to remove it on the computer; an older host, which
  names none and still lets it, keeps the button. Unpairing the phone still removes itself. The phone's waiting text names the verification code (`PairScreen.tsx`), which
  both sides derive from the handshake. The cleartext web client on the direct port needs
  `direct.web`; its channel, a WebSocket at `/channel`, does not, since the phone has no raw TCP
  and opens that WebSocket to pair and to connect (`web.ts` takes nothing else while the switch is
  off). Kettu's gate refused every HTTP connection, which left the phone unable to reach the
  computer without the relay; the simulator run could not pair.
- Push (#3186, #3153, #3055, #3016, #3010, #3008, #3004): Kite's progress and waiting activities
  stay the one engine; Kettu's rich activity needs `activity.version`, which Kite's phone never
  sends. Its stale-turn and away catch-up limits, alert TTLs, `occurredAt` and `isJobValid` came
  in; `notifier-activity.test.ts` stays out.
- The relay channel's work (#3156, #2956, #3034, #2960) came in; `sendNow` still returns its
  promise for the keepalive's accounting, at high priority.
- Antigravity's limits are never read (#3053), so `READ_ANTIGRAVITY_LIMITS` and Kite's one-press
  refresh went. Its marker suggestions (#3191), a line at the end of its reply that costs no
  request of its own, follow the one switch, as Claude Code's do.
- Release notes (#3147, #3200) read the repository's own releases (`Rsdvb/huli`) when the dialog
  opens, else the channel's signed manifest; `safeReleaseHtmlUrl` takes that repository. Kettu's
  updater tests of them are left out: they need Kettu's sources.
- The reply's markdown is Kite's chunked engine; Kettu's `preprocess.ts` (#3157), `chunks.test.ts`,
  span turn dots and their test, and the status label's glint are left out. Tool timers are
  Kettu's leaf timers on Kite's one shared second.
- Toasts step aside through Kettu's `body[data-composer-menu-open]`; Kite's observer went.
  Computer use is a host section, read-only for another host, with Kite's `allowForeground` and
  `elevated`. Settings › Advanced lives in `advanced-section.tsx` with Kite's rows.
- Kettu's MCP server instructions were tightened to fit 4096 characters with Kite's lines.
- A paired host that leaves `cloud` out of `settings.get` reads as `DEFAULT_SETTINGS.cloud` (off).
- README: Kettu's community and sponsor links are left out.
- Thread database 16 (`ARTIFACT_COMMENT_SENT`), usage database 5. No new dependencies; an
  `@xterm/addon-webgl` patch came in.

And as the 2026-12-04 merge settled it:

- Session order: Kettu's sort modes (activity, created, name, custom) are the model, on the host
  and in the sidebar; Kite's dragged order is the `custom` one, and a project or No project that
  kept an order before sort modes reads as `custom` (`projectSessionSort`). `projects.orderSessions`
  sets `custom` with the order, or `activity`. A project's rows list through `compareSidebarRows`,
  which knows best-of-N rows, as `visibleOrder` does; the project menus have Kettu's Sort by, and
  Kite's order items stay on session folders (`byGroupOrder`). Dragging is Kite's (to other
  projects and computers, several rows at once, folders); Kettu's in-group drag
  (`split/sidebar-reorder.ts`) is left out.
- Reports of started sessions ride Kettu's inter-session channel (#3232), steered in as Kite's
  notices and merged into one `ReportLine` (see Reports of started sessions). Kettu's
  `read_session_history` reads any session on this computer (#3537), so Kite's referenced-sessions
  limit went; `read_more` paging stays for this computer's sessions.
- Remote restrictions (#3543): a paired device always gets terminals, and computer use is a host
  section a paired device edits, but for `computerUse.elevated` and `allowForeground`, which only
  the computer itself changes (`READ_ONLY_HOST_SETTING_KEYS`; a paired host's page shows the state).
  A review demo device is still refused terminals, computer use, the browser, port forwards, SSH
  servers and every new host method: `demo.ts` is an allow-list, and the daemon refuses its
  `hosts.*` control calls to a demo.
- Short pairing codes need Kettu's account service; Kite Cloud serves none, so
  `SHORT_PAIRING` is false: nothing is created, redeemed or revoked, and the `remote:short-code-*`
  IPC answers as unavailable. Delegated daemon sign-in (`delegateDaemon`, `revokeDaemon`) and the
  client name sync stay unset, for the same reason.
- Updates across computers (#3525): a daemon's self-update reads Kite's channel alone
  (`releaseSources`), whatever the cloud switch or source says; a build without the channel's path
  has no source and fails cleanly.
- Bots' webhook entries need Kettu's connector service, so `WEBHOOK_CONNECTOR_URL` is null in
  `host.ts`: the entries get no address and the connector's socket never opens. A channel needing
  the connector says so on the Bot's settings page too (`bot-settings.tsx`).
- Link previews (#3267) fetch pages from the host with Kite's user agent; commit avatars in the
  branch graph come from Gravatar or GitHub (#3442). Neither reaches Kettu.
- Antigravity's plan limits are read again, at Kettu's low frequency and behind its per-agent
  switch (#3364); Kite's one-press refresh did not come back.
- A sidebar row's hover card reads its outputs through Kettu's `use-hover-prefetch.ts` (220 ms
  rest), and Kettu's code bar blurs only while it shows, so both of Kite's carried fixes went.
- Power: one `IdleSleepBlocker` holds the assertion for sessions at work and routines (Settings ›
  General's keep awake), Bot work and remote access's prevent sleep; Kite's `KeepAwake` went.
- The composer tray (#3248 and on) is Kettu's; Kite's in-place sign-in sits above it, the upload
  bar, handoff, traffic, profile and sandbox chips stay, and the elevated helper's Stop uses
  `ks-tray-btn--danger`. Kite's queue error line went; the tray shows errors.
- The board (#3261, #3264) is Kettu's redesign with Kite's workflow agents, background processes
  and To background; Settings' loading states are Kettu's `LoadingDots` and `Skel` shapes.
- ACP v2 (#3391): an agent's own prompt suggestions are left out, as Kite's suggestion engine has
  no effect for them.
- Kettu's MCP instructions: the problem reports' rule moved up, so a harness cutting past 4096
  characters with Managed SSH or tiered tools on cuts a group's line, never a rule.
- `app-icon.ts` uses Kite's app user model id; the hosted web client's favicon and touch icon are
  Kite's (`tools/huli/brand/assets/desktop/src/renderer/src/assets`).
- Kettu's daemon image (`docker.yml`) and issue labels (`issue-in-progress.yml`) run in
  `KettuAI/Kettu` only; the issue templates keep Kite's, without Kettu's mobile repositories.
- Thread database 17 (`AUTOFIX_WATCHES`), usage database 6. New dependencies, all Kettu's: Tiptap,
  Univer, `exceljs`, `mammoth`, `pptxtojson`, `rxjs`, `ssh2` and `@agentclientprotocol/sdk` 2.12.0.

And as the 2026-12-05 merge (Kettu v0.1.49) settled it:

- Agent options keep Kite's per-profile values beside Kettu's external config fingerprints, saved
  together in `agent-options.json`.
- Codex's image generation is Kettu's (its failures, large images kept as media); Kite's own
  image-failure line went.
- Kettu's fence fixes for the markdown preprocessors (`code-fence.ts`: a line opening with inline
  code is not a fence, also in quotes) are ported into Kite's chunked `maths.ts` and
  `inline-svg.ts`; Kettu's incremental scanners and their tests stay out, as `preprocess.ts` does.
- Reports a session's archive drops: Kettu's `dropPendingReports`, with Kite's merged reports
  keeping the turns of the sessions still running.
- `sessions.deleteBotWork` is a new host method, so a review demo device is refused it. No database
  migrations and no new dependencies.

And as the 2026-12-06 merge (Kettu v0.1.50 to v0.1.53) settled it:

- Kettu trimmed and layered its tests (#4175): `vitest.config.mts` runs projects (`unit` in
  threads without isolation, `isolated`, `integration` in forks) from `tools/testing/projects.mjs`,
  and `tools/lint/test-hygiene.mjs`, part of `pnpm lint`, keeps tests out of the renderer's
  features, components and app, and a root `src/agent-host` test beside a module of its name. Kite
  keeps its per-test home (`globalSetup`, `setupFiles`), the poll timeout and Windows' timeouts and
  quarter of the cores; a fourth project, `huli` (`HULI_TESTS`), runs Kite Cloud's, the tools',
  `mobile/test` and two named Kite tests, which the hygiene rules leave alone. Kite's root host
  tests without a module of their name moved to `src/agent-host/integration/`; the others that
  start a host or stub globals are in the two lists under a Huli comment. Kettu's deletions stand
  for the UI tests Kite had only adapted; Kite's tests of its own that they held moved: the
  remembered-model rename to `stores/start-options.test.ts`, agy 1.5.24's and Copilot's usage
  replies to `vendor-usage/huli-parsers.test.ts`, the program a variable names to
  `harnesses/detect-reasons.test.ts`, an older host without `cloud` to
  `web/settings-cloud.test.ts`. Dropped with Kettu's: the usage meter's render tests (the sidebar
  ring's 90% amber, the tray's quiet limit), the picked element's source in a browser reference,
  and the tray panel's review order (below).
- The Dynamic Island is a Tier 3 native plugin (#4196, #4221): the Marketplace installs it, and
  `notifications.island` follows its state. Kite publishes no signed native plugin manifest, so
  main's `ClientNativePluginHost` gets a `fetcher` that refuses: nothing is downloaded, and the
  island installs from the helper the app ships (`bundledIslandHelperFile`, which an old install
  with the island on migrates to). A test copy still never starts it. Kite's island sides menu
  stays beside Kettu's Manage row; `Panel.swift` keeps Kite's notch-precise hit test, the menu
  bar band watch and `inNotch` beside Kettu's warm-zone pointer tracking (built by
  `huli-island.yml` only, so check it there).
- The menu bar panel became Kettu's quick actions with widgets (#4085, #4150), with no request
  review: Kite's oldest-request-first order there went with it (`inQueueOrder` stays for the
  others). The tray has one image in every state (#4072): the artwork now holds only
  `tray-menubar(@2x).png` (the template) and `tray-black`/`tray-white`, and `render.mjs` draws
  those. Kite's retry while the image is missing stays.
- The desktop browser engines (#4170, #4171): Chrome direct connects locally. Kite writes the
  Native Messaging manifests and registry keys only on Settings' Register
  (`startExtensionHost({ register: false })`), and a test copy starts no extension host unless
  `KITE_TEST_EXTENSION_HOST=1` (with a scratch `LOCALAPPDATA`). Since
  2026-12-08 the extension is Kite's own (see The browser extension) and the download rows show.
  Kite's browser extensions of `cdp.ts` (frame targets, routes, uploads) run over Kettu's
  `CdpTarget`, which takes a child session; a PDF of a desktop browser's tab prints over the
  protocol.
- Thread entries: Kettu's report of a job handed to a Bot is `from.botHandoff` in Kite, since
  Kite's stored `from.handoff: true` marks a handoff summary. The phone lists the six new Bot
  entry kinds as computer-only.
- Bot connections (one chat bot or app per Bot, #4081 and on): a channel whose plugin needs
  Kettu's connector neither connects (`connect`), runs a connection (`connectionShouldRun`) nor
  starts shared. `account_context` still hands out no token, on the desktop and the daemon.
- Marketplace v2 (#4196): Kettu's spaces (Discover, Installed, Published). Kite reads no community
  service: Published and the guest sign-in hint are hidden, Discover's community sections never
  wait, Plugins lists Kite's GitHub directory after the native plugins, and Agent sync is a fourth
  space while Settings › Features has it on.
- Kettu's tray of chips: `hideTrayPlace` and the Bot's level link went (a Bot's chat uses the mode
  menu); Kite's profile, sandbox and folder-branch chips stay.
- Devices: Kettu's `devices.watchList`/`unwatchList` reach Kite's `devices.listen`, which also
  keeps the device host from its idle stop; the windows send `devices.listen`.
- Git: Kettu's coalescer and epochs replace the refresher; Kite's paced tool-call refresh
  (`TOOL_REFRESH_MS`) stays on top, bumping the worktree epoch.
- The agent host's i18n is Kettu's instance of its own; `settings-words.ts` adds its catalogs to
  it.
- Kite's group-hover variants moved with Kettu's custom variants to `styles/theme.css`, with new
  ones for the Bot workbench and the workflow editor.
- Kettu's nine origami app icons (#4147) are copies of Kite's icon in the artwork, as the earlier
  variants are; the picker stays hidden. `brand-text.mjs` no longer lists `installed.tsx`, whose
  search for Kettu is gone.
- Kettu's CNB mirror runs in `KettuAI/Kettu` only; the README's sponsor block is left out.
- No database migrations (thread database 17, usage database 6) and no new dependencies.

And as the 2026-12-09 merge (Kettu v0.1.54 to v0.1.59) settled it:

- Kettu's services stay unreached. Model providers (#4617 and on) are the static library with
  Kettu's bundled presets: `PROVIDERS_MANIFEST_URL` was null until 2026-12-15, so the signed providers manifest is
  never fetched. Cloud Sync (#4637 and on) runs with `officialBackend: false` in `app.ts`, so its
  Kettu Cloud backend is never offered, and Settings has no Cloud Sync section; the daemon's native
  plugin runtime gets a fetcher that refuses, as main's does. The rebuilt Marketplace (#4505 and on)
  keeps Kite's GitHub plugin directory; its community reads were turned on afterwards (Kettu's
  public Marketplace, below). The `account_context`/Bot remote calls hand out no
  token (`accessToken: null`).
- New host methods (`agentProviders.*`, `providers.*`, `decisions.*`, `market.connect`,
  `market.openConnect`, `market.setSkillTerminal`, `mcp.rotateExternalToken`, `sessions.setProvider`,
  `sessions.toolMarkRead`) are not on the review demo allow-list, so a demo device is refused them;
  a demo device also gets no data lane, and its user port tunnels stay off. Port tunnels, the file
  inbox and peer sync ride the data lane, which Kite Cloud's relay carries as pairs of their own
  (`role: 'data'` on the device's `connect`, the `data-lane` feature on `GET /v1`; see
  `cloud/README.md`, 数据通道); the desktop opens one through the official relay only once it
  says `data-lane`, so an older Kite Cloud hides them, and nothing reaches Kettu.
- The external MCP bridge (#4485) listens on 127.0.0.1 only.
- API keys: the agent page's key dialog takes the key alone; a provider's address and model go
  through Model providers (upstream's `migrateLegacyApiKeys` moves a stored key), so Kite's
  base-URL and model fields and their presets (DeepSeek, GLM, Doubao Ark Coding Plan) went from that
  dialog. Kite's old dialog wrote Claude Code's `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` and
  `ANTHROPIC_MODEL` (and Codex's key through `codex login`, read back from `auth.json`), which is
  what the migration reads, so such a key moves with its address and model (checked in
  `providers/migration.test.ts`). The bundled presets gained `ark-coding` (Volcengine Ark Coding
  Plan, `https://ark.cn-beijing.volces.com/api/coding`) and `byteplus-coding` (its BytePlus twin),
  `ark-code-latest`, so a migrated Coding Plan key lands on its preset. Kite's API profiles (`provider-profiles.ts`) stay, beside Kettu's per-session provider:
  `preparedKey` holds both.
- Permission risk: Kettu's three tiers (`safe`, `risky`, `destructive`) are drawn from Kite's level
  (`riskTier` in `overview/inbox-model.ts`: high is destructive, medium risky), since the wire's
  `PendingPermission.risk` stays Kite's `{ level, reason }`, which phones read. The Inbox's batch
  approval and the cards' missing Always allow follow it. Full access's auto-answer skips what
  the agent marks `destructive`, as Kettu's does.
- Visual decisions (`request_decision`, a `decision` thread entry): the phone shows such a card as
  computer-only (方案选择), waiting while it blocks.
- Markdown (#4626): Kite's chunked engine and Shiki worker stay; Kettu's footnote fix is ported
  (`hasFootnoteDefinition`, `parseMarkdownBlocks`), its smooth stream, word reveal and worker are
  left out (`code-highlight-*`, `smooth-stream.ts` and their tests). `lib/chunks.test.ts` is
  adapted to Kite's settled chunks and tail.
- Sidebar: Kite's `sortable-list.tsx` (the shared drag manager, chips, light plugins) stays over
  Kettu's registry rewrite; it gains Kettu's `onPreview` and one-way `disabled` for the toolbar's
  settings (#4673). Kettu's single-host projects, OS pills and inline child toggle come in with
  Kite's folders, parked groups, filter bar, local-group state and row marks.
- The title bar toolbar (#4673) shows Kite's rebound keys in its tooltips; Always on Top (#4284)
  and Mod+Shift+N come in beside Kite's Ctrl/Cmd+Alt+B. Concurrent pending sessions (#4363) carry
  Kite's profile and sandbox. The Bot column (#4658) replaces the Bot tabs of the side panel, which
  otherwise keeps Kite's kept-mounted panes.
- The workflow launch redesign (#4292) removes the auto/manual model policy, so Kite's
  `WorkflowModelPicker` went.
- Agents: Antigravity's `/btw` side chat (#4339) is Kettu's fork for 1.5.19 to 1.5.20 and Kite's
  close-and-wipe from 1.5.21; ZCode (#4349) comes in; Kite's DeepSeek Harness balance stays.
- Terminals: Kettu's per-session cap and reuse (#4646) come in over Kite's idle close, so Kite's
  own 20-terminal cap no longer bites; Kite's process listing stays the busy check, so Kettu's
  Windows process reader is unused. A sign-in terminal's line is wrapped for the Windows shell
  again.
- Push: Kite's sender stays (Kettu's tiered Live Activity is left out).
- Routines travel through sync with their GitHub or webhook triggers and `onLimit`.
- `tools/lint/css-vars.mjs` came in and caught a Kite `var(--focus-ring)`; Kettu's new workflow
  rows use `hover-node` and a new `hover-wfrow` variant instead of group-hover.
- Kettu's issue-in-dev workflow runs in `KettuAI/Kettu` only.
- Thread database 17, usage database 8 (above). New dev dependency, Kettu's:
  `@typescript/native-preview` (`typecheck:fast`).

And as the 2026-12-10 merge (Kettu v0.1.60 and v0.1.61) settled it:

- Kettu trimmed its tests again (#4824, 427 files): its deletions stand, also for the 127 Kite had
  changed. Kite's own core cases moved to `*-huli.test.ts` files (session reports, device and
  browser tool arguments, upload paths, per-profile agent options, provider keys' destinations, the
  native messaging host's name, agy's hidden sessions, Windows shell quoting, the overlay's upload
  answer, the recycle bin's workflow files, a desktop host's browser, CDP's masked requests). Kite's
  tests now in folders the hygiene check forbids went (harness reasons, GLM and Antigravity/Copilot
  parsers, the remote view's store tests, the push filter) but `vendor-usage/deepseek.test.ts`,
  which guards where the grant goes (`ALLOWED_CORE_EXCEPTIONS`). `INTEGRATION_TESTS` lists each
  forked test by name, Kite's remote, daemon, device and terminal host tests under a Huli comment.
- Kettu's services stay unreached: Bot webhooks go through the owner's own relay alone
  (`kiteWebhookRoute` in `app.ts`, the daemon's routes the same; `DEFAULT_CONNECTORS_URL` is empty
  and an empty origin is no route); avatars come from Kite Cloud's own origin alone
  (`OFFICIAL_ACCOUNT_HOSTS` is empty); the daemon's new cloud sync has `officialBackend: false` and
  no access token, and `kettu sync` is refused to a demo; `resolveReleaseSources` returns Kite's
  channel whatever the source says. Kettu's own-relay sync backend came in but needs `/v1/sync` on
  the relay, which Kite Cloud does not serve, so Settings still has no sync section.
- New host methods and guests: `fs.*` (the host-wide file browser) and `fileAccess.*` (macOS file
  access prompts) are owner groups in `guest.ts`; the remote host's `file.read`/`file.archive`
  streams are refused to guests and demo devices, whose welcome names neither feature;
  `ssh.listForwards` and the `ssh.forwards` event hold a guest's own sessions' forwards and
  `ssh.stopForward` stops only those; `sessions.runProjectScript` and `files.preview` name a session,
  which must be the guest's. None is on the demo allow-list; the new admin calls (`sync.*`,
  `forwards.*`, `inbox.status`, `avatars.load`, `updates.runningWork`) reach neither, while a guest
  may read `updates.releaseNotesRange`.
- `typecheck:web` ran out of 16 GB: the catalogs had grown past what tsc could relate when two
  `TFunction`s over every namespace met (`TS2589` and failed inference at `Trans`). `i18n` from
  `lib/i18n.ts` now types its `t` as `(key, options) => string` (`ns:key` checked at run time
  only; components' `useTranslation` keys stay typed), and the two `t(key, cond ? { context } : {})`
  calls pick the key instead. tsc now needs 4.1 GB and 19.5M instantiations (main: 5.4 GB, 25.4M).
- Shortcuts are Kettu's engine with Kite's extras (see Keyboard shortcuts).
- A Bot chat's `[[session:<id>]]` chip is `projectSession`, since Kite's `@` session mention is the
  `session` surface.
- The phone shows Kettu's `file_access` entry as computer-only (访问文件), waiting while a tool's
  request is open.
- The Windows tray's default style is Kettu's `brand` (#4880): Kite's artwork renders
  `tray-brand`, `tray-menubar-brand` and the tint masks from its glyph in Kite's orange. The style
  picker stays hidden (its previews draw the fox).
- READMEs keep Kite's text. Settings keep 远程与电脑; Kettu's port tunnels default on, LAN forwards
  off, both held off on the demo computer.
- Thread database 17, usage database 8 (no migrations); no new dependencies.

And as the 2026-12-12 merge (Kettu v0.1.62 to v0.1.65) settled it:

- Kettu's services stay unreached. The protocol converter (#5262, #5275: `native/bridge`, Go, for
  model providers that speak another API protocol, the new Gemini protocol among them) is a native
  component Kettu's app downloads on demand through the native plugin host, whose fetcher refuses
  in Kite. Since 12-12 (after the merge) Kite ships it instead, as the island's helper: see
  Protocol converter shipped with the app below. The daemon still installs none, so a provider
  that needs conversion fails there with Kettu's `protocol_conversion_failed` notice;
  `protocolBridge.*` is refused to guests and demo devices. The
  provider page's "become a partner" link is Kettu's programme, so `PARTNER_APPLY_URL` is null and
  the link is hidden (both shown since 2026-12-15, the owner's call). The partner presets themselves (鱼鱼API) are Kettu's sponsors: the host's
  `providers.presets` lists no `partner` preset while `PARTNER_PRESETS` (`providers/manifest.ts`)
  is false, so the Partners section of the providers page and of Add provider stays empty and
  hides, and search never shows one; the bundled manifest keeps them for preset hints. Headless web remote admin (#4952) is held off on the demo computer and
  `web-admin.set` refused there. Tests that named Kettu's hosts as places of their own take
  example hosts; the relay region tests keep the signed vectors' domain through one `at()` helper.
- New host methods are on no demo allow-list. Guests are refused `projectConfig.*`,
  `protocolBridge.*`, `agents.clearCredentials`, the project group writes
  (`projects.createGroup`/`renameGroup`/`deleteGroup`/`reorderGroups`) and
  `sessions.allowProjectConfig`, which trusts a folder's MCP servers and hooks for every session of
  it; they hear no `projectConfig.*` or `protocolBridge.*` events. Git stashes, `projects.groups`,
  `projects.mcp`, the side chat's steer and unqueue and attaching host files or folders stay theirs.
- Live Activity stays Kite's: Kettu's `agent-host/live-activity.ts` and its `scheduleActivity`
  calls are left out.
- The unified agent and model picker (#5259, #5263, `features/agents/agent-model-picker.tsx`)
  replaces `composer/model-menu.tsx` and `new-session/agent-picker.tsx`; it takes Kite's `actions`
  (the API profile row), reads signed-out agents' sign-in as it opens and shows the agent waiting
  for Node.js. The tray's quota is Kettu's bar and reset countdown (#5133); Kite's `TrayLimit` went.
  The quota strip's Switch agent goes through `handlePickModel`.
- `browser_upload_file` is Kettu's (#4895, an approval card in the thread, `ref` or `selector`
  required) with Kite's extras in main: no network share paths and 100 MB a call. Kite's own ways
  went after the merge, since Kettu's parser asks for a `ref` or `selector` and its card asks the
  user: main's fill of the file chooser the last click opened, and the on-page consent
  (`upload-consent.tsx`, `views.askUpload`, the overlay's `consent` messages, `control.upload.*`
  copy, `control-huli.test.ts`). While the agent holds its tab, main still intercepts a file
  chooser its click opens, so no system dialog shows, and tells the agent to give the page's file
  input to `browser_upload_file`.
- Settings are Kettu's new sections (#4869, #5274) with Kite's recycle bin, agent network, backup
  and More options (the rows the owner moved there stay there, not in Conversation); the remote
  section is 远程与电脑, and Kettu's `hosts:<id>` items land on a computer's page. Kettu's
  continue-after-limit row stays out. Storage is Kettu's scan and safe cleanup (#4900) with Kite's
  data folder parts as its own row (`advanced.storage-parts`, 数据文件夹内容).
- A Codex credits balance is labelled Balance.
- A sidebar menu item with a line under its name carries `data-reason` (`sidebar-menu.css`), so the
  line wraps; no item there has a fixed height.
- Sidebar: Kettu's project groups, project pins, Projects and Bots subsections, drafted rows first
  and Locate (`reveal-session.ts`) come in beside Kite's folders, parked groups and drag manager;
  `split/sidebar-reorder.ts` stays out. Kite's host title button went: Open, Clone and New empty
  project are the Projects subsection's +. Locate, auto-follow and Kite's reveal of a session the
  user created or opened from Search or Overview are one engine, `reveal-session.ts` (Kite's
  `reveal.ts` went): Kettu's plan unfolds the computer, Projects, project group, project or No
  project, Pinned, parents and Show more; Kite's `kitePlace` sends a snoozed or settled session to
  its parked group and one in a folder to that folder (unfolding it) instead; the `open` source
  (Kite's callers) lifts the computer filter, unparks a session just created and unfolds the
  project even while the session is in front; `wantRow` draws the row in a windowed group; one
  sequence cancels an earlier reveal's pending scroll, and auto-follow skips a session whose
  `open` reveal already found its row, so the two never scroll twice.
- Shortcuts: Kettu's global show or hide window (empty, so off) sits beside Kite's screenshot hotkey,
  each refusing the other's keys; the prompt stash's key is a built-in.
- Remote: Kettu's waiting keepalive (short answers while a request waits) is ported onto Kite's
  engine, so a ping behind a large send still gets Kite's stall and limit. The hosted client counts
  failures for every region the signed list names, since Kite's `trustedRelay` vouches for the main
  relay alone.
- The island is Kettu's compact panel, sized to hold Kite's uneven wings (`panelContentSize`);
  Kettu's `LayoutAndAnimationTests.swift`, a script that compiles the views, is left out of
  `swift test`.
- The phone shows Kettu's new task needs: a task paused at its limit (computer-only) and the Auto
  pool's block reasons.
- Kettu's new tests stand, with Kite's mocks (`projects.sandbox`, `presentFolders`,
  `views.setPlace`) and Kite's behavior where it differs (a binned project keeps its icon,
  PowerShell's `npm.cmd`, a shim kept as `launcher`, 45 provider presets).
- Thread database 18 (`MAINTENANCE_STATE`), usage database 8. New dependency, Kettu's:
  `@lobehub/icons-static-svg` (provider logos); an `app-builder-lib` patch came in.

And as the 2026-12-15 merge (Kettu v0.1.66 to v0.1.73, then v0.1.74's popover-width fix, `e487e6d3`,
which merged cleanly) settled it:

- The owner's rule for this merge was "以官方的为主": a conflict takes Kettu's behavior and UI, and
  Kite's own version stays only where it is a Kite feature Kettu lacks or one the owner listed
  (guests, 远程与电脑 with its routes and 连接诊断, the remote-view and context fixes, the data lane,
  the shipped protocol bridge, the update channel, signing and rebrand, the release workflows and
  what phones read).
- Kettu's services, as the owner opened them on 2026-12-15 ("where appropriate"): what works without
  a Kettu account is on, what needs one or would hand over Kite's data stays off.
  - On: the signed providers manifest (`PROVIDERS_MANIFEST_URL` is Kettu's
    `download.kettu.sh/providers.json` again, checked with the harness keys Kite already takes from
    Kettu), the partner presets and their section (`PARTNER_PRESETS` true, 46 bundled presets with
    Kettu's new `infistar`), the providers page's "become a partner" link (`PARTNER_APPLY_URL`), the
    Star Kettu action. Sponsor blocks stay out of Kite's READMEs and `.github/FUNDING.yml`.
  - Off: the community Marketplace (`COMMUNITY_MARKETPLACE`, `KETTU_MARKET_READS` false: a version's
    files still answer 401 without a Kettu account, checked anonymously on 2026-12-15), Cloud Sync's
    official backend (`officialBackend: false` in `app.ts` and the daemon, whose Kettu Cloud backend
    was taken out again), Bot webhooks through Kettu's connector (own relays only,
    `kiteWebhookRoute`), and native plugins from Kettu's manifest: it is signed with Kettu's release
    keys, which Kite does not trust, so main's fetcher still refuses and the island and the protocol
    bridge install from the copies the app ships. Kettu's new Remote Desktop is such a plugin, so
    `REMOTE_DESKTOP_OFFERED` (`shared/native-plugins.ts`) is false: the Marketplace, Settings and
    settings search leave it out, and its sidebar entry stays hidden. P2P data lanes (WebRTC,
    `node-datachannel`) use only the relay's own `regions?.stun()` (never hardcoded Kettu STUN
    servers) and remain blocked for guests and demo devices (`remote-host/server.ts`). Themes come from the
    community Marketplace alone, so Discover has no Themes filter (Installed keeps it), nor one for
    reply cards. Kite Cloud's token reaches no
    Kettu service: the daemon's new Marketplace and theme calls go through `runPublicMarketCall`.
- The `kettu.sh` count: 221 lines (236 unescaped), 112 outside tests. The new ones are the providers
  manifest, the partner presets' four links, the partner programme's, a comment in `web-data-lane.ts` and Kettu's tests, which
  name its hosts without calling them. Code outside tests may grow only by an address the owner
  allowed above.
- Kettu's relay groups: Kite Cloud's relays are all `official` (`remote-host/client.ts`, unless a
  test sets `kettuGroups`), so none is held to Kettu's main-relay or community limits:
  data lanes and device mirroring ride any of them. A connection through one is
  accepted as `official-relay`.
- The island: Kettu moved its helper's Swift sources out of the repository (a native plugin of its
  own). Kite keeps `native/island` and builds its helper as before (`huli-island.yml`); Kettu's
  `tools/build/export-island-assets.mjs` came in beside it. The helper ignores Kettu's new `style`
  message, so Settings' island style has no effect on Kite's helper.
- New host methods and guests: the agent inbox (`agentInbox.*`, and its `agentInbox.changed` event),
  Gemini folder trust, the archived-session list and counts, a Bot work's visibility and
  `computer.remoteCall`/`remoteControl` are refused to guests; `sessions.summary`,
  `archiveCompletedSubsessions` and `dismissNotice` name a session, which must be the guest's. Guests
  may read a theme's CSS, assets and tweaks (`themes.css`, `themes.asset`, `themes.readTweakCss`).
  Remote Desktop is refused to guests and demo devices. None is on the demo allow-list
  (`sessions.dismissNotice` was already).
- `sessions.dismissNotice` is Kettu's (a recovered failed turn's notice) with Kite's case for an MCP
  server's notice; Kite's own validator and handler went.
- Overview is Kettu's Home workbench, which has no views, so the desktop's 看板 has no entry; the
  board stays on the host, the phone and the sidebar's row marks. Settings has Kettu's Updates
  section, without the download-source row. Kettu's status glint, plan cards and ring, the Files
  pane, the changes card's disclosures, the table measuring and the agent page's balances
  (`ProviderBalances`) replace Kite's.
- The terminal host's prompt line is Kettu's resize-aware read; Claude Code's sign-in end notice
  went with Kettu's, and so did Kite's restore of Claude's model aliases (Kettu's #5838 does it).
- A folded sidebar group shows no rows, the session in front among them, and pinned sessions follow
  Kettu's sort modes. A started session's report waits while a message of the user's is queued
  (#5475); once that message reaches the agent, Kite steers the report in. DeepSeek Harness needs
  Node.js 24.22.3.
- Kite registers no `kettu://` scheme (Kettu's provider import links), which an installed Kettu
  owns.
- The phone: `themes.ts` now parses with `jsonc-parser` and its types reach css-tree's, so `mobile/`
  has `jsonc-parser` and `@types/css-tree` of its own and Metro takes the parser's ES module build.
  Run `npm ci` in `mobile/` after this merge.
- Markdown stays Kite's chunked engine; Kettu's `stream-prefix.ts` and its test (the incremental
  scanners) are left out, as `preprocess.ts` is.
- The phone shows Kettu's `extension_change` entry as computer-only (安装或切换扩展).
- Thread database 18, usage database 8 (no migrations). New dependencies, Kettu's:
  `node-datachannel` and `css-tree`.

And as the 2026-12-16 merge (Kettu v0.1.75 to v0.1.77, `e403713c7`) settled it, under the same rule
("以官方的为主"):

- Nothing new of Kettu's services is on. Off: the beta channel with its votes and points
  (`BETA_CHANNEL` false in `shared/updates.ts`: a stored `beta` reads as stable, `kettu update`
  refuses it, `BetaVerificationService` is never started and `BetaVerifyCard` has no place). The new
  low-risk extension updates (`autoUpdateSafeExtensions`) reach only plugins from GitHub and the
  like, since the community Marketplace's reads stay off. Kettu's Docker job runs only
  in its own repository, and its release workflow only when started by hand. Outside tests the `kettu.sh` count grew by one line,
  `window.kettu.shell.showItem` in `agent-model-picker.tsx`.
- Two six-hourly checks upstream added are dropped, since nothing new runs while the app is idle:
  native plugin updates (`app.ts`, once 30 s after launch) and the Marketplace's warm-up
  (`bootstrap.ts`, once 4 s after launch).
- Left out: Kettu's Live Activity host code (Kite's own island takes `host:progress`), and the macOS
  Dock tile plug-in: `tools/build`'s script came in, but neither `pnpm package` nor the device
  install builds it and `electron-builder.yml` does not pack it. `build-pty-linux.mjs` (a node-pty
  for glibc 2.28) is not part of Kite's build either.
- New host methods and guests: `workflows.plan`, `roles.listEditable`, `roles.save` and
  `roles.delete` are refused to guests; `roles.list` and `git.stashApply` stay allowed. The rest
  fall in groups already refused (`tasks.`, `memory.`, `agentInbox.`). The admin calls
  `sync.setBotPersonasBackupOnly` and `sync.takeoverBot` are not on the guests' or demo's list.
- Kettu's memory drivers (plugin memory providers) hold Kite's recycle bin in the built-in driver
  alone (`removeWithRaw`); a plugin's backend deletes at once, so `memory.remove` then gives nothing
  to restore. Kite's import of Codex's memories stays.
- Sessions: `promptDispatched` replaces Kite's `prompted`. Kettu's new check that a connection
  belongs to the session's runtime skips container sessions (`contained(live)`), whose connection is
  their own. Deleting a session still goes to the bin, so Codex's refusal to delete a thread
  (#6240) is logged at the purge and keeps nothing; archiving and unarchiving do reach Codex.
- Routines keep Kite's GitHub and webhook triggers around Kettu's `assertValidSchedule`
  (`assertValidTrigger`); workflow tasks keep the bin around #6015's delete (`store.put` with
  `deletedAt`, then `purge`).
- Kettu's prompt stash tray (Alt+Shift+S) replaces the stash drawer, its Overview and workflow
  editor (the AI planner, step titles) their older forms.
- The hosted client's cold-start regions come from the signed list through `isOfficialUrl`:
  `trustedRelay` with two arguments vouches for Kite's main relay alone, so a new call of Kettu's
  with a region's address needs the list.
- Codex: `buildModelLevels` and `modelLevels` are kept. A model named in `config.toml` that Codex's
  catalog no longer lists still has no effort option until another model is picked
  (`resolvedModelEfforts` gives null for it); Kettu's changes do not touch that.
- Tests: Kite's own settings-file cases are in `integration/settings-file-read.test.ts`, the other file being
  Kettu's. Kettu's beta, rollout and two-source update cases are skipped where Kite has one channel.
  A new SessionManager test needs `presentFolders`, `sandbox` and `autoApprove` in its `projects`.
- Thread database 18, usage database 8 (no migrations). New patch: `react-resizable-panels@4.14.7`.
  Run `pnpm install` after this merge.

And as the 2026-12-18 merge (Kettu v0.1.78 to v0.1.83, `40236dba9`) settled it:

- Desktop chunk paths: `src/main/desktop-output.ts` (`desktopOutputDir` / `desktopFile`) resolves
  `out/preload/*`, `out/renderer/*`, `out/web` and `out/viewers` from either `out/main` or
  `out/main/chunks`, preventing the white screen introduced when `app.ts` was bundled into
  `out/main/chunks/app-*.cjs`.
- Main & daemon parity (`app.ts`, `daemon.ts`): propagated from upstream's `src/main/index.ts`:
  `SiteIcons` uses `createNetIconFetch` (SSRF/DNS-pinning guard via `browserSession` and
  `browserProxy.ready()`), `ExternalBrowserManager` receives `needsOriginApproval`, `BrowserTools`
  receives `askAnswered`, `AgentHost` receives `browserBoundSessions` and IPC `onLocalBrowserBound`,
  `hostsStatus().self` includes `deviceId`, `RemoteDesktopHostService` checks
  `REMOTE_DESKTOP_OFFERED` plus `permissions`/`hasPermission`, `settings.onChange` notifies
  `browserExtensionUpdater.settingsChanged()`, `startDeferredServices()` adds the 10 s hidden-launch
  fallback (still omitting `betaVerification.start()`), and `ThemeStore`'s `market.signedIn` uses
  `marketAccount() !== null` in both `app.ts` and `daemon.ts`.
- Guests & demo: `agents.pinModel`, `plugins.logs`, `plugins.clearLogs`,
  `plugins.pendingProjectAdds`, `plugins.answerProjectAdd` and `workflows.cancelPlan` are refused
  to guests (`shared/remote/guest.ts`); `plugins.projectAddAsked` and `plugins.projectAddSettled`
  are dropped for guests (`agent-host/guests.ts`); `PluginProjectAddService` uses
  `PortHub.ownerInteractivePorts()` / `isOwnerInteractivePort()` so guests cannot see, answer or
  keep alive owner project-add cards; `sessions.pageWindow` is allowed in `DEMO_METHODS` so demo
  outline jumps work.
- Brand & feature regressions fixed: `tools/huli/brand-text.mjs` updated for `card-model.ts`,
  `browser-extension-update-dialog.tsx` gates `useMirror` with `!CHANNEL_ONLY`, `PublishWizardDialog`
  entry points in `directory.tsx`, `add-dialogs.tsx`, `plugin-ui.tsx` and `theme-home.tsx` are gated
  with `COMMUNITY_PUBLISHING`, `windows-locked-files.ts` prioritizes `Kite.exe` and checks
  `Uninstall Kite.exe`, `routines/tools.ts` keeps `schedule: null` for webhook/GitHub triggers,
  `agents/kiro.ts` keeps `terminal: { args: ['chat'] }`, `usage/plan-limits.tsx` restores reactive
  `selectPlanLimitReads` alongside `readLimitsThrough(ways, true)` and reactive `profileReads`, and
  `mobile/src/app/session/[id].tsx` checks `isEditablePrompt` and `isForkRewindBlockedAt` (with
  `view.hasOlder` and `summary.archivedAt`) before opening `RewindDialog`.
- Thread database 18, usage database 8 (no migrations). Outside tests the `kettu.sh` count grew by
  7 lines (`122` total): two `hrouter` partner links, two `COMMUNITY_PUBLISHING`-gated publish
  URLs, two unused `sourceMetaMirror` locale strings, and one `window.kettu.shell` call.

And as the 2026-12-27 merge (Kettu v0.1.108 to v0.1.110, `99d56daa6`) settled it:

- Databases: thread database 20 (the comment batches, two migrations), usage database unchanged. An
  older Kite refuses the upgraded thread database, so going back needs the backup from before.
- Side chats are Kettu's side sessions in a side window (`shared/side-sessions.ts`); phones still
  ask `sessions.sideAsk`. A side chat is no listed session: its summary goes out as `session.side`.
- Guests: `session.side` and `artifacts.commentBatch` name their session for `eventSession`, so a
  guest hears its own alone, and a side chat belongs to the guest of the session it is of
  (`SessionManager.sideOf`); `sideKeep` and `sideApart` note the new session as the guest's. The
  `cards.*` writes, an agent's gateway (`agents.gatewayModels`, `refreshGateway`,
  `updateGateway`), `projects.pinGroup` and the pinned orders are refused; `cards.list` and
  `cards.page` stay, since they draw a guest's own replies. Nothing new is on the demo list.
- Kettu's services: the migration helper (`kettu-migrate`) comes from GitHub alone (`useMirror`
  false; it is signed either way). The tips dialog's sponsor link sits behind the community
  Marketplace, which is off. Outside tests the `kettu.sh` count grew by those two lines (158).
- Left out: Kettu's followed Live Activity (`follow-activity.ts`, `agent-host/live-activity.ts`),
  the Dock tile plug-in, `syncClientName` and the suggestions that ask a model again. The native
  plugin check still runs once a launch (`intervalMs: null`).
- `main/onboarding-network-gate.ts` replaces `guardKettuFetch`'s call sites in `app.ts`; until the
  first run's mode is chosen nothing reaches a service. Kettu's tests of its own servers went.
- Sidebar: Kettu's Pinned section with Kite's host headings (`pinsUnderHostHeadings`,
  `usePinsByHost`), folders and parked groups. Projects have Kettu's settings page. Settings ›
  Conversation belongs to the computer shown.
- A folder in several projects: a session takes the sandbox, folders and auto-approval of the
  project it was started in (`projectOwner`), not of the first that holds its folder.
- Diffs are Kettu's rewritten preview with Kite's line comments. Side by side has no + on hover (pick
  lines by their numbers), a file whose hunks pass 1 MB takes no comments, and an unsaved comment is
  lost on switching from unified to side by side.
- Formulas: `maths.ts` has Kettu's parser and Kite's open-formula handling while a reply streams
  (`replyMath` with `open`, `liveRemarkPlugins`).
- Marketplace: Kettu's pages, with Kite's Sync entry, reload buttons, GitHub plugin directory and
  the recycle bin behind a workflow's removal.
- Plan limits: a monotonic read that has `responseAt` is taken as it is, so usage may fall after a
  plan's upgrade. Hidden sessions no longer hold back stopping an account's old processes.
- Remote: an SSH computer that is not `on_launch` and has no task at work goes on standby and wakes
  when asked (`createOnDemandHostWaker`). A delayed push still sends its `end`, for 8 hours at most.
- Reply cards (Kettu's `cards.*`) draw on the desktop; the phone shows them as a code block.
- macOS: `process-control.node` is built by `tools/install/device-helpers.mjs`, which the release
  runs. Privacy prompts and the Windows helpers' descriptions say Kite.

And as the 2026-12-30 merge (Kettu v0.1.111 to v0.2.0, `2edaff527`) settled it:

- Databases: thread database 21, usage database 11. An older Kite refuses the upgraded files, so
  going back needs the backup from before.
- Doubao is Kite's (`agents/doubao.ts`, `doubao/*`, its marks and brand colours): one
  `doubao -p -` per turn, with no `builds` of its own. Kettu's definition of the same agent is out.
- Bots and routines: Kettu split `bots/manager.ts` and `routines/manager.ts`; Kite's changes moved
  with the code (`bots/work-roots.ts` keeps a project folder that is missing, `bots/handoff-*.ts`,
  `routines/helpers.ts`, where only a schedule starts by the clock). A report's `handoff` between
  computers is `botHandoff`, as `handoff` was Kite's own already.
- Plan limits: an agent with an `atLimit` rule of its own follows Kettu's controller, every other
  one Kite's resume (`atLimit.waitsByRule`), never both.
- Sign-ins: a forced read of OpenCode's providers waits `PROVIDERS_FORCED_MS`, unless a session said
  the sign-in ran out; then a check runs for every agent, those `checkedHidden` leaves out too.
- Relays: `trustedRelay` is the main relay alone. What Kettu checks of a signed list's regions is
  `underMainDomain`; a relay a code or a welcome names is never dialled for its name alone.
- Uploads hold up to 2 MiB in the transport and go on at 512 KiB (`HIGH_WATER`, `LOW_WATER` in
  `remote/link.ts`), on the phone's pinned sockets too.
- Workflows: `setEnabled`, new in Kettu, refuses a workflow in Kite's recycle bin as every other
  call does. Read each new method of `workflow/library.ts` for `listed()`.
- Settings: the notch island's display picker is hidden (`HELPER_PICKS_DISPLAY`), as Kite's helper
  takes none. Removing an agent is Kite's dialog, so Kettu's one for a failed trash is out with
  its texts.
- Guests: `sessions.send` and `sessions.interruptSteer` ask like the prompts they are
  (`PROMPTS` in `remote-host/server.ts`); `sessions.goalAction` needs the right to send.
- Bundles are ASCII through Kettu's `asciiSources()` plug-in instead of `output.charset`.
- Deleting a Bot tries again for half a second when Windows still holds its folder.
- Outside tests the `kettu.sh` count is 163, the four new lines two partners' links.
- Kettu's `outside-pr.yml` is left out; Kite keeps its own `feature.yml`.

And as the 2027-01-01 merge (Kettu v0.2.2 to v0.2.4, `6073550c9`) settled it:

- Databases: no migration; the thread database stays at 21, the usage database at 11.
- Kettu split `sessions.ts` and `host.ts` into modules (`sessions/*.ts`, `host/*.ts`) that take a
  `Host` interface of what they call. What Kite adds to a module's interface is marked
  `// Huli: what the fork adds to it.`; a new call of Kite's in one goes there and where
  `sessions.ts` wires the module.
- The one-letter keys of `src/shared/thread-items.ts`: `q` is Kettu's end of a workflow, so Kite's
  requests that wait behind another are `y`.
- Next-message suggestions come by the marker alone (`sessions/suggestions.ts`,
  `resolvedSuggestMode`, `offerSuggestion`); the run of a model of their own is gone.
- Two stall watches live side by side: Kite's `stall-watch.ts` (`TurnStalls`) and Kettu's
  `sessions/stall-watch.ts`.
- Kettu's reveal of a reply letter by letter (`markdown/reveal*`, `smooth-stream.ts`) is left out.
- Pictures on the web in a reply (`links.image`, `links.cancelImage`) are Kettu's: fetched by the
  agent host on a click, or at once from a site the user trusts. A full guest may ask in its own
  sessions, a limited guest and the demo computer may not. The request names Kite, not Kettu.
- `market.communityTexts` and `tasks.skipStep`, `tasks.finishEarly` and `tasks.changeOutcome` are
  the owner's, as their groups are. `roles.changed` and `botTemplates.changed` carry nothing.
- Archiving is Kettu's one toast that adds up (`sidebar/archive-toast.ts`); `offerUndo` in
  `sidebar/undo.ts` puts it on offer to Mod+Z beside Kite's own.
- The plugin directory keeps `marketplace/pagination.tsx`, which Kettu dropped.
- A window of a side panel's own keeps its width apart (`own-window-side-panel:width`).
- Hover styles go through the variants in `theme.css` (`hover-left-out`, `hover-step-tile`, …), which
  Kettu's new lint rule asks for.
- Outside tests and Markdown the `kettu.sh` count is 142, nine more than before: four partners'
  links in `providers/presets.json` and five of the Marketplace's sponsors, which
  `COMMUNITY_MARKETPLACE` hides.
- `app/window-front.ts` (Kite's) looks up a frame's new loops once, as `lib/loop-beat.ts` does;
  looked up for each, a thousand animations at once froze the window for six seconds.
- `mobile/` installs `yaml`, which the types of `bot-templates.ts` and `role-templates.ts` reach.
- `node tools/huli/rebrand.mjs` takes no `--help`: any run rewrites the tree and, without
  `--no-update-path`, fills in the update path. Commit or stage first, and put the tree back after.

### Kettu's public Marketplace (社区市场)

**Off since 2026-12-09.** The owner chose to turn it off again because installs need a Kettu
account: `COMMUNITY_MARKETPLACE` is false and main's `KETTU_MARKET_READS` is false, so
`runPublicMarketCall` refuses every kind without a request. The code below stays, so turning both
on brings it back. Kite's GitHub plugin directory is the marketplace.

The owner decided on 2026-12-06 that the community marketplace is Kettu's public one, not one of
Kite's own. Kite browses it with no account; the reads are intentionally allowed. Installing does
not work yet: Kettu's service serves a version's files (`/listings/<id>/versions/<v>` and its
`files/…`) only to a signed-in Kettu account (401 otherwise, checked 2026-12-09 and 2026-12-15), so an install
answers `market.kettuAccountInstall` and the browse note says so. Installs would need a Kettu
account of the user's own, signed in apart from Kite Cloud, which is the owner's call.

- `COMMUNITY_MARKETPLACE` is true (`stores/marketplace.ts`): Discover shows its workflows, skills,
  MCP servers and plugins beside Kite's catalogs, with their listing pages and publishers' pages,
  and a Marketplace workflow shows in the new-session page's picker. `COMMUNITY_PUBLISHING` is false: Your page, its account chip, Publish here,
  reports and the 发布 card's sign-in note stay hidden, and Discover › All says why
  (`notes.browseOnly`).
- Main and the daemon answer the agent host's Marketplace calls with `runPublicMarketCall`
  (`src/main/market-api.ts`): only the public kinds (`directory`, `listing`, `standings`,
  `version`, `file`, `icon`) go to `KETTU_MARKET_URL` (Kettu's website, `/api/v1/marketplace` on it),
  through `publicMarketFetch`, which reaches nothing else and strips `authorization` and `cookie`
  (main uses a session of its own, `kite-kettu-market`, with the app's proxy). Every other kind
  (`publisher`, `mine`, `publish`, `install` counts, `report`, …) is refused without a request, and
  a 401 is answered as `kettuAccountInstall`.
  Kite Cloud's token is never handed to it: `marketAccount()` is null in main and the daemon, so
  the host never thinks it is signed in to the Marketplace and its publish tools refuse.
- The reads don't follow Settings › Kite Cloud's switch, which is about Kite Cloud; like the
  GitHub catalogs, they happen only when the Marketplace page or the workflow picker asks.
- The rebrand keeps `Kettu Marketplace` and `Kettu 市场` as written (`KEEP` in `brand-text.mjs`),
  so copy about the community names Kettu's service rather than Kite.
- Tests: `market-api.test.ts` (`runPublicMarketCall`).

### The browser extension (浏览器扩展)

Kite's desktop browser engine talks to Kite's own extension, `Rsdvb/kite-browser-extension`
(public, AGPL-3.0, cloned at `Kite\kite-browser-extension`): Kettu's extension rebuilt by a
build-time brand layer (its `KITE.md` has the hook points, the key and the merge steps).

- Host name `io.github.rsdvb.kite` and extension ID `mbbblhjfgcijakchiflmbiehekacgogl` are
  `NATIVE_MESSAGING_HOST_NAME` and `DEV_BROWSER_EXTENSION_ID` in `src/shared/browser-host.ts`, set
  in the source rather than by the rebrand: tests, the daemon and an unrebranded build must never
  register Kettu's `sh.kettu.browser` (`KETTU_NATIVE_MESSAGING_HOST_NAME`, kept only for the test
  that says so). The manifest allows only Kite's ID.
- Register (Settings › Browser) copies `kettu-browser-host` to `%LOCALAPPDATA%\Huli\native-host`
  (`~/Library/Application Support/Huli/native-host`, `~/.local/share/huli/native-host`), writes
  `io.github.rsdvb.kite.json` there and the
  `HKCU\Software\<browser>\NativeMessagingHosts\io.github.rsdvb.kite` keys. The connect file
  `browser-host.txt` sits beside the host, which reads it there first. An installed Kettu keeps
  its own `Kettu\native-host`, keys and extension.
- The download link is the extension's `releases/latest`, the guide its README's Install section
  (`BROWSER_EXTENSION_REPO_URL` in `src/shared/browser.ts`); the copy says GitHub (`COPY` in
  `brand-text.mjs`).
- The extension's private key is in neither repository: it is in the owner's `Kite\Kite证书\` and
  the extension repository's `CRX_PRIVATE_KEY` secret. The ID comes from the public key in its
  `kite/brand.mjs`; change it there and in `browser-host.ts` together.
- The stable host copy is refreshed only on Register, so after an update that changes
  `native/browser-host`, Register again.

## Tests

`pnpm test` passes on Linux, as CI runs it, and on Windows. It includes Huli Cloud's tests
(`cloud/test`), which `huli-checks.yml` and the release run on their own. Tests of what Huli changes read the
same constants as the code, so they pass on Huli and on upstream alike and survive a sync:
`DEFAULT_SETTINGS.cloud` (settings), `GITHUB_SOURCE` and the shared release keys (update-sources),
`PAIRING_URL` and `HOSTED_WEB_URL` (pairing), `PUSH_URL` (push), `RELAY_URL` (relay-regions) and
`KETTU_HOME_FOLDER` (worktrees). When a sync brings a test that spells out a kettu.sh address or
`.kettu`, make it read the constant rather than teach the rebrand to rewrite tests.

The phone's React-free modules and its contract with the host are tested in `mobile/test`, which
the root vitest includes and `tsconfig.node.json` type-checks; `mobile/`'s own `tsc` leaves it out,
as `mobile/` installs no vitest.

On Windows, links to folders in tests are junctions (`src/agent-host/testing/links.ts`), which
need no right; tests that need a link to a file are skipped unless Windows lets the user make one
(an administrator or Developer Mode).

## Fixes carried here

Not Huli's own changes but fixes upstream does not have yet; keep them through merges, and drop
one once upstream fixes the same thing:

- `src/agent-host/git/{exec,executable}.ts`: git is looked for in Git for Windows' folders and in
  Homebrew's and the system's bin folders when it is not on `PATH`.
- `src/agent-host/git/service.ts`: while GitHub does not answer, showing a project again waits as long
  as its timer does before asking anew (`pollFailureDelayMs`); it asked every 30 seconds, ten seconds
  a time.
- `src/agent-host/files.ts`: on Windows a copy makes junctions again instead of following them.
- `src/agent-host/marketplace/mcpb.ts`: an MCP bundle's paths in Windows' separators.
- `src/agent-host/settings-file.ts`: an unreadable agent settings file is reported translated, with
  its line; a byte order mark is accepted.
- `src/agent-host/git/service.ts`: tool calls that end in a burst share a status refresh at most
  every second (`TOOL_REFRESH_MS`), which a turn's end starts at once, instead of running git back
  to back; calls sharing one report in the order they ended and each still finds a pull request in
  its own output.
- `src/agent-host/sessions.ts` (`planProgress`): the latest plan is looked up again only after a
  patch that can change it, not by scanning the whole thread on every update.
- `src/agent-host/dsh/` (`history.ts`, and `listSessions`, `listAllSessions` and `loadSession` in
  `connection.ts`): DeepSeek Harness offers its sessions for import, read from dsh's own logs
  (`$DSH_HOME/sessions/--<folder>--/<id>/session.v4.jsonl.zstd`; format 3 lifted, others left
  out), and an import replays the user's messages, replies, thoughts, tool calls with their
  results, the plan and subagents' sessions before it resumes in dsh.
- `src/agent-host/agents.ts` (`freshVersion`, `checkBeforeInstall`, `install`): a first install of a
  vendor's own package outside the Registry (Claude Code's SDK, DeepSeek Harness, Autohand, Qoder
  CN) takes the newest version in its range that the update check found, asking npm first when no
  check found one within a day, rather than the bundled version, which an update at once offered to
  replace; Claude Code's SDK installs right after its program from the same Install, its progress
  on the Harness page, rather than on the first session's start.
- `src/renderer/src/app/crash-screen.tsx`: a render error shows a recoverable screen.
- `src/agent-host/files-watch.ts` (`isFolder`): on Windows a recursive watch's `change` of a folder
  the tree knows, which an entry inside it changing sends, refreshes nothing; the entry is judged
  on its own, so writes in `node_modules`, `.git` or an ignored folder no longer refresh the pane.
- `features/files/change-badge.tsx` (U for untracked).
- Tests made to pass on Windows: native paths, junctions, hosts and databases closed before their
  folders are removed, and more time for git and for writing many files (`vitest.config.mts` raises
  the defaults on Windows only).

- A session's folders were all listed again, at once, each time the window took the focus or a
  computer connected again, and often twice over. A project with a dozen folders kept the host at
  it for seconds and held up opening a session. `src/shared/quiet-list-reads.ts` now
  reads these two at a time per computer, once per reconnect, and skips for the focus a list read
  in the last 10 s, or for longer (up to 2 min) when it was slow. A change that is known, on disk,
  by a turn's end or by the user, is still read at once.
- Listing a project is quicker on Windows (`src/agent-host/file-list-git.ts`): a folder outside git is
  read 16 folders at a time, and files gone from disk come from `git diff-files`, which looks at many
  at once, except in a conflict. The list itself is the same.
  On Windows and macOS `src/agent-host/known-lists.ts` answers `unchanged` for a list the caller
  holds without listing again, while a watcher of the folder told of nothing that could change it,
  for 5 minutes at most. Shares, Linux and whatever is in doubt are listed as before.
- An isolated chat matches one that runs here in more places. Its agent wears Claude Code's mark
  (`markAgent` in `src/shared/isolation.ts`), a session it starts runs in the same VM
  (`carriedOptions`), and calls of Kite's tools keep their cards (`cage-direct` in
  `acp/kettu-calls.ts`). `_kite/turn` tells of a turn the agent starts by itself and
  `_kite/isolation/context` of what fills its context. See `tools/isolation/README.md`.
- A `*` that multiplies stays (`src/shared/markdown-times.ts`): `2/8*0+6/8*1` read as italics and
  hid its signs in the message box, the conversation, the phone and an exported session. One between
  digits, letters or their brackets opens no emphasis now, and still closes one.

- **A session another agent took over keeps its turns (2027-01-02).** When a program outside Kite
  wrote to a session, its agent's own history is replayed in place of the thread. An agent that
  took the session over has only the turns since, so the replay dropped every turn before, and
  the cards without a place (artifacts, memories, turn ends) piled up at the end. Seen on
  2026-12-31 on a session from Claude Code to Codex to Antigravity; Kettu has the same.
  `writtenOutside` (`agent-host/sessions/outside-tail.ts`) now says no for a record with
  `earlier`, so what was written outside stays out of its thread. Check:
  `antigravity-outside-sync.test.ts`.

## Kept from Kettu

The Marketplace's MCP Registry, GitHub skills and Claude and Codex plugins need no Kettu account and
keep working. Its Community tab and publishing to kettu.page need Kettu's services and stay off.
Remote access uses direct connections over the network or Tailscale and, with Huli Cloud on and
signed in, Huli Cloud's relay from any network, which the hosted web client at
`HOSTED_WEB_URL` uses too (`cloud/README.md` describes both and their deployment).

## Relay and web client

- `cloud/src/relay.ts` is the relay, `cloud/src/relay-tokens.ts` the tokens it takes (access
  tokens and HMAC-signed relay tokens from `POST /api/v1/relay/token`), both in the Huli Cloud
  process; `cloud/test/relay.test.ts` drives them with the clients' own `RelayHost` and
  `dialRelay`.
- `src/shared/huli-cloud.ts`: Huli's own OAuth client for the phone (`huli-mobile`, redirect
  `huli://signin`) beside Kettu's `kettu-desktop`, `kettu-daemon` and `kettu-web`.
- The phone (`mobile/src/relay.ts`) falls back to the relay when no direct address answers, with
  the token `relayTokens()` is given by the phone's Huli Cloud sign-in.
- `tools/huli/deploy-cloud.ps1` builds the service and the hosted web client and installs both.
- The desktop tries a host it cannot reach again with backoff, 1 s doubling to a minute, give or
  take a fifth (`retryDelay` in `src/remote-host/client.ts`); the relay only answers a dial and says
  nothing when a host comes back. `HostLink.nudge` also tries one not connected at once when a
  window of the app is focused (`browser-window-focus` in `src/main/app.ts`), when the user comes
  back to the computer (`remote-host:presence` turning true: unlocked, or input after two idle
  minutes) and when this computer signs in to a relay region again (`RelayHost`'s `connected`),
  unless a try began in the last 5 s; a nudge keeps the backoff's count, so a host that stays away
  is tried no more often (`src/remote-host/host-nudge.test.ts`). Waking from sleep and a change of
  the network's addresses start the backoff over, as upstream.
- While a host is away, a session on it shows what was last seen: the turn's status holds the time
  it had run when the host was last online, says so and when that was, with no clock running
  (`features/session/turn-status.tsx`, `useAwaySince` in `stores/hosts.ts`); the queued messages
  only show, under the offline notice, which lies over their tab as the composer does.

## Account and computers

Huli Cloud keeps a registry of the account's computers (`cloud/src/store.ts`); `cloud/README.md`
describes it, the pairing without a code and its threat model.

- `src/shared/huli-cloud.ts`: the account API beyond Kettu's (`GET /api/v1/account/devices`,
  `POST /api/v1/account/devices/revoke`), its types and parsers, and `HOST_CLIENTS`, the sign-ins
  that may put a host on the relay.
- `src/shared/huli-signin.ts` (+ `.test.ts`): the phone's sign-in (PKCE, the vault, refresh
  rotation, sign out), apart from the phone's APIs; `mobile/src/cloud.ts` gives it the Keychain and
  ASWebAuthenticationSession and hands the relay its tokens.
- `src/shared/remote/pair-account.ts`: the device side of Kettu's discovery for the phone and the
  hosted web client; `src/remote-host/account-pairing.test.ts` checks that a computer adds a device
  only with both yeses, and that a device refuses a welcome before its user's.
- Desktop: `src/main/huli-account.ts` (+ `.test.ts`, the IPC calls `account:devices` and
  `account:revoke-device`), `src/renderer/src/stores/account-devices.ts`,
  `features/settings/account-devices.tsx`, `locales/*/huliAccount.json`.
- Phone: `mobile/src/app/settings/account.tsx`, `mobile/src/app/pair-computer.tsx`,
  `mobile/src/components/AccountComputers.tsx`. Hosted web client:
  `src/renderer/src/web/hosted/account-pairing.tsx`.

## Guests on the owner's computer

People in the owner's lab sometimes use the owner's computer, which reaches the lab servers, from
their own Kite (desktop or phone). A guest is one of three kinds, which the owner picks when adding
it and may change later (Settings › 远程与电脑 › 访客):

- **完整访客** (full): UI isolation alone, as the owner first asked: no sandbox, no folder
  confinement, the owner's agents as they are. It sees and drives only the sessions it started;
  everything else (projects, files, terminals, git, the agents) works as on the owner's own
  devices, except what changes the computer as a whole. Guests added before the kinds existed are
  full ones, and stay so.
- **只限一个文件夹** (`folder`, the choice a new guest starts with): its sessions run in one of the
  owner's VMs, on one folder, and nothing of it reaches the rest of the computer.
- **只能看** (`watch`): it reads the sessions the owner shared with it and starts none.

What follows up to **Guests held to less** is about full guests; that part says what a `folder` or
`watch` guest gets instead.

**Who is a guest, and how the host knows.** Two kinds, both bound to the device's Noise key in
`remote/devices.json` (`PairedDevice.guest`) at pairing, so a later connection, direct over the LAN
or through the relay, carries the same identity and no hello can make a guest the owner:

- A **Kite Cloud account** the owner added in Settings › 远程与电脑 › 访客 › 添加访客. Main keeps
  the list in `remote/guests.json` (the one the computer goes by, so Kite Cloud cannot add a guest
  of its own) and mirrors it to Kite Cloud (`/api/v1/account/computers/guests`), which lists the
  computer to the guest (`sharedBy`), admits the guest's devices on its relay for control
  connections (no data lanes) and names each device's account in `incoming`. The host trusts that
  name from its official relay alone (`RelayHost` drops it for an own relay). A guest's device asks
  to be added as a device of the account does (`pair-account`), and the host adds it without asking
  the owner, even with discovery off, since the owner already said yes by adding the account. The
  device's user still compares the code.
- A **pairing-code guest** without any cloud account: 添加访客 › 配对码 names the guest and opens
  the same kind of pairing code as the owner's devices get, which pairs the scanning device as
  `lan-<24 hex>` under that name, asked of the owner as any code. It reaches the computer over the LAN
  or Tailscale; Kite Cloud's relay lets another account in only where the computer is shared with
  it, so someone elsewhere is added by username. Each 添加访客 makes a new
  guest, whatever the name. 添加设备 in a guest's row (`guests:pair-device`) opens a code for one
  more device of that same guest, which sees the same sessions and is held to the same. The device
  takes the limit the guest's others have by then (`DeviceStore.add`), not the one the code was
  opened with, and removing the guest voids the code (`PairingEnd` `guest`). A device paired as
  another guest that uses the code moves over: what it had open as who it was ends
  (`RemoteServer.addDevice`), and its earlier sessions stay with the owner under the former guest.

A code of 我的设备 › 添加设备 takes no device signed in to another account (`other_account`). Both
sides say so: the asker's `waiting` carries `otherAccount`, and the device is told to have the
owner add a guest. A guest's device pairing with a computer shared with its account has nothing to
compare, as the owner is never asked: it shows 连接 instead of the digits.

The owner's own devices (QR code, the owner's account) have no `guest`. Over the relay a device must
also be of the account it was paired under (`identityHolds` in `src/remote-host/server.ts`), except a
pairing-code guest's, which was paired under none; a guest whose Kite Cloud account was removed from
the list is turned away and its devices forgotten.

Kettu's clients fold away a computer of another account than the one they are signed in to
(`foldedHost`), which a guest's computer always is. So a guest's welcome names no account, nor the
daemon's own; `parseWelcome` drops the one a host up to 0.20261230.167 still names. One folded away
before comes back: it is asked once more, quietly, before it is left for good (`anotherAccount`),
and `accountHosts` offers it for connecting anew while it is shared with the account.

**What a guest sees** (`src/agent-host/guests.ts`, `state/guest-sessions.json`): a session a guest's
device starts (`sessions.create`, `prepare`, `fork`) is that guest's, and so is every session
started from it (subagents, sessions its agent starts). A guest's port gets only its own sessions
in `sessions.list` (full and delta), `sessions.search`, `session.*` events (so Overview and Inbox),
and is refused any request that names another session (`sessionId`, `sessionIds`, `parentId`, one
level down too). The owner's windows and devices get every session; a guest's carries
`SessionSummary.guest`, shown as 访客 <name> in the sidebar and on the phone. Pushes and
notifications reach a guest's device only for its own sessions (`mayNotify`), and Kite Cloud reaches
a Kite Cloud guest's phone as the guest's (`account` in the push request, checked against the share).
Kite's session tools keep agents of a guest's session and of the owner's apart: each lists and
reaches only its own side's local sessions. Beyond the session lists the same holds for what
gathers every session's: Usage (`usage.summary` and `usage.total` sum the rows of the guest's own
sessions alone, by the agents' own session ids, its earlier agents' too, read from the record's
rows since the buckets hold everyone's), Artifacts (`artifacts.list`), the SSH leases
(`ssh.listLeases`, `ssh.leases`, and `ssh.revokeLease` takes back its own alone) and the sidebar
folders (`folders.list`, `folders.changed` hold its own sessions alone). The agents' statuses keep
the plan's limits and the account's label, since a guest uses the owner's agents and may see how
much is left, but never the account's email (`guestAgentStatus`). Its terminals and mobile devices
are its own sessions' alone: the remote host, which the terminal and device hosts leave this to,
refuses a request that names another session or another's terminal, refuses `terminals.assign`
(it would hand over every New session terminal of the project, the owner's too), and drops others'
terminals and held devices from lists and events; a session counts as the guest's when the agent
host told the device of it or told this host a guest started it.

A guest's own desktop knows on which of its computers it is one (`stores/guest-hosts.ts`, from the
features each says, kept while it is away). It leaves those out of the update cards, update checks
and agent CLI updates (`ownHosts`), and does not ask them for what only the owner may read or do,
such as tasks, Bots, routines, the inbox and remote desktop (`mayAsk`, by `guest-may.ts`). It used
to ask and be refused, hundreds of times a day in the owner's log.

**Sessions the owner shares with a guest.** 共享给访客… in the menu of a top-level session, the
owner's or a guest's (desktop and phone; also the chip of such a session in the desktop's top bar),
gives each guest nothing, 只能看 (`view`), 可以发消息 (`send`) or 可以批准 (`approve`, for a guest
held to nothing: `SessionShare.approves`), and takes it back at any time
(`sessions.shares`, `sessions.share`, `src/agent-host/guest-shares.ts`, the owner's windows and
devices alone; main tells the agent host the guests with `host:guests`). The shares are kept by
session and guest in `state/guest-sessions.json` (`shares`), and reach what was started from the
session, not its side chats. The session stays whose it was, and everything not listed in
`guest.ts` is refused for it, so a method or event added later is refused until it is listed there:

- `SHARED_READS`: the thread, its outputs and the files it names. Looking at it marks nothing read
  for the owner. `SHARED_SENDS`, from `send` on: messages of text, pictures and attachments (no
  reference to a session, terminal, page or device), the queue, Stop, going on with what stopped
  (`sessions.retry` with the same agent and conversation, `retryEmpty`, `resumeQueue`, `stall`), and
  answers to the agent's questions. `SHARED_APPROVALS`, for `approve` alone: allow once or deny for a plain request, high
  ones too (`SessionManager.answersOnce`), and 全部同意 / 全部拒绝, which still leaves the high ones.
  What lasts, plans, forms, Kite's own confirmations, the model, the modes, the isolation, forks and
  every arrangement of it stay the owner's. What names an artifact or a workflow card by its id is
  checked by that one's session (`refusesHeld`).
- `approve` goes over the wire and into the file as `send` with a mark (`sharedApproves` in the
  summary, `approves` in the file; `sharedMarks`, `sharedOf`), so an app or a version from before it
  reads that the guest may send. In a guest's app from before it the buttons were always drawn: the
  one-time answers then work, the others are refused.
- What this guest may not answer says so instead of offering buttons that fail
  (`shared-answers.ts`, the one rule of the desktop, the phone and the island): 等电脑主人批准 in
  place of a request's or a plan's buttons, any other card there to read with nothing to press
  (`SharedEntry`), the same in the working line and the composer, and no quick allow in the sidebar.
  The desktop's composer names the mode and the model instead of their menus (`OwnerSettings`).
- The guest gets the summary with `shared` and without the owner's pin, board, snooze, mutes and
  read marks (`sharedSummary`), and its `permissionCount` counts only what this guest may answer
  (`SessionManager.guestWaits`): one that waits on the owner alone (`waitsOnOwner`) shows as
  running, not as needing the guest. The owner gets `sharedWith`. No terminals or devices of it
  (`SessionTitles.isShared`), and no push notifications yet.
- The desktop draws no button there that the owner's computer would refuse (`useMayHere`): side
  chats, forks, editing from here, undoing changes and switching the agent are gone from such a
  session, while Try again stays for a guest that may send.
- A guest's message carries `FromDevice.guest` and the name `<guest> · <device>`, and its turn is
  `outside` (`turn-origin.ts`), so Kite's own confirmations wait for the owner, and Kite's session
  tools reach no other session of the owner's from it (`apart`). The agent itself works with the
  session's own permissions: with full access, a guest that may send can do on this computer what
  the agent can, which the dialog says.
- A share taken back stays as `none`: the guest's open devices hear `session.removed` at once, and
  one that was away hears it in its next list. Removing a guest takes back all its shares.
- A session a guest started is that guest's whole, 完整操作 (`own`), until the owner picks less for
  it: a share kept for the creator itself, which goes for the side chats too and takes the session
  out of what the remote host hears is the guest's (its terminals and notifications). `own` again
  drops that share. The owner's summary says what is left the creator in `guest.access`.
- Once the creator is no guest any more, as one removed and paired again with a new code, `own`
  gives the session to a guest there is, with what was started from it and its side chats
  (`GuestSessions.give`); what the session was held to stays, and a guest held to another folder is
  not offered it. An owner's own session is never given whole.
- `all` asks about, and changes, every top-level session in the lists that the same guest started;
  `mixed` marks a guest whose access differs between them.

**What a guest may not do** (`src/shared/remote/guest.ts`, checked by the remote host and again by
the agent host): the owner's calls beyond sessions past a few reads (settings, pairing, devices,
sharing, the Kite Cloud sign-in, profiles, updates), and the agent host's settings, themes, sync,
Marketplace, Bots, routines, recycle bin, environment and memory, the agents' sign-ins, keys,
installs and computer-wide settings, plugins beyond reading them, importing the agents' own
sessions, and starting sessions it could not be told it started (handoff, delegate, remote
dispatch), tasks and a workflow card's Start or Save, the workflow library, the usage record's
scan, re-import and clearing, Storage, the mobile devices agents may use without asking, any change
to the sidebar folders, and any change to the model providers and the agents' bindings to them
(`providers.list`, `providers.get`, `providers.presets`, `agentProviders.listAll` and
`agentProviders.get` stay, to pick a model for its own session, with no key's end, no profile's
key end and no provider's request headers). In a session of its own in Kite's VM a guest manages the
isolation permissions as the owner does, up to full access to this computer
(`sessions.isolationAccess`, `sessions.isolationConnect`, the owner's choice of 2026-12-28), and the
calls of a session with full access pass Kite's gates; a settings change still waits for the owner.
Remembered permissions belong to the VM, account and project, so the owner's and a guest's sessions
there share them, and either can clear them. It hears no `remote.*` admin events, nor the agent
host's of tasks, routines, Bots or the agents' sign-in links.

**Guests held to less** (`GuestLimit` in `src/shared/remote/guest-limit.ts`; the list of guests
keeps it in `remote/guests.json`, a pairing-code guest's devices in `remote/devices.json`). Where
`guest.ts` lists what a full guest may not do, this lists what a limited one may, by method and by
param, so whatever is added later is refused until it is named there. The remote host checks each
request before it leaves it and the agent host again, which also follows the folder's links.

- _What a `folder` guest may ask_: the thread, sends and arrangement of its own sessions; a new
  session of the isolation agent in its folder and its VM alone (one that names no VM starts in
  it); reading the folder's files (`files.*`, never `files.write`); its own usage. No terminal,
  port, preview, mobile device, git, worktree, MCP, other agent, sub-session or permission of the
  isolation, so never this computer itself. `projects.list` answers with its folder alone and
  `agents.options` with its VM alone; `agents.list` names the owner's agents and says no more of
  them, built field by field.
- _What a `watch` guest may ask_: reading the threads shared with it, their artifacts too. A share
  that lets it send counts as one to read.
- _A session keeps the limit its guest had when it started_ (`guest-sessions.json`), whatever the
  guest is held to later. A guest held to less than before stops its running turns that lie outside
  the new limit and only reads its older sessions; its devices connect again. A stored limit that
  does not read counts as `watch`, never as none.
- _In the VM_ (`tools/isolation/README.md`, A chat held to one VM): the agent host names the VM with
  each request (`kite/confined`), the adapter keeps it in the chat's record, and a held chat has no
  computer tools, no grants, no `/access`, no other VM and no MCP servers of Kite's. The VM shares
  that folder and nothing else while it runs, or the turn does not start. The owner's own chats are
  refused in a VM a guest has (`kite/guest-vms`), since a guest's agent could read what they leave
  there.
- _git on the computer_: the guest's agent writes the folder's `.git/config` and hooks too, and git
  runs the programs those name. So Kite runs no git, `gh` or setup command of its own in a folder a
  guest was given, for the owner neither (`GuestSessions.holdsFolder`, by name and by where links
  lead), and goes on doing so after the guest is removed or moved, until the owner has looked
  through the folder and presses 恢复 Git in the settings.
- _The folder and the VM_ (`src/main/computer-guests.ts`): not a drive, not the user's home, not
  Kite's own data or a folder that holds them, not a collection of projects; and one VM for one
  guest folder.
- _On the phone_ the welcome says the kind (`guest`, `guest-folder`, `guest-watch`), kept with the
  computer (`SavedHost.guest`), and `guest-may.ts` answers from the same lists whether a request
  would go through: a button, tab or menu line that could only be refused is left out, a request
  that waits for the owner says so (`mobile/src/answers.ts`). That grants nothing; the computer
  refuses by itself. A guest's device may end its own pairing (`remote.removeDevice` of itself).
- _What it does not keep from the owner's side_: the guest may change every file of the folder,
  scripts among them, so the owner looks before running anything there on the computer. Programs its
  agent left running in the VM, and what the VM's own user can read, outlive the guest: give it a VM
  of its own and rebuild that before other use. Limited guests see no pictures or files of the
  owner's a shared session names outside the thread. Its sessions take their title from the first
  message, since the title model runs on the computer. A Kite from before the limits reads a guest
  with one as a full guest, so do not go back to an older version while there are any. Nobody has
  tried to break this from the outside yet; it was checked by tests and by reading.

**Removing a guest** takes it off this computer's list first, forgets its devices (their
connections end at once), stops its sessions' running turns (`host:stop-guest`) and then tells Kite
Cloud, whose relay cuts any device still joined. Its sessions stay, the owner's to see and delete.

**Known limits**: an agent in a guest's session still has the owner's Kite tools beyond the session
tools; a settings change it asks for waits for the owner. Kite Cloud vouches for a Kite Cloud
guest's devices, so whoever controls Kite Cloud could pair as one of the listed guests (never as a
guest the owner did not add, never as the owner). Live Activity aggregates are not sent to guests.

Tests: `cloud/test/computer-guests.test.ts`, `src/remote-host/guests.test.ts`,
`src/agent-host/guests.test.ts`, `src/main/computer-guests.test.ts`,
`src/shared/remote/guest.test.ts`, `src/agent-host/integration/guest-sharing-huli.test.ts`, the
guest cases in `src/agent-host/session-tools.test.ts`, and for the limits
`src/shared/remote/guest-limit.test.ts`, `src/shared/remote/guest-may.test.ts`,
`src/agent-host/integration/guest-limits-huli.test.ts`, `src/main/isolation/rooms.test.ts` and
`mobile/test/guest-phone.test.ts`.

## Review demo computer

App Review has no computer to pair the phone app with, so oracle-relay runs one for it: the daemon
in demo mode (`KITE_DEMO=1`), as the systemd service `kite-demo` under the user `kitedemo`, with
the fake agent alone and a project, `kite-demo-app`, that goes back to its seed every night. A
reviewer signs in to the dedicated Kite Cloud account `kite-demo` on the phone, scans the demo
code from the review notes and is in at once, with nobody asked; two sessions already show some
work, and every message plays a scripted turn (a thought, a file read, an edit with its diff, a
command with its output, sometimes a request to allow it, a reply). The relay joins a phone to a
computer only for a token of the computer's own account, so the reviewer signs in to the demo
account; the daemon signs in to it too, never the owner's account.

**What a demo device may do, and how each part refuses the rest.** One list,
`src/shared/remote/demo.ts`, checked three times so that one part that misbehaves cannot widen it:
by the remote host before a request leaves it (`demoRefuses` in `src/remote-host/server.ts`), by
the agent host (`src/agent-host/demo.ts` through `PortHub`'s `deviceRefuses`) and, for the owner's
calls beyond sessions, by the daemon (`admin` in `src/daemon/daemon.ts`). A demo device may list
and open sessions, start them with the fake agent in the demo project alone (no worktree, manager,
sandbox, profile or role), send text and pictures (no file, terminal, page, session or plugin
references, no Kite commands), queue, cancel, answer the agent's requests, rename, pin, archive or
delete sessions, restore from the recycle bin, read the demo project's files and git status, read
artifacts and the slash commands, and read `settings.get`, `host.info` and `themes.get`.
A message and a new session may carry the ids the phone sends them under (`clientId`, `requestId`,
`mobile/src/sendOnce.ts`); a field the phone comes to add there needs a place in the list too, or
the reviewer can send nothing, which `mobile/test/guest-phone.test.ts` checks with the phone's own
code. The welcome says `review-demo` (`DEMO_FEATURE`), so the phone leaves out the tabs and buttons
the list refuses, as it does for a guest (`src/shared/remote/guest-may.ts`). It gives its version as
`demo` (`DEMO_HOST_VERSION`), not the daemon's `0.1.0`, which a phone took for an old app and told
the reviewer to update. The server's demo must
be deployed again before a review of a newer phone app: the one of 2026-11-30 refuses every message
of a phone app from 2026-12-25 on. Everything else is refused with `forbidden`, among it:

| Refused                                                                     | How                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Terminals, shells, `sessions.runCommand`, `terminalCommand`, worktree setup | no terminal host ever starts (`Hosts.openTerminal`, `terminalCall`), `remote.terminal` held off, the remote host's `terminals.*` and the CLI's `terminal on` refused                                                                                                                                                                                    |
| Computer use, the browser, mobile devices                                   | `computerUse.enabled` held off; the daemon answers browser calls unavailable as always; no device host starts; `devices.*` refused                                                                                                                                                                                                                      |
| MCP servers, plugins, the Marketplace, skills, web reader, chat bridges     | no Kite MCP server for the fake agent (`mcp.kettu.off`), `marketplace.mcp` held empty, plugins never start (`host:plugin-host` ignored, `plugins.start` skipped), every optional feature held off, `market.*`, `plugins.*`, `webReader.*`, `bots.*` refused, the daemon's MCP and plugin installs not wired                                             |
| Routines, webhooks, GitHub flow, tasks and workflows that run agents        | the scheduler never turns on, GitHub is never read, `routines.*`, `tasks.*`, `github.*` refused                                                                                                                                                                                                                                                         |
| Other agents, harness installs, `npm`, downloads                            | the catalog holds the fake agent alone (`buildCatalog(…, demo)`), so nothing is detected, installed or run; update checks, registry reads, limit reads and first-start detection are skipped; `agents.install`/`setApiKey`/… refused                                                                                                                    |
| Files outside the demo project                                              | every path-taking request must name the demo project (`projectPath`), `projects.add`/`create`/`clone`, `paths.*`, `files.readAgentFile` refused; the agent host still checks paths stay inside                                                                                                                                                          |
| Writing files, git push, `gh`                                               | `files.write`/`create`/`rename`/`delete`/`upload`, every git write and `git.tools` refused; the fake agent writes nothing in demo mode                                                                                                                                                                                                                  |
| Port forwards, dev server previews, artifact frames                         | `ports.*`, `forward.open` (closes the connection), `preview.*`, `artifacts.*Frame` refused; no direct listener but on 127.0.0.1 for a local check; no SSH channel listener                                                                                                                                                                              |
| Settings changes, remote updates, pairing others, other devices' names      | all `settings.*`, `updates.*`, `remote.*`, `sharing.*`, `diagnostics.*` admin calls refused; the agent's settings tool unanswered; the settings held in place on every change (`holdDemoSettings`, and the daemon refuses to start when they do not hold); `remote.changed`/`deviceJoined` events and the "device joined" push never reach demo devices |
| Discovery, own relay, `kettu relay use`, `direct web`                       | `discoverable` and `ownRelayEnabled` held off; the CLI's `direct port/add/remove/web`, `relay use/set`, `ssh-setup` and `requests add` refused                                                                                                                                                                                                          |

The fake agent (`FAKE_AGENT_DEMO=1`) plays `demo-turn` (`tools/fake-agent/demo.ts`) for every
prompt, slash commands and flags included, so no prompt reaches a scenario that writes, runs long
or calls Kite's tools; its stories read and edit the seed's files (`demo-project.ts`, kept in step
by a test).

**Pairing.** The demo code is a normal pairing link (`huli.invalid/pair#…`, version 2: the host's
key, a 32-byte secret, the relay id and the relay's own origin) whose secret lives in
`/var/lib/kite-demo/demo/pairing.key` (0600), made on the first start and never in the repository.
`DemoPairing` (`src/remote-host/demo-pairing.ts`) takes a first message that decrypts as Noise
IKpsk1 with it, before the owner's own code, so a demo try spends none of the owner's code's
attempts. A device whose secret checks out is added under the name its hello gives, without a
question. Limits: 10 new devices in 10 minutes, 60 a day, 4 pairing at once (in memory, so a
restart starts them afresh); at most 20 demo devices, a 21st letting go the one used least
recently that is away, or turned away (`busy`) while all 20 are connected; each device is forgotten
14 days after it paired (the hourly sweep). `KITE_DEMO_MAX_DEVICES` and `KITE_DEMO_DEVICE_DAYS`
change the cap and the days. A wrong secret is refused like any stranger's handshake.

**Account and sign-in.** An invite of Huli Cloud's own CLI makes the account `kite-demo` with a
password alone (`kettu demo register` posts the sign-up form, `src/daemon/password-sign-in.ts`).
The password is made on the server into `/etc/kite-demo/password` (root, 0600); systemd hands the
service a copy (`LoadCredential`, `$CREDENTIALS_DIRECTORY/password`) and the daemon signs itself in
with it (`DemoSignIn`): it asks for a device code and confirms it on the service's own `/web/login`
and `/device` pages, as a person would, so the sign-in is the daemon's own (`kettu-daemon`), may put
a host on the relay and refreshes like `kettu login`'s. Signed out later (its sign-in revoked), it
signs in again, after a minute and doubling to an hour, an hour after a wrong password. Nothing
logs or prints the password; the daemon's hosts get neither it nor its path. `kettu login
--username <name> --password-file <file|->` does the same by hand. The same password is what App
Review signs in with on the phone, so it goes into App Store Connect's sign-in fields.

**Network.** No port opens. The daemon reaches Huli Cloud through nginx on this server's loopback:
the sandbox's `/etc/hosts` (`/etc/kite-demo/hosts`, bound over the real one) names
`huli.132-145-200-0.sslip.io` 127.0.0.1, so the relay, the account service and the push gateway
are reached at 127.0.0.1:443 under their own name and certificate, and `IPAddressAllow=localhost`
keeps everything else out. A plain `http://127.0.0.1:3010` relay URL would not do: a host signs
the relay's origin when it signs in (`signInText`), the relay checks it against `HULI_ORIGIN`, and
the pairing link would hand phones that URL.

**Files.** `tools/huli/demo/`: `build-demo.ps1` (Windows, like `deploy-cloud.ps1`: a copy of HEAD,
rebranded, the daemon bundle and the fake agent in `out/demo-deploy/kite-demo.tar.gz`, `-Deploy`
to upload and install), `install-demo.sh`, `kite-demo.service` (kitedemo, `NoNewPrivileges`,
`ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `PrivateDevices`, `ReadWritePaths` the data
folder alone, Huli Cloud's data and secrets inaccessible, no capabilities, `@system-service`
syscalls, `AF_UNIX AF_INET AF_INET6 AF_NETLINK`, loopback only, `MemoryMax=1G`, `CPUQuota=100%`,
`TasksMax=256`), `kite-demo-reset.service` and `.timer` (every night at 10:00 UTC), `hosts`, and
`kite-demo`, the admin command in `/usr/local/sbin`. On the server: `/opt/kite-demo` (program,
`.prev` the one before), `/var/lib/kite-demo` (data, kitedemo's, 0700), `/etc/kite-demo` (hosts,
password). It runs on Huli Cloud's Node.js 24 (`/opt/huli-cloud/node`).

**Deploy** (owner, from the checkout on Windows, Huli Cloud already installed):

```powershell
powershell -ExecutionPolicy Bypass -File tools\huli\demo\build-demo.ps1 -Deploy
```

Then once, on the server, the account and the code:

```bash
sudo -u huli env HULI_DATA_DIR=/var/lib/huli-cloud /opt/huli-cloud/node/bin/node \
  /opt/huli-cloud/huli-cloud.mjs user invite --days 1    # prints the invite once
sudo kite-demo account     # paste the invite; makes kite-demo with /etc/kite-demo/password
sudo kite-demo status      # "Account: signed in as kite-demo", the relay connected
sudo kite-demo code        # the QR code, the link, and ~/kite-demo-qr.png
sudo cat /etc/kite-demo/password   # for App Store Connect's sign-in fields only
```

and from Windows `scp oracle-relay:kite-demo-qr.png .` for the review notes' attachment. Record the
deploy in the ops log: what was installed, the user, the units, the paths and how to undo it.

**Run it.**

- Check: `sudo kite-demo status` (the service, `kettu status`, the paired phones, the timer);
  `sudo kite-demo logs --since 1h` or `journalctl -u kite-demo`; a phone signed in to `kite-demo`
  scanning the code. `systemd-analyze security kite-demo` rates the sandbox (1.4 when checked).
- Rotate the code (it leaked, or before a new review): `sudo kite-demo rotate` prints the new one
  and writes the PNG; the old one takes no device from then on; `--forget` also unpairs every
  phone. Update the review notes with the new QR code.
- Reset now: `sudo kite-demo reset` (stop, `kettu demo reset`, start; the start seeds the two
  sessions). It keeps `remote/` (identity, relay key, paired devices, sign-in), `settings.json`,
  `logs/` and the code, and removes everything else: sessions, threads, attachments, artifacts, the
  recycle bin and the project's changes.
- Take it down: `sudo systemctl disable --now kite-demo kite-demo-reset.timer`. Remove it:
  also `rm /etc/systemd/system/kite-demo*.{service,timer} /usr/local/sbin/kite-demo`,
  `rm -r /opt/kite-demo /opt/kite-demo.prev /etc/kite-demo /var/lib/kite-demo`, `userdel kitedemo`,
  `systemctl daemon-reload`, and remove the account (`huli-cloud.mjs user remove kite-demo`, run as in cloud/README.md).

**Demo video.** App Review rejected build 36 (2.1, Information Needed) for want of a video of the
current version on a physical iPhone; the notes link one. Record the screen from the Home Screen:
signing in as `kite-demo`, scanning the demo code, a message, allowing a command, the changes, and
Settings › 账号 › 注销账号, with the phone unpaired from the owner's computers first, or their account
shows. Convert it to H.264 without sound or metadata, and put it on oracle-relay in
`/var/www/huli-static/review/` (root, 0644), which nginx serves at `/review/<file>` with no listing
(`cloud/deploy/install.sh`).

**Review notes** (App Store Connect › TestFlight › Test Information › Beta App Review; put
`kite-demo` and its password in the sign-in fields, and the demo pairing link where the notes say
so: TestFlight's review information takes no attachment, so the QR code only goes with a reply to
App Review, or with an App Store version's review information):

> Kite is a companion app for the Kite desktop app, which runs AI coding agents on a person's own
> computer: the phone shows that computer's coding sessions, sends it messages and approves what
> the agent asks to do. It connects only to computers its user has paired. Since you have no
> computer to pair with, we run a demo computer for you.
>
> 1. On the first screen, tap 用 Kite Cloud 账号登录 (Sign in with Kite Cloud account) and sign in
>    with the account in the sign-in fields.
> 2. Tap 改用配对链接 (Use a pairing link instead), paste the link below and tap 用链接配对 (Pair with
>    link). It connects at once.
> 3. Open a session of the kite-demo-app project, or start a new one, and send a message such as
>    "Fix the date bug" or "Add a greeting".
>
> The agent on the demo computer is a scripted demo agent, not a real AI model: it shows its
> reasoning, reads a file, edits it, runs a command (sometimes asking you to allow it) and replies.
> Nothing runs for real, and the demo resets every night. The demo computer leaves out the tabs and
> buttons it does not offer.
>
> Account deletion: Settings › 账号 (Account) › 注销账号 (Delete account). The demo account is shared
> by all reviewers, so that page keeps it; we can give you a one-time invite code for an account to
> delete.

**Check by hand without the server** (WSL, Node.js 24): the end-to-end scripts of this change ran
the built daemon in demo mode on 127.0.0.1 alone (`KITE_DEMO_LOOPBACK_PORT`) with every service URL
on a closed port, and against a local Huli Cloud (`cloud/dist/huli-cloud.mjs serve` on
127.0.0.1): a Node.js phone paired with the demo code with nobody asked, played turns, answered the
agent's request, was refused every request above, and a rotated code and a reset behaved as said.
Tests: `src/shared/remote/demo.test.ts`, `src/remote-host/demo.test.ts`,
`src/agent-host/integration/demo-host.test.ts`, `src/daemon/demo.test.ts`, `cloud/test/demo-account.test.ts`,
`tools/fake-agent/demo.test.ts`.

## Workflows

Only the `huli-*` workflows run here. Kettu's own (`ci.yml`, `docker.yml`, `issue-closed.yml`,
`release.yml`) stay in the tree unchanged, so syncs merge cleanly, but disabled: `huli-sync.yml`
disables every other workflow after each merge, new ones included.

- `huli-checks.yml`, on every push to any branch, every pull request from a fork, and by hand,
  unless only Markdown and the licenses changed: on Linux, the checks the release run would fail,
  so a branch hears of them before it is merged. A first job lists the files changed (on main,
  those of the push; on a branch, all it changes against main) and the others run for what they
  check: `pnpm typecheck` and the tests outside `cloud/` for anything outside `mobile/` and
  `cloud/`; Huli Cloud's types, `vitest run cloud/test` and its bundle, as the release's cloud job,
  for `cloud/`, `src/shared/` and what the install reads; the phone app's `npm ci` in `mobile/`
  alone, `npx tsc --noEmit` and `expo export` for iOS and Android, as the release's phone jobs
  and `huli-sync.yml`, for `mobile/` and `src/shared/`; `pnpm lint` and `pnpm format:check`
  always. A change to the workflow runs everything, and so does a comparison of 300 files or more,
  which GitHub lists no further. pnpm's and npm's downloads are cached, and Metro's transforms:
  Expo's `EXPO_METRO_CACHE_RESTORE_DIR` and `EXPO_METRO_CACHE_OUTPUT_DIR` keep only what the
  last bundle used. The protocol bridge's job, for `native/bridge/`, `tools/huli/build-bridge.mjs`
  and `huli-build.yml`, runs its `go test -race`, builds it for Windows x64, macOS arm64 and Linux
  x64 as the release does, checks the Linux build's version and that it refuses a non-loopback
  host, and keeps the builds a day as the `protocol-bridge` artifact (public source, nothing of
  Kite's), for trying one on a computer without Go. A newer push to the same branch cancels the
  run before it. A pull request from a branch here is checked by its pushes. It stands in for Kettu's `ci.yml`, which only runs
  on pull requests. To see a branch's: `gh run list -R Rsdvb/huli --branch <branch>`.
- `huli-sync.yml`, every night at 03:23 Beijing time: merges Kettu's main, checks it, pushes and
  starts `huli-build.yml`. A conflict or failed check pushes nothing and opens one issue,
  `上游同步失败`, with the conflicting files (or what failed), upstream's commit, how far main is
  behind and the run's log; while it is open each failed night replaces its body and comments only
  when what failed changed. The first sync that merges, or finds main already holding Kettu's (a
  merge made by hand), closes it, and the one-a-night issues older syncs opened
  (`合并官方 Kettu 更新…`). `tools/huli/sync-issue.sh` does the issue side with the workflow's own
  token (`issues: write`).
- `huli-build.yml`, by hand, from a sync that merged, and every night at 03:41 Beijing time. The
  night's run first compares main with the commit of the latest release and builds only when they
  differ, and not while a sync is running (the sync starts its own build) nor for a commit whose
  build failed already (run it by hand to retry); otherwise every job is skipped. Versions stay
  `0.<UTC date>.<run number>`, and skipped runs use up run numbers, so they only grow.
  Windows, macOS and iOS build on each release. Linux and Android build together every third
  release. If either of the two latest published Kite releases lists both the APK and AppImage
  checksums, the next release leaves their update feeds in place. Skipped nights and dry runs
  do not count. Run `gh workflow run huli-build.yml --ref main -f all_platforms=true` for an
  earlier full build, which starts the interval again. The iOS dry run still takes precedence.
  With `-f windows_first=true` Windows goes on the update channel as soon as it is built, and the
  release job adds the other platforms, the notes and the tag once they are.
  A change confined to this workflow and this guide does not start a nightly app build.
  The macOS app and the iOS app build on GitHub's `macos-26` runners; `tools/huli/restore-apple-keys.sh`
  first unpacks the `HULI_APPLE_KEYS` secret (the Developer ID and Apple Distribution certificates,
  the build keychain's password and the App Store Connect key) into `~/.huli-keys`, where
  `build-ios.sh` and the signed macOS build look for them, and `signing.mjs` refuses to make a new
  certificate in CI. Setting the `HULI_MAC_RUNNER` variable to `true` moves both jobs back to the
  owner's Mac, which a public repository must never do: a pull request could run code there.
  `tools/huli/newest-xcode.sh` selects the newest Xcode on the runner first and prints its SDK,
  since App Store Connect only takes builds made with the newest major SDK (ITMS-90725: iOS 27
  from April 2027); if the image has none new enough, move to a newer `macos-*` image.
- `huli-monitor.yml`, every half hour (at :07 and :37) and by hand: checks from outside that Kite
  Cloud answers `/healthz` with `ok`, the relay's `/v1` gives its info, the web client's page and
  its script load, and the update channel's `latest/download/latest.yml` (under the
  `HULI_CHANNEL_URL` secret, never printed, nor named in the issue) answers with a `version:`.
  Each request gives up after 30 s; a check that fails is tried twice more a minute apart, so a
  blip raises nothing. One still failing opens an issue, `Kite 服务异常：<what>`, labelled
  `monitor` and mentioning the owner; while it is open the monitor comments only when what fails
  changes, and the first run that finds everything healthy closes it with a comment. Closing it by
  hand while something still fails gets a new one on the next run. The run itself fails only when
  the monitor could not report, which GitHub mails as a failed run. To try the issue without an
  outage: `gh workflow run huli-monitor.yml -R Rsdvb/huli -f rehearse=true`, which reports a
  made-up failure that the next run closes.

- `huli-island.yml`, on a push that changes `native/island/` and by hand, on GitHub's `macos-26`
  runner only: the notch island helper's `swift test`, a build of the whole helper as the release
  compiles it but without the marks (`build.mjs --no-marks`, which needs no packages; the marks
  show as initials), and `native/island/shots.mjs`, which runs it on a grey desktop with a made-up
  view: without a notch, and beside a notch it draws (`fakenotch`) with the room measured from
  the runner's own menu bar or given (`room=L:R`). The screenshots are the run's `island-shots`
  artifact. The release run still builds the real helper.

- `huli-sim.yml`, only by hand (`gh workflow run huli-sim.yml --ref <branch> -f ref=<branch>`):
  checks the phone app in an iOS simulator on a `macos-26` runner instead of the owner's Mac.
  `tools/huli/ios/sim/build.sh` builds the simulator app from `ref`; `run.sh` boots a fresh Pro Max
  with the Pinyin keyboard, starts this checkout's daemon with the fake agent in a data folder of
  its own, pairs the app with it alone (`pair.mjs` answers `kettu pair`), and runs the Maestro
  flows under `tools/huli/ios/sim/flows` (or those named in its `flows` input) while recording the
  screen. Two names in `flows` sample the app's processes instead: `measure`, what it costs in
  resting states (`measure.sh`), and `long-reply`, a session with a finished 120 KB reply opened
  afresh (`long-reply.sh`). The `99-phone-removed` flow has the computer remove the phone while
  it shows a session, through `kettu devices remove` on a POST to `removal-server.mjs`, which
  `run.sh` starts for it; it runs last, as the phone stays removed. The `87-devices-others` flow
  has another device paired besides the phone (`seed-devices.mjs`, seeded for it alone) and
  checks Settings › 设备 offers no 移除 for it. A flow whose header says
  `# Ends: both appearances` is shot at its end in dark and in light (`<flow>-dark.png`,
  `<flow>-light.png`), as the system's own screens, such as Quick Look, follow the system's appearance rather than the app's theme. Each flow's
  first launch passes `-huliReset YES` (`mobile/src/dev/launchReset.ts`): the app's preferences
  (theme, home list, lock) start at their defaults and its drafts are dropped, so no flow depends
  on what an earlier one left, and theme choices are tapped by their ids (`theme-dark`), as
  Settings' 主题 row shows the current theme's name too. A run of other `flows` on the same ref
  runs beside one already going; the same `flows` again replace it. The screenshots,
  recordings and logs are the run's `huli-sim` artifact, kept for a day. With `platform` android
  it builds a release for an x86_64 emulator on Linux and measures it (`tools/huli/android/run.sh`),
  or runs the flows of `tools/huli/android/flows` that `flows` names (`huli-emu`).
  It uses no secrets and never runs on a push or pull request.

The monitor's alerts are GitHub's notifications: the owner keeps this repository watched
(Watching, or Custom with Issues) and email notifications on in GitHub's settings, or a new issue
or comment reaches no inbox. The workflows that open issues (`huli-monitor.yml`, `huli-sync.yml`)
set `GH_REPO`, so gh never takes the repository from a git remote: `huli-sync.yml` adds Kettu's as
`upstream`, which gh prefers over `origin`, and its issues used to go to KettuAI/Kettu and fail.
GitHub disables the scheduled workflows of a public repository after 60 days without activity in
it; the nightly sync's merges normally keep it active, but should upstream go quiet and nothing be
pushed for that long, the schedules stop until re-enabled under Actions or with
`gh workflow enable <file> -R Rsdvb/huli` for each `huli-*` workflow that has one.

Lint covers `mobile/` too, through the root ESLint config: the phone app gets the React hooks
rules as the renderer does, may `require()` images as Metro needs, and drops props by leaving them
out of a rest spread. `mobile/src/artifact-view/page-runtime.generated.ts` is generated, so
Prettier skips it.

## Public code, private builds

The repository is public so macOS and iOS can build on GitHub's free runners; the builds are not,
and once a run ends GitHub offers none of them for download:

- Every job seals its files before `upload-artifact`: `tools/huli/seal-artifacts.mjs seal` packs
  them, `latest*.yml` and the blockmaps too, into one `sealed/<artifact>.sealed`, encrypted with
  AES-256-GCM under a key derived (HKDF-SHA256, a random salt each time) from the
  `HULI_ARTIFACT_KEY` secret. The release job opens each bundle into `files/` beside it before
  Gather and sign; a wrong key or a damaged bundle fails it, and nothing is written until the whole
  bundle authenticates. The script uses Node alone, so it runs alike on the Linux, Windows and
  macOS runners; the `version` job fails the run at once when the secret is missing, and the
  script never prints the key. A signed-in GitHub user who downloads an artifact while the run is
  going gets only the sealed bundle. To open one by hand, with the key in the environment:
  `node tools/huli/seal-artifacts.mjs open huli-macos.sealed out`.
- Every `upload-artifact` keeps its file a day at most (`retention-days: 1`), and the `cleanup`
  job, which waits for every job that uploads or downloads them and runs even when one failed or
  the run was cancelled, deletes all of the run's artifacts through the REST API.
- The release on GitHub is a pre-release with notes only: the Kettu commit merged and the files'
  SHA-256 sums. It attaches no file, `SHA256SUMS.txt` included. Its tag stays, since the nightly
  `changes` job compares main with the latest release's.
- The installers go only to the update channel, whose path the code never holds (see Update
  channel). The release job takes the channel's URL from the `HULI_CHANNEL_URL` secret, not a
  variable, so the log masks it.
- iOS builds go to TestFlight for its internal testers only; there is no public link, and
  `publish-testflight.mjs`, which put each build on it, is gone. The same build, signed ad hoc,
  goes to the update channel, where only the team's registered devices can install it (see Phone
  updates).
- Signing material comes from the `HULI_APPLE_KEYS` secret (above), Android's key from
  `ANDROID_KEYSTORE_B64` and `ANDROID_KEYSTORE_PASSWORD`, and the update files' key from
  `UPDATE_SIGNING_KEY`; nothing prints them. The artifacts' key, `HULI_ARTIFACT_KEY`, is random
  and used nowhere else; make or replace it with
  `openssl rand -base64 48 | gh secret set HULI_ARTIFACT_KEY -R Rsdvb/huli`, which never shows it.

## Update channel

The channel lives at `https://huli.132-145-200-0.sslip.io/u/<path>`, where `<path>` is 32 hex
characters that only the builds know. The code holds the placeholder `__HULI_UPDATE_PATH__` in
its place, in `electron-builder.yml` (`publish`), `src/daemon/update.ts`,
`src/main/update-sources.ts` and `src/shared/updates.ts` (whose `RELEASES_URL` the phone reads
too). `tools/huli/update-path.mjs` fills it in before a build, from the `HULI_UPDATE_PATH`
environment variable, else from `~/.huli-keys/update-path.txt` (`%USERPROFILE%\.huli-keys` on
Windows), never printing it. In CI (`GITHUB_ACTIONS=true`) a missing path, one that is not 32
lowercase hex characters, or a file that no longer holds the placeholder fails the build; a local
build without it warns and leaves the placeholder.

Every job that builds something that names the channel fills it in: the desktop and macOS jobs
through the rebrand, and the iOS and Android jobs with `update-path.mjs` alone before
`expo prebuild`, each with the `HULI_UPDATE_PATH` secret. A build that still holds the placeholder,
such as `pnpm dev`, has no updates rather than failing: `UPDATE_CHANNEL_READY` in
`src/shared/updates.ts` turns the desktop updater off (as in development), the phone's update
check off, and `kettu update` finds no place of its own.

The channel is the one place the desktop app updates from (`CHANNEL_ONLY` in
`src/shared/updates.ts`): the builds are on no GitHub release. Upstream's choice of download source
(Automatic, or GitHub only) stays out of Settings, and `sourceChoiceFor` in
`src/main/update-sources.ts` takes upstream's GitHub only path whatever an older settings file
chose, with the cloud on or off, since `GITHUB_SOURCE` names the channel (`RELEASES_URL`) and the
channel serves no source list. `use-github-only.ts` makes the updates row's error name the
channel, and `locales/*/settings.json` (`about.updates.githubUnreachable*`, `about.source.*` and
`general.others.items.updates.source`) says so. A stored `updates.source:
'github'` is left as it is: it no longer picks a source, and still keeps the harness manifest from
Kettu's download service.

The path the code used to spell out is in the repository's history, so it was rotated when the
repository went public: the server serves the channel under the new path (`/etc/huli-updates.path`,
which `cloud/deploy/install.sh` reads), and only that file, the secret and
`~/.huli-keys/update-path.txt` hold it. Installs from before the rotation still ask the old
path; unless the server keeps answering there for a while, they need a new build installed once by
hand. The filled-in files stay in the working tree like the rebrand's output; never commit them.

## Phone updates

Since 2026-11-19 the owner's iPhone updates through TestFlight (internal testers get every build;
turn on automatic updates in TestFlight). The ad-hoc export below is off unless the repository
variable `HULI_IOS_ADHOC` is `true`; a TestFlight build carries no provisioning profile, so it
never checks the channel itself.

The phone app hears of its own new builds from the channel (`mobile/src/update.ts`): at start and
on each return to the foreground, at most every six hours, it reads its platform's `latest.json`,
and when the build number there (the run number) is above its own it shows a banner on the session
list and the newest version in Settings › About, which also checks by hand.

- Android: `android/latest.json` (`version`, `versionCode`, `url`, `size`, `sha256`) names
  `android/Huli.apk`. The browser downloads it, and Android installs it over the app only when
  Huli's key signed it.
- iOS: TestFlight cannot reach the owner's iPhone (external review answers 422, internal
  invitations never arrive), so the `ios` job also exports its archive ad hoc.
  `tools/huli/ios/export-adhoc.sh`, which `build-ios.sh` runs with `ADHOC=1` after the App Store
  export and before the upload, has `signing.mjs` (`SIGNING=adhoc`) give every target (the app,
  widgets, notification service and share extension) an `IOS_APP_ADHOC` profile named
  `Huli Ad Hoc <bundle id>`, of the same Apple Distribution certificate and listing every enabled
  iOS device of the team, then exports with method `release-testing` (Xcode's name for ad hoc).
  A profile is kept from build to build while it is active, has that certificate, lists exactly
  the enabled devices and ends a month or more away (or with the certificate); otherwise it is
  deleted and made again. In this mode `signing.mjs` asks App Store Connect each thing once and
  never again, and a build that keeps its profiles makes three calls (certificates, devices,
  ad-hoc profiles). `check-ipa.sh` then checks that the app and every extension in the IPA carry
  an ad-hoc profile (devices listed, no debugger), printing counts and dates but no UDID, since
  the logs are public. The job seals `Huli-<version>.ipa` even when the TestFlight upload failed;
  when the ad-hoc part fails a warning says so, and the release goes out without it while the
  channel keeps its last iOS build. The release job, which waits for the iOS job whatever its
  result, puts the IPA and its `manifest.plist` (itms-services: the IPA's URL, bundle id
  `io.github.rsdvb.huli`, the version, title 纸鸢) into `download/v<version>/`, a copy of that
  manifest into `ios/manifest.plist`, and last `ios/latest.json` (`version`, `build`, `manifest`).
  `cloud/deploy/install.sh` serves `.plist` as `text/xml` and `.ipa` as bytes, as Apple asks.
- `huli-build.yml` run by hand with `ios_dry_run`, on a branch too
  (`gh workflow run huli-build.yml --ref <branch> -f ios_dry_run=true`), runs the iOS job alone:
  it signs (making or replacing profiles as a build does), archives, exports both ways and fails
  when `check-ipa.sh` does, but uploads nothing to TestFlight, keeps no artifact and publishes no
  release.
- On the iPhone only a build that carries a device profile checks: expo-application's
  `getIosApplicationReleaseTypeAsync()` reads its `embedded.mobileprovision` and says ad hoc or
  development, while TestFlight's and the App Store's carry none and leave updates to them. The
  update opens `itms-services://?action=download-manifest&url=<manifest>`; iOS asks, then installs
  the build over the app and keeps its data.
- Only the devices a profile lists can install the build. To add an iPhone, register its UDID with
  the team (developer.apple.com › Devices, or `install-dev.sh`, which registers the phone it
  installs on); the next build finds the device list changed and makes new profiles, and from that
  build on the iPhone can install it.
- The first install, or one over a development build (whose build number, a date, stays above
  every run number, so it never hears of one): in Safari on the iPhone, open
  `itms-services://?action=download-manifest&url=<channel>/ios/manifest.plist`, with the channel's
  URL from `HULI_CHANNEL_URL`.
- An ad-hoc build stops opening once its profile expires: a year after the profile was made, or
  when the distribution certificate expires if that is sooner. Installing a newer build renews it;
  after a new certificate every phone needs a build signed with it.

## Build

```powershell
npx -y pnpm@10.11.1 install --frozen-lockfile
node tools/huli/rebrand.mjs
npx -y pnpm@10.11.1 fetch:cua-driver
npx -y pnpm@10.11.1 fetch:mihomo
npx -y pnpm@10.11.1 fetch:device-helpers
npx -y pnpm@10.11.1 dist:win      # dist\Kite-<version>-x64-setup.exe
```

The rebrand leaves its output in the working tree; never commit it. It fills in the update
channel's path from `%USERPROFILE%\.huli-keys\update-path.txt` (see Update channel), so that output
holds the secret path. To put the placeholder back:

```powershell
git checkout -- electron-builder.yml src/daemon/update.ts src/main/update-sources.ts src/shared/updates.ts
```
