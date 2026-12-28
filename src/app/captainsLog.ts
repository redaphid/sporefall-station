// The host's way back, written down on their own phone.
//
// A friend who loses the page comes back for their place (keptPlace.ts). The host
// holds no place, they hold the run: with their page went the station, the crew and
// everybody's seat in it. So the page keeps a log while it hosts: the world, who is
// in it and the secret each of them was given, the code of the room, and the name
// this page goes by at the relay, which is how the room knows it for its host again.
//
// It is kept as long as the run is. The end of the run, or the captain walking out,
// tears the page out. An hour is the most it is good for.
//
// One phone can have the game open twice, and a run has one host. A Web Lock says
// which page is writing; the browser takes it back from a page that dies. While
// somebody hosts, nobody else on this phone is offered the way back.

import type { Entity } from '../game/entity'
import { deserializeWorld, serializeWorld, type WorldJson } from '../game/serialize'
import type { World } from '../game/world'
import { MAX_PLAYERS, PROTOCOL_VERSION } from '../net/types'
import { CALLER_RE } from '../net/transport/wsWire'
import { SAVE_VERSION, type KeyValueStore, type Persister } from './persistence'
import { parseRoomCode, type RoomCode } from './roomCode'

/** Where it lies, and the name of its lock. */
export const LOG_KEY = 'sporefall.hosting'
export const LOG_KEEPS_MS = 60 * 60_000

/** A friend with a place in the run: all it takes to know them again. */
export interface Seat {
  slot: number
  name: string
  token: string
  /** The body they left standing there, or none (`NO_BODY` in netHost.ts). */
  entityId: number
  /** They said goodbye. They may still think better of it. */
  left?: boolean
}

/** A shared run, as its host holds it. */
export interface HostedRun {
  world: World
  seed: number
  epoch: number
  crew: Seat[]
  /** The host's own figure, once it is dead for good: the world no longer has it. */
  fallen?: Entity
}

export interface LogEntry {
  room: RoomCode
  /** What this page calls itself at the relay (wsWire.ts). */
  caller: string
  run: HostedRun
  savedAt: number
}

/** The slice of the browser this needs, so tests can stand in for it. */
export interface LogDeps {
  store?: KeyValueStore
  locks?: Pick<LockManager, 'request'>
  now?: () => number
  /** The beta this page is. Its rooms are its own (betaSlug.ts), and so is its log. */
  beta?: string | null
}

/** Nobody else holds the log. Resolves with the way to let go of it, or nothing. */
const take = (locks: LogDeps['locks'], key: string): Promise<(() => void) | undefined> =>
  new Promise((settled) => {
    if (!locks) return settled(undefined)
    locks
      .request(key, { ifAvailable: true }, (lock) => {
        if (!lock) return settled(undefined)
        return new Promise<void>((free) => settled(free))
      })
      .catch(() => settled(undefined))
  })

const isSeat = (s: Partial<Seat> | null): s is Seat =>
  typeof s === 'object' &&
  s !== null &&
  Number.isInteger(s.slot) &&
  s.slot! > 0 &&
  s.slot! < MAX_PLAYERS &&
  typeof s.name === 'string' &&
  typeof s.token === 'string' &&
  s.token !== '' &&
  Number.isInteger(s.entityId)

/** What was written, if this build can still play it. Never throws. */
const parse = (raw: string, now: number): LogEntry | undefined => {
  try {
    const j = JSON.parse(raw) as Record<string, unknown>
    // The same two numbers that say whether an old save, and an old friend, still fit.
    if (j.v !== SAVE_VERSION || j.wire !== PROTOCOL_VERSION) return undefined
    if (typeof j.savedAt !== 'number' || Math.abs(now - j.savedAt) > LOG_KEEPS_MS) return undefined
    const room = typeof j.room === 'string' ? parseRoomCode(j.room) : null
    if (!room || typeof j.caller !== 'string' || !CALLER_RE.test(j.caller)) return undefined
    if (!Number.isInteger(j.seed) || !Number.isInteger(j.epoch) || !Array.isArray(j.crew)) return undefined
    const crew = j.crew as Partial<Seat>[]
    if (!crew.every(isSeat) || new Set(crew.map((s) => s.slot)).size !== crew.length) return undefined
    const world = deserializeWorld(j.world as WorldJson)
    const fallen = j.fallen as Entity | undefined
    if (fallen && (!Number.isInteger(fallen.id) || fallen.playerCtl?.playerId !== 0)) return undefined
    if (world.gameOver || (!fallen && !world.entities.some((e) => e.playerCtl?.playerId === 0))) return undefined
    return {
      room,
      caller: j.caller,
      savedAt: j.savedAt,
      run: { world, seed: j.seed as number, epoch: j.epoch as number, crew, ...(fallen ? { fallen } : {}) },
    }
  } catch {
    return undefined // somebody else's scribble, or a station this build would build otherwise
  }
}

export interface CaptainsLog {
  /** What stands in it, if this build can still play that. The rest is torn out. */
  read(): LogEntry | undefined
  /** The run as it stands. `undefined`: there is none to come back to. True if it is
   * safely down. */
  write(entry: Omit<LogEntry, 'savedAt'> | undefined): boolean
  /** The run was given up. Nothing is written after this. */
  close(): void
  /** Leave it to another page, as it is. */
  letGo(): void
}

/** The log, for the one page of this phone that holds it. Nothing if another does. */
export const openLog = async ({ store, locks, now = Date.now, beta }: LogDeps): Promise<CaptainsLog | undefined> => {
  const key = beta ? `${LOG_KEY}.${beta}` : LOG_KEY
  let free = store && (await take(locks, key))
  if (!store || !free) return undefined
  const tearOut = (): void => {
    try {
      store.removeItem(key)
    } catch {
      // Blocked storage never held one.
    }
  }
  const letGo = (): void => {
    free?.()
    free = undefined
  }
  return {
    read: () => {
      try {
        const raw = free && store.getItem(key)
        const entry = raw ? parse(raw, now()) : undefined
        if (raw && !entry) tearOut()
        return entry
      } catch {
        return undefined
      }
    },
    write: (entry) => {
      if (!free) return false
      if (!entry) {
        tearOut()
        return false
      }
      const { world, ...run } = entry.run
      const { room, caller } = entry
      try {
        store.setItem(
          key,
          JSON.stringify({ v: SAVE_VERSION, wire: PROTOCOL_VERSION, savedAt: now(), room, caller, ...run, world: serializeWorld(world) }),
        )
        return true
      } catch {
        // Private mode, or a full disk. An old page is worse than none: it would
        // bring everybody back to a place they had long left.
        tearOut()
        return false
      }
    },
    close: () => {
      if (free) tearOut()
      letGo()
    },
    letGo,
  }
}

/** Is there a way back? Only a look: whoever takes it opens the log and reads it
 * again, for another page may have been quicker. */
export const readLog = async (deps: LogDeps): Promise<LogEntry | undefined> => {
  const log = await openLog(deps)
  const entry = log?.read()
  log?.letGo()
  return entry
}

/** Written this often, for the page that dies without a word. One that is closed,
 * loaded again or put in a pocket has time for a last line, and that is most of them. */
export const LOG_EVERY_MS = 10_000

/** The log as the frame loop keeps a run (persistence.ts). The writing waits for a
 * moment between two pictures. `flush` says whether there is a way back. `news`:
 * worth a line of its own when it changes. */
export const keepLog = (
  log: CaptainsLog,
  { room, caller }: Pick<LogEntry, 'room' | 'caller'>,
  run: () => HostedRun | undefined,
  {
    news = () => '',
    now = () => performance.now(),
    whenIdle = (then) => void ('requestIdleCallback' in globalThis ? requestIdleCallback(then, { timeout: 2_000 }) : setTimeout(then)),
  }: { news?: () => string; now?: () => number; whenIdle?: (then: () => void) => void } = {},
): Omit<Persister, 'flush'> & { flush(): boolean } => {
  let due = -Infinity
  let asked = false
  let over = false
  let floor: number | undefined
  let told = ''
  let down = false
  const write = (): boolean => {
    due = now() + LOG_EVERY_MS
    told = news()
    const page = run()
    return (down = log.write(page && { room, caller, run: page }))
  }
  return {
    get down() {
      return down
    },
    maybeSave(world) {
      // The run is lost: that page goes at once, or it would bring back the minute before.
      // And the stairs go down at once, or it would bring everybody back up them. Nobody
      // is moving yet: a new station has just been built.
      if (world.gameOver !== over || world.floor !== (floor ?? world.floor)) write()
      over = world.gameOver
      floor = world.floor
      const wanted = (): boolean => now() >= due || news() !== told
      if (over || asked || !wanted()) return
      asked = true
      whenIdle(() => {
        asked = false
        if (wanted()) write()
      })
    },
    flush: write,
    // Begun again, or thrown away: then nothing may write it back on the way out.
    clear(forGood) {
      if (forGood) log.close()
      else log.write(undefined)
      due = -Infinity
    },
  }
}

/** "Room DAKY, floor 3, with Bram and Cleo, 20 min ago" */
export const wayBackLine = ({ room, run, savedAt }: LogEntry, now = Date.now()): string => {
  const names = run.crew
    .filter((s) => !s.left)
    .sort((a, b) => a.slot - b.slot)
    .map((s) => s.name)
  const crew = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
  const min = Math.floor((now - savedAt) / 60_000)
  return `Room ${room}, floor ${run.world.floor}${crew ? `, with ${crew}` : ''}${min > 1 ? `, ${min} min ago` : ''}`
}
