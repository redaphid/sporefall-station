// Noor's thumb slid in from the edge of the glass, for that is where the stick is. To the
// phone it meant "back", and back there was a page about gluing chair legs.
//
// So a run lies one page deeper in the browser's history than the game it belongs to. The
// first Back takes that page away and puts a card up; the next one is the browser's own.

const RUN = { sporefall: 'run' } as const

const lies = (): boolean => (history.state as { sporefall?: string } | null)?.sporefall === RUN.sporefall

/** The page a run lay on is gone, and nobody has pressed anything since. */
let taken = false

/** Whether this page is being left by Back, and so on purpose. */
export const leftByBack = (): boolean => taken

export interface BackKey {
  /** Leave the page with `go`, and take the run's place in the history along: else every
   * run played would be one more Back on the way out. */
  leave(go: () => void): void
}

/** From here on the page is in a run. `putUp` answers a Back: false when there is nothing
 * to put up, and whoever pressed it wants to go. */
export const holdBack = (putUp: () => boolean): BackKey => {
  // From the home screen of an iPhone nothing goes back, and a page to go back to would
  // only bring the swipe with it.
  if ((navigator as { standalone?: boolean }).standalone) return { leave: (go) => go() }
  let going: (() => void) | undefined
  const gone = (): void => {
    const go = going
    going = undefined
    go?.()
  }
  const lay = (): void => {
    if (going) return
    taken = false
    if (!lies()) history.pushState(RUN, '')
  }
  // Only ever under somebody's hand: a browser passes over a page that was laid there
  // while nobody touched it, and over the one below it as well.
  if (navigator.userActivation?.hasBeenActive) lay()
  for (const type of ['pointerup', 'keydown']) window.addEventListener(type, lay, { capture: true, passive: true })
  window.addEventListener('popstate', () => {
    if (going) return gone()
    if (lies()) return // forward again
    taken = true
    if (!putUp()) history.back()
  })
  return {
    leave(go) {
      if (!lies()) return go()
      going = go
      history.back()
      setTimeout(gone, 500) // a browser that does not say when it is there
    },
  }
}
