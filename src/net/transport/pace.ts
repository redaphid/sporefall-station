/** An echo may come this much later than the way to the relay explains. */
export const LATE_MS = 250

/** And one that is no later than this leaves room for more. */
export const EARLY_MS = 150

/** Rounds on their way at once, at most. */
export const ROOM = 10

/** While pictures have to wait, how often to ask how far the relay is now. */
export const ASK_MS = 10_000

/** Asked again and the echo is this much sooner: the line was still running empty. */
const SOONER_MS = 40

/** No way round the world is longer. What takes longer is a queue. */
const FAR_MS = 1000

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
 * A far relay is not a slow line, so several rounds may be on their way. An echo that is
 * late for the distance makes them one fewer, and one that is not, with pictures
 * waiting, one more. The distance is the quickest echo so far; since the way may have
 * grown longer, a line where pictures wait is let run empty now and then and asked
 * anew. A relay that does not echo is asked for nothing.
 */
export class Pace {
  /** When the murmurs went that are still out there. */
  private out: number[] = []
  private heardAt = 0
  private nearest: number | undefined
  private room = ROOM
  /** Pictures have had to wait since the last echo, and since the distance was asked. */
  private short = false
  private behind = false
  private askedAt = 0
  /** Nothing goes until the distance is known: the last echo to that question. */
  private asking: number | null = null

  constructor(private readonly send: () => void) {}

  murmur(now: number): void {
    if (this.out.length === 0) this.heardAt = now
    this.out.push(now)
    this.send()
  }

  /** An echo comes in. They keep their order. */
  echo(now: number): void {
    const sentAt = this.out.shift()
    if (sentAt === undefined) return
    this.heardAt = now
    const way = now - sentAt
    const { nearest = Infinity, asking } = this
    if (asking !== null) {
      if (way > nearest + SOONER_MS && way < asking - SOONER_MS) {
        this.asking = way
        this.murmur(now)
        return
      }
      this.nearest = Math.min(way, asking, FAR_MS)
      this.asking = null
      this.askedAt = now
      this.behind = false
      return
    }
    this.nearest = Math.min(way, nearest)
    const late = way - this.nearest
    if (late > LATE_MS) this.room = Math.max(1, this.room - 1)
    else if (this.short && late <= EARLY_MS) this.room = Math.min(ROOM, this.room + 1)
    this.short = false
  }

  /** If not, the next echo is the time to ask again. */
  mayGo(now: number): boolean {
    if (this.nearest === undefined) return true
    if (this.out.length === 0) {
      if (!this.behind || now - this.askedAt < ASK_MS) return true
      this.asking = Infinity
      this.murmur(now)
      return false
    }
    if (now - this.heardAt > NO_ECHO_MS) return true
    if (this.asking !== null) return false
    const full = this.out.length >= this.room
    if (!full && now - this.out[0] <= this.nearest + LATE_MS) return true
    this.short ||= full
    this.behind = true
    return false
  }
}
