// The phone rang, and the browser put its address bar back over the station. It never took
// it away again: full screen was asked for by the button that starts a run, and by no other.

import { isFullscreen } from '../ui/fullscreenModel'

/** Asked so often after each loss. A browser that has said no three times means it. */
const TRIES = 3

/** Remembers that this page has filled the screen and does no more: a call, another app, a
 * thumb that came in from the edge. The next time no finger is on the glass, `ask` is
 * called to fill it again. The function it gives back is for every frame of a run: whether
 * there is nothing before the station, no card, no menu. Whoever has gone out to read
 * something is not pulled back by the tap that puts a card away.
 *
 * No finger, because the picture may turn over as it grows, and a stick must not turn under
 * a thumb. A finger, because a browser listens to nobody else; and on a computer whoever
 * leaves full screen has pressed Esc and means it. */
export const fullAgain = (ask: () => void): ((clear: boolean) => void) => {
  let tries = 0
  let clear = false
  document.addEventListener('fullscreenchange', () => {
    tries = isFullscreen() ? 0 : TRIES
  })
  const lifted = (ev: TouchEvent): void => {
    if (!clear || !tries || ev.touches.length > 0) return
    tries--
    ask()
  }
  window.addEventListener('touchend', lifted, { capture: true, passive: true })
  return (now) => {
    clear = now
  }
}
