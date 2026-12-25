import { describe, expect, it } from 'vitest'
import type { Env } from './env'
import { route } from './router'

/** An Env whose ROOM namespace records which room names reached a Durable Object. */
const envSpy = () => {
  const reached: string[] = []
  const env = {
    ROOM: {
      idFromName: (name: string) => name,
      get: (id: string) => ({
        fetch: async () => {
          reached.push(id)
          return new Response('to the room', { status: 200 })
        },
      }),
    },
    ASSETS: { fetch: async () => new Response('asset') },
  } as unknown as Env
  return { env, reached }
}

const wsAt = (path: string) => new Request(`https://sporefall.example${path}`, { headers: { Upgrade: 'websocket' } })

describe('route /ws/:room — room names are checked at the boundary', () => {
  it.each(['car', 'online-K7QX', 'betas-path~car', 'pr-12~online-ZZ22', 'a'.repeat(64)])('serves %j', async (room) => {
    const { env, reached } = envSpy()
    const res = await route(wsAt(`/ws/${encodeURIComponent(room)}`), env)
    expect(res.status).toBe(200)
    expect(reached).toEqual([room])
  })

  it.each([
    ['empty', '/ws/'],
    ['65 characters', `/ws/${'a'.repeat(65)}`],
    ['a space', `/ws/${encodeURIComponent('my room')}`],
    ['a slash', `/ws/${encodeURIComponent('a/b')}`],
    ['two slugs', `/ws/${encodeURIComponent('x~y~car')}`],
    ['an upper-case slug', `/ws/${encodeURIComponent('Beta~car')}`],
    ['a dot', '/ws/car.'],
    ['an emoji', `/ws/${encodeURIComponent('car🙂')}`],
    ['a malformed escape', '/ws/%E0%A4%A'],
  ])('refuses %s with 400 before any Durable Object exists', async (_label, path) => {
    const { env, reached } = envSpy()
    const res = await route(wsAt(path), env)
    expect(res.status).toBe(400)
    expect(reached).toEqual([])
  })
})

/** The real asset store: serves what the deploy holds, 404s the rest, and (like
 * the real one) refuses a request whose body was already read. */
const site = () => {
  const files: Record<string, string> = { '/': 'the game', '/assets/index-abc123.js': 'script', '/ota/1.zip': 'bundle' }
  const env = {
    ASSETS: {
      fetch: async (req: Request) => {
        if (req.bodyUsed) throw new TypeError('body already used')
        if (req.body) await req.text()
        const body = files[new URL(req.url).pathname]
        return body === undefined
          ? new Response(null, { status: 404, headers: { 'cache-control': 'public, max-age=31536000, immutable' } })
          : new Response(body, { headers: { 'cache-control': 'from-the-store' } })
      },
    },
    REVIEW_IMAGES: { get: async () => null, getWithMetadata: async () => ({ value: null, metadata: null }) },
    WORLDS: { get: async () => null, getWithMetadata: async () => ({ value: null, metadata: null }) },
    BETAS: { get: async () => null, getWithMetadata: async () => ({ value: null, metadata: null }) },
  } as unknown as Env
  return (path: string, init?: RequestInit) => route(new Request(`https://sporefall.example${path}`, init), env)
}

describe('a path that is not in this deploy', () => {
  it.each([
    '/assets/index-gone.js',
    '/assets/browserAll-DaU7EKvB.js?v=1',
    '/assets/',
    '/assets/deep/er.css',
    '/ota/9.zip',
  ])('%s is a 404 nobody may keep, for a page load too', async (path) => {
    for (const mode of ['navigate', 'cors', 'no-cors']) {
      const res = await site()(path, { headers: { 'sec-fetch-mode': mode } })
      expect(res.status).toBe(404)
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(await res.text()).not.toContain('the game')
    }
  })

  it.each(['/anything', '/deep/link?state=x', '/assetsfoo', '/assets', '/themes/gone.png', '/%E0%A4%A', '//evil.example/x'])(
    '%s opens the game',
    async (path) => {
      const res = await site()(path)
      expect(res.status).toBe(200)
      expect(await res.text()).toBe('the game')
    },
  )

  it.each(['/assets/index-abc123.js', '/ota/1.zip', '/'])('%s exists, so the store answers untouched', async (path) => {
    const res = await site()(path)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('from-the-store')
  })

  it('a POST to nowhere is refused, not a crash', async () => {
    expect((await site()('/anything', { method: 'POST', body: 'x' })).status).toBe(405)
    expect((await site()('/assets/gone.js', { method: 'POST', body: 'x' })).status).toBe(404)
  })

  it.each(['/review/gone.png', '/state/aaaaaaaaaaaaaaaa', '/betas/nope/', '/betas/nope/assets/x.js'])(
    '%s still never opens the game',
    async (path) => {
      const res = await site()(path)
      expect(res.status).toBeGreaterThanOrEqual(400)
      expect(await res.text()).not.toBe('the game')
    },
  )
})
