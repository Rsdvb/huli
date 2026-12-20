// @ts-check
// Shared Vitest project membership used by both vitest.config.mts and tools/lint/test-hygiene.mjs.

/**
 * Heavy tests that start a full AgentHost, real git/child processes, QuickJS engines, or
 * multi-socket encrypted network servers. Listed explicitly (never coarse directory globs) so
 * fast unit tests never pay cold fork startup or duplicate Vite transform overhead.
 */
export const INTEGRATION_TESTS = [
  'src/agent-host/integration/**/*.test.ts',
  'src/agent-host/sessions.test.ts',
  'src/agent-host/git/nested-repo-rebind.test.ts',
  'src/agent-host/git/operations.test.ts',
  'src/agent-host/git/push-tags.test.ts',
  'src/agent-host/git/stash.test.ts',
  'src/agent-host/session-router/router.test.ts',
  'src/agent-host/acp/antigravity.test.ts',
  'src/agent-host/claude/connection.test.ts',
  'src/agent-host/opencode/connection.test.ts',
  'src/agent-host/pi/connection.test.ts',
  'src/agent-host/worktrees/copy.test.ts',
  'src/agent-host/worktrees/git.test.ts',
  'src/agent-host/worktrees/task-folder.test.ts',
  'src/agent-host/plugin-runtime/client.test.ts',
  'src/agent-host/plugin-runtime/files.test.ts',
  'src/agent-host/plugin-runtime/hooks.test.ts',
  'src/agent-host/plugin-runtime/network.test.ts',
  'src/agent-host/plugin-runtime/remote-api.test.ts',
  'src/agent-host/ssh/ssh.test.ts',
  'src/daemon/plugin-host.test.ts',
  'src/daemon/service.test.ts',
  // Runs a real Vite build of vite.viewers.config.mts and evaluates the emitted ESM viewer bundles
  // in fresh Node subprocesses to catch circular chunk back-refs and missing-host-bridge crashes.
  'src/main/artifacts/viewers.test.ts',
  // Exercises electron-updater's GenericDifferentialDownloader, which closes its file descriptor
  // on error while an attached WriteStream may still flush a buffered chunk; isolate its OS FD
  // table in a forked worker so recycled FDs cannot corrupt concurrent unit-thread filesystem tests.
  'src/main/update-http.test.ts',
  'src/plugin-host/plugins.test.ts',
  'src/remote-host/client-forwards.test.ts',
  'src/remote-host/data-lane.test.ts',
  'src/remote-host/direct.test.ts',
  'src/remote-host/p2p.test.ts',
  'src/remote-host/plugin-remote.test.ts',
  'src/remote-host/relay-net.test.ts',
  'src/remote-host/server.test.ts',
  'src/remote-host/ssh-install.test.ts',
  'src/remote-host/user-forwards.test.ts',
  'src/remote-host/web.test.ts',
  'src/terminal-host/shell.test.ts',
  // Huli: Kite's tests that start a host beside a module of the same name.
  'src/agent-host/client-ids.test.ts',
  'src/agent-host/deleted-sessions.test.ts',
  'src/agent-host/drivers.test.ts',
  'src/agent-host/handoff.test.ts',
  'src/agent-host/next-message.test.ts',
  'src/main/session-move.test.ts',
  // Huli: Kite's tests of the hosts beside the agent host, each in a fork as before.
  'src/daemon/demo.test.ts',
  'src/device-host/agent-env.test.ts',
  'src/remote-host/client-uploads.test.ts',
  'src/remote-host/cloud-data-lane.test.ts',
  'src/remote-host/demo.test.ts',
  'src/remote-host/forwards.test.ts',
  'src/remote-host/guests.test.ts',
  'src/remote-host/host-nudge.test.ts',
  'src/remote-host/host-sleep.test.ts',
  'src/remote-host/keepalive-backlog.test.ts',
  'src/remote-host/link-lifecycle.test.ts',
  'src/remote-host/link-moves.test.ts',
  'src/remote-host/link-recovery.test.ts',
  'src/remote-host/link-removed.test.ts',
  'src/remote-host/link-uploads.test.ts',
  'src/remote-host/listening-ports.test.ts',
  'src/remote-host/previews.test.ts',
  'src/remote-host/supervisor-push.test.ts',
  'src/remote-host/uploads.test.ts',
  'src/terminal-host/idle.test.ts',
  'src/terminal-host/processes.test.ts',
]

/**
 * Unit tests that mutate module mocks (`vi.mock` / `vi.resetModules`), globals (`vi.stubGlobal`),
 * or `process.env`. Run them in isolated worker threads so the fast `unit` pool stays non-isolated
 * (`isolate: false`) without cross-file state leaks.
 */
export const ISOLATED_UNIT_TESTS = [
  'src/daemon/remote-updater.test.ts',
  'src/agent-host/bots/bot-chats.test.ts',
  'src/agent-host/bots/bots.test.ts',
  'src/agent-host/bots/webhooks.test.ts',
  'src/agent-host/claude/claude-root-sandbox.test.ts',
  'src/agent-host/mcp-router/router.test.ts',
  'src/agent-host/pi/extension.test.ts',
  'src/agent-host/process-tree.test.ts',
  'src/agent-host/routines/manager.test.ts',
  'src/agent-host/search/index-without-fts.test.ts',
  'src/agent-host/settings-file.test.ts',
  'src/agent-host/sqlite.test.ts',
  'src/daemon/daemon.test.ts',
  'src/daemon/package-download.test.ts',
  'src/device-host/host.test.ts',
  'src/device-host/ios-physical-setup.test.ts',
  'src/main/account/refresh.test.ts',
  'src/main/app-icon.test.ts',
  'src/main/artifacts/files.test.ts',
  'src/main/browser/draft-transfer.test.ts',
  'src/main/browser/extension-updates.test.ts',
  'src/main/browser/extension.test.ts',
  'src/main/browser/external.test.ts',
  'src/main/browser/overlay.test.ts',
  'src/main/browser/tools.test.ts',
  'src/main/browser/upload.test.ts',
  'src/main/browser/views.test.ts',
  'src/main/computer-overlay.test.ts',
  'src/main/computer-use.test.ts',
  'src/main/conversation-export.test.ts',
  'src/main/editors.test.ts',
  'src/main/bot-remote-dispatch.test.ts',
  'src/main/host-bridge.test.ts',
  'src/main/host-sessions.test.ts',
  'src/main/ipc.test.ts',
  'src/main/media-actions.test.ts',
  'src/main/notification-sound.test.ts',
  'src/main/notifications.test.ts',
  'src/main/open-file.test.ts',
  'src/main/remote-host.test.ts',
  'src/main/remote-update-flow.test.ts',
  'src/main/system-model.test.ts',
  'src/main/tray.test.ts',
  'src/main/update-provider.test.ts',
  'src/main/updater.test.ts',
  'src/remote-host/client-relay-preference.test.ts',
  'src/remote-host/relay-regions-rules.test.ts',
  'src/remote-host/start.test.ts',
  'src/renderer/src/app/host-sessions.test.ts',
  'src/renderer/src/features/remote-desktop/remote-desktop-client.test.ts',
  'src/renderer/src/stores/artifacts-isolation.test.ts',
  'src/renderer/src/stores/media-grants.test.ts',
  'src/renderer/src/stores/store-sync.test.ts',
  'src/renderer/src/stores/web-previews.test.ts',
  'src/renderer/src/web/api.test.ts',
  'src/renderer/src/web/hosted/hosts.test.ts',
  'src/renderer/src/web/relay/start.test.ts',
  'src/renderer/src/web/sandbox-html.test.ts',
  'src/renderer/src/web/sandbox-shim.test.ts',
  'src/shared/artifact-runtime/runtime.test.ts',
  'src/shared/log/requests.test.ts',
  'src/shared/remote/noise.test.ts',
  'src/shared/url-parse-polyfill.test.ts',
  // Huli: Kite's tests that stub globals, modules or the environment.
  'src/agent-host/computer/elevated.test.ts',
  'src/device-host/agent-huli.test.ts',
  'src/main/browser/upload.test.ts',
  'src/main/power-save.test.ts',
]

/**
 * Huli: Kite Cloud's tests, the tools' own and the phone's (`mobile/test`), each file in a process
 * of its own. tools/lint/test-hygiene.mjs leaves the folders' rules of these to Kite.
 */
export const HULI_TESTS = [
  'cloud/test/**/*.test.ts',
  'tools/**/*.test.ts',
  'mobile/test/**/*.test.ts',
  // Quick-allow's pure model, which the sidebar and the tray share.
  'src/renderer/src/features/sidebar/quick-allow-model.test.ts',
  // The theme palette agents set, checked against the tokens it names in the stylesheets.
  'src/shared/theme-palette.test.ts',
]
