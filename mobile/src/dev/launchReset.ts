// For the simulator's flows: launched with `-huliReset YES`, the app starts from a known state, its
// preferences (theme, home list, lock) at their defaults and no drafts kept, whatever an earlier
// flow left. Launch arguments reach only iOS's user defaults for that launch, which a phone's user
// cannot pass, so it never applies to them.

import { Platform, Settings } from 'react-native'

export const RESET_AT_LAUNCH = Platform.OS === 'ios' && !!Settings.get('huliReset')
