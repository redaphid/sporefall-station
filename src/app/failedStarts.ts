// A page that could not start has nothing to lose, so a new build may take it. That build
// is as likely as not the repair. It may also be the next one that cannot start, so the
// page does not go round for ever: after a few of them it stays, and says what is wrong.

const KEY = 'sporefall.startFailed'
export const MOST_TRIES = 3

export interface FailedStarts {
  /** One more start has failed. May the next build have the page? */
  mayGoOn(): boolean
  /** The game is up, or somebody is there and presses for themselves. */
  forget(): void
}

/** `open`: the tab's own storage. It outlives a reload, and not the app. Where there is
 * none, nobody can count, and the page stays. */
export const failedStarts = (open: () => Storage = () => sessionStorage): FailedStarts => ({
  mayGoOn() {
    try {
      const store = open()
      const tries = Number(store.getItem(KEY) ?? 0)
      if (!(tries < MOST_TRIES)) return false
      store.setItem(KEY, String(tries + 1))
      return store.getItem(KEY) === String(tries + 1)
    } catch {
      return false
    }
  },
  forget() {
    try {
      open().removeItem(KEY)
    } catch {
      // Then there is nothing to forget either.
    }
  },
})
