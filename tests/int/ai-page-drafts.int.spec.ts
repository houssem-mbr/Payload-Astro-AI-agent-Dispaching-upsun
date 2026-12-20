import type { PayloadRequest } from 'payload'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clearAIDraftPublishedAt } from '@/collections/Pages'
import { aiPageDraftsEndpoint } from '@/endpoints/ai-page-drafts'

const serviceSecret = 'test-only-nova-secret'

const validPage = {
  title: 'About our company',
  slug: 'about-our-company',
  excerpt: 'A short introduction.',
  introduction: 'Introduction paragraph.',
  sections: [
    {
      heading: 'What we do',
      body: 'Our company description.',
    },
  ],
  call_to_action: 'Contact our team.',
  seo_title: 'About our company',
  meta_description: 'Learn more about our company.',
}

function makeRequest(body: string, options: { authorization?: string; contentType?: string } = {}) {
  const headers = new Headers()
  if (options.authorization) {
    headers.set('authorization', options.authorization)
  }
  if (options.contentType !== '') {
    headers.set('content-type', options.contentType ?? 'application/json')
  }

  const request = new Request('http://localhost/api/pages/ai-drafts', {
    method: 'POST',
    headers,
    body,
  })

  const payload = {
    find: vi.fn().mockResolvedValue({ docs: [] }),
    create: vi.fn().mockResolvedValue({
      id: 'draft-id',
      title: validPage.title,
      slug: validPage.slug,
      _status: 'draft',
    }),
  }

  Object.assign(request, { payload, context: {} })

  return {
    req: request as unknown as PayloadRequest,
    payload,
  }
}

function requestBody(page: Record<string, unknown> = validPage): string {
  return JSON.stringify({ page })
}

async function postDraft(req: PayloadRequest): Promise<Response> {
  return aiPageDraftsEndpoint.handler(req)
}

describe('POST /api/pages/ai-drafts', () => {
  beforeEach(() => {
    vi.stubEnv('NOVA_AI_SERVICE_SECRET', serviceSecret)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('rejects a missing authorization header', async () => {
    const { req, payload } = makeRequest(requestBody())

    const response = await postDraft(req)

    expect(response.status).toBe(401)
    expect(payload.find).not.toHaveBeenCalled()
    expect(payload.create).not.toHaveBeenCalled()
  })

  it('rejects an invalid bearer token', async () => {
    const { req, payload } = makeRequest(requestBody(), {
      authorization: 'Bearer wrong-token',
    })

    const response = await postDraft(req)

    expect(response.status).toBe(401)
    expect(payload.create).not.toHaveBeenCalled()
  })

  it('fails closed when the service secret is not configured', async () => {
    vi.stubEnv('NOVA_AI_SERVICE_SECRET', '')
    const { req, payload } = makeRequest(requestBody(), {
      authorization: `Bearer ${serviceSecret}`,
    })

    const response = await postDraft(req)

    expect(response.status).toBe(401)
    expect(payload.create).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON', async () => {
    const { req } = makeRequest('{', {
      authorization: `Bearer ${serviceSecret}`,
    })

    const response = await postDraft(req)

    expect(response.status).toBe(422)
  })

  it.each(['_status', 'publishedAt', 'layout', 'blockType', 'id', 'media'])(
    'rejects caller-supplied %s',
    async (key) => {
      const { req, payload } = makeRequest(requestBody({ ...validPage, [key]: 'not-allowed' }), {
        authorization: `Bearer ${serviceSecret}`,
      })

      const response = await postDraft(req)

      expect(response.status).toBe(422)
      expect(payload.create).not.toHaveBeenCalled()
    },
  )

  it('rejects invalid slugs', async () => {
    const { req } = makeRequest(requestBody({ ...validPage, slug: 'About Our Company' }), {
      authorization: `Bearer ${serviceSecret}`,
    })

    const response = await postDraft(req)

    expect(response.status).toBe(422)
  })

  it.each([
    { heading: '', body: 'Non-empty body' },
    { heading: 'Non-empty heading', body: '   ' },
  ])('rejects empty section text: %o', async (section) => {
    const { req } = makeRequest(requestBody({ ...validPage, sections: [section] }), {
      authorization: `Bearer ${serviceSecret}`,
    })

    const response = await postDraft(req)

    expect(response.status).toBe(422)
  })

  it('rejects more than ten sections', async () => {
    const sections = Array.from({ length: 11 }, (_, index) => ({
      heading: `Section ${index + 1}`,
      body: 'Section body.',
    }))
    const { req } = makeRequest(requestBody({ ...validPage, sections }), {
      authorization: `Bearer ${serviceSecret}`,
    })

    const response = await postDraft(req)

    expect(response.status).toBe(422)
  })

  it('rejects bodies over the configured size limit', async () => {
    const { req } = makeRequest(' '.repeat(64 * 1024 + 1), {
      authorization: `Bearer ${serviceSecret}`,
    })

    const response = await postDraft(req)

    expect(response.status).toBe(413)
  })

  it('returns 409 when the slug already exists', async () => {
    const { req, payload } = makeRequest(requestBody(), {
      authorization: `Bearer ${serviceSecret}`,
    })
    payload.find.mockResolvedValue({ docs: [{ id: 'existing-id' }] })

    const response = await postDraft(req)

    expect(response.status).toBe(409)
    expect(payload.create).not.toHaveBeenCalled()
  })

  it('returns 409 when a concurrent create hits the unique slug constraint', async () => {
    const { req, payload } = makeRequest(requestBody(), {
      authorization: `Bearer ${serviceSecret}`,
    })
    payload.create.mockRejectedValue({ code: 11000 })

    const response = await postDraft(req)

    expect(response.status).toBe(409)
  })

  it('creates a draft with only fixed Content and CTA blocks', async () => {
    const { req, payload } = makeRequest(requestBody(), {
      authorization: `Bearer ${serviceSecret}`,
    })

    const response = await postDraft(req)

    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({
      success: true,
      draft: {
        id: 'draft-id',
        title: validPage.title,
        slug: validPage.slug,
        status: 'draft',
      },
    })

    expect(payload.create).toHaveBeenCalledOnce()
    const createOptions = payload.create.mock.calls[0][0]
    expect(createOptions).toMatchObject({
      collection: 'pages',
      draft: true,
      overrideAccess: true,
      depth: 0,
      context: { novaAIDraft: true },
      data: {
        title: validPage.title,
        slug: validPage.slug,
        _status: 'draft',
        hero: { type: 'none' },
        meta: {
          title: validPage.seo_title,
          description: validPage.meta_description,
        },
      },
    })
    expect(createOptions.req).toBe(req)
    expect(createOptions.data).not.toHaveProperty('publishedAt')

    const layout = createOptions.data.layout
    expect(layout.map((block: { blockType: string }) => block.blockType)).toEqual([
      'content',
      'content',
      'cta',
    ])
    expect(layout[0].columns[0].richText.root.children[0]).toMatchObject({
      type: 'heading',
      tag: 'h2',
      children: [{ type: 'text', text: validPage.title, version: 1 }],
    })
    expect(layout[1].columns[0].richText.root.children[0]).toMatchObject({
      type: 'heading',
      tag: 'h2',
      children: [{ type: 'text', text: 'What we do', version: 1 }],
    })
    expect(layout[2].richText.root.children[0]).toMatchObject({
      type: 'paragraph',
      children: [{ type: 'text', text: validPage.call_to_action, version: 1 }],
    })
  })

  it("clears the published date only for this endpoint's draft operation", () => {
    const populatedDraft = {
      _status: 'draft' as const,
      publishedAt: '2026-01-01T00:00:00.000Z',
    }

    expect(clearAIDraftPublishedAt(populatedDraft, true)).toEqual({
      _status: 'draft',
      publishedAt: null,
    })
    expect(clearAIDraftPublishedAt(populatedDraft, false)).toEqual(populatedDraft)
  })
})
