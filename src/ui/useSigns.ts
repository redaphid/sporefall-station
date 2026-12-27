// The Use tags of everybody on this screen. Each has their own idea of what a press
// would do (useHintModel.ts), and their own button to do it with. Two at one door who
// would do the same share a sign, with a key each; one with the keycard and one without
// are told different things, so they get one each.

import type { RenderView } from '../app/session'
import { perSeat, seatOf } from '../app/sofa'
import type { Entity } from '../game/entity'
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
  /** Its print, where that is not the usual. */
  ink?: number
}

export const signFor = ({ sofa }: Pick<RenderView, 'sofa'>, who: Entity | undefined, tag: UseTag, key: string | undefined): UseSign => {
  const slot = seatOf(who)
  return { ...tag, readers: [slot], keys: key && tag.acts ? [key] : [], stand: [tag.self], ...(sofa?.length && { color: playerColorInt(slot) }) }
}

/** Hang `sign` with the others: on its own, or its reader and their key go on the one
 * that says the same of the same thing. */
export const hang = (signs: UseSign[], sign: UseSign): void => {
  const i = signs.findIndex((s) => s.id === sign.id && s.text === sign.text)
  if (i < 0) {
    signs.push(sign)
    return
  }
  const there = signs[i]
  signs[i] = {
    ...there,
    color: undefined,
    alpha: Math.max(there.alpha, sign.alpha),
    readers: [...there.readers, ...sign.readers],
    keys: [...new Set([...there.keys, ...sign.keys])],
    stand: [...there.stand, ...sign.stand],
  }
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
      let intent: UseIntent | undefined
      const signs: UseSign[] = []
      for (const [who, hint] of hints(view)) {
        const now = hint.update({ ...view, self: who }, menu)
        if (who?.id === view.self?.id) intent = now.intent
        if (now.tag) hang(signs, signFor(view, who, now.tag, keyOf(seatOf(who))))
      }
      return { intent, signs }
    },
  }
}
