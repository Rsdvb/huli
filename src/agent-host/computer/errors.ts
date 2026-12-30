import type { ComputerApp, ComputerAppAnswer } from '@shared/computer-use'
import { ComputerToolError } from './tools'

export function elevatedError(app: ComputerApp): ComputerToolError {
  return new ComputerToolError(
    'elevated',
    `${app.name} runs as administrator (管理员权限运行，普通权限无法操作): computer use runs ` +
      'without administrator rights, so Windows does not let it click or type there. ' +
      'Ask the user to run it normally, or to do this step themselves.',
  )
}

export function elevatedDenied(app: ComputerApp): ComputerToolError {
  return new ComputerToolError(
    'not_allowed',
    `The user did not allow driving ${app.name} as administrator in this turn.`,
  )
}

export function elevatedEnded(app: ComputerApp): ComputerToolError {
  return new ComputerToolError(
    'not_allowed',
    `The user ended administrator access to ${app.name} for this turn. Do not try it again until ` +
      'they send another message.',
  )
}

export function foregroundOff(): ComputerToolError {
  return new ComputerToolError(
    'not_allowed',
    'The user’s settings keep computer use in the background, so this action cannot be sent in ' +
      'the foreground. Try it in the background, or find another way.',
  )
}

export function stoppedError(hostLabel?: string): ComputerToolError {
  return new ComputerToolError(
    'stopped',
    hostLabel
      ? `The user stopped remote computer use on “${hostLabel}” for this turn (user stop, not a ` +
          'pairing permission limit or offline host). Wait for their next message before using ' +
          `“${hostLabel}” again.`
      : 'The user stopped computer use for this turn (user stop, not a settings or permission ' +
          'limit). Do not use the computer again until they send another message.',
    'user_stopped',
  )
}

export function disabledError(): ComputerToolError {
  return new ComputerToolError(
    'unavailable',
    'Computer use is disabled in Kettu settings. Turn on “Allow agents to use this computer” in ' +
      'Settings › Permissions › Computer use first.',
    'host_disabled',
  )
}

export function notSetUpError(outcome: 'declined' | 'timeout'): ComputerToolError {
  return new ComputerToolError(
    'unavailable',
    outcome === 'declined'
      ? 'The user chose not to set up computer use for now. Do not use the computer again in ' +
          'this turn; do the task another way, or tell the user what you needed it for.'
      : 'The user did not finish setting up computer use in time. Do not use the computer ' +
          'again in this turn; do the task another way, or tell the user what you needed it for.',
  )
}

export function invalidToken(): ComputerToolError {
  return new ComputerToolError(
    'invalid',
    'That element token is not from a read of this app’s window. Read the window with ' +
      'computer_get_window_state, then use a token from it.',
  )
}

export function notAllowed(app: ComputerApp, answer: ComputerAppAnswer): ComputerToolError {
  return new ComputerToolError(
    'not_allowed',
    answer === 'timeout'
      ? `The user did not answer whether computer use may use ${app.name}.`
      : `The user did not allow computer use of ${app.name} in this turn.`,
  )
}
