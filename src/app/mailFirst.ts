// The post on this ship is handed out by whoever is not busy.
//
// After every press the browser puts the next picture ahead of everything else it has
// to do, and after every finger that comes down it leaves the post lying a moment longer.
// A game that asks for the next picture before the last one is dry gives it no moment in
// between: on a slow phone, a player who kept rolling heard nothing from their friends
// for seconds, until the phone took the friends for gone.
//
// So with a picture goes a letter to ourselves, by the same post as everybody else's.
// When it is back, all that lay above it has been read. A phone that keeps up has it back
// long before the next picture, and nothing changes. Out for too long, that one turn goes
// by without a picture, and the post has the room to itself. The loop never stops for it:
// it asks again every turn, and there is a limit to how many it gives away.

/** How long the post may lie. A phone that is only just too slow has pictures back to back
 * now and then, and its post comes a picture late: nobody notices that. */
export const PATIENCE_MS = 100

/** The longest a picture waits. By then a letter is stuck, not late. */
export const LONGEST_WAIT_MS = 200

type Frame = (now: number) => void

export interface Outside {
  /** The next turn to draw. */
  ask: (turn: Frame) => void
  /** Post a letter to ourselves. A timer, because the browser holds a timer back whenever
   * it holds back the network: a message to ourselves is let through before both. */
  post: (back: () => void) => void
  now: () => number
}

const browser: Outside = {
  ask: (turn) => void requestAnimationFrame(turn),
  post: (back) => void setTimeout(back),
  now: () => performance.now(),
}

/** `requestAnimationFrame` for a loop with friends: the same, unless the post is held up. */
export const createMailFirst = ({ ask, post, now }: Outside = browser): ((frame: Frame) => void) => {
  let sentAt: number | undefined
  const back = (): void => void (sentAt = undefined)
  return (frame) => {
    if (sentAt === undefined) {
      sentAt = now()
      post(back)
    }
    const asked = now()
    const turn: Frame = (t) => {
      const held = sentAt !== undefined && now() - sentAt >= PATIENCE_MS && now() - asked < LONGEST_WAIT_MS
      if (held) ask(turn)
      else frame(t)
    }
    ask(turn)
  }
}
