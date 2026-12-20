import type { Endpoint, PayloadRequest } from 'payload'

const DEFAULT_AI_ENGINE_URL = 'http://127.0.0.1:8000'
const AI_ENGINE_TIMEOUT_MS = 75_000
const MAX_BODY_BYTES = 32 * 1024
const MAX_PROMPT_LENGTH = 5000

class InvalidRequestBodyError extends Error {}
class RequestBodyTooLargeError extends Error {}

type DraftMetadata = {
  id: string
  title: string
  slug: string
  status: 'draft'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

function errorResponse(status: number, error: string, message: string): Response {
  return jsonResponse({ success: false, error, message }, status)
}

async function readRequestBody(req: PayloadRequest): Promise<string> {
  const contentLength = req.headers.get('content-length')
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > MAX_BODY_BYTES) {
    throw new RequestBodyTooLargeError()
  }

  const reader = req.body?.getReader()
  if (!reader) throw new InvalidRequestBodyError()

  const chunks: Uint8Array[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > MAX_BODY_BYTES) throw new RequestBodyTooLargeError()
      chunks.push(value)
    }
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) throw error
    throw new InvalidRequestBodyError()
  } finally {
    reader.releaseLock()
  }

  const body = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body)
  } catch {
    throw new InvalidRequestBodyError()
  }
}

async function parsePrompt(req: PayloadRequest): Promise<string> {
  const contentType = req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') throw new InvalidRequestBodyError()

  let body: unknown
  try {
    body = JSON.parse(await readRequestBody(req))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) throw error
    throw new InvalidRequestBodyError()
  }

  if (!isRecord(body) || Object.keys(body).length !== 1 || !('prompt' in body)) {
    throw new InvalidRequestBodyError()
  }

  const prompt = body.prompt
  if (
    typeof prompt !== 'string' ||
    prompt.trim().length === 0 ||
    prompt.length > MAX_PROMPT_LENGTH
  ) {
    throw new InvalidRequestBodyError()
  }

  return prompt.trim()
}

function validDraftMetadata(value: unknown): value is DraftMetadata {
  if (!isRecord(value)) return false
  return (
    (typeof value.id === 'string' || typeof value.id === 'number') &&
    String(value.id).length > 0 &&
    typeof value.title === 'string' &&
    value.title.length > 0 &&
    typeof value.slug === 'string' &&
    value.slug.length > 0 &&
    value.status === 'draft'
  )
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) return false
  return error.name === 'AbortError' || error.name === 'TimeoutError'
}

function mapAIEngineError(status: number): Response {
  if (status === 401) {
    return errorResponse(
      502,
      'ai_engine_authentication_failed',
      'AI generation service authentication failed.',
    )
  }
  if (status === 409) {
    return errorResponse(
      409,
      'draft_conflict',
      'A draft with this slug already exists. Try a more specific prompt.',
    )
  }
  if (status === 422) {
    return errorResponse(422, 'invalid_prompt', 'The prompt could not be validated.')
  }
  if (status === 503) {
    return errorResponse(503, 'generation_unavailable', 'AI generation is temporarily unavailable.')
  }
  if (status === 504) {
    return errorResponse(504, 'generation_timeout', 'Page generation timed out. Please try again.')
  }
  return errorResponse(
    502,
    'generation_failed',
    'AI could not generate this page. Please try again or adjust your prompt.',
  )
}

async function generatePageDraft(req: PayloadRequest): Promise<Response> {
  if (!req.user) {
    return errorResponse(401, 'unauthorized', 'Sign in to Payload Admin to generate a draft.')
  }

  let prompt: string
  try {
    prompt = await parsePrompt(req)
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return errorResponse(413, 'request_too_large', 'The prompt request is too large.')
    }
    return errorResponse(422, 'invalid_request', 'Provide a valid, non-empty prompt.')
  }

  const internalSecret = process.env.NOVA_AI_INTERNAL_SECRET
  if (!internalSecret) {
    return errorResponse(503, 'generation_unavailable', 'AI generation is not configured.')
  }

  const aiEngineURL = (process.env.AI_ENGINE_URL || DEFAULT_AI_ENGINE_URL).replace(/\/+$/, '')
  const timeoutSignal = AbortSignal.timeout(AI_ENGINE_TIMEOUT_MS)

  let response: Response
  try {
    response = await fetch(`${aiEngineURL}/generate-page-draft`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${internalSecret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt }),
      cache: 'no-store',
      signal: timeoutSignal,
    })
  } catch (error) {
    if (timeoutSignal.aborted || isTimeoutError(error)) {
      return errorResponse(
        504,
        'generation_timeout',
        'Page generation timed out. Please try again.',
      )
    }
    return errorResponse(
      503,
      'generation_unavailable',
      'Could not connect to the AI generation service.',
    )
  }

  if (!response.ok) return mapAIEngineError(response.status)

  let body: unknown
  try {
    body = await response.json()
  } catch {
    return errorResponse(502, 'invalid_ai_response', 'AI generation returned an invalid response.')
  }

  if (!isRecord(body) || body.success !== true || !validDraftMetadata(body.draft)) {
    return errorResponse(502, 'invalid_ai_response', 'AI generation returned an invalid draft.')
  }

  const draft: DraftMetadata = {
    id: String(body.draft.id),
    title: body.draft.title,
    slug: body.draft.slug,
    status: 'draft',
  }

  return jsonResponse({ success: true, draft }, 200)
}

export const aiPageBuilderEndpoint: Omit<Endpoint, 'root'> = {
  path: '/ai-page-builder/generate',
  method: 'post',
  handler: generatePageDraft,
}
