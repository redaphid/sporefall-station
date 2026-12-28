// @vitest-environment happy-dom
//
// The night shift has a kitchen of its own. It uses the same cupboard as the day shift, and
// for a year it ate the day shift's lunch, because nobody had told it whose that was.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextFloor } from '../game/systems/missions'
import { emptyInput } from '../game/types'
import { click, draw, me, menu, page, playing, press, wait, world } from './bootTestkit'
import { betaSlugFromBase } from './betaSlug'
import { HostSession } from './hostSession'
import { LOG_KEY } from './captainsLog'
import { SAVE_KEY, writeSave } from './persistence'
import { shelfFor } from './shelf'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** All that stands on the phone, by name. */
const standing = (): Record<string, string> => Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((k) => [k, localStorage.getItem(k)!]))
/** A shelf with room for so many characters, like the real one. */
const small = (room: number, had: Record<string, string> = {}): Storage & { all: () => Record<string, string> } => {
  const m = new Map(Object.entries(had))
  return {
    get length() {
      return m.size
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if ([...m].reduce((n, [at, is]) => n + (at === k ? 0 : at.length + is.length), k.length + v.length) > room) throw new DOMException('full', 'QuotaExceededError')
      m.set(k, v)
    },
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    all: () => Object.fromEntries(m),
  }
}

describe('whose is it', () => {
  it('the live game finds everything where it always was, under the same names', () => {
    const live = shelfFor(localStorage, null)
    for (const key of [SAVE_KEY, 'sor.savegame', LOG_KEY, 'sporefall.settings', 'sporefall.deepest']) {
      localStorage.setItem(key, 'as before')
      expect(live.getItem(key)).toBe('as before')
      live.setItem(key, 'and now')
      expect(localStorage.getItem(key)).toBe('and now')
      live.removeItem(key)
      expect(localStorage.getItem(key)).toBeNull()
    }
    expect(localStorage.length).toBe(0)
  })

  it('a beta sees no run, no seat among friends and no mark in the lift of the live game, and cannot move them', () => {
    const theirs = { [SAVE_KEY]: 'run', 'sor.savegame': 'old run', 'sporefall.place': 'seat', 'sporefall.deepest': 'mark', 'sporefall.midrun': '2564' }
    for (const [k, v] of Object.entries(theirs)) localStorage.setItem(k, v)
    const beta = shelfFor(localStorage, 'pr-415')
    for (const key of Object.keys(theirs)) {
      expect(beta.getItem(key)).toBeNull()
      beta.removeItem(key)
      beta.setItem(key, 'mine')
      expect(beta.getItem(key)).toBe('mine')
      beta.removeItem(key)
      expect(beta.getItem(key)).toBeNull()
    }
    expect(standing()).toEqual(theirs)
  })

  it('it plays with the buttons they are used to, and what it changes is its own', () => {
    localStorage.setItem('sporefall.settings', 'live')
    const beta = shelfFor(localStorage, 'pr-415')
    expect(beta.getItem('sporefall.settings')).toBe('live')
    beta.setItem('sporefall.settings', 'beta')
    expect(beta.getItem('sporefall.settings')).toBe('beta')
    expect(shelfFor(localStorage, null).getItem('sporefall.settings')).toBe('live')
    beta.removeItem('sporefall.settings')
    expect(beta.getItem('sporefall.settings')).toBe('live')
  })

  it('two betas do not know of each other', () => {
    const [a, b] = ['pr-41', 'pr-415'].map((slug) => shelfFor(localStorage, slug))
    a!.setItem(SAVE_KEY, 'a')
    expect(b!.getItem(SAVE_KEY)).toBeNull()
    b!.setItem(SAVE_KEY, 'b')
    b!.removeItem(SAVE_KEY)
    expect(a!.getItem(SAVE_KEY)).toBe('a')
  })

  it('the log of a host has its beta in the name already, and gets no second one', () => {
    const beta = shelfFor(localStorage, 'pr-415')
    beta.setItem(`${LOG_KEY}.pr-415`, 'log')
    expect(standing()).toEqual({ [`${LOG_KEY}.pr-415`]: 'log' })
    expect(beta.getItem(`${LOG_KEY}.pr-415`)).toBe('log')
    beta.removeItem(`${LOG_KEY}.pr-415`)
    expect(standing()).toEqual({})
  })

  it.each(['/', '/betas/', '/betas//', '/betas/Über/', '/elsewhere/pr-1/'])('a page at %s is no beta', (base) => {
    expect(betaSlugFromBase(base)).toBeNull()
  })
})

describe('a full shelf', () => {
  it('what betas have left makes room for the live run', () => {
    const store = small(100, { 'sporefall.settings': 'keep', 'sporefall.savegame.pr-1': 'x'.repeat(30), 'sporefall.settings.pr-2': 'y' })
    shelfFor(store, null).setItem(SAVE_KEY, 'z'.repeat(50))
    expect(store.all()).toEqual({ 'sporefall.settings': 'keep', [SAVE_KEY]: 'z'.repeat(50) })
  })

  it('a beta clears away after other betas only', () => {
    const store = small(150, { [SAVE_KEY]: 'live', 'sporefall.savegame.pr-1': 'x'.repeat(30), 'sporefall.settings.pr-2': 'mine' })
    shelfFor(store, 'pr-2').setItem(SAVE_KEY, 'z'.repeat(60))
    expect(store.all()).toEqual({ [SAVE_KEY]: 'live', 'sporefall.settings.pr-2': 'mine', 'sporefall.savegame.pr-2': 'z'.repeat(60) })
  })

  it.each([null, 'pr-9'])('only what other betas left: nothing of the live game, and nobody loses their friends (page: %s)', (beta) => {
    const stays = {
      [SAVE_KEY]: 'live run',
      [LOG_KEY]: 'live room',
      'sporefall.place': 'live seat',
      'sporefall.deepest': '6',
      'sporefall.settings': 'live',
      'sporefall.padmap': 'live',
      'sor.savegame': 'very old run',
      [`${LOG_KEY}.pr-1`]: 'room in a beta',
      'sporefall.place.pr-1': 'seat in a beta',
    }
    const store = small(420, { ...stays, 'sporefall.savegame.pr-1': 'x'.repeat(60), 'sporefall.savegame.preview-2': 'x', 'sporefall.settings.pr-1': 'y' })
    shelfFor(store, beta).setItem('sporefall.told', 'z'.repeat(100))
    expect(store.all()).toEqual({ ...stays, [beta ? `sporefall.told.${beta}` : 'sporefall.told']: 'z'.repeat(100) })
  })

  it('with room to spare nothing is touched', () => {
    const store = small(500, { 'sporefall.savegame.pr-1': 'x' })
    shelfFor(store, null).setItem(SAVE_KEY, 'z')
    expect(store.all()).toEqual({ 'sporefall.savegame.pr-1': 'x', [SAVE_KEY]: 'z' })
  })

  it('and if that is no help it says so, as it did, with the live things untouched', () => {
    const had = { [SAVE_KEY]: 'live', 'sor.settings': 'old', 'other.game.pr-1': 'not ours', 'sporefall.a.b.c': 'who knows', 'sporefall.x.Ü': '?' }
    const store = small(120, had)
    expect(() => shelfFor(store, null).setItem(SAVE_KEY, 'z'.repeat(200))).toThrow('full')
    expect(store.all()).toEqual(had)
  })
})

describe('everything the game keeps goes over it', () => {
  /** Every hand that puts something down, with something to put down. */
  const all = async (): Promise<Record<string, () => void>> => {
    const [settings, remap, zoom, steps, tricks, plates, deepest] = await Promise.all([
      import('./settings'),
      import('../input/remap'),
      import('../render/zoomPersist'),
      import('../ui/firstStepsModel'),
      import('../ui/tricksModel'),
      import('../ui/platesModel'),
      import('../ui/deepest'),
    ])
    return {
      'sporefall.settings': () => settings.saveSettings({ ...settings.loadSettings(), hapticsEnabled: false }),
      'sporefall.padmap': () => remap.saveButtonMap(remap.loadButtonMap()),
      'sporefall.zoom': () => zoom.saveZoom(1.5),
      'sporefall.firstSteps': () => steps.saveDone(steps.loadDone()),
      'sporefall.tricks': () => tricks.saveTold(tricks.loadTold()),
      'sporefall.plates': () => plates.savePlatesTold(),
      'sporefall.deepest': () => deepest.saveDeepest(9),
    }
  }

  it.each(['/', '/betas/pr-415/'])('at %s under its own names, and nothing else moves', async (base) => {
    vi.stubEnv('BASE_URL', base)
    const hands = await all()
    const live = Object.fromEntries(Object.keys(hands).map((k) => [k, `live ${k}`]))
    if (base !== '/') for (const [k, v] of Object.entries(live)) localStorage.setItem(k, v)
    for (const put of Object.values(hands)) put()
    const mine = Object.keys(hands).map((k) => (base === '/' ? k : `${k}.pr-415`))
    expect(Object.keys(standing()).sort()).toEqual([...(base === '/' ? [] : Object.keys(live)), ...mine].sort())
    if (base !== '/') expect(standing()).toMatchObject(live)
  })

  it('a beta starts from how they play, and not from how deep they were', async () => {
    const hands = await all()
    for (const put of Object.values(hands)) put()
    vi.stubEnv('BASE_URL', '/betas/pr-415/')
    expect((await import('./settings')).loadSettings().hapticsEnabled).toBe(false)
    expect((await import('../render/zoomPersist')).loadZoom()).toBe(1.5)
    expect((await import('../ui/platesModel')).platesTold()).toBe(true)
    expect((await import('../ui/deepest')).loadDeepest()).toBe(0)
  })

  it('and where there is nothing to put things on, nobody trips over it', async () => {
    const hands = await all()
    vi.stubGlobal('localStorage', undefined)
    for (const put of Object.values(hands)) expect(put).not.toThrow()
    expect((await import('./shelf')).shelf()).toBeUndefined()
  })
})

/** Floor 6, and a phone put in a pocket. */
const liveRun = (): string => {
  const s = new HostSession(4242, { sample: () => emptyInput() })
  while (s.world.floor < 6) nextFloor(s.world, 0)
  s.tick()
  writeSave(localStorage, s.world, Date.now())
  return localStorage.getItem(SAVE_KEY)!
}
const openBeta = async (): Promise<void> => {
  vi.stubEnv('BASE_URL', '/betas/pr-415/')
  page('/betas/pr-415/')
  await import('../main')
  await menu()
}

describe('somebody is sent a link to a beta, in the middle of a run', () => {
  it('Solo run there is a run of its own, and Main menu there ends that one', async () => {
    const run = liveRun()
    localStorage.setItem('sporefall.deepest', '{"v":1,"floor":6}')
    const before = standing()
    await openBeta()
    click('Solo run')
    await playing()
    draw(60)
    expect(world().floor).toBe(1)
    expect(localStorage.getItem('sporefall.savegame.pr-415')).toContain('"savedAt"')
    delete me().playerCtl!.draft
    press('pause-button')
    draw(2)
    const gone = vi.spyOn(location, 'replace').mockImplementation(() => {})
    press('pause-main-menu')
    await wait(600)
    press('pause-main-menu')
    await wait(50)
    expect(gone).toHaveBeenCalledWith('/betas/pr-415/')
    expect(localStorage.getItem('sporefall.savegame.pr-415')).toBeNull()
    expect(localStorage.getItem(SAVE_KEY)).toBe(run)
    expect(standing()).toMatchObject(before)
  })

  it('and it is there in the live game, where it was', async () => {
    liveRun()
    page('/')
    await import('../main')
    await menu()
    click('Back to your solo run')
    await playing()
    draw(1)
    expect(world().floor).toBe(6)
  })

  it('a beta finds its own run again', async () => {
    liveRun()
    await openBeta()
    click('Solo run')
    await playing()
    const { seed } = world()
    draw(90)
    vi.resetModules()
    await openBeta()
    click('Back to your solo run')
    await playing()
    expect([world().seed, world().tick > 40]).toEqual([seed, true])
  })

  it('nor does it go straight back into a run because the live game was left in the middle of one', async () => {
    const run = liveRun()
    sessionStorage.setItem('sporefall.midrun', '1') // the same tab, another address typed over it
    await openBeta() // the menu, and not a word of a run on it
    expect(document.querySelector('[data-role="start-menu"]')!.textContent).not.toContain('Back to')
    expect([sessionStorage.getItem('sporefall.midrun'), localStorage.getItem(SAVE_KEY)]).toEqual(['1', run])
    sessionStorage.clear()
  })

  it('its error card leads to its own menu', async () => {
    vi.stubEnv('BASE_URL', '/betas/pr-415/')
    page('/betas/pr-415/?mode=solo&scenario=nope')
    await import('../main')
    await wait(50)
    expect(document.querySelector('[data-role="boot-error"] a')?.getAttribute('href')).toBe('/betas/pr-415/')
  })
})
