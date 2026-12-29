// A press that builds a whole station keeps the page busy, and a busy page paints
// nothing. On a slow phone the menu stood there for seconds as if nobody had come in.
// Whoever got no answer tapped again, and that tap waited too: it came down on whatever
// lay under it once the station stood, and that was the first card of the hand.
//
// So the button answers first. It lights up, the others go dim, and only when that is on
// the glass does the work begin. A finger that came down before there was something new
// to see was still knocking at the old door, and takes nothing.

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
/** The last finger to come down was for the door that is gone. */
let knocking = false
/** The button of the last click there was. */
let pressed: HTMLElement | null = null

const early = (e: Event): boolean => e.timeStamp < shown
const spend = (e: Event): void => {
  e.preventDefault()
  e.stopImmediatePropagation()
}
const onDown = (e: Event): void => {
  knocking = early(e)
  if (knocking) spend(e)
}
const onClick = (e: MouseEvent): void => {
  // A controller's click and a key's have no finger behind them (`detail` 0).
  if (early(e) || (knocking && e.detail > 0)) return spend(e)
  pressed = e.target instanceof Element ? e.target.closest('button') : null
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
 * a time: what is pressed meanwhile was a second knock. */
export const answerPress = (act: () => void): void => {
  if (shown === Infinity) return
  const b = pressed
  const row = b?.parentElement
  row?.setAttribute(ROW, '')
  b?.setAttribute(LIT, '')
  shown = Infinity
  painted(() => {
    painted(() => {
      shown = performance.now()
      row?.removeAttribute(ROW)
      b?.removeAttribute(LIT)
    })
    act()
  })
}
