import { SPECIAL_NAME } from '../game/player'
import { playerColor, playerLabel } from '../render/playerIdentity'
import { CONSUMABLES, WEAPONS } from '../game/data/items'
import type { RenderView } from '../app/session'
import { createAlarmMark } from './alarmMark'
import { fallOf } from './downedModel'
import { createHealFlash } from './healFlash'
import { hotbarSlots } from './hotbarModel'
import { BUTTONS_LEFT, markHudBox, markVeiled, TOP_COLUMN_WIDTH } from './hudRoom'
import { points } from './plateModel'
import { REEL_SHOWS } from './reelScreen'
import { reviveBadge, type ReviveBadge } from './reviveModel'
import { buildSequence } from './sequenceModel'
import { createSequenceStrip } from './sequenceStrip'
import { say } from './say'

const REVIVE_COLOR: Record<ReviveBadge['tone'], string> = { plenty: '#c9c9c9', low: '#ffd166', last: '#ff8a80' }

// The weapon line breaks after a dot, never inside "0 scrip" or "Grenade ✓".
const SEP = '\u00a0· '

export interface Hud {
  update(view: RenderView): void
}

/** `onModSwap` enables the mod sequence strip's tap-to-swap (it is shown while
 * the weapon carries mods; see sequenceModel). */
export const createHud = (mount: HTMLElement, onModSwap?: (a: number, b: number) => void): Hud => {
  const root = document.createElement('div')
  // Offset by the notch/status-bar inset so the health bar clears the OS clock on
  // notched/foldable phones (Razr Ultra). --sf-safe-* are the STAGE-space safe
  // areas published by ui/orientation.ts: identical to env(safe-area-inset-*)
  // normally, but re-pointed at the right physical edge when the stage is rotated
  // for landscape-always (the game's "top" is then the phone's right edge, so a
  // raw env(safe-area-inset-top) would dodge the wrong side of the screen).
  // env() needs viewport-fit=cover, set in index.html.
  root.style.cssText =
    'position:absolute;left:calc(var(--sf-safe-left, 0px) + 12px);top:calc(var(--sf-safe-top, 0px) + 10px);color:#eee;font:14px system-ui;text-shadow:0 1px 2px #000;pointer-events:none;' +
    // Wrap before the top-centre column (mission chip, boss bar) starts: on a
    // phone the weapon line is long enough to run under it.
    `max-width:max(96px, calc(50% - ${TOP_COLUMN_WIDTH} / 2 - var(--sf-safe-left, 0px) - 20px))`
  markHudBox(root)
  markVeiled(root)
  root.setAttribute(REEL_SHOWS, '')
  root.innerHTML = `
    <div style="display:flex;gap:2px">
      <b data-role="whose" style="display:none;box-sizing:border-box;height:16px;padding:0 5px;border-radius:3px;color:#14161c;font:800 12px/16px system-ui;text-shadow:none"></b>
      <div style="position:relative;flex:none;width:160px;height:14px;background:#3338;border:1px solid #000;border-radius:3px;overflow:hidden">
        <div id="hp" style="width:100%;height:100%;background:linear-gradient(#7fd17f,#4a9a4a);transform-origin:0 0;transition:transform .15s"></div>
        <b data-role="points" style="position:absolute;right:5px;top:0;display:none;font:800 12px/14px system-ui;text-shadow:0 1px 2px #000,0 0 3px #000"></b>
      </div>
    </div>
    <div data-role="fall" style="display:none;margin-top:4px;text-wrap:balance"><b style="display:block;font:700 15px system-ui;color:#ff8a80"></b><span></span></div>
    <div id="kit">
    <div id="info" style="margin-top:4px;opacity:.9"><span id="purse"></span><span id="special" style="display:var(--sf-hud-items, inline)"></span></div>
    <div id="revives" data-role="revives" style="display:none;width:fit-content;margin-top:2px;font:700 12px system-ui"></div>
    <div id="hotbar" style="display:var(--sf-hud-items, flex);flex-wrap:wrap;gap:4px;margin-top:6px"></div>
    </div>
  `
  mount.appendChild(root)
  const hpBar = root.querySelector<HTMLElement>('#hp')!
  // The bar does not wrap: on a narrow phone it reaches past the block it heads.
  markHudBox(hpBar.parentElement!)
  // Beside other people the bar needs a name, and a number to compare (plates.ts). In
  // white, like the ring round one's own feet.
  const whose = root.querySelector<HTMLElement>('[data-role="whose"]')!
  const myPoints = root.querySelector<HTMLElement>('[data-role="points"]')!
  const healFlash = createHealFlash(hpBar.parentElement!, hpBar)
  /** What they have, and in its place, while they lie there and a friend beside them
   * plays on, what has become of them. With nobody beside them the card says it. */
  const kit = root.querySelector<HTMLElement>('#kit')!
  const fall = root.querySelector<HTMLElement>('[data-role="fall"]')!
  const [fallHead, fallTail] = [...fall.children] as HTMLElement[]
  const purse = root.querySelector<HTMLElement>('#purse')!
  const special = root.querySelector<HTMLElement>('#special')!
  const revives = root.querySelector<HTMLElement>('#revives')!
  const hotbar = root.querySelector<HTMLElement>('#hotbar')!
  // The sequence strip is the one interactive piece of the HUD (the root stays
  // click-through); it only appears while the weapon carries mods.
  const seq = createSequenceStrip(onModSwap ?? (() => {}), { compact: true })
  kit.insertBefore(seq.el, hotbar)
  // Where it goes while the four buttons stand on this side (input/touch.ts): over to
  // where they were, under the alarm and its words. Below the health bar a long run's
  // cards would lie on them, and a thumb meant for THROW would pick up a card.
  const across = document.createElement('div')
  across.dataset.role = 'cards-across'
  across.style.cssText =
    'position:absolute;right:calc(var(--sf-safe-right, 0px) + 12px);top:calc(var(--sf-safe-top, 0px) + 112px);' +
    'max-width:174px;color:#eee;font:14px system-ui;text-shadow:0 1px 2px #000;pointer-events:none'
  markHudBox(across)
  markVeiled(across)
  root.after(across)
  const alarm = createAlarmMark(mount)

  let lastHp = -1
  let lastRevives = ''
  let lastHotbar = ''
  return {
    update(view: RenderView): void {
      alarm.update(view)
      const self = view.self
      // Whoever is watching a friend has no health, no gun and no grenade.
      const display = view.watching && !view.gameOver ? 'none' : ''
      if (root.style.display !== display) root.style.display = display
      const away = mount.hasAttribute(BUTTONS_LEFT)
      if (seq.el.parentElement !== (away ? across : kit)) {
        if (away) across.append(seq.el)
        else kit.insertBefore(seq.el, hotbar)
      }
      if (display && across.style.display !== display) across.style.display = display
      if (!self) return
      const hp = self.health ? Math.max(0, self.health.hp) / self.health.max : 0
      if (hp !== lastHp) {
        lastHp = hp
        // Stretched and not widened: a width lays the whole page out again on every hit.
        hpBar.style.transform = `scaleX(${hp.toFixed(4)})`
        hpBar.style.background = hp > 0.35 ? 'linear-gradient(#7fd17f,#4a9a4a)' : 'linear-gradient(#d17f7f,#9a4a4a)'
      }
      healFlash.update(view)
      const named = view.sofa?.length ? '' : 'none'
      if (whose.style.display !== named) whose.style.display = myPoints.style.display = named
      if (view.sofa?.length && self.playerCtl) {
        const slot = self.playerCtl.playerId
        say(whose, playerLabel(slot))
        const color = playerColor(slot)
        if (whose.dataset.color !== color) whose.style.background = whose.dataset.color = color
        say(myPoints, view.standIn ? '' : String(points(self)))
      }
      const fell = view.standIn && fallOf(view, self)
      const [showFall, showKit] = fell ? ['', 'none'] : ['none', '']
      if (fall.style.display !== showFall) [fall.style.display, kit.style.display] = [showFall, showKit]
      if (!display && across.style.display !== showKit) across.style.display = showKit
      if (fell) {
        say(fallHead, fell.head)
        say(fallTail, fell.tail)
        return
      }
      const weaponId = self.combat?.weapon ?? 'fists'
      const weapon = WEAPONS[weaponId]?.name ?? '—'
      const cash = self.playerCtl?.cash ?? 0
      const bandages = self.loadout?.inventory.filter((s) => CONSUMABLES[s.itemId]).reduce((n, s) => n + s.qty, 0) ?? 0
      const cd = self.playerCtl?.abilityCooldown ?? 0
      const canister = self.loadout?.inventory.some((s) => s.itemId === 'canister') ? `${SEP}🧪` : ''
      // The mods are the strip below, and only that. The grenade is by the thumb,
      // countdown and all, wherever there is a thumb (input/touch.ts).
      say(purse, `${weapon}${SEP}${cash}\u00a0scrip${bandages > 0 ? `${SEP}${bandages}🩹` : ''}${canister}`)
      say(special, self.playerCtl ? `${SEP}${SPECIAL_NAME}${cd > 0 ? `\u00a0${Math.ceil(cd / 30)}s` : '\u00a0✓'}` : '')

      const badge = reviveBadge(view)
      const reviveText = badge?.text ?? ''
      if (reviveText !== lastRevives) {
        lastRevives = reviveText
        revives.textContent = reviveText
        revives.style.display = badge ? 'block' : 'none'
        if (badge) revives.style.color = REVIVE_COLOR[badge.tone]
      }

      seq.update(buildSequence(self, view.simTick ?? view.tick))

      const inv = self.loadout?.inventory ?? []
      const active = self.loadout?.activeSlot ?? -1
      const slots = hotbarSlots(inv, active)
      const key = slots.map((s) => `${s.index}:${s.itemId}·${s.qty}${s.active ? '*' : ''}·${s.mods}`).join(',')
      if (key !== lastHotbar) {
        lastHotbar = key
        hotbar.innerHTML = slots
          .map((s) => {
            // Same quiet-chrome treatment as the touch hotbar: dark pill,
            // gold accent for the active slot — never a solid gold slab.
            const bg = s.active ? '#151009c0' : '#00000073'
            const col = s.active ? '#e8c96a' : '#c9c9c9'
            const border = s.active ? '#d4af3799' : '#ffffff1f'
            const badge = s.mods ? `<div style="font-size:10px;line-height:1.1;margin-top:1px">${s.mods}</div>` : ''
            return `<div style="padding:2px 7px;background:${bg};color:${col};border:1px solid ${border};border-radius:4px;font-size:11px">${s.label} <b>${s.qty}</b>${badge}</div>`
          })
          .join('')
      }
    },
  }
}
