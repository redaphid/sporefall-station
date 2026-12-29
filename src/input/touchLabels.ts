import type { RenderView } from '../app/session'
import { SPECIAL_NAME } from '../game/player'
import { WEAPONS } from '../game/data/items'
import { throwables } from '../ui/hotbarModel'
import { useIntent, type UseIntent } from '../ui/useHintModel'

/** Live text + enabled state for the action buttons, derived each frame. */
export interface TouchLabels {
  atk: string
  use: string
  useEnabled: boolean
  spc: string
  spcEnabled: boolean
  /** What you carry to throw is counted, for the button beside it lobs grenades too:
   * those come back by themselves, these are gone when they are gone. */
  thrw: string
  /** The THROW button only lights up when a throwable is carried. */
  throwEnabled: boolean
}

/** Pure view → button-label mapping, unit-tested apart from the DOM. `use` is
 * what the world tag was drawn from (ui/useHintModel.ts), so the button under
 * the thumb and the tag on the thing say the same words. */
export const computeTouchLabels = (view: RenderView, use: UseIntent | undefined = useIntent(view)): TouchLabels => {
  const self = view.self
  if (!self) return { atk: 'ATK', use: 'USE', useEnabled: false, spc: 'SPC', spcEnabled: false, thrw: 'THROW', throwEnabled: false }
  const cd = self.playerCtl?.abilityCooldown ?? 0
  const left = throwables(self.loadout?.inventory ?? [])
  const picking = self.playerCtl?.channel?.kind === 'lockpick'
  return {
    atk: WEAPONS[self.combat?.weapon ?? 'fists']?.name ?? 'Fists',
    use: picking ? 'Picking…' : use && !use.passing ? use.label : 'USE',
    useEnabled: picking || !!use,
    spc: cd > 0 ? `${SPECIAL_NAME} ${Math.ceil(cd / 30)}s` : SPECIAL_NAME,
    spcEnabled: cd <= 0,
    thrw: left > 0 ? `THROW ×${left}` : 'THROW',
    throwEnabled: left > 0,
  }
}
