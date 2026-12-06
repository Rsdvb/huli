// What notifications need of the phone's system, behind one face so the screens never see which
// transport a platform uses: APNs on iOS now, Android's own later. Presses on a notification are
// taken by responses.ts, whatever the platform.

import type { PushTarget } from '@shared/remote/push'

export type PushPermission = 'granted' | 'denied' | 'undetermined'

/** What opens and checks a host's notifications where the app is not running. */
export interface PushKeys {
  /** This phone's X25519 private key, which every notification is sealed to. */
  device: Uint8Array
  /** The host's id and its Ed25519 public key in base64url, which signs what it sends. */
  host: { id: string; key: string }
  /** Show only what kind of thing happened, never the session's title or text. */
  quiet: boolean
}

export interface PushPlatform {
  /** Whether the phone can receive the host's notifications at all. */
  readonly supported: boolean
  /** The user's answer; asks them first when `ask` and they have not answered yet. */
  permission(ask: boolean): Promise<PushPermission>
  /** Where the host sends this phone's notifications; null when the system gives no address. */
  target(): Promise<PushTarget | null>
  /** The system changed the address. */
  onTargetChange(listener: () => void): () => void
  /** Adds the host's key to those the extension keeps, beside other paired computers' keys. */
  share(keys: PushKeys): Promise<void>
  /** Removes one host's key, by its id. */
  unshare(host: string): Promise<void>
  /** Sets whether the extension shows only each notification's kind, for every host it keeps. */
  setQuiet(quiet: boolean): Promise<void>
  /**
   * Huli: takes a session's delivered notifications off the list, as the user opened it here;
   * `host` is the id its notifications carry, null for any computer's.
   */
  dismissSession(host: string | null, sessionId: string): Promise<void>
}
