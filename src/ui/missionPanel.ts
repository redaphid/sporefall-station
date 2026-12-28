// Mission panel + objective hyperlinks — thin DOM glue over the pure models
// (missionModel.ts builds the rows, locatorModel.ts does every projection,
// focusModel.ts owns the camera-focus lifecycle in main.ts). All DOM, all view:
// nothing here writes sim state, so determinism is untouched.
//
// Three unobtrusive pieces, all pooled/change-detected like the HUD:
//   • CHIP (top-centre): one compact tappable line — parity with the old plain
//     mission text. Tapping toggles…
//   • PANEL: the objective list. Rows show live progress glyphs (○ active,
//     ✓ done, 🔒 locked); a row with a link is a hyperlink — tapping it asks
//     main.ts to focus the camera on the target (view-layer pan only) and the
//     panel folds itself away again.
//   • MARKERS: while an objective link exists, an on-screen caret (🎯 target /
//     🏁 exit) sits over it and an edge-pinned gold ➤ + distance points at it
//     whenever it is off-screen. Once the mission completes, the exit row's
//     point link becomes the objective — the SAME machinery, no separate exit
//     compass. During an active focus the target gets a pulsing ring.
//     None of it accepts pointer events — gameplay input is never blocked.

import { eyesOf, type RenderView } from '../app/session'
import { STEADY } from '../app/steady'
import { cameraRect, onViewerStorey, storeyBadge } from '../game/stairs'
import { isLate, missionObjectives, missionChipLines, missionChipText, resolveLink, type Objective, type ObjectiveLink } from './missionModel'
import { arrowAnchor, boxAround, ownBody, pointMarker, projectToScreen, stepAside, underHud, type CameraState } from './locatorModel'
import { playerOutOfFight } from './bossModel'
import { markUiChrome, handBackKeys } from './chrome'
import { hudBoxes, markHudBox, markLooseBox, stand, TOP_COLUMN_WIDTH, underNews } from './hudRoom'
import type { CameraSource } from './screens'
import { say } from './say'

export interface MissionPanel {
  update(view: RenderView): void
}

export interface MissionPanelOpts {
  /** Read-only camera state for world→screen projection (same as the locator). */
  cameraSource?: CameraSource
  /** Tap on a linked objective row → main.ts starts a camera focus. */
  onFocus?: (link: ObjectiveLink) => void
  /** The link currently being camera-focused (main.ts owns the FocusState). */
  focusSource?: () => ObjectiveLink | undefined
  /** The top of a body's head (tiles), and whether something else hangs over it just now. */
  overHead?: (id: number) => { x: number; y: number; taken: boolean } | undefined
}

const GOLD = '#ffd76a'
const QUIET = '#cfcfcf'
/** What a clock turns in its last seconds. The number says it too. */
const HURRY = '#ff6b5e'
/** Expanded panel folds itself back to the chip after this idle time (ms). */
const AUTO_COLLAPSE_MS = 6000

const GLYPH: Record<Objective['state'], string> = { active: '○', done: '✓', locked: '🔒' }

let cssInjected = false
const injectCss = (): void => {
  if (cssInjected) return
  cssInjected = true
  const style = document.createElement('style')
  style.textContent =
    '@keyframes sporefall-focus-pulse{0%{transform:scale(.85);opacity:.95}50%{transform:scale(1.15);opacity:.55}100%{transform:scale(.85);opacity:.95}}' +
    '@keyframes sporefall-target-bob{0%{transform:translate(-50%,-100%) translateY(0)}50%{transform:translate(-50%,-100%) translateY(-' +
    BOB +
    'px)}100%{transform:translate(-50%,-100%) translateY(0)}}' +
    `[${STEADY}] [data-mission-marker]{animation:none!important}` +
    `[${STEADY}] [data-mission-marker=target]{transform:translate(-50%,-100%)}`
  document.head.appendChild(style)
}

/** The mark's foot stands this far over what it marks, and it bobs up this far from there.
 * Over somebody with a head it hangs clear of that instead: a face says what comes next. */
const LIFT = 18
const CLEAR = 3
const BOB = 4

export const createMissionPanel = (mount: HTMLElement, opts: MissionPanelOpts = {}): MissionPanel => {
  injectCss()

  // ---- top-centre chip + fold-out panel. The root ignores pointer events;
  // only the chip/rows opt back in, so gameplay input is never blocked.
  const root = document.createElement('div')
  root.style.cssText =
    // --sf-safe-top: stage-space safe area (ui/orientation.ts) — follows the
    // rotation when the landscape-always fallback turns the stage.
    'position:absolute;top:calc(var(--sf-safe-top, 0px) + var(--sf-boss-drop, 0px) + 34px);left:50%;transform:translateX(-50%);' +
    'display:flex;flex-direction:column;align-items:center;gap:6px;z-index:72;pointer-events:none;' +
    `max-width:${TOP_COLUMN_WIDTH}`
  mount.appendChild(root)

  const chip = document.createElement('button')
  chip.dataset.missionChip = ''
  handBackKeys(chip)
  markUiChrome(chip) // press-exempt UI chrome (chrome.ts) — never a game press
  markHudBox(chip)
  // Quiet chrome: smaller, dimmer — a reference card, not a headline over the world.
  chip.style.cssText =
    'pointer-events:auto;appearance:none;border:1px solid rgba(255,255,255,.12);border-radius:999px;' +
    'background:rgba(12,14,22,.55);font:600 12px system-ui;font-variant-numeric:tabular-nums;padding:3px 11px;cursor:pointer;' +
    'text-shadow:0 1px 3px #000;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
  root.appendChild(chip)

  const panel = document.createElement('div')
  panel.dataset.missionPanel = ''
  markUiChrome(panel)
  panel.style.cssText =
    'pointer-events:auto;display:none;flex-direction:column;gap:4px;min-width:220px;max-width:100%;' +
    'background:rgba(12,14,22,.88);border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:8px;' +
    'box-shadow:0 4px 14px #0008'
  root.appendChild(panel)

  let expanded = false
  let collapseTimer: ReturnType<typeof setTimeout> | undefined
  const setExpanded = (on: boolean): void => {
    expanded = on
    panel.style.display = on ? 'flex' : 'none'
    clearTimeout(collapseTimer)
    if (on) collapseTimer = setTimeout(() => setExpanded(false), AUTO_COLLAPSE_MS)
  }
  chip.addEventListener('click', () => setExpanded(!expanded))

  // ---- markers layer: target caret / edge arrow / focus ring. Never interactive.
  const markers = document.createElement('div')
  markers.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:64'
  mount.appendChild(markers)

  const caret = document.createElement('div')
  caret.dataset.missionMarker = 'target'
  caret.textContent = '🎯'
  caret.style.cssText =
    'position:absolute;left:0;top:0;display:none;font:800 18px/1 system-ui;white-space:nowrap;text-shadow:0 1px 3px #000,0 0 2px #000;' +
    'filter:drop-shadow(0 1px 2px #000);animation:sporefall-target-bob 1.6s ease-in-out infinite;transition:opacity .2s'
  markers.appendChild(caret)

  const edge = document.createElement('div')
  edge.dataset.missionMarker = 'edge'
  markLooseBox(edge)
  edge.style.cssText =
    `position:absolute;left:0;top:0;display:none;flex-direction:column;align-items:center;gap:1px;` +
    'font:800 12px system-ui;font-variant-numeric:tabular-nums;text-shadow:0 1px 3px #000;transform-origin:center;transition:opacity .2s'
  edge.innerHTML =
    '<div data-edge-arrow style="font-size:26px;line-height:1">➤</div><div data-edge-label style="white-space:nowrap"></div>'
  markers.appendChild(edge)
  const edgeArrow = edge.querySelector<HTMLElement>('[data-edge-arrow]')!
  const edgeLabel = edge.querySelector<HTMLElement>('[data-edge-label]')!

  const ring = document.createElement('div')
  ring.dataset.missionMarker = 'ring'
  ring.style.cssText =
    'position:absolute;left:0;top:0;display:none;width:56px;height:56px;border-radius:50%;' +
    `border:3px solid ${GOLD};box-shadow:0 0 10px ${GOLD},inset 0 0 10px ${GOLD};` +
    'animation:sporefall-focus-pulse 1.1s ease-in-out infinite'
  markers.appendChild(ring)

  /** The fullest of `lines` that fits the chip uncut. Measured only when it changes,
   * and a change of digits alone (`shape` is the same) starts from the line that
   * fitted last: a clock would otherwise try them all again every second. */
  let fitted = { shape: '', at: 0 }
  const sayWhole = (lines: readonly string[], shape: string): void => {
    let at = shape === fitted.shape ? fitted.at : 0
    for (; at < lines.length; at++) {
      say(chip, lines[at])
      if (chip.scrollWidth <= chip.clientWidth) break
    }
    fitted = { shape, at: Math.min(at, lines.length - 1) }
  }

  /** The goal's line, arrow and caret, in their usual colours or the late one. */
  let late: boolean | undefined
  const dress = (now: boolean): void => {
    if (now === late) return
    late = now
    chip.style.color = now ? HURRY : QUIET
    edge.style.color = caret.style.color = now ? HURRY : GOLD
  }

  // ---- per-frame update, cheap change-detection everywhere.
  let lastChip = ''
  let lastRowsKey = ''
  let rows: Objective[] = []

  const renderRows = (list: Objective[]): void => {
    panel.replaceChildren(
      ...list.map((o) => {
        const row = document.createElement(o.link ? 'button' : 'div')
        row.dataset.objective = o.key
        row.dataset.state = o.state
        const base =
          'display:flex;align-items:center;gap:8px;text-align:left;font:600 13px system-ui;color:#eee;' +
          'text-shadow:0 1px 2px #000;border-radius:7px;padding:5px 8px;background:transparent;border:0;'
        const dim = o.state === 'active' ? '' : 'opacity:.55;'
        const linky = o.link ? `cursor:pointer;color:${GOLD};text-decoration:underline;text-underline-offset:3px;` : ''
        row.style.cssText = base + dim + linky + (o.link ? 'pointer-events:auto' : 'pointer-events:none')
        const glyph = document.createElement('span')
        glyph.textContent = GLYPH[o.state]
        glyph.style.cssText = `flex:0 0 auto;color:${o.state === 'done' ? '#7fd17f' : '#eee'};text-decoration:none`
        const label = document.createElement('span')
        label.textContent = o.text
        label.style.cssText = 'flex:1 1 auto;min-width:0'
        row.append(glyph, label)
        if (o.link) {
          const locate = document.createElement('span')
          locate.dataset.locate = o.key
          locate.textContent = '➤'
          locate.style.cssText = `flex:0 0 auto;color:${GOLD};text-decoration:none`
          row.appendChild(locate)
          const link = o.link
          row.addEventListener('click', () => {
            opts.onFocus?.(link)
            // Fold away shortly after — the tap's job is done, stay unobtrusive.
            setTimeout(() => setExpanded(false), 150)
          })
        }
        return row
      }),
    )
  }

  // ---- markers: the current objective gets a persistent locator; the
  // currently-focused link (entity OR point) gets the pulsing ring.
  /** The goal is in view, but behind the HUD. */
  let behind = false
  let caretHalf: { w: number; h: number } | undefined
  /** The step aside the goal's arrow is taking, for the player's sake. */
  let step: { x: number; y: number } | undefined
  const updateMarkers = (view: RenderView): void => {
    const camRaw = opts.cameraSource?.()
    const self = eyesOf(view)
    const cam: CameraState | undefined = camRaw ? { ...camRaw, ...cameraRect(view.level, self?.pos.x ?? camRaw.x) } : undefined

    // Persistent objective locator — the FIRST active linked row: the mission
    // target while the objective is live (entity link), then the exit once it
    // opens (point link). ONE mechanism for both — the old separate "exit
    // compass" (fixed window-pinned arrow, no projection) is gone; the exit
    // gets the same on-target caret / canvas-bounds edge arrow as any target.
    const objective = rows.find((o) => o.state === 'active' && o.link)
    const isExit = objective?.key === 'exit'
    const raw = objective?.link && resolveLink(objective.link, view.entities)
    // An objective on another storey is marked where it stands in plan, with
    // a ▲/▼ badge (stairs.ts onViewerStorey) — never out in the gutter.
    const on = raw && self ? onViewerStorey(view.level, self.pos.x, raw) : undefined
    const target = on ? { x: on.x, y: on.y } : raw
    const badge = on ? storeyBadge(on.dz) : ''
    const clock = !isExit && view.bloom ? `${view.bloom.secondsLeft}s` : ''
    // A player who is down goes nowhere, and the run-over screen has the middle.
    const m = target && self && cam && !playerOutOfFight(view) ? pointMarker(self.pos, target, cam) : undefined
    const hud = m ? hudBoxes(mount) : []
    let inView = !!m && m.onScreen
    if (m && inView) {
      caret.style.display = 'block'
      const words = `${badge}${isExit ? '🏁' : '🎯'}${clock && ` ${clock}`}`
      if (words !== caret.textContent || !caretHalf) {
        say(caret, words)
        caretHalf = { w: caret.offsetWidth / 2, h: caret.offsetHeight / 2 }
      }
      const head = objective?.link?.targetId === undefined ? undefined : opts.overHead?.(objective.link.targetId)
      const top = head && projectToScreen(head.x, head.y, cam!)
      const x = top?.x ?? m.sx
      // A tall one at the upper edge keeps it on the glass.
      const foot = top ? Math.max(top.y - CLEAR, caretHalf.h * 2 + BOB) : m.sy - LIFT
      caret.style.left = `${Math.round(x)}px`
      caret.style.top = `${Math.round(foot)}px`
      // In view, but behind the readouts: a mark there is print over print. The
      // arrow does it from beside them, pointing in.
      const roam = { w: caretHalf.w, h: caretHalf.h + BOB / 2 }
      const at = boxAround({ x, y: foot - roam.h }, roam)
      behind = underHud(at, hud, behind)
      if (behind) inView = false
      // On the words of an announcement it waits, as the arrows do, until they have gone,
      // and so it does while a "!" has the place over the head.
      caret.style.opacity = head?.taken || underNews(mount, at) ? '0' : '1'
      // A friend's arrow goes round it. While it waits its place is kept, or the arrow
      // would hop in and out of it.
      if (inView) stand(mount, 'mark', at)
    } else behind = false
    if (!inView) {
      caret.style.display = 'none'
      stand(mount, 'mark')
    }
    if (m && !inView) {
      const from = m.onScreen ? { x: m.sx, y: m.sy } : undefined
      const angle = from ? Math.atan2(from.y - cam!.screenH / 2, from.x - cam!.screenW / 2) : m.angle
      edge.style.display = 'flex'
      edgeArrow.style.transform = `rotate(${angle}rad)`
      say(edgeLabel, `${badge ? `${badge} ` : ''}${isExit ? `LAUNCH BAY · ${m.dist}m` : `🎯 ${m.dist}m${clock && ` · ${clock}`}`}`)
      // Placed last: the label sets the size, and the size decides where it fits.
      const half = { w: edge.offsetWidth / 2, h: edge.offsetHeight / 2 }
      const own = arrowAnchor(angle, cam!.screenW, cam!.screenH, half, hud, from)
      // Between two thumb rings there may be no way out for a long label, and it backs
      // up as far as the player's feet. It stands beside them.
      const at = stepAside(own, angle, cam!.screenW, cam!.screenH, half, [ownBody(self!.pos, cam!)], hud, step)
      step = !at || at === own ? undefined : { x: at.x - own.x, y: at.y - own.y }
      if (at) edge.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px) translate(-50%,-50%)`
      const box = at && boxAround(at, half)
      edge.style.opacity = !box || underNews(mount, box) ? '0' : '1'
      stand(mount, 'goal', box)
    } else {
      step = undefined
      edge.style.display = 'none'
      stand(mount, 'goal')
    }

    // Focus ring on whatever link is being camera-focused right now.
    const focused = opts.focusSource?.()
    const fpos = focused && resolveLink(focused, view.entities)
    const fscreen = fpos && cam ? pointMarker(self?.pos ?? fpos, fpos, cam) : undefined
    if (fscreen && fscreen.onScreen) {
      ring.style.display = 'block'
      ring.style.left = `${Math.round(fscreen.sx - 28)}px`
      ring.style.top = `${Math.round(fscreen.sy - 28)}px`
    } else {
      ring.style.display = 'none'
    }
  }

  return {
    update(view: RenderView): void {
      rows = missionObjectives({
        floor: view.floor,
        missionText: view.missionText,
        missionComplete: view.missionComplete,
        gameOver: view.gameOver,
        missionTargetId: view.missionTargetId,
        entities: view.entities,
        exit: view.level.exit,
        lockdown: view.lockdown,
      })

      // Chip: hide entirely when there is nothing to say (game over).
      const fold = expanded ? '▾' : '▸'
      const chipText = rows.length === 0 ? '' : `${missionChipText(view)} ${fold}`
      // A turned phone or a resized window is another width: say it anew.
      const page = `${window.innerWidth}x${window.innerHeight}`
      const chipKey = `${chipText}|${page}`
      if (chipKey !== lastChip) {
        lastChip = chipKey
        chip.style.display = chipText ? '' : 'none'
        if (chipText) sayWhole(missionChipLines(view).map((line) => `${line} ${fold}`), `${chipText.replace(/\d/g, '0')}|${page}`)
        else {
          say(chip, '')
          setExpanded(false)
        }
      }

      // Rows: rebuild only when content/links actually changed.
      const rowsKey = rows.map((o) => `${o.key}:${o.state}:${o.text}:${o.link ? (o.link.targetId ?? `${o.link.x},${o.link.y}`) : ''}`).join('|')
      if (rowsKey !== lastRowsKey) {
        lastRowsKey = rowsKey
        renderRows(rows)
      }

      dress(isLate(view))
      updateMarkers(view)
    },
  }
}
