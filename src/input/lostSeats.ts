// The two batteries behind the sofa.
//
// A controller goes dark, and whoever held it is still sitting there. So their seat is
// not free yet, only empty: for a moment nobody is told at all, because a wireless one
// can blink and be back before its owner has noticed, and after that it is kept for
// them. The browser gives a returning controller whatever place is open in its list,
// which with two of them out is as likely as not the other one's. What it does keep is
// the name, so that is what it is known by.

/** This many samples (30 a second) a controller may be gone and come back as if nothing
 * had been: no press, no word about it. */
export const BLINK = 15

/** A controller as the browser shows it. */
export interface PadName {
  index: number
  id: string
}

/** A seat whose controller is out, and not just for a blink. */
export interface DarkSeat {
  slot: number
  /** Which loss this is, counted from the first. */
  loss: number
  /** How many samples it had lain untouched when it went. One that fell asleep on the
   * table was nobody's. */
  idle: number
}

export interface LostSeats {
  /** Once a sample, before anything else: time passes. */
  pass(): void
  lose(slot: number, pad: PadName, idle: number): void
  /** The seat this controller had, if it is still empty. Two of the same make: the one
   * that is back in its old place in the list, else the first seat. */
  of(pad: PadName): number | undefined
  /** It went only a moment ago. */
  blinked(pad: PadName): boolean
  /** Somebody sits there now. */
  take(slot: number): void
  /** Whoever sat there is out of the run: nothing to come back to. */
  keepOnly(slots: ReadonlySet<number>): void
  dark(): DarkSeat[]
}

export const createLostSeats = (): LostSeats => {
  const lost = new Map<number, PadName & DarkSeat & { gone: number }>()
  let losses = 0
  const find = (pad: PadName) => {
    const same = [...lost.values()].filter((s) => s.id === pad.id).sort((a, b) => a.slot - b.slot)
    return same.find((s) => s.index === pad.index) ?? same[0]
  }
  return {
    pass() {
      for (const s of lost.values()) s.gone++
    },
    lose(slot, { index, id }, idle) {
      lost.set(slot, { slot, index, id, idle, loss: ++losses, gone: 0 })
    },
    of: (pad) => find(pad)?.slot,
    blinked: (pad) => (find(pad)?.gone ?? Infinity) <= BLINK,
    take(slot) {
      lost.delete(slot)
    },
    keepOnly(slots) {
      for (const slot of lost.keys()) if (!slots.has(slot)) lost.delete(slot)
    },
    dark: () =>
      [...lost.values()]
        .filter((s) => s.gone >= BLINK) // if it came back at the next look, that would be one too many
        .sort((a, b) => a.slot - b.slot)
        .map(({ slot, loss, idle }) => ({ slot, loss, idle })),
  }
}
