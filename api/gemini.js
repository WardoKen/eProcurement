// Relays the backend's Gemini requests to Google from a US region.
//
// Google refuses Gemini API calls from the backend's Render servers in
// Singapore ("User location is not supported for the API use"), even though
// Singapore is a supported country. Vercel runs this function in the region
// set in vercel.json, so the backend sets GEMINI_PROXY_URL to
// https://<frontend>/api/gemini and its Gemini requests leave from here.
//
// The backend's request arrives as /api/gemini/v1beta/models/<model>:generateContent
// (vercel.json rewrites it to ?path=...). Only generateContent is relayed, and
// only with the shared secret GEMINI_PROXY_SECRET, so nobody else can use this
// function. The Gemini API key itself stays on the backend and passes through.
import { timingSafeEqual } from 'node:crypto'

const UPSTREAM = 'https://generativelanguage.googleapis.com'
const ALLOWED_PATH = /^v1(beta)?\/models\/[\w.-]+:generateContent$/

// Errors in Google's own shape, so the backend's SDK reports them the same way.
function errorResponse(code, status, message) {
  return Response.json({ error: { code, status, message } }, { status: code })
}

function secretMatches(given, expected) {
  const a = Buffer.from(given || '')
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

function requestedPath(request) {
  const url = new URL(request.url)
  return url.searchParams.get('path') || url.pathname.replace(/^\/api\/gemini\/?/, '')
}

export async function POST(request) {
  const expected = process.env.GEMINI_PROXY_SECRET
  if (!expected) {
    return errorResponse(503, 'UNAVAILABLE', 'The Gemini proxy is not configured (GEMINI_PROXY_SECRET is not set).')
  }
  if (!secretMatches(request.headers.get('x-proxy-secret'), expected)) {
    return errorResponse(401, 'UNAUTHENTICATED', 'Missing or wrong proxy secret.')
  }
  const path = requestedPath(request)
  if (!ALLOWED_PATH.test(path)) {
    return errorResponse(404, 'NOT_FOUND', 'Only generateContent is relayed.')
  }
  const apiKey = request.headers.get('x-goog-api-key')
  if (!apiKey) {
    return errorResponse(401, 'UNAUTHENTICATED', 'Missing Gemini API key.')
  }

  let upstream
  try {
    upstream = await fetch(`${UPSTREAM}/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: await request.text(),
    })
  } catch (error) {
    return errorResponse(502, 'UNAVAILABLE', `Could not reach Gemini: ${error.message}`)
  }
  return new Response(await upstream.text(), {
    status: upstream.status,
    headers: { 'content-type': upstream.headers.get('content-type') || 'application/json' },
  })
}
