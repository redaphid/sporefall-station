// Paints healFlashModel's answer onto the HUD's hp bar: a red-gold sliver over
// the hp just stolen, and a glow around the whole bar. The sliver is the truth
// (it is as wide as the heal) but a plain hit's is 4 px of a phone; the glow is
// what an eye on the fight catches.

import type { RenderView } from '../app/session'
import { loadSettings } from '../app/settings'
import { isSteady } from '../app/steady'
import { createHealFlash as createModel } from './healFlashModel'

/** No pulsing light for a player who asked for none: a steady picture, or the
 * game's own Effects: Off (which already mutes the damage wash).
 * They keep the sliver, which only says what the bar gained. */
export const wantsCalm = (): boolean => {
  const s = loadSettings()
  return s.effectsQuality === 'off' || isSteady(s)
}

/** The light around the bar at strength `glow`: a tight gold ring that goes
 * white-hot on a big heal, and an ember halo that spreads. The ring is what makes
 * it a flash and not a stain on the dark HUD. */
const light = (glow: number): string => {
  if (glow <= 0) return ''
  const a = glow ** 0.7 // lifts a 1 hp glimmer off the floor without crowding the top
  const ring = `0 0 ${(1 + 4 * glow).toFixed(1)}px ${(0.5 + 2 * glow).toFixed(1)}px rgba(255,214,130,${a.toFixed(2)})`
  const halo = `0 0 ${(4 + 22 * glow).toFixed(1)}px ${(1 + 6 * glow).toFixed(1)}px rgba(255,120,50,${(0.85 * a).toFixed(2)})`
  return `${ring},${halo}`
}

/** `fill` is the bar's coloured part, `box` the frame around it. */
export const createHealFlash = (box: HTMLElement, fill: HTMLElement): { update(view: RenderView): void } => {
  const model = createModel()
  const sliver = document.createElement('div')
  sliver.style.cssText =
    'position:absolute;right:0;top:0;height:100%;width:0;background:linear-gradient(#fff0b8,#ff8a2a)'
  fill.style.position = 'relative'
  fill.appendChild(sliver)
  let lit = false
  let calm = false
  return {
    update(view) {
      const { hp, glow } = model.update(view)
      if (glow <= 0 && !lit) return
      // Read the settings once per flash, not once per frame.
      if (!lit) calm = wantsCalm()
      lit = glow > 0
      const left = view.self?.health?.hp ?? 0
      sliver.style.width = left > 0 ? `${((hp / left) * 100).toFixed(2)}%` : '0'
      box.style.boxShadow = calm ? '' : light(glow)
    },
  }
}
