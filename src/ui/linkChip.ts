import { linkChip, type ChipTone, type LinkStatus } from '../app/linkHealth'
import { markUiChrome } from './chrome'
import { markHudBox, stageBox } from './hudRoom'
import { meets } from './locatorModel'

const TONE: Record<ChipTone, string> = { good: '#7fd17f', fair: '#ffd76a', bad: '#ff7a7a' }

/** How often the chip re-reads the session. A quarter second is fast enough to
 * show a stall as it happens and slow enough to cost nothing. */
const REFRESH_MS = 250

/**
 * The online HUD chip: a coloured dot plus the round trip, or the words for a
 * weak or reconnecting link. Sits left of the ☰ and ⚙ buttons, above the mission
 * chip. On a small phone a boss leaves it room for the dot alone; but that the link
 * is in trouble is worth the end of his bar. Returns a stop.
 */
export const installLinkChip = (mount: HTMLElement, read: () => LinkStatus): (() => void) => {
  const el = document.createElement('div')
  markUiChrome(el)
  el.dataset.role = 'link-chip'
  el.style.cssText =
    'position:absolute;right:calc(var(--sf-safe-right, 0px) + 94px);top:calc(var(--sf-safe-top, 0px) + 12px);z-index:55;display:flex;align-items:center;gap:6px;' +
    'font:600 12px/15px system-ui;color:#e7e7ee;background:#000a;padding:3px 6px;border-radius:9px;pointer-events:none'
  const dot = document.createElement('span')
  dot.style.cssText = 'width:8px;height:8px;margin:3.5px 0;border-radius:50%'
  const text = document.createElement('span')
  el.append(dot, text)
  markHudBox(el, 'corner')
  mount.appendChild(el)
  const onTheBoss = (): boolean => {
    const boss = mount.querySelector<HTMLElement>('[data-role="boss-bar"]')
    const [bar, here] = [boss && stageBox(boss), stageBox(el)]
    return !!bar && !!here && meets(bar, here)
  }
  const paint = (): void => {
    const chip = linkChip(read())
    dot.style.background = TONE[chip.tone]
    text.textContent = chip.text
    text.style.display = ''
    if (chip.tone !== 'bad' && onTheBoss()) text.style.display = 'none'
    el.dataset.tone = chip.tone
  }
  paint()
  const timer = setInterval(paint, REFRESH_MS)
  return () => {
    clearInterval(timer)
    el.remove()
  }
}
