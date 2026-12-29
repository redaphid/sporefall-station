/**
 * A range input for a stage that may be turned.
 *
 * The browser's own goes by the glass, not by the stage: with the phone upright a finger
 * along it is a finger down the screen, so it takes that for a scroll and the slider stays
 * put, and a scroll that starts on it is taken for a slide. And however the phone is held,
 * it jumps to the finger the moment it lands, on its way past or not.
 *
 * So the input keeps its looks, its keys and its place for the pad, and a cover over it
 * takes the fingers. A finger along it slides it, a tap puts it there, and one across it
 * scrolls the page and changes nothing.
 */
import { toStage } from './orientation'

/** Half the browser's own thumb: its middle never comes nearer to either end. */
const HALF_THUMB = 8
/** Less than this along the slider is a finger that has not made up its mind. */
const SLIDES = 6

export const thumbSlider = (input: HTMLInputElement): void => {
  const cover = document.createElement('span')
  // Which way the page scrolls on the glass is the stage's to say (orientation.ts).
  cover.style.cssText = 'display:block;cursor:pointer;touch-action:var(--sf-scroll, pan-y)'
  input.replaceWith(cover)
  cover.append(input)
  input.style.pointerEvents = 'none'

  const put = (x: number): void => {
    const r = input.getBoundingClientRect()
    const [a, b] = [toStage(r.left, r.top).x, toStage(r.right, r.bottom).x]
    const from = Math.min(a, b) + HALF_THUMB
    const way = Math.max(1, Math.abs(b - a) - 2 * HALF_THUMB)
    const [min, max, step] = [Number(input.min), Number(input.max), Number(input.step)]
    const share = Math.min(1, Math.max(0, (x - from) / way))
    const value = Number((min + Math.round((share * (max - min)) / step) * step).toFixed(2))
    if (value === Number(input.value)) return
    input.value = String(value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  let held: { id: number; x: number; y: number; slides: boolean } | undefined
  cover.addEventListener('pointerdown', (ev) => {
    if (held || !ev.isPrimary || ev.button !== 0) return
    const { x, y } = toStage(ev.clientX, ev.clientY)
    held = { id: ev.pointerId, x, y, slides: ev.pointerType === 'mouse' }
    cover.setPointerCapture(ev.pointerId)
    input.focus({ preventScroll: true })
    if (held.slides) put(x)
  })
  cover.addEventListener('pointermove', (ev) => {
    if (ev.pointerId !== held?.id) return
    const { x } = toStage(ev.clientX, ev.clientY)
    held.slides ||= Math.abs(x - held.x) >= SLIDES
    if (held.slides) put(x)
  })
  cover.addEventListener('pointerup', (ev) => {
    if (ev.pointerId !== held?.id) return
    const { x, y } = toStage(ev.clientX, ev.clientY)
    if (held.slides || Math.hypot(x - held.x, y - held.y) < SLIDES) put(x)
    held = undefined
  })
  cover.addEventListener('pointercancel', (ev) => {
    if (ev.pointerId === held?.id) held = undefined
  })
}
