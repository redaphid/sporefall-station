// @vitest-environment happy-dom
// "Beat floor four," said the link, and that was all it said. Not who, not from where.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDepthLog } from './deepest'
import { passTurn, readTurn, turnCode, turnLine, withTurn } from './yourTurn'

const DAY = 86_400_000
const NOON = Date.parse('2026-12-29T12:00:00Z')

describe('what stands in the link', () => {
  it('is the station, the floor, the rules and the last day, and nothing else', () => {
    // Never to be changed: they are out there for thirty days.
    expect(turnCode({ seed: 123456789, floor: 4 }, NOON)).toBe('1-21i3v9-4-n-g32')
    expect(new Date(parseInt('g32', 36) * DAY).toISOString().slice(0, 10)).toBe('2027-01-28')
  })

  it.each([0, 1, 7, 0x7fff_ffff, 0x8000_0000, 0xffff_ffff])('station %i, any floor: comes out as it went in', (seed) => {
    for (const floor of [1, 4, 10, 999]) expect(readTurn(turnCode({ seed, floor }, NOON), NOON)).toEqual({ seed, floor })
  })

  it('the seed as a signed number is the same station', () => {
    expect(readTurn(turnCode({ seed: -1, floor: 2 }, NOON), NOON)).toEqual({ seed: 0xffff_ffff, floor: 2 })
  })

  it('lasts through the thirtieth day, and not into the next', () => {
    const code = turnCode({ seed: 5, floor: 3 }, NOON)
    expect(readTurn(code, Date.parse('2027-01-28T23:59:59Z'))).toEqual({ seed: 5, floor: 3 })
    expect(readTurn(code, Date.parse('2027-01-29T00:00:00Z'))).toBe('over')
    expect(readTurn(code, NOON + 4000 * DAY)).toBe('over')
  })

  it('a clock a day behind reads it too, and nobody writes themselves a longer one', () => {
    const at = (days: number): string => turnCode({ seed: 5, floor: 3 }, NOON + days * DAY)
    expect(readTurn(at(1), NOON)).toEqual({ seed: 5, floor: 3 })
    expect(readTurn(at(2), NOON)).toBe('broken')
    expect(readTurn(at(3000), NOON)).toBe('broken')
  })

  it.each([
    '', ' ', '1', '1----', '2-a-4-n-g32', '1-a-0-n-g32', '1-a--4-n-g32', '1-a-04-n-g32', '1-a-4.5-n-g32', '1-a-1e3-n-g32', '1-a-1000-n-g32',
    '1-a-NaN-n-g32', '1-a-4-c-g32', '1-a-4-N-g32', '1-A-4-n-g32', '1-1z141z4-4-n-g32', '1-zzzzzzz-4-n-g32', '1-zzzzzzzzzzzz-4-n-g32', '1--4-n-g32',
    '1-a-4-n-', '1-a-4-n-zzzz', '1-a-4-n-g32-', '1-a-4-n-g32\n', '\n1-a-4-n-g32', ' 1-a-4-n-g32', '1-a-４-n-g32', '1-a-4-n-g32<img src=x onerror=alert(1)>',
    '<script>', '%', '\u0000', '__proto__', '{"seed":1}', '1-a-4-n-g32'.repeat(5000), 'a'.repeat(200_000),
  ])('%j is no turn', (code) => {
    expect(readTurn(code, NOON)).toBe('broken')
  })

  it('one letter changed gives a turn, or none, and never a fright', () => {
    const code = turnCode({ seed: 3_000_000_000, floor: 12 }, NOON)
    for (let i = 0; i < code.length; i++) {
      for (let c = 0; c < 256; c++) {
        const t = readTurn(code.slice(0, i) + String.fromCharCode(c) + code.slice(i + 1), NOON)
        if (typeof t === 'string') continue
        expect(Number.isInteger(t.seed) && t.seed >= 0 && t.seed <= 0xffff_ffff && Number.isInteger(t.floor) && t.floor >= 1 && t.floor < 1000).toBe(true)
      }
    }
  })
})

describe('who won', () => {
  const run = (seed = 5) => withTurn(createDepthLog(9, () => {}), { seed: 5, floor: 4 }, () => seed)
  it.each([
    [1, 'your friend got to floor 4'],
    [3, 'your friend got to floor 4'],
    [4, 'as far as your friend'],
    [5, 'you beat floor 4'],
    [12, 'you beat floor 4'],
  ])('floor %i', (floor, words) => {
    expect(run().epitaph(floor)).toBe(words)
  })

  it('on another station it is a run like any other', () => {
    const log = run(6)
    expect(log.epitaph(5)).toBe(createDepthLog(9, () => {}).epitaph(5))
  })

  it('the floors count for the phone as ever', () => {
    const kept: number[] = []
    const log = withTurn(createDepthLog(1, (f) => kept.push(f)), { seed: 5, floor: 4 }, () => 5)
    log.see({ runEpoch: 1, floor: 2, self: { dead: false } as never, mode: 'normal' })
    expect([kept, log.nameOf(2)]).toEqual([[2], 'FLOOR 2 — DEEPEST YET'])
  })

  it('and the menu says what there is to beat', () => {
    expect(turnLine({ seed: 5, floor: 4 })).toBe('Same map, same first cards. Beat floor 4')
  })
})

describe('handing it over', () => {
  afterEach(() => vi.unstubAllGlobals())
  const URL_ = 'https://station.example/?turn=1-5-4-n-g32'
  const hands = (share: undefined | (() => Promise<void>), copy: () => Promise<void> = () => Promise.resolve()) => {
    const nav = { ...(share ? { share: vi.fn(share) } : {}), clipboard: { writeText: vi.fn(copy) } }
    vi.stubGlobal('navigator', nav)
    return nav as { share?: ReturnType<typeof vi.fn>; clipboard: { writeText: ReturnType<typeof vi.fn> } }
  }
  const no = (name: string) => (): Promise<never> => Promise.reject(new DOMException('no', name))

  it('by the sheet of the phone, and then the clipboard is left alone', async () => {
    const nav = hands(() => Promise.resolve())
    expect(await passTurn(URL_, 4)).toBe('Sent')
    expect(nav.share).toHaveBeenCalledWith({ title: 'Sporefall Station', text: 'Your turn. Same map, same first cards. Beat floor 4.', url: URL_ })
    expect(nav.clipboard.writeText).not.toHaveBeenCalled()
  })

  it('they closed the sheet: nothing is said, and nothing is copied behind their back', async () => {
    const nav = hands(no('AbortError'))
    expect(await passTurn(URL_, 4)).toBeUndefined()
    expect(nav.clipboard.writeText).not.toHaveBeenCalled()
  })

  it.each([['no sheet at all', undefined], ['one that will not open', no('NotAllowedError')]])('%s: copied', async (_, share) => {
    const nav = hands(share)
    expect(await passTurn(URL_, 4)).toBe('Link copied')
    expect(nav.clipboard.writeText).toHaveBeenCalledWith(`Your turn. Same map, same first cards. Beat floor 4. ${URL_}`)
  })

  it('neither: it says so', async () => {
    hands(undefined, no('NotAllowedError'))
    expect(await passTurn(URL_, 4)).toBe('Could not copy')
    vi.stubGlobal('navigator', {})
    expect(await passTurn(URL_, 4)).toBe('Could not copy')
  })
})
