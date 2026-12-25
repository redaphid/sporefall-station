// @vitest-environment happy-dom
//
// The revive counter (#18). `revivesLeft` reached RenderView and stopped there,
// so a player lost a run to a number the game never showed. The host cases run
// the real down and bleed-out systems and read the HUD element itself.

import { beforeEach, describe, expect, it } from 'vitest'
import { HostSession } from '../app/hostSession'
import { netGuest } from '../app/netGuestTestkit'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { applyDamage } from '../game/systems/combat'
import { emptyInput } from '../game/types'
import { REVIVES_PER_RUN, type World } from '../game/world'
import { createHud } from './hud'
import { reviveBadge } from './reviveModel'

const body = (id: number, player = true): Entity => {
  const e = makeEntity(player ? 'player' : 'npc', player ? 'player' : 'mutant', 1, 1)
  e.id = id
  if (player) e.playerCtl = { playerId: id, abilityCooldown: 0, cash: 0, misdeedUntilTick: 0 }
  return e
}
const at = (over: Partial<RenderView>): Parameters<typeof reviveBadge>[0] => {
  const self = body(1)
  return { mode: 'normal', revivesLeft: 2, self, entities: [self], ...over }
}

describe('reviveBadge', () => {
  it.each([
    [3, '3 revives left', 'plenty'],
    [2, '2 revives left', 'plenty'],
    [1, '1 revive left', 'low'],
    [0, 'No revives: last life', 'last'],
    [-1, 'No revives: last life', 'last'],
  ])('%i left reads "%s"', (revivesLeft, text, tone) => {
    expect(reviveBadge(at({ revivesLeft }))).toEqual({ text, tone })
  })

  it('says the pool is the team\'s once there is a team, and an NPC is not one', () => {
    expect(reviveBadge(at({ entities: [body(1), body(2)] }))!.text).toBe('2 team revives left')
    expect(reviveBadge(at({ entities: [body(1), body(2)], revivesLeft: 1 }))!.text).toBe('1 team revive left')
    expect(reviveBadge(at({ entities: [body(1), body(2, false)] }))!.text).toBe('2 revives left')
  })

  it('reads a host that names no mode as `normal`, which is what absent means', () => {
    expect(reviveBadge(at({ mode: undefined }))).toBeDefined()
  })

  it('is absent where the count means nothing', () => {
    expect(reviveBadge(at({ mode: 'casual' }))).toBeUndefined()
    expect(reviveBadge(at({ revivesLeft: undefined }))).toBeUndefined()
    expect(reviveBadge(at({ revivesLeft: NaN }))).toBeUndefined()
    expect(reviveBadge(at({ self: undefined }))).toBeUndefined()
    const dead = body(1)
    dead.dead = true
    expect(reviveBadge(at({ self: dead }))).toBeUndefined()
  })
})

describe('the revive counter on the HUD', () => {
  let mount: HTMLElement
  beforeEach(() => {
    mount = document.createElement('div')
  })
  /** What the player reads, or undefined while the counter is hidden. */
  const shown = (): string | undefined => {
    const el = mount.querySelector<HTMLElement>('[data-role="revives"]')!
    return el.style.display === 'none' ? undefined : el.textContent!
  }

  /** Drop the player and let the real systems bleed them out and stand them up. */
  const downAndRecover = (host: HostSession, w: World, self: Entity): void => {
    self.health!.iframes = 0
    applyDamage(w, self, 10_000, self.pos.x, self.pos.y, 0, -1)
    if (!self.playerCtl!.downed) return
    self.playerCtl!.downed.bleedTicks = 1
    host.tick()
  }

  it('counts a solo run down to its last life', () => {
    const host = new HostSession(7, { sample: () => emptyInput() })
    host.world.mode = 'normal'
    for (const e of host.world.entities) if (e.ai) e.dead = true // nothing else may down the player
    const hud = createHud(mount)
    const self = host.renderView().self!
    const read = (): string | undefined => {
      hud.update(host.renderView())
      return shown()
    }
    expect(REVIVES_PER_RUN).toBe(2)
    expect(read()).toBe('2 revives left')
    downAndRecover(host, host.world, self)
    expect(read()).toBe('1 revive left')
    downAndRecover(host, host.world, self)
    expect(self.dead).toBeFalsy()
    expect(read()).toBe('No revives: last life')

    downAndRecover(host, host.world, self)
    expect(self.dead, 'the counter told the truth').toBe(true)
    expect(read()).toBeUndefined()

    host.restart()
    host.world.mode = 'normal'
    expect(read(), 'a fresh run refills the pool').toBe('2 revives left')
  })

  it('shows nothing in casual, where revives are free', () => {
    const host = new HostSession(7, { sample: () => emptyInput() })
    host.world.mode = 'casual'
    createHud(mount).update(host.renderView())
    expect(shown()).toBeUndefined()
  })

  it('switches to the team wording when a second player joins', () => {
    const host = new HostSession(7, { sample: () => emptyInput() })
    host.world.mode = 'normal'
    const hud = createHud(mount)
    hud.update(host.renderView())
    expect(shown()).toBe('2 revives left')
    spawnPlayer(host.world, 1, 5, 5)
    hud.update(host.renderView())
    expect(shown()).toBe('2 team revives left')
  })

  it("follows the host's count on a co-op guest, and is blank until it arrives", async () => {
    const g = await netGuest()
    const hud = createHud(mount)
    const read = (): string | undefined => {
      g.session.tick()
      hud.update(g.session.renderView())
      return shown()
    }
    g.snap()
    expect(read()).toBeUndefined()
    g.state({ mode: 'normal', revivesLeft: 1 })
    expect(read()).toBe('1 revive left')
    g.state({ mode: 'normal', revivesLeft: 0 })
    expect(read()).toBe('No revives: last life')
  })
})
