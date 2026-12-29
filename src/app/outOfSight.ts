// Bram's mother rings at eleven, when the bar is red and something large has just
// noticed him. A phone draws nothing for a page nobody can see, so the station holds
// its breath by itself; it only never said so, and let it out again on the very frame
// he came back. So a run that goes out of sight is paused, and he comes back to the
// pause card.
//
// Out of sight means the page itself: a call, the lock button, another app or tab in
// front. Never a mere loss of focus: a game beside a chat window, or on a television
// while somebody types elsewhere, is still being looked at.

/** What drives a page that nobody plays by hand: a link that opens an exact moment, a
 * scripted player, a film, a debugger that steps the world from behind another tab. */
const DRIVEN = ['state', 'world', 'play', 'script', 'e2e', 'debug']

/** Whether the run on this page is somebody's own, to be paused when they look away. */
export const playedByHand = (params: URLSearchParams): boolean => !DRIVEN.some((k) => params.has(k))

export interface Sight {
  /** Every frame. `up`: the pause card is up. */
  frame(up: boolean): void
  /** Which time they have come back to the card that is up: 0 when they never left it.
   * Their hands do not know about it yet (ui/restedHands.ts). */
  readonly back: number
}

/** `pause` is called each time the page goes out of sight. One that was opened behind
 * another has not gone anywhere: its run begins with the first look at it. `before`: the
 * run is one they were in before, and have come back to by opening the page. */
export const watchSight = (page: Pick<Document, 'visibilityState' | 'addEventListener'>, pause: () => void, before = false): Sight => {
  let returns = before ? 1 : 0
  let back = returns
  page.addEventListener('visibilitychange', () => {
    if (page.visibilityState === 'hidden') pause()
    else back = ++returns
  })
  return {
    frame(up) {
      if (!up) back = 0
    },
    get back() {
      return back
    },
  }
}
