import { describe, expect, it } from 'vitest'
import { readReason, whyNot, whyOver } from './whyOver'

const line = (text: string, hint = '') => ({ who: [], text, hint })

describe('why a run is over for them', () => {
  // Every reason a host of ours gives (netHost.ts), word for word.
  it.each([
    ['Away too long. Join again to start fresh', line('Away too long', 'Join again to start fresh')],
    ['You died while away. Join again to start fresh', line('You died while away', 'Join again to start fresh')],
    ["You're playing on another screen", line("You're playing on another screen")],
    ['version mismatch — update the game', line('Version mismatch', 'Update the game')],
    ['lobby full', line('Lobby full')],
  ])('%s', (reason, said) => expect(whyOver(reason)).toEqual(said))

  it('splits once: what happened stays short, all the rest is what to do', () => {
    expect(whyOver('Shut. Come back at ten. Bring Odile')).toEqual(line('Shut', 'Come back at ten. Bring Odile'))
  })

  it.each(['Full.', 'v2.1 only', 'half-empty', '. ', '— '])('does not split %j into nothing and something', (reason) => {
    expect(whyOver(reason)).toMatchObject({ hint: '' })
    expect(whyOver(reason)!.text.toLowerCase()).toBe(reason.toLowerCase())
  })

  it('says nothing when nobody gave a reason', () => expect(whyOver('')).toBeNull())
})

describe('why they do not get in', () => {
  it.each([
    ['lobby full', 'Lobby full'],
    ['version mismatch — update the game', 'Version mismatch. Update the game'],
    ['Away too long. Join again to start fresh', 'Away too long. Join again to start fresh'],
    ['', 'The host turned you away'],
  ])('%j', (reason, said) => expect(whyNot(reason)).toBe(said))
})

describe('a reason from a stranger', () => {
  it.each([undefined, null, 7, {}, ['lobby full'], { toString: () => 'lobby full' }, true])('%j is none', (reason) => {
    expect(readReason(reason)).toBe('')
  })

  it('is one line, however it was sent', () => {
    expect(readReason('  lobby\r\n\n full\t')).toBe('lobby full')
    expect(readReason(' \n ')).toBe('')
  })

  it('cannot push the buttons off the screen', () => {
    const said = readReason('no '.repeat(4000))
    expect(said.length).toBeLessThanOrEqual(160)
    expect(said.endsWith(' no…')).toBe(true)
    expect(readReason('n'.repeat(160))).toBe('n'.repeat(160))
  })
})
