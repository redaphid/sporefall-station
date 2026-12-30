// A press that builds a whole station keeps the page busy, and a busy page paints
// nothing. On a slow phone the menu stood there for seconds as if nobody had come in.
// Whoever got no answer tapped again, and that tap waited too: it came down on whatever
// lay under it once the station stood, and that was the first card of the hand.
//
// So the button answers first. It lights up, the others go dim, and only when that is on
// the glass does the work begin. A finger that came down before there was something new
// to see was still knocking at the old door, and takes nothing.
//
// The cards look for themselves who came too early (comesUp). They come up on phones
// where nobody pressed anything: a friend's, with a thumb that was only bored. And a hand
// that is hammering does not stop at the first picture of them, but a third of a second
// after it: a tap that close behind one that was too early is the same knocking still.

const STYLE_ID = 'sf-heard'
/** On what holds the buttons, and on the one that was pressed. */
const ROW = 'data-answers'
const LIT = 'data-heard'
/** These light themselves, and a phone would lay its own blue over that. */
const STARTERS = '.sf-start__btn:not([data-role]),.sf-page__btn--go,[data-role=pause-new-seed],[data-role=pause-run-it-back],#restart,#newseed'
const CSS = `
${STARTERS}{-webkit-tap-highlight-color:transparent}
[${ROW}]>:not([${LIT}]){opacity:.3!important}
[${LIT}]{background:#ffd76a!important;border-color:#fff!important;color:#0b0b12!important;opacity:1!important}
[${LIT}] *{opacity:.8!important;color:inherit!important}
`

/** Once what the page looks like now is on the glass. A frame's callbacks run before its
 * picture, and a task of its own comes after. Nobody paints a page that is out of sight,
 * so there it is as good as done. */
const painted = (then: () => void): void => {
  if (document.hidden) setTimeout(then)
  else requestAnimationFrame(() => setTimeout(then))
}

/** When there was something new on the glass: `Infinity` while there is not. */
let shown = -Infinity
/** When the last finger came down. Its click may be told of long after. */
let cameDown = -Infinity
/** And the ones just before it. */
let knocks: number[] = []
/** So long it takes to see something and to stop. Nobody has read a card by then. */
const KNOCKING_MS = 500
/** The button of the click that is being told of. */
let pressed: HTMLElement | null = null

const onDown = (e: Event): void => {
  knocks = [...knocks, cameDown].filter((t) => e.timeStamp - t < KNOCKING_MS)
  cameDown = e.timeStamp
}
const onClick = (e: MouseEvent): void => {
  const on = e.target instanceof Element ? e.target : null
  // A controller's click and a key's have no finger behind them (`detail` 0).
  if ((e.detail > 0 ? cameDown : e.timeStamp) < shown || on?.closest(`[${ROW}]`)) {
    e.preventDefault()
    e.stopImmediatePropagation()
    return
  }
  pressed = on?.closest('button') ?? null
  setTimeout(() => (pressed = null))
}

/** Before the first menu stands. */
export const listenForPresses = (): void => {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
  window.addEventListener('pointerdown', onDown, true)
  window.addEventListener('click', onClick, true)
}

/** Something was pressed for good, and it takes a while: say so, and then do it. One at
 * a time: what is pressed meanwhile was a second knock. `goes`: the page it stands on
 * goes with it, and is lit to the last. */
export const answerPress = (act: () => void, goes = false): void => {
  if (shown === Infinity) return
  const b = pressed
  const row = b?.parentElement
  row?.setAttribute(ROW, '')
  b?.setAttribute(LIT, '')
  shown = Infinity
  ;[cameDown, knocks] = [-Infinity, []] // this one was let in: it is no knocking
  painted(() => {
    painted(() => {
      shown = performance.now()
      if (goes) return
      row?.removeAttribute(ROW)
      b?.removeAttribute(LIT)
    })
    act()
  })
}

/** Something to press comes up with this frame, and by itself. Tells whose click is meant
 * for it: not that of a finger that came down before it was on the glass, nor of one that
 * has been hammering since. */
export const comesUp = (): ((e: MouseEvent) => boolean) => {
  let seen = Infinity
  setTimeout(() => (seen = performance.now()))
  return (e) => e.detail === 0 || [...knocks, cameDown].every((t) => t >= seen)
}
