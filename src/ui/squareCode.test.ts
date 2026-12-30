// @vitest-environment happy-dom
//
// Four phones look up from the sofa at once. If one square in it is wrong, nobody can say
// which, only that "the television is broken".
import { describe, expect, it } from 'vitest'
import { MAX_PLAYERS } from '../net/types'
import { createLobbyUi } from './menu'
import { drawSquare, type Square, squareOf } from './squareCode'

/** What another maker (python-qrcode, lowest correction, plain bytes) draws of the same
 * words, one of each size: every square of it, four to a digit. */
const THEIRS: [number, string, string][] = [
  [
    21,
    'Aye',
    'fe5bfc16906eb2bb74a5dba8aec14d07faafe01f00d363b1451365a31bdba09128a88058c3fa14d04bb9ba13bdd483ee9a23058d4fe98f' +
      '0',
  ],
  [
    29,
    'https://sporefall.hypnodroid.com/',
    'fec1fbfc1019506ea7cabb75a1a5dbaf452ec1251907faaaafe00ac900f286fce9ca0cfc5cc0c16da13e2c187d0596063a091f5fa9def7' +
      'b190e25f313dd3616e4babd669282b51ea47afdefe0077547ff873eb5048231bba0a6fb5d7dc666ead1a4b05a456afeaa3950',
  ],
  [
    29,
    'https://sporefall.hypnodroid.com/?join=K7QX',
    'fe2773fc1709106ea0d6bb749445dbaeba2ec1549d07faaaafe0161800d31d8bb406d77279873d1c0af93064fb1575ee4a4e023a5019f6' +
      '0adeda12ab4c13e2623a6dcf0aa65816f6396c39fa004b6c5ffa1a2a5044931dba29ef85d5f017ae8a063b0598b52fede4890',
  ],
  [
    33,
    'https://sporefall.hypnodroid.com/betas/pr-519/?join=K7QX',
    'fe41953fc16c17106e9ca32bb75a1d35dba2f512ec153d5107faaaaafe001a1a00fbeb73d50e60fa91c5f610394f3e52f2486506a5c389' +
      '7ac90ccf1d0be5001a0c040faaca997460fc92ffc67b995dba67e445751d1d96497f892eda1f2af520d92e2ca2ebcbfc80403e457fae6a' +
      '6b504640b1cbad042fcdd57fe65eea9f1b89059b5e5cfecaebc90',
  ],
  [
    37,
    'https://sporefall.hypnodroid.com/betas/the-longest-name-anybody-gave-a-beta-yet/?join=K7QX',
    'fe2df1c3fc152c77d06e82e38ebb75d984c5dba42390aec16f912d07faaaaaafe00e53b100fbd26a6553a757e84b89b8630e3b1a160c47' +
      'a976a42f6e86535c96183ae7b8c0fe8217e1f9535042e6ed0f65e829b9b9c3a48f73981e771ff6a51f6bb0704894a9bee63974feb654e6' +
      '016e70dbc6bccb71ea4aa299e93f3730191c5a1b3aa63efe00703c9c53fbe428aaf046738110bad1d3ffa5d776def6eea1e9045f059b2c' +
      '1e1fe8b42e378',
  ],
]
const digits = (square: Square): string => (square.flat().map(Number).join('') + '000').match(/.{4}/g)!.map((four) => parseInt(four, 2).toString(16)).join('')
const link = (code: string): string => `https://sporefall.hypnodroid.com/?join=${code}`

/** How many light squares a camera wants on every side of it. */
const EDGE = 4

describe('the picture', () => {
  it.each(THEIRS)('%i squares wide, of %s: another maker draws the same', (wide, text, theirs) => {
    const square = squareOf(text)!
    expect(square).toHaveLength(wide)
    expect(square.every((row) => row.length === wide)).toBe(true)
    expect(digits(square)).toBe(theirs)
  })

  it('takes the smallest size that holds the words, and none for more than the largest does', () => {
    const wide = (n: number): number | undefined => squareOf('x'.repeat(n))?.length
    expect([0, 1, 17, 18, 32, 33, 53, 54, 78, 79, 106].map(wide)).toEqual([21, 21, 21, 25, 25, 29, 29, 33, 33, 37, 37])
    expect([107, 5000].map(wide)).toEqual([undefined, undefined])
  })

  it('counts bytes, not letters: a name with a mask on it is longer than it looks', () => {
    expect(squareOf('🎯'.repeat(26))!).toHaveLength(37)
    expect(squareOf('🎯'.repeat(27))).toBeUndefined()
  })

  it('every way of turning it over is another picture, and it takes one of them', () => {
    const ways = [0, 1, 2, 3, 4, 5, 6, 7].map((mask) => digits(squareOf(link('K7QX'), mask)!))
    expect(new Set(ways).size).toBe(8)
    expect(ways).toContain(digits(squareOf(link('K7QX'))!))
  })

  it('is drawn dark on light, square for square, with the light edge a camera needs', () => {
    const square = squareOf(link('K7QX'))!
    const svg = drawSquare(square)
    const n = square.length + 2 * EDGE
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${n} ${n}`)
    const [ground, ink] = [...svg.children]
    expect([ground.getAttribute('width'), ground.getAttribute('height')]).toEqual([`${n}`, `${n}`])
    const inked = [...ink.getAttribute('d')!.matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map(([, x, y]) => `${+x - EDGE},${+y - EDGE}`)
    expect(inked).toEqual(square.flatMap((row, y) => row.flatMap((on, x) => (on ? [`${x},${y}`] : []))))
    const bright = (el: Element): number => parseInt(el.getAttribute('fill')!.slice(1, 3), 16)
    expect(bright(ground) - bright(ink)).toBeGreaterThan(200)
  })
})

describe('in the lobby', () => {
  const crew = (n: number) => Array.from({ length: n }, (_, slot) => ({ slot, name: `Hand ${slot + 1}` }))
  const room = (isHost = true, linkTo: ((code: string) => string) | null = link) => {
    const root = document.body.appendChild(document.createElement('div'))
    const ui = createLobbyUi(root, isHost, undefined, undefined, linkTo ?? undefined)
    const el = root.querySelector<HTMLElement>('[data-role=square-code]')!
    const shown = (): string | undefined => el.querySelector('path')?.getAttribute('d') ?? undefined
    const off = (): boolean => el.classList.contains('sf-page__square--off')
    return { ui, el, shown, off }
  }
  const ink = (code: string): string => drawSquare(squareOf(link(code))!).querySelector('path')!.getAttribute('d')!

  it('comes with the code, and leads where the code does; a new code has a new one', () => {
    const { ui, el, shown, off } = room()
    expect(shown()).toBeUndefined()
    ui.setRoomCode('K7QX')
    expect(shown()).toBe(ink('K7QX'))
    expect(off()).toBe(false)
    ui.setRoomCode('M3WT')
    expect(shown()).toBe(ink('M3WT'))
    expect(el.childElementCount).toBe(1)
  })

  it('goes dark when the last place is taken, keeps its own, and is lit when somebody leaves', () => {
    const { ui, shown, off } = room()
    ui.setPlayers(crew(MAX_PLAYERS)) // took their seats before the code came
    ui.setRoomCode('K7QX')
    expect([off(), shown()]).toEqual([true, ink('K7QX')])
    ui.setPlayers(crew(MAX_PLAYERS - 1))
    expect(off()).toBe(false)
    ui.setPlayers(crew(MAX_PLAYERS))
    expect([off(), shown()]).toEqual([true, ink('K7QX')])
  })

  it('is dark while the door is shut: a camera does not read “back in a moment”', () => {
    const { ui, off } = room()
    ui.setRoomShut(true)
    ui.setRoomCode('K7QX')
    expect(off()).toBe(true)
    ui.setRoomShut(false)
    expect(off()).toBe(false)
    ui.setPlayers(crew(MAX_PLAYERS))
    ui.setRoomShut(true)
    ui.setRoomShut(false)
    expect(off(), 'open, but full').toBe(true)
  })

  it('is nowhere without a link, with one that is too long for it, or for a friend', () => {
    for (const { ui, shown } of [room(true, null), room(true, () => `https://${'x'.repeat(120)}`)]) {
      ui.setRoomCode('K7QX')
      expect(shown()).toBeUndefined()
    }
    const friend = room(false, null)
    friend.ui.setPlayers(crew(2), 1)
    expect(friend.shown()).toBeUndefined()
  })
})
