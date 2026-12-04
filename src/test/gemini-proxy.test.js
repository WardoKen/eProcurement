// The Vercel function that relays the backend's Gemini calls (api/gemini.js).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '../../api/gemini.js'

const PATH = 'v1beta/models/gemini-3.5-flash-lite:generateContent'

function relayRequest({ path = PATH, secret = 's3cret', apiKey = 'key-1', viaRewrite = true } = {}) {
  const url = viaRewrite
    ? `https://app.example/api/gemini?path=${encodeURIComponent(path)}`
    : `https://app.example/api/gemini/${path}`
  const headers = { 'content-type': 'application/json' }
  if (secret) headers['x-proxy-secret'] = secret
  if (apiKey) headers['x-goog-api-key'] = apiKey
  return new Request(url, { method: 'POST', headers, body: '{"contents":[]}' })
}

describe('Gemini relay', () => {
  let fetchMock

  beforeEach(() => {
    vi.stubEnv('GEMINI_PROXY_SECRET', 's3cret')
    fetchMock = vi.fn(async () => new Response('{"candidates":[]}', {
      status: 200, headers: { 'content-type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('passes generateContent on to Google with the API key and body', async () => {
    const response = await POST(relayRequest())

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('{"candidates":[]}')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`https://generativelanguage.googleapis.com/${PATH}`)
    expect(init.headers['x-goog-api-key']).toBe('key-1')
    expect(init.body).toBe('{"contents":[]}')
    expect(init.headers).not.toHaveProperty('x-proxy-secret')
  })

  it('reads the path from the URL when it was not rewritten', async () => {
    const response = await POST(relayRequest({ viaRewrite: false }))

    expect(response.status).toBe(200)
    expect(fetchMock.mock.calls[0][0]).toBe(`https://generativelanguage.googleapis.com/${PATH}`)
  })

  it("returns Google's error unchanged", async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"error":{"code":429}}', { status: 429 }))

    const response = await POST(relayRequest())

    expect(response.status).toBe(429)
    expect(await response.json()).toEqual({ error: { code: 429 } })
  })

  it('refuses a request without the right secret', async () => {
    expect((await POST(relayRequest({ secret: '' }))).status).toBe(401)
    expect((await POST(relayRequest({ secret: 'wrong!' }))).status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses everything when no secret is configured', async () => {
    vi.stubEnv('GEMINI_PROXY_SECRET', '')

    const response = await POST(relayRequest())

    expect(response.status).toBe(503)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('relays only generateContent', async () => {
    for (const path of ['v1beta/models', 'v1beta/files', 'v1beta/models/x:streamGenerateContent', '../evil']) {
      expect((await POST(relayRequest({ path }))).status).toBe(404)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a request without an API key', async () => {
    expect((await POST(relayRequest({ apiKey: '' }))).status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports when Google cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new Error('connect ETIMEDOUT'))

    const response = await POST(relayRequest())

    expect(response.status).toBe(502)
    expect((await response.json()).error.message).toContain('ETIMEDOUT')
  })
})
