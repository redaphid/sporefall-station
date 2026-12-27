// Paints alarmModel's answer: a row of beacon lamps under the menu buttons, lit
// from the left, and under them, for a few seconds after each change, what the rest
// would cost. A lit lamp is a solid dome throwing rays and an unlit one a bare
// outline, so the count reads without colour.

import type { RenderView } from '../app/session'
import { ALARM_LAMPS, alarmLevel, alarmMark } from './alarmModel'
import { wantsCalm } from './healFlash'
import { markHudBox, markVeiled, onShortStage } from './hudRoom'

/** How long a newly lit lamp stays bright: as long as the toast is up. */
const NEW_MS = 2200

/** How long the words stay after a change. The lamps are the standing answer; the
 * words are twice their size, in a corner a phone has little of. Counted in ticks,
 * so pausing to read them does not take them away. */
export const COST_TICKS = 180

const LAMP =
  '<svg viewBox="0 0 22 18" width="22" height="18" style="display:block">' +
  '<path data-rays d="M11 .8v2.4M3 3.4l1.8 1.8M19 3.4l-1.8 1.8" stroke-width="1.8" stroke-linecap="round"/>' +
  '<path data-dome d="M5.5 13.2v-2.7a5.5 5.5 0 0 1 11 0v2.7z" stroke-width="1.5" stroke-linejoin="round"/>' +
  '<rect data-foot x="3.2" y="13.2" width="15.6" height="3.4" rx="1" stroke-width="1.5"/></svg>'

let cssInjected = false
const injectCss = (): void => {
  if (cssInjected) return
  cssInjected = true
  const style = document.createElement('style')
  style.textContent = `
[data-lamp]{fill:none;stroke:#98a3b3}
[data-lamp] [data-rays]{stroke:none}
[data-lamp][data-lit]{fill:var(--lamp);stroke:var(--lamp)}
[data-lamp][data-lit] [data-rays]{stroke:var(--lamp)}
[data-lamp][data-new]{filter:brightness(1.35) drop-shadow(0 0 4px var(--lamp))}
[data-lamp][data-new=pop]{animation:sporefall-alarm-lamp .55s cubic-bezier(.2,.8,.3,1) 1}
@keyframes sporefall-alarm-lamp{from{transform:scale(2.4)}to{transform:scale(1)}}
${onShortStage('[data-run-over] [data-alarm-cost]{display:none!important}')}` // a friend's arrow needs the corner more
  document.head.appendChild(style)
}

export const createAlarmMark = (mount: HTMLElement): { update(view: RenderView): void } => {
  injectCss()
  const box = document.createElement('div')
  box.dataset.role = 'alarm'
  box.setAttribute('role', 'img')
  markHudBox(box)
  markVeiled(box)
  // Clear of the touch buttons below and the mission chip to the left. No z-index,
  // like the hp bar: menus, cards and the run-over screen all belong on top.
  box.style.cssText =
    'position:absolute;right:calc(var(--sf-safe-right, 0px) + 10px);top:calc(var(--sf-safe-top, 0px) + 50px);' +
    'display:none;padding:4px 8px 5px;border:1px solid rgba(255,255,255,.12);border-radius:8px;' +
    'background:rgba(12,14,22,.62);color:#e7e7ee;font:600 12px/1.2 system-ui;text-align:right;' +
    'text-shadow:0 1px 2px #000;pointer-events:none'
  const row = document.createElement('div')
  row.style.cssText = 'display:flex;justify-content:flex-end;gap:5px'
  const lamps = Array.from({ length: ALARM_LAMPS }, () => {
    const lamp = document.createElement('span')
    lamp.dataset.lamp = ''
    lamp.innerHTML = LAMP
    return lamp
  })
  row.append(...lamps)
  const cost = document.createElement('div')
  cost.dataset.alarmCost = ''
  cost.style.cssText = 'white-space:pre;margin-top:3px'
  box.append(row, cost)
  mount.appendChild(box)

  let shown = 0
  /** The tick the words went up on; undefined while there are none. */
  let toldAt: number | undefined
  const hush = (): void => {
    toldAt = undefined
    cost.style.display = 'none'
  }
  let settle: ReturnType<typeof setTimeout> | undefined
  return {
    update(view) {
      const level = alarmLevel(view.alarm)
      if (level === shown) {
        // Either way round: a loaded save can set the clock back.
        if (toldAt !== undefined && Math.abs(view.tick - toldAt) >= COST_TICKS) hush()
        return
      }
      const call = level > shown ? (wantsCalm() ? 'calm' : 'pop') : undefined
      lamps.forEach((lamp, i) => {
        lamp.toggleAttribute('data-lit', i < level)
        if (i >= level) delete lamp.dataset.new
        else if (call && i >= shown) lamp.dataset.new = call
      })
      if (call) {
        clearTimeout(settle)
        settle = setTimeout(() => lamps.forEach((lamp) => delete lamp.dataset.new), NEW_MS)
      }
      shown = level
      const mark = alarmMark(view)
      box.style.display = mark ? 'block' : 'none'
      box.style.setProperty('--lamp', level === ALARM_LAMPS ? '#ff6b5a' : '#ffb454')
      const name = `Alarm ${level} of ${ALARM_LAMPS}`
      box.setAttribute('aria-label', mark?.cost ? `${name}: ${mark.cost.replace('\n', ' ')}` : name)
      if (!mark?.cost) return hush()
      toldAt = view.tick
      cost.textContent = mark.cost
      cost.style.display = 'block'
    },
  }
}
