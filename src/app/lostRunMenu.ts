// A friend whose run is lost gets the menu without asking: there is nothing else
// to do on that screen. Sometimes the run comes back all the same, on a line that
// was only slow to wake. Then the menu goes the way it came. One that the player
// opened is theirs to close.

import type { ClientPhase } from './netClient'

export const lostRunMenu = (menu: { open: boolean }): ((phase: ClientPhase, over: boolean) => void) => {
  let ours = false
  return (phase, over) => {
    if (over) {
      ours ||= !menu.open
      menu.open = true
    } else if (phase === 'playing' && ours) {
      ours = false
      menu.open = false
    }
  }
}
