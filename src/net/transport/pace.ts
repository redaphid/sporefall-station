/** An echo later than the distance explains by this much: too many rounds on their way. */
export const LATE_MS = 350

/** Later by no more than this: one more may go. Wide, for a slow phone reads its mail
 * once a frame, and that is no fault of the line. */
export const EARLY_MS = 250

/** And while one is out for this much longer, none goes after it. Roads have holes: a
 * line may stand still for half a second and lose nothing by it. */
export const LOST_MS = 500

/** Rounds on their way at once, at most. */
export const ROOM = 10

/** After so long without an early echo, ask how far the relay is now. */
export const ASK_MS = 5000

/** Asked again and the echo is this much sooner: the line was still running empty. */
const SOONER_MS = 40

/** No way round the world is longer. What takes longer is a queue. */
const FAR_MS = 1000

/** An older friend's phone sends no receipts, and nobody counts up for a whole evening. */
export const REMEMBERED = 40

/** Without a single echo for this long, stop listening for them. */
export const NO_ECHO_MS = 10_000

/**
 * When a host may send the next round of pictures over the relay.
 *
 * A socket takes whatever it is given. What the line cannot carry waits in the
 * browser, in the phone and in the modem, and only the first of them would tell us:
 * a host on 100 kbit/s showed three friends a room that was 40 seconds gone. But the
 * relay echoes our murmur by itself, in its turn. So one goes behind every round, and
 * its echo says that the round is out of the house.
 *
 * A far relay is not a slow line, so several rounds may be on their way: one fewer for
 * every echo that is late for the distance, one more for every echo that is early. The
 * distance is the quickest echo so far. The way may have grown longer since, and then none
 * is early any more: the line is let run empty and asked anew. A relay that does not echo
 * is asked for nothing.
 *
 * A direct link keeps no order and loses things (`lossy`), so there each round has a name,
 * and an echo speaks for those before it too. If none comes at all, a round goes now and
 * then all the same: its echo may be the one that gets through. And there the round is
 * echoed itself, so it is also the question: what fills that line may be news and not
 * pictures, and then it never runs empty, however long they stand still for it.
 */
export class Pace {
  /** The rounds that are still out there: when they went, and their names. */
  private out: { at: number; name?: string }[] = []
  private heardAt = 0
  private earlyAt = 0
  private nearest: number | undefined
  /** How long the last echo was away. */
  private lately = 0
  private room = ROOM
  /** Nothing goes until the distance is known: the last echo to that question. */
  private asking: number | null = null

  /** On a direct link, where every round is echoed itself. */
  private readonly lossy: boolean

  /** `send` puts a murmur on the line to the relay. Without it, this is a direct link. */
  constructor(private readonly send?: () => void) {
    this.lossy = !send
  }

  /** How many echoes are still to come. */
  get waiting(): number {
    return this.out.length
  }

  murmur(now: number): void {
    this.send?.()
    this.sent(now)
  }

  /** Something went that will be echoed. */
  sent(now: number, name?: string): void {
    if (this.out.length === 0) this.heardAt = now
    this.out.push({ at: now, name })
    if (this.lossy && this.out.length > REMEMBERED) this.out.shift()
  }

  /** An echo comes in: of the oldest, unless it has a name. */
  echo(now: number, name?: string): void {
    const i = name === undefined ? 0 : this.out.findIndex((o) => o.name === name)
    const heard = this.out[i]
    if (!heard) return
    this.out.splice(0, i + 1)
    this.heardAt = now
    const way = (this.lately = now - heard.at)
    const { nearest = Infinity, asking } = this
    if (asking !== null) {
      if (way > nearest + SOONER_MS && way < asking - SOONER_MS) {
        this.asking = way
        if (!this.lossy) this.murmur(now)
        return
      }
      this.nearest = Math.min(way, asking, FAR_MS)
      this.asking = null
      this.earlyAt = now
      return
    }
    this.nearest = Math.min(way, nearest)
    const late = way - this.nearest
    if (late <= EARLY_MS) {
      this.earlyAt = now
      this.room = Math.min(ROOM, this.room + 1)
    } else if (late > LATE_MS) this.room = Math.max(1, this.room - 1)
  }

  /** If not, the next echo is the time to ask again. */
  mayGo(now: number): boolean {
    if (this.nearest === undefined) return true
    if (this.out.length === 0) {
      if (now - this.earlyAt < ASK_MS) return true
      if (this.lossy) {
        this.asking ??= Infinity
        return true
      }
      this.asking = Infinity
      this.murmur(now)
      return false
    }
    const allLost = now - this.out.at(-1)!.at > this.lately + LOST_MS
    if (this.lossy ? allLost : now - this.heardAt > NO_ECHO_MS) return true
    return this.asking === null && this.out.length < this.room && now - this.out[0].at <= this.nearest + LOST_MS
  }
}
