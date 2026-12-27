// The Use tags of everybody on this screen. Each has their own idea of what a press
// would do (useHintModel.ts), and their own button to do it with. Two at one door who
// would do the same share a sign, with a key each; one with the keycard and one without
// are told different things, so they get one each.

import type { RenderView } from '../app/session'
import { perSeat, seatOf } from '../app/sofa'
import { playerColorInt } from '../render/playerIdentity'
import { createUseHint, type UseIntent, type UseTag } from './useHintModel'

export interface UseSign extends UseTag {
  /** Who it is for, by slot. */
  readers: readonly number[]
  /** The buttons that do it, one for each kind of hands. None for a refusal, or for
   * thumbs on glass. */
  keys: readonly string[]
  /** Where they all stand, so it can keep off them. */
  stand: readonly { x: number; y: number }[]
  /** Its edge, on a shared screen: the colour of the one it is for. A sign for two, or
   * on a screen of one's own, has none. */
  color?: number
}

export interface UseSigns {
  /** `keyOf`: the button in that player's hands. `menu`: a menu is up, so the world
   * keeps quiet. `intent` is that of the player the screen follows. */
  update(view: RenderView, keyOf: (slot: number) => string | undefined, menu?: boolean): { intent?: UseIntent; signs: UseSign[] }
}

export const createUseSigns = (): UseSigns => {
  const hints = perSeat(createUseHint)
  return {
    update(view, keyOf, menu = false) {
      const shared = !!view.sofa?.length
      let intent: UseIntent | undefined
      const signs: UseSign[] = []
      for (const [who, hint] of hints(view)) {
        const now = hint.update({ ...view, self: who }, menu)
        if (who?.id === view.self?.id) intent = now.intent
        const { tag } = now
        if (!tag) continue
        const slot = seatOf(who)
        const key = tag.acts ? keyOf(slot) : undefined
        const same = signs.findIndex((s) => s.id === tag.id && s.text === tag.text)
        if (same < 0) {
          signs.push({ ...tag, readers: [slot], keys: key ? [key] : [], stand: [tag.self], ...(shared && { color: playerColorInt(slot) }) })
          continue
        }
        const sign = signs[same]
        signs[same] = {
          ...sign,
          color: undefined,
          alpha: Math.max(sign.alpha, tag.alpha),
          readers: [...sign.readers, slot],
          keys: key && !sign.keys.includes(key) ? [...sign.keys, key] : sign.keys,
          stand: [...sign.stand, tag.self],
        }
      }
      return { intent, signs }
    },
  }
}
