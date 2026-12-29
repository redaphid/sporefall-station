// @vitest-environment happy-dom
//
// Madame Verdier's keyboard says Z where the station's hand-outs say W. She had walked into
// the same spores twice before anybody asked to see it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFirstSteps } from '../ui/firstSteps'
import { nothingDone } from '../ui/firstStepsModel'
import { createKeyRow, keyRow } from '../ui/keyRow'
import { trickKey } from '../ui/tricks'
import { createKeyboard } from './keyboard'
import { forgetTheKeys, keyName, readTheKeys } from './keyNames'
import { initialVisibility } from './stickVisibility'
import { useKey } from './useKey'

const PLACES = [...'WASDEFQ']
const AZERTY = { W: 'z', A: 'q', S: 's', D: 'd', E: 'e', F: 'f', Q: 'a' }
const DVORAK = { W: ',', A: 'a', S: 'o', D: 'e', E: '.', F: 'u', Q: "'" }
const TURKISH_F = { W: 'g', A: 'u', S: 'i', D: 'e', E: 'ğ', F: 'a', Q: 'f' }
const RUSSIAN = { W: 'ц', A: 'ф', S: 'ы', D: 'в', E: 'у', F: 'а', Q: 'й' }

const names = (): string => PLACES.map(keyName).join('')
const says = (keys: Record<string, string>): string => PLACES.map((p) => keys[p].toLocaleUpperCase()).join('')
const browserKnows = (answer?: () => Promise<unknown>): void =>
  void Object.defineProperty(navigator, 'keyboard', { configurable: true, value: answer && { getLayoutMap: answer } })
const layout = (keys: Record<string, string>) => () => Promise.resolve(new Map(Object.entries(keys).map(([p, k]) => [`Key${p}`, k])))
const press = (code: string, key: string, more: KeyboardEventInit = {}): void => void window.dispatchEvent(new KeyboardEvent('keydown', { code, key, ...more }))
const answered = (): Promise<void> => new Promise((done) => setTimeout(done))

beforeEach(forgetTheKeys)
afterEach(() => {
  browserKnows()
  forgetTheKeys()
  document.body.innerHTML = ''
})

describe('what is printed on them', () => {
  it('nobody has said anything: an English one', () => {
    expect(names()).toBe('WASDEFQ')
  })

  it.each([['French', AZERTY], ['Dvorak', DVORAK], ['Turkish', TURKISH_F]])('%s, and the browser knows', async (_, keys) => {
    browserKnows(layout(keys))
    readTheKeys()
    await answered()
    expect(names()).toBe(says(keys))
  })

  it('the browser may not say, or has never heard of it, or answers with rubbish', async () => {
    for (const answer of [() => Promise.reject(new Error('SecurityError')), () => Promise.resolve(new Map()), layout({ W: '', A: 'Dead', S: '<b>', D: '7', E: '\n', F: '&', Q: ' ' }), undefined]) {
      browserKnows(answer)
      expect(readTheKeys).not.toThrow()
      await answered()
      expect(names()).toBe('WASDEFQ')
    }
  })

  it('it tells with each press, whatever the browser says', async () => {
    readTheKeys()
    for (const p of PLACES) press(`Key${p}`, DVORAK[p as keyof typeof DVORAK])
    expect(names()).toBe(says(DVORAK))
    press('KeyW', 'W', { shiftKey: true })
    expect(keyName('W')).toBe('W')
  })

  it('two steps to the left on a French one, and it is known where the A went', () => {
    readTheKeys()
    press('KeyA', 'q')
    expect([keyName('A'), keyName('Q')]).toEqual(['Q', 'A'])
    expect(keyName('W')).toBe('W') // up is still to come
  })

  it('a Russian one says both, and we say the ones we can all read', async () => {
    browserKnows(layout(RUSSIAN))
    readTheKeys()
    await answered()
    for (const p of PLACES) press(`Key${p}`, RUSSIAN[p as keyof typeof RUSSIAN])
    expect(names()).toBe('WASDEFQ')
  })

  it('a shortcut, a word half written and any other key say nothing', () => {
    readTheKeys()
    press('KeyE', '€', { altKey: true, ctrlKey: true })
    press('KeyE', 'x', { ctrlKey: true })
    press('KeyE', 'x', { metaKey: true })
    press('KeyE', 'x', { isComposing: true })
    press('Digit1', '&')
    press('Space', ' ')
    press('', 'x')
    press('KeyE', 'Unidentified')
    expect(names()).toBe('WASDEFQ')
  })
})

describe('everywhere we name one', () => {
  const caps = { coarsePrimary: false } as Parameters<typeof useKey>[1]
  const atTheKeys = (): string | undefined => useKey(initialVisibility(), caps, [], 0)

  beforeEach(async () => {
    browserKnows(layout(DVORAK))
    readTheKeys()
    await answered()
  })

  it('the sign over a locker, the line about a trick, the row on the pause card', () => {
    expect(atTheKeys()).toBe('.')
    expect([trickKey('roll', 'keys'), trickKey('throw', 'keys'), trickKey('grenade', 'keys')]).toEqual(['U', "'", 'SHIFT'])
    expect(keyRow('keys').map((k) => k.key)).toEqual([',AOE', 'SPACE', 'U', 'SHIFT', "'", '.'])
  })

  it('a controller’s buttons are called what they are called', () => {
    expect(keyRow('pad').map((k) => k.key)).not.toContain('U')
  })

  it('the row that is up already is written anew', () => {
    const row = createKeyRow()
    row.update(['keys'])
    expect(row.el.textContent).toContain(',AOE')
    press('KeyW', 'z')
    row.update(['keys'])
    expect(row.el.textContent).toContain('ZAOE')
  })
})

describe('the first steps', () => {
  const frame = { hands: 'keys', playing: true, held: { walk: false, shoot: false }, at: { x: 10, y: 10 }, cam: { x: 10, y: 10, zoom: 1, screenW: 852, screenH: 393, levelW: 60, levelH: 60 } }
  const walk = (el: HTMLElement): string => el.querySelector('[data-first-key="walk"]')!.textContent!

  it('are up before the browser has answered, and say it right as soon as it has', async () => {
    const mount = document.body.appendChild(document.createElement('div'))
    const steps = createFirstSteps(mount, nothingDone())
    const draw = (): void => steps.update(frame as unknown as Parameters<typeof steps.update>[0])
    draw()
    expect(walk(mount)).toBe('WASDwalk')
    browserKnows(layout(AZERTY))
    createKeyboard()
    draw()
    expect(walk(mount)).toBe('WASDwalk')
    await answered()
    draw()
    expect(walk(mount)).toBe('ZQSDwalk')
    expect(mount.querySelector('[data-first-key="shoot"]')!.textContent).toBe('orSPACEpoint and shoot')
  })

  it('and write it once, not on every frame', () => {
    const mount = document.body.appendChild(document.createElement('div'))
    const steps = createFirstSteps(mount, nothingDone())
    const cap = mount.querySelector('[data-first-key="walk"] span')
    for (let i = 0; i < 5; i++) steps.update(frame as unknown as Parameters<typeof steps.update>[0])
    expect(mount.querySelector('[data-first-key="walk"] span')).toBe(cap)
  })
})

it('walking is still the same grip: the letters are for reading', () => {
  vi.stubGlobal('requestAnimationFrame', () => 0)
  const keys = createKeyboard()
  press('KeyA', 'q')
  press('KeyW', 'z')
  const { moveX, moveY } = keys.sample()
  expect([moveX, moveY]).toEqual([-1, -1])
  vi.unstubAllGlobals()
})
