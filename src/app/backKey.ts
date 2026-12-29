// Noor's thumb slid in from the edge of the glass, for that is where the stick is. To the
// phone it meant "back", and back there was a page about gluing chair legs.
//
// So the page lies deeper in the browser's history than the game it belongs to: one step
// for the run, and one for everything that lies open over it. Each Back takes a step away
// and closes what lies uppermost, or puts the card up; the next one is the browser's own.
//
// While a run fills the screen a phone keeps the first Back for itself: it lets go of the
// screen, and the page hears nothing else of it.

import { isFullscreen } from '../ui/fullscreenModel'
import { waysOut } from '../ui/wayOut'

/** How many steps deep the page lies. */
const deep = (): number => (history.state as { sporefallSteps?: number } | null)?.sporefallSteps ?? 0

/** A press is over so long after it: what it opened is open. */
const SETTLED_MS = 50
/** How long a page that has lost the screen may take to go out of sight. */
const GOING_MS = 250
/** The longest wait for a browser that does not say when it is back. */
const LEAVE_MS = 500

type Act = () => void

export interface BackKey {
  /** What Back does in a run while nothing lies open over it. Nothing: they want to go. */
  inRun(what: () => Act | undefined): void
  /** Play goes on, whoever said so: a controller's Start is no press that a page hears of. */
  goesOn(): void
  /** The page is being left by Back, and so on purpose. */
  readonly leaving: boolean
  /** Leave the page with `go`, and take its steps in the history along: else every run
   * played would be one more Back on the way out. */
  leave(go: Act): void
}

/** From here on Back belongs to the page. `panel` closes one that knows no way out by itself. */
export const holdBack = (panel: () => Act | undefined): BackKey => {
  let run: () => Act | undefined = () => undefined
  /** What Back would close, from the undermost up. */
  const open = (): Act[] => [...waysOut(), panel()].filter((act) => act !== undefined)
  const acts = (): Act[] => [run(), ...open()].filter((act) => act !== undefined)
  // From the home screen of an iPhone nothing goes back, and a step to go back to would
  // only bring the swipe with it.
  const holds = !(navigator as { standalone?: boolean }).standalone
  /** How deep it lay when last seen, and whether Back was the last thing they did. */
  let was = deep()
  let backed = false
  let going: Act | undefined
  // Only ever under somebody's hand: a browser passes over a step that was laid while
  // nobody touched the page, and over the one below it as well.
  const lay = (): void => {
    if (going) return
    for (const n = acts().length; deep() < n; ) history.pushState({ sporefallSteps: deep() + 1 }, '')
    was = deep()
  }
  const gone = (): void => {
    const go = going
    going = undefined
    go?.()
  }
  const key: BackKey = {
    inRun(what) {
      run = what
      key.goesOn()
    },
    goesOn() {
      if (holds && navigator.userActivation?.hasBeenActive) lay()
    },
    get leaving() {
      return backed && deep() === 0
    },
    leave(go) {
      if (deep() === 0) return go()
      going = go
      history.go(-deep())
      setTimeout(gone, LEAVE_MS)
    },
  }
  if (!holds) return key

  let own = false // the page's own hand on a way out is nobody's press
  const pressed = (): void => {
    if (own) return
    backed = false
    setTimeout(lay, SETTLED_MS)
  }
  for (const type of ['pointerup', 'click', 'keydown']) window.addEventListener(type, pressed, { capture: true, passive: true })
  window.addEventListener('popstate', () => {
    if (going) return gone()
    const forward = deep() >= was
    was = deep()
    if (forward) return
    backed = true
    const act = acts().at(-1)
    if (!act) return history.back()
    own = true
    act()
    own = false
  })
  // A page the browser had put by comes back as it was, but perhaps on another step.
  window.addEventListener('pageshow', () => {
    was = deep()
    backed = false
  })

  // The screen was taken from a page that is still being looked at, by somebody whose hand
  // was last on the glass. A call takes the page along with it; on a computer it was Esc;
  // and the switch for it lies in the settings, which are open then.
  let glass = matchMedia('(pointer: coarse)').matches // the press that began the run is over
  window.addEventListener('pointerdown', (ev) => (glass = ev.pointerType === 'touch'), { capture: true, passive: true })
  document.addEventListener('fullscreenchange', () => {
    if (!glass || open().length > 0) return
    setTimeout(() => {
      if (document.visibilityState === 'visible' && !isFullscreen()) run()?.()
    }, GOING_MS)
  })
  return key
}
