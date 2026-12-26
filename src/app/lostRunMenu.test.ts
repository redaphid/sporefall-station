import { describe, expect, it } from 'vitest'
import { lostRunMenu } from './lostRunMenu'

describe('the menu that comes up by itself', () => {
  it('comes with the end of the run, and goes when the run is back', () => {
    const menu = { open: false }
    const lost = lostRunMenu(menu)
    lost('reconnecting', false)
    expect(menu.open).toBe(false)
    lost('ended', true)
    expect(menu.open).toBe(true)
    lost('lobby', false)
    lost('starting', false)
    expect(menu.open).toBe(true) // nothing to see yet
    lost('playing', false)
    expect(menu.open).toBe(false)
  })

  it('stays when the player had opened it, however often the line drops', () => {
    const menu = { open: true }
    const lost = lostRunMenu(menu)
    for (let i = 0; i < 3; i++) {
      lost('ended', true)
      lost('playing', false)
      expect(menu.open).toBe(true)
    }
  })

  it('told twice that the run is over, it still knows whose menu it is', () => {
    const menu = { open: false }
    const lost = lostRunMenu(menu)
    lost('ended', true)
    lost('rejected', true)
    lost('playing', false)
    expect(menu.open).toBe(false)
  })

  it('a menu opened after the run came back is left alone', () => {
    const menu = { open: false }
    const lost = lostRunMenu(menu)
    lost('ended', true)
    lost('playing', false)
    menu.open = true
    lost('reconnecting', false)
    lost('playing', false)
    expect(menu.open).toBe(true)
  })
})
