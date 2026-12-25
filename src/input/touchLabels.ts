import type { RenderView } from '../app/session'
import { SPECIAL_NAME } from '../game/player'
import { WEAPONS } from '../game/data/items'
import { hasThrowable } from '../ui/hotbarModel'
import { useIntent, type UseIntent } from '../ui/useHintModel'

/** Live text + enabled state for the action buttons, derived each frame. */
export interface TouchLabels {
  atk: string
  use: string
  useEnabled: boolean
  spc: string
  spcEnabled: boolean
  /** The THROW button only lights up when a throwable is carried. */
  throwEnabled: boolean
}

/** Pure view → button-label mapping, unit-tested apart from the DOM. `use` is
 * what the world tag was drawn from (ui/useHintModel.ts), so the button under
 * the thumb and the tag on the thing say the same words. */
export const computeTouchLabels = (view: RenderView, use: UseIntent | undefined = useIntent(view)): TouchLabels => {
  const self = view.self
  if (!self) return { atk: 'ATK', use: 'USE', useEnabled: false, spc: 'SPC', spcEnabled: false, throwEnabled: false }
  const cd = self.playerCtl?.abilityCooldown ?? 0
  const picking = self.playerCtl?.channel?.kind === 'lockpick'
  return {
    atk: WEAPONS[self.combat?.weapon ?? 'fists']?.name ?? 'Fists',
    use: picking ? 'Picking…' : (use?.label ?? 'USE'),
    useEnabled: picking || !!use,
    spc: cd > 0 ? `${SPECIAL_NAME} ${Math.ceil(cd / 30)}s` : SPECIAL_NAME,
    spcEnabled: cd <= 0,
    throwEnabled: hasThrowable(self.loadout?.inventory ?? []),
  }
}
