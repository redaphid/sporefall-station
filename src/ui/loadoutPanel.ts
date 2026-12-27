// The LOADOUT panel — a slick, readable card that renders the loadoutModel view
// model on the pause and death screens. All DOM (layer boundary: `src/ui/`); it
// paints a pure `LoadoutModel` (loadoutModel.ts) and holds no sim state.
//
// Visual language matches the game's overlays (dark translucent card, system-ui,
// gold/green accents) but leans into the mod palette: each applied mod is a chip
// tinted with its signature gem colour (modPickupColor), stats read as base →
// resolved rows with an up/down arrow when a mod moves them, and resolved
// bullet-behaviour badges (pierce/explosive/element…) sit below. Responsive:
// fixed max-width, its own vertical scroll so it never overflows a portrait body.

import type { LoadoutModel, LoadoutStat } from './loadoutModel'
import { markUiChrome } from './chrome'
import { FINGER_SCROLL, onStage } from './orientation'

export interface LoadoutPanel {
  el: HTMLElement
  /** Repaint for the current loadout, or show the empty state for `null`. */
  update(model: LoadoutModel | null): void
  /** Every frame it is on the screen: with more on it than its box holds, the brief
   * card keeps every mod and lets their names go. A controller cannot scroll. */
  fit(): void
}

/** Optional weapon-art thumbnail provider (renderer.weaponThumb) → data URL. */
export type WeaponThumb = (weaponId: string) => string | undefined

const ACCENT = '#7fd17f'
const GOLD = '#ffd76a'

const arrow = (dir: -1 | 0 | 1): string => (dir > 0 ? '▲' : dir < 0 ? '▼' : '')
const arrowColor = (dir: -1 | 0 | 1): string => (dir > 0 ? ACCENT : dir < 0 ? '#e0704f' : '#8b8b96')

/** One "Damage  14 → 35 ▲" stat row. */
const statRow = (s: LoadoutStat): string => {
  const changed = s.changed
  const val = changed
    ? `<span style="color:#9aa0b0">${s.baseText}</span>
       <span style="color:#6b6b76;margin:0 3px">→</span>
       <span style="color:${arrowColor(s.direction)};font-weight:800">${s.resolvedText}</span>
       <span style="color:${arrowColor(s.direction)};font-size:10px;margin-left:2px">${arrow(s.direction)}</span>`
    : `<span style="color:#e7e7ee;font-weight:700">${s.resolvedText}</span>`
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;
      padding:5px 9px;border-radius:7px;background:${changed ? '#ffffff10' : '#ffffff06'}">
      <span style="color:#aeb2be;font-size:12px">${s.label}</span>
      <span style="font-size:13px;text-align:right">${val}</span>
    </div>`
}

// An inert chip is greyed and struck through; a downside-only one keeps its
// colour but carries a red reason. Either way the reason is on the chip itself,
// not in a hover title a gamepad player can never see. In brief, a mod that does
// nothing is only its picture: what fires has the room.
const modChip = (m: LoadoutModel['mods'][number], brief: boolean): string => {
  const v = m.verdict
  const inert = v.kind === 'inert'
  const picture = brief && inert
  const color = inert ? '#6b6b76' : m.color
  return `<div data-mod-id="${m.id}" data-verdict="${v.kind}" title="${escapeAttr(picture ? `${m.name}: ${v.reason}` : m.desc)}" style="display:inline-flex;align-items:center;gap:5px;
      padding:4px 9px 4px 7px;border-radius:999px;font-size:12px;font-weight:700;color:${inert ? '#9a9aa6' : '#fff'};
      background:linear-gradient(180deg, ${color}33, ${color}18);
      border:1px ${inert ? 'dashed' : 'solid'} ${v.kind === 'penalty' ? '#e0704f' : color};
      box-shadow:${inert ? 'none' : `0 0 10px ${color}55, inset 0 0 6px ${color}22`}">
      ${picture ? '' : `<span class="sf-gun-gem" style="display:inline-block;width:11px;height:11px;border-radius:3px;transform:rotate(45deg);
        background:${color};box-shadow:${inert ? 'none' : `0 0 6px ${color}`}"></span>`}
      <span style="${picture ? 'opacity:.55' : inert ? 'text-decoration:line-through' : ''}">${m.icon}${picture ? '' : `<span class="sf-gun-mod"> ${escapeHtml(m.name)}</span>`}</span>
      ${m.stacks > 1 ? `<span style="font-size:11px;color:${inert ? '#9a9aa6' : '#fff'};background:#0006;border-radius:6px;padding:0 5px;font-weight:800">×${m.stacks}</span>` : ''}
      ${v.kind !== 'live' && !picture ? `<span class="mod-verdict" style="font-size:10px;font-weight:600;color:${inert ? '#b0b0bc' : '#ff9a7a'}">${escapeHtml(v.reason)}</span>` : ''}
    </div>`
}

const behaviorBadge = (b: LoadoutModel['behaviors'][number]): string =>
  `<span style="display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:6px;
      font-size:11px;font-weight:700;color:#e7e7ee;background:#ffffff12;border:1px solid #ffffff1f">
      ${b.icon} ${escapeHtml(b.label)}</span>`

/** The two numbers a build is known by, on one line: "18 dmg  1.9/s". */
const inShort = ({ stats, statsScope }: LoadoutModel): string => {
  const of = (key: string): LoadoutStat | undefined => stats.find((s) => s.key === key)
  const pellets = of('pellets')
  const number = (s: LoadoutStat, unit = ''): string => `<span style="color:${s.changed ? arrowColor(s.direction) : '#e7e7ee'}">${s.resolvedText}${unit}</span>`
  const each = pellets && pellets.resolvedText !== '1' ? ` ×${pellets.resolvedText}` : ''
  return [
    number(of('damage')!, `${each} dmg`),
    number(of('fireRate')!),
    ...(statsScope === 'next shot' ? ['<span style="color:#8b8b96;font-weight:600">next shot</span>'] : []),
  ].join('')
}

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const escapeAttr = (s: string): string => escapeHtml(s)

/** On a page this wide the card stands in two columns, or half of it lies below its
 * own edge: a television has the width of a phone and a half, and no more height.
 * A controller cannot scroll. */
const WIDE_PAGE_PX = 940
/** What the run-over screen gives it: 340px, and this much on a wide page. */
export const WIDE_CARD_PX = 540
export const CARD_WIDTH = `clamp(340px, calc((${onStage('100vw')} - ${WIDE_PAGE_PX}px) * 999), ${WIDE_CARD_PX}px)`
/** The pause screen lays the card out itself (pauseOverlay.ts). */
export const onWidePage = (css: string): string => `@container (max-height:560px) and (min-width:${WIDE_PAGE_PX}px){${css}}`

const CARD_STYLE_ID = 'sf-gun-style'
const CARD_CSS = '@container (min-width:460px){.sf-gun{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:18px}}'
/** Somebody lies on the deck with half a minute to decide whether this gun is worth
 * waiting for, and a phone leaves the card a hand's breadth between the clock and the
 * buttons. So where room is short the brief card is the gun, its two numbers and what
 * fires. Measured between the goal's line and the bottom, not from edge to edge: a
 * phone has 220 to 340 there, a television 440. */
export const SHORT_ROOM_PX = 400
const SHORTEST_ROOM_PX = 240
/** The run-over screen by the name its rules know it by (screens.ts). */
export const RUN_OVER_BOX = 'sf-run-over'
const BRIEF_STYLE_ID = 'sf-gun-brief-style'
const BRIEF_CSS =
  '.sf-gun-key{display:none}' +
  '.sf-gun-brief[data-tight] :is(.sf-gun-mod,.mod-verdict){display:none}' +
  // Up on a television, one line more: what a gun does on a hit is the last thing on its card.
  `@container ${RUN_OVER_BOX} (min-width:${WIDE_PAGE_PX}px) and (min-height:${SHORT_ROOM_PX + 1}px){.sf-gun-brief{max-height:${onStage('58vh')}!important}}` +
  `@container ${RUN_OVER_BOX} (max-height:${SHORT_ROOM_PX}px){` +
  '.sf-gun-brief{padding:8px 10px!important}' +
  '.sf-gun-brief .sf-gun{display:block}' +
  '.sf-gun-brief :is(.sf-gun-label,.sf-gun-kind,.sf-gun-more,.sf-gun-gem){display:none!important}' +
  '.sf-gun-brief .sf-gun-head{gap:9px!important;margin-bottom:7px!important}' +
  '.sf-gun-brief .sf-gun-art{width:32px!important;height:32px!important;border-radius:8px!important}' +
  '.sf-gun-brief .sf-gun-art img{width:28px!important;height:28px!important}' +
  '.sf-gun-brief .sf-gun-name{font-size:15px!important}' +
  '.sf-gun-key{display:flex;gap:9px;margin-top:2px;font:700 12px system-ui}' +
  '.sf-gun-brief .sf-gun-mods{margin-bottom:0!important}' +
  '.sf-gun-brief .sf-gun-chips{gap:4px!important}' +
  '.sf-gun-brief [data-mod-id]{padding:2px 7px!important;gap:4px!important}' +
  '}' +
  // The smallest phone there is: a hair off everything, and the third row is in.
  `@container ${RUN_OVER_BOX} (max-height:${SHORTEST_ROOM_PX}px){` +
  '.sf-gun-brief{padding:6px 10px!important}' +
  '.sf-gun-brief .sf-gun-head{margin-bottom:4px!important}' +
  '.sf-gun-brief .sf-gun-chips{gap:3px 4px!important}' +
  '.sf-gun-brief [data-mod-id]{padding:0 7px!important}' +
  '}'
const installStyle = (id: string, css: string): void => {
  if (document.getElementById(id)) return
  const style = document.createElement('style')
  style.id = id
  style.textContent = css
  document.head.appendChild(style)
}

/**
 * Build a loadout panel element. `update(model)` re-renders it; pass `null` to
 * show a gentle empty state (no weapon). `weaponThumb` (optional) supplies the
 * procedural weapon art as a data URL — omitted → a glyph stands in. `brief`: the
 * card has seconds to be read in, not a pause.
 */
export const createLoadoutPanel = (weaponThumb?: WeaponThumb, brief = false): LoadoutPanel => {
  installStyle(CARD_STYLE_ID, CARD_CSS)
  const el = document.createElement('div')
  if (brief) {
    installStyle(BRIEF_STYLE_ID, BRIEF_CSS)
    el.className = 'sf-gun-brief'
  }
  markUiChrome(el)
  el.style.cssText =
    `container-type:inline-size;width:min(${CARD_WIDTH},${onStage('86vw')});max-height:${onStage('52vh')};${FINGER_SCROLL};box-sizing:border-box;` +
    'background:linear-gradient(180deg,#141822f2,#0c0f16f2);border:1px solid #ffffff1f;border-radius:14px;' +
    'padding:14px 14px 16px;color:#e7e7ee;font:13px system-ui;text-align:left;' +
    'box-shadow:0 12px 40px #000a, inset 0 1px 0 #ffffff14;-webkit-overflow-scrolling:touch'

  let fitted = -1 // the height it was last fitted to: the line above it may fold, and take some
  const update = (model: LoadoutModel | null): void => {
    fitted = -1
    if (!model) {
      el.innerHTML = `<div style="text-align:center;color:#8b8b96;padding:18px 6px">No weapon equipped</div>`
      return
    }
    const thumb = weaponThumb?.(model.weaponId)
    const visual = thumb
      ? `<img src="${thumb}" alt="" style="width:44px;height:44px;image-rendering:pixelated;object-fit:contain;
           filter:drop-shadow(0 2px 4px #000b)">`
      : `<div style="font-size:30px;line-height:1">${model.glyph}</div>`

    el.innerHTML = `<div class="sf-gun"><div>
      <div class="sf-gun-head" style="display:flex;align-items:center;gap:12px;margin-bottom:12px">
        <div class="sf-gun-art" style="width:52px;height:52px;flex:0 0 auto;display:flex;align-items:center;justify-content:center;
            border-radius:11px;background:radial-gradient(circle at 50% 40%, #2a3040, #10131b);
            border:1px solid #ffffff1f">${visual}</div>
        <div style="min-width:0">
          <div class="sf-gun-name" style="font:800 18px system-ui;color:${GOLD};letter-spacing:.3px;line-height:1.1">${escapeHtml(model.name)}</div>
          <div class="sf-gun-kind" style="font-size:11px;color:#8b8b96;text-transform:uppercase;letter-spacing:1px;margin-top:2px">
            ${model.unarmed ? 'Innate' : model.kind} weapon
          </div>${brief ? `<div class="sf-gun-key">${inShort(model)}</div>` : ''}
        </div>
      </div>

      ${model.mods.length > 0
        ? `<div class="sf-gun-mods" style="margin-bottom:12px">
             <div class="sf-gun-label" style="font-size:10px;letter-spacing:1.5px;color:#7a7f8c;text-transform:uppercase;margin-bottom:6px">Mods</div>
             <div class="sf-gun-chips" style="display:flex;flex-wrap:wrap;gap:6px">${model.mods.map((m) => modChip(m, brief)).join('')}</div>
           </div>`
        : model.unarmed
          ? ''
          : `<div class="sf-gun-mods" style="margin-bottom:12px;font-size:12px;color:#7a7f8c;font-style:italic">No mods installed — clean build.</div>`}
      </div><div class="sf-gun-more">

      <div style="font-size:10px;letter-spacing:1.5px;color:#7a7f8c;text-transform:uppercase;margin-bottom:6px">Stats${model.statsScope === 'next shot' ? ' · next shot' : ''}</div>
      <div style="display:flex;flex-direction:column;gap:4px">${model.stats.map(statRow).join('')}</div>

      ${model.behaviors.length > 0
        ? `<div style="margin-top:12px">
             <div style="font-size:10px;letter-spacing:1.5px;color:#7a7f8c;text-transform:uppercase;margin-bottom:6px">Effects</div>
             <div style="display:flex;flex-wrap:wrap;gap:5px">${model.behaviors.map(behaviorBadge).join('')}</div>
           </div>`
        : ''}
      </div></div>`
  }

  const fit = (): void => {
    if (!brief || el.clientHeight === fitted) return
    delete el.dataset.tight
    if (el.scrollHeight > el.clientHeight + 1) el.dataset.tight = ''
    fitted = el.clientHeight
  }

  update(null)
  return { el, update, fit }
}
