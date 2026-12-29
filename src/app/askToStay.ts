// The caretaker clears the unclaimed lockers when the station runs out of shelf. He is
// not unkind. He would leave yours if you had only said.

/** What the browser is asked, for tests to answer in its place. */
export interface Caretaker {
  /** `navigator.vendor`: Google's and Apple's settle it by themselves and show nothing.
   * Firefox says '' here, and would put a question to the player in mid-run. */
  readonly vendor: string
  readonly storage?: Pick<StorageManager, 'persisted' | 'persist'>
}

const QUIET = /^(Google|Apple)\b/

/** A phone short of room may clear whole sites, and with ours the offline copy and the
 * kept run. This asks it to leave them, and nobody is told how it answers: it promises
 * nothing, and a no today may be a yes next week. */
export const askToStay = async (who: Caretaker = navigator): Promise<void> => {
  try {
    if (!QUIET.test(who.vendor) || !who.storage || (await who.storage.persisted())) return
    await who.storage.persist()
  } catch {
    // No such thing here. It was only a question.
  }
}

/** Watches the run as it is kept, and asks once, when there is something to lose:
 * the first stairs are behind them. */
export const stayer = (ask: () => void = () => void askToStay()): ((kept: boolean, floor: number) => void) => {
  let asked = false
  return (kept, floor) => {
    if (asked || !kept || floor < 2) return
    asked = true
    ask()
  }
}
