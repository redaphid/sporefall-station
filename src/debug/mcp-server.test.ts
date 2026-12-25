// Adversarial coverage for the MCP debug surface (tools/mcp-debug/server.ts).
// This is the seam a live agent drives, so the tests go through the MCP SDK's
// own client over an in-memory transport — the same call path a real client
// takes — with a fake `raw(verb)` underneath:
//   1. a verb that throws is an ERROR REPLY (`isError: true`), never a payload
//      string a client's JSON.parse would choke on;
//   2. a non-Error throw still produces a readable, non-`[object Object]` message;
//   3. the typed behavior tools build the exact verb line, params forwarded;
//   4. a prototype-tainted `set_behavior` params string is rejected by the real
//      verb layer and surfaces as `isError: true` — no crash, no pollution.

import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { buildMcpServer } from '../../tools/mcp-debug/server'
import { spawnNpc } from '../game/populate'
import { createWorld } from '../game/world'
import { runVerb } from './verbs'

type Raw = (verb: string) => Promise<string>

let open: Array<() => Promise<void>> = []
afterEach(async () => {
  await Promise.all(open.map((close) => close()))
  open = []
})

/** Mount the real server over an in-memory pair. `raw` is the fake bridge below
 * it; every verb it receives is recorded so a test can assert the exact line. */
const mount = async (raw: Raw): Promise<{ client: Client; calls: string[] }> => {
  const calls: string[] = []
  const server = buildMcpServer(async (verb) => {
    calls.push(verb)
    return raw(verb)
  })
  const client = new Client({ name: 'mcp-server-test', version: '0.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  open.push(async () => {
    await client.close()
    await server.close()
  })
  return { client, calls }
}

const textOf = (result: unknown): string => {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content ?? []
  return content.map((b) => b.text ?? '').join('')
}

describe('MCP debug server: error path', () => {
  it('marks a throwing verb as isError, not a text payload a client would JSON.parse', async () => {
    const { client } = await mount(async () => {
      throw new Error('no game "g1" connected')
    })
    const res = await client.callTool({ name: 'game_state', arguments: {} })
    expect(res.isError).toBe(true)
    expect(textOf(res)).toBe('ERROR: no game "g1" connected')
  })

  it('keeps a resolving verb as a normal (falsy-isError) payload', async () => {
    const payload = JSON.stringify({ tick: 7, seed: 42, counts: { npc: 1 } })
    const { client } = await mount(async () => payload)
    const res = await client.callTool({ name: 'game_state', arguments: {} })
    expect(res.isError).toBeFalsy()
    expect(JSON.parse(textOf(res))).toEqual({ tick: 7, seed: 42, counts: { npc: 1 } })
  })

  it('serializes a non-Error throw instead of rendering [object Object]', async () => {
    const { client } = await mount(() => Promise.reject({ code: 'E_BRIDGE', detail: 'hub down' }))
    const res = await client.callTool({ name: 'events', arguments: {} })
    expect(res.isError).toBe(true)
    expect(textOf(res)).toContain('E_BRIDGE')
    expect(textOf(res)).not.toContain('[object Object]')
  })

  it('surfaces a thrown string verbatim', async () => {
    const { client } = await mount(() => Promise.reject('plain string failure'))
    const res = await client.callTool({ name: 'events', arguments: {} })
    expect(res.isError).toBe(true)
    expect(textOf(res)).toBe('ERROR: plain string failure')
  })
})

describe('MCP debug server: typed behavior tools', () => {
  it('builds setBehavior with the params JSON forwarded verbatim', async () => {
    const { client, calls } = await mount(async () => JSON.stringify({ ok: true }))
    await client.callTool({
      name: 'set_behavior',
      arguments: { entity: 12, behavior: 'patrol', params: '{"waypoints":[{"x":10,"y":11}]}' },
    })
    expect(calls).toEqual(['setBehavior 12 patrol {"waypoints":[{"x":10,"y":11}]}'])
  })

  it('omits params when none is supplied', async () => {
    const { client, calls } = await mount(async () => JSON.stringify({ ok: true }))
    await client.callTool({ name: 'set_behavior', arguments: { entity: 3, behavior: 'basic' } })
    expect(calls).toEqual(['setBehavior 3 basic'])
  })

  it('exposes behaviors as a one-liner onto the verb', async () => {
    const { client, calls } = await mount(async () => JSON.stringify({ patrol: { about: 'walks' } }))
    const res = await client.callTool({ name: 'behaviors', arguments: {} })
    expect(calls).toEqual(['behaviors'])
    expect(res.isError).toBeFalsy()
    expect(JSON.parse(textOf(res))).toEqual({ patrol: { about: 'walks' } })
  })
})

describe('MCP debug server: adversarial params', () => {
  it('surfaces a __proto__-bearing params rejection as isError, with no pollution', async () => {
    const world = createWorld(12345, 1)
    const npc = spawnNpc(world, 'warden', 5, 5)
    // Delegate to the REAL verb layer, so the rejection is genuine rather than a
    // fake throwing on cue.
    const { client } = await mount(async (verb) => runVerb(world, verb))

    const res = await client.callTool({
      name: 'set_behavior',
      arguments: { entity: npc.id, behavior: 'patrol', params: '{"__proto__":{"polluted":true}}' },
    })

    expect(res.isError).toBe(true)
    expect(textOf(res)).toMatch(/forbidden key/)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})
