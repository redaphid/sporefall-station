// The post on this ship is handed out by whoever is not busy.
//
// After every press the browser puts the next picture ahead of everything else it has
// to do. A game that asks for that picture before the last one is dry leaves no moment
// in between, and on a slow phone a player who keeps rolling heard nothing from their
// friends for seconds, until the phone took the friends for gone.
//
// So with every picture goes a letter to ourselves. It lands at the bottom of the box,
// and when it is back, all that lay above it has been read. Back before the picture is
// done, as on any phone that keeps up, it changes nothing at all. Out for too long, the
// next picture waits for it: that is the moment there was not.

/** How long the post may lie. A phone that is only just too slow has pictures back to back
 * all the time, and its post comes a picture later: nobody notices, and to wait for it
 * would cost it a picture each time. */
export const PATIENCE_MS = 100

/** Letters do not get lost, but a loop that hangs on one had better not hang for good. */
export const LOST_LETTER_MS = 250

type Frame = (now: number) => void

export interface Post {
  /** Put a letter in the box. */
  send(): void
  /** Called for each one that comes back. */
  onBack: () => void
}

const byChannel = (): Post => {
  const { port1, port2 } = new MessageChannel()
  const post: Post = { send: () => port2.postMessage(null), onBack: () => {} }
  port1.onmessage = () => post.onBack()
  return post
}

/** `requestAnimationFrame` for a loop with friends: the same, unless the post is held up. */
export const createMailFirst = (
  ask: (frame: Frame) => void = requestAnimationFrame,
  post: Post = byChannel(),
  now: () => number = () => performance.now(),
): ((frame: Frame) => void) => {
  let out = false
  let sentAt = 0
  let waiting: Frame | undefined
  let lost: ReturnType<typeof setTimeout> | undefined
  const go = (frame: Frame): void => {
    if (!out) {
      out = true
      sentAt = now()
      post.send()
    }
    ask(frame)
  }
  const back = (): void => {
    out = false
    clearTimeout(lost)
    const frame = waiting
    waiting = undefined
    if (frame) go(frame)
  }
  post.onBack = back
  return (frame) => {
    if (!out || now() - sentAt < PATIENCE_MS) return go(frame)
    waiting = frame
    clearTimeout(lost)
    lost = setTimeout(back, LOST_LETTER_MS)
  }
}
