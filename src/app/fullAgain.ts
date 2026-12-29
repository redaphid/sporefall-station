// The phone rang, and the browser put its address bar back over the station. It never took
// it away again: full screen was asked for by the button that starts a run, and by no other.

import { isFullscreen } from '../ui/fullscreenModel'

/** Asked so often after each loss. A browser that has said no three times means it. */
const TRIES = 3

/** Remembers that this page has filled the screen and does no more: a call, another app, a
 * thumb that came in from the edge. The function it gives back is for the run: from there
 * on, the next time no finger is on the glass, `ask` is called to fill it again.
 *
 * No finger, because the picture may turn over as it grows, and a stick must not turn under
 * a thumb. A finger, because a browser listens to nobody else; and on a computer whoever
 * leaves full screen has pressed Esc and means it. */
export const fullAgain = (): ((ask: () => void) => void) => {
  let tries = 0
  document.addEventListener('fullscreenchange', () => {
    tries = isFullscreen() ? 0 : TRIES
  })
  return (ask) => {
    const lifted = (ev: TouchEvent): void => {
      if (!tries || ev.touches.length > 0) return
      tries--
      ask()
    }
    window.addEventListener('touchend', lifted, { capture: true, passive: true })
  }
}
