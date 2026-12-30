// A friend's place in the run, kept on their own phone.
//
// The host gives every player a slot and a secret when they come in, and holds
// their body for a while when their line goes. The secret used to live in the
// page alone, so closing the game threw it away: the way back in was a new body
// with empty pockets, beside the old one that still wore your things. Kept here,
// the same phone in the same room gets its own body back.
//
// The secret is the whole claim. A name or a room code opens nothing, and a room
// that later reuses the code never issued it.
//
// One phone can have the game open twice. The tab in front holds the place: a
// Web Lock says which one that is, and the browser takes the lock back from a
// tab that dies. Two windows side by side are two players, as ever. A tab in
// the background lets go, because a friend who opens the game again has a new tab
// in front of them and the run in the one behind.

import type { KeyValueStore } from './persistence'

/** What the host handed out: the seat, and the secret that proves it. */
export interface Ticket {
  slot: number
  token: string
}

export interface KeptPlace {
  /** The place this phone left in this room, if it may claim it now. */
  readonly ticket?: Ticket
  /** The host let us in: remember it. */
  keep(ticket: Ticket): void
  /** The place is gone, or the run is: nothing to come back to. */
  forget(): void
}

export const PLACE_KEY = 'sporefall.place'
export const PLACE_LOCK = 'sporefall.place'

/** The slice of the browser this needs, so tests can stand in for it. */
export interface PlaceDeps {
  store: KeyValueStore
  locks?: Pick<LockManager, 'request'>
  page: Pick<Document, 'visibilityState' | 'addEventListener'>
}

/** Another tab of this phone is in a run, and in front. The page before this one held the
 * place as well, and a slow phone may take a moment to notice that it is gone. */
export const placeTaken = async (locks: Partial<Pick<LockManager, 'query'>> | undefined, moment = 500): Promise<boolean> => {
  const held = async (): Promise<boolean> => !!(await locks?.query?.())?.held?.some((lock) => lock.name === PLACE_LOCK)
  try {
    if (!(await held())) return false
    await new Promise((r) => setTimeout(r, moment))
    return await held()
  } catch {
    return false
  }
}

const read = (store: KeyValueStore, room: string): Ticket | undefined => {
  try {
    const { room: at, slot, token } = JSON.parse(store.getItem(PLACE_KEY) ?? '{}') as Record<string, unknown>
    return at === room && typeof slot === 'number' && typeof token === 'string' && token ? { slot, token } : undefined
  } catch {
    return undefined // blocked storage, or somebody else's scribble
  }
}

/**
 * Look for the place this phone left in `room`. Without Web Locks nobody can say
 * which tab is in front, so nothing is claimed and nothing is kept.
 */
export const openKeptPlace = async (room: string, { store, locks, page }: PlaceDeps): Promise<KeptPlace> => {
  let letGo: (() => void) | undefined
  let mine: Ticket | undefined

  const write = (): void => {
    if (!letGo) return
    try {
      if (mine) store.setItem(PLACE_KEY, JSON.stringify({ room, ...mine }))
      else if (read(store, room)) store.removeItem(PLACE_KEY) // another room's place is not ours to lose
    } catch {
      // Private mode or a full disk. The run goes on; only the way back is lost.
    }
  }
  const hold = (): Promise<void> =>
    new Promise((settled) => {
      if (!locks || letGo) return settled()
      locks
        .request(PLACE_LOCK, { ifAvailable: true }, (lock) => {
          if (!lock || page.visibilityState === 'hidden') return settled()
          return new Promise<void>((free) => {
            letGo = free
            settled()
          })
        })
        .catch(() => settled())
    })

  await hold()
  let ticket = letGo && read(store, room)
  page.addEventListener('visibilitychange', () => {
    if (page.visibilityState === 'hidden') {
      letGo?.()
      letGo = undefined
    } else void hold().then(() => mine && write())
  })
  return {
    get ticket() {
      return ticket
    },
    keep: (t) => {
      mine = { slot: t.slot, token: t.token }
      write()
    },
    forget: () => {
      ticket = undefined
      mine = undefined
      write()
    },
  }
}
