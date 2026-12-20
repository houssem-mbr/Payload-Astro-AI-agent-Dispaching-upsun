import type { PayloadRequest } from 'payload'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { aiPageBuilderEndpoint } from '@/endpoints/ai-page-builder'

const internalSecret = 'test-only-internal-secret'
const prompt = 'Create an About Us page for a design studio.'

function makeRequest(
  body: string,
  options: { authenticated?: boolean; contentType?: string } = {},
): PayloadRequest {
  const headers = new Headers()
  if (options.contentType !== '') {
    headers.set('content-type', options.contentType ?? 'application/json')
  }

  const request = new Request('http://localhost/api/ai-page-builder/generate', {
    method: 'POST',
    headers,
    body,
  })

  Object.assign(request, {
    user: options.authenticated === false ? undefined : { id: 'admin-user' },
  })
  return request as PayloadRequest
}

async function postPrompt(req: PayloadRequest): Promise<Response> {
  return aiPageBuilderEndpoint.handler(req)
}

function successfulEngineResponse() {
  return Response.json(
    {
      success: true,
      draft: {
        id: 'draft-id',
        title: 'About the Studio',
        slug: 'about-the-studio',
        status: 'draft',
      },
    },
    { status: 200 },
  )
}

describe('POST /api/ai-page-builder/generate', () => {
  beforeEach(() => {
    vi.stubEnv('AI_ENGINE_URL', 'http://127.0.0.1:8000')
    vi.stubEnv('NOVA_AI_INTERNAL_SECRET', internalSecret)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('rejects unauthenticated Payload users before contacting the AI Engine', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const response = await postPrompt(
      makeRequest(JSON.stringify({ prompt }), {
        authenticated: false,
      }),
    )

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({
      success: false,
      error: 'unauthorized',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['malformed JSON', '{'],
    ['empty prompt', JSON.stringify({ prompt: '   ' })],
    ['extra properties', JSON.stringify({ prompt, isAdmin: true })],
    ['missing prompt', JSON.stringify({})],
    ['prompt over limit', JSON.stringify({ prompt: 'x'.repeat(5001) })],
  ])('rejects %s', async (_label, body) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const response = await postPrompt(makeRequest(body))

    expect(response.status).toBe(422)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails closed when the AI Engine secret is not configured', async () => {
    vi.stubEnv('NOVA_AI_INTERNAL_SECRET', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const response = await postPrompt(makeRequest(JSON.stringify({ prompt })))

    expect(response.status).toBe(503)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('forwards a validated prompt server-side and returns created draft metadata', async () => {
    const fetchMock = vi.fn().mockResolvedValue(successfulEngineResponse())
    vi.stubGlobal('fetch', fetchMock)

    const response = await postPrompt(makeRequest(JSON.stringify({ prompt })))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      success: true,
      draft: {
        id: 'draft-id',
        title: 'About the Studio',
        slug: 'about-the-studio',
        status: 'draft',
      },
    })
    expect(fetchMock).toHaveBeenCalledOnce()

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:8000/generate-page-draft')
    expect(options.method).toBe('POST')
    expect(new Headers(options.headers).get('authorization')).toBe(`Bearer ${internalSecret}`)
    expect(JSON.parse(String(options.body))).toEqual({ prompt })
    expect(options.signal).toBeInstanceOf(AbortSignal)
  })

  it.each([
    [401, 502, 'ai_engine_authentication_failed'],
    [409, 409, 'draft_conflict'],
    [422, 422, 'invalid_prompt'],
    [502, 502, 'generation_failed'],
    [503, 503, 'generation_unavailable'],
    [504, 504, 'generation_timeout'],
  ])('sanitizes AI Engine HTTP %i', async (engineStatus, expectedStatus, errorCode) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { detail: 'internal stack trace and secret must not escape' },
          { status: engineStatus },
        ),
      )
    vi.stubGlobal('fetch', fetchMock)

    const response = await postPrompt(makeRequest(JSON.stringify({ prompt })))
    const body = await response.text()

    expect(response.status).toBe(expectedStatus)
    expect(body).toContain(errorCode)
    expect(body).not.toContain('internal stack trace')
    expect(body).not.toContain(internalSecret)
  })

  it('maps connection failures and timeouts to sanitized responses', async () => {
    const failure = new Error('private connection details')
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(failure)
      .mockRejectedValueOnce(new DOMException('private timeout details', 'TimeoutError'))
    vi.stubGlobal('fetch', fetchMock)

    const response = await postPrompt(makeRequest(JSON.stringify({ prompt })))
    const timeoutResponse = await postPrompt(makeRequest(JSON.stringify({ prompt })))

    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain('private connection details')
    expect(timeoutResponse.status).toBe(504)
    expect(await timeoutResponse.text()).not.toContain('private timeout details')
  })

  it('rejects an invalid successful response without returning its content', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json(
        {
          success: true,
          draft: {
            id: 'draft-id',
            title: 'Bad response',
            slug: 'bad-response',
            status: 'published',
          },
        },
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const response = await postPrompt(makeRequest(JSON.stringify({ prompt })))

    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ error: 'invalid_ai_response' })
  })
})
