import { createHash, timingSafeEqual } from 'node:crypto'
import type { Endpoint, PayloadRequest } from 'payload'

import type { Page } from '@/payload-types'

const MAX_BODY_BYTES = 64 * 1024

type DraftSection = {
  heading: string
  body: string
}

type DraftPageInput = {
  title: string
  slug: string
  excerpt?: string
  introduction?: string
  sections?: DraftSection[]
  call_to_action?: string
  seo_title?: string
  meta_description?: string
}

type LexicalDocument = NonNullable<Page['hero']['richText']>
type LexicalTextNode = {
  type: 'text'
  detail: 0
  format: 0
  mode: 'normal'
  style: ''
  text: string
  version: 1
}
type LexicalBlockNode = {
  type: 'heading' | 'paragraph'
  children: LexicalTextNode[]
  direction: null
  format: ''
  indent: 0
  tag?: 'h2'
  version: 1
}

class InvalidPageDataError extends Error {}
class RequestBodyTooLargeError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key))
}

function isValidText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength
}

function optionalText(
  page: Record<string, unknown>,
  key: string,
  maxLength: number,
): string | undefined {
  if (!(key in page)) return undefined

  const value = page[key]
  if (!isValidText(value, maxLength)) {
    throw new InvalidPageDataError()
  }
  return value.trim()
}

function validatePageData(value: unknown): DraftPageInput {
  if (!isRecord(value) || !hasOnlyKeys(value, ['page']) || !('page' in value)) {
    throw new InvalidPageDataError()
  }

  const page = value.page
  const pageKeys = [
    'title',
    'slug',
    'excerpt',
    'introduction',
    'sections',
    'call_to_action',
    'seo_title',
    'meta_description',
  ] as const

  if (!isRecord(page) || !hasOnlyKeys(page, pageKeys)) {
    throw new InvalidPageDataError()
  }

  if (!isValidText(page.title, 160) || typeof page.slug !== 'string') {
    throw new InvalidPageDataError()
  }

  if (page.slug.length > 120 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(page.slug)) {
    throw new InvalidPageDataError()
  }

  let sections: DraftSection[] | undefined
  if ('sections' in page) {
    if (!Array.isArray(page.sections) || page.sections.length > 10) {
      throw new InvalidPageDataError()
    }

    sections = page.sections.map((section) => {
      if (
        !isRecord(section) ||
        !hasOnlyKeys(section, ['heading', 'body']) ||
        !isValidText(section.heading, 160) ||
        !isValidText(section.body, 3000)
      ) {
        throw new InvalidPageDataError()
      }

      return {
        heading: section.heading.trim(),
        body: section.body.trim(),
      }
    })
  }

  return {
    title: page.title.trim(),
    slug: page.slug,
    excerpt: optionalText(page, 'excerpt', 300),
    introduction: optionalText(page, 'introduction', 3000),
    sections,
    call_to_action: optionalText(page, 'call_to_action', 500),
    seo_title: optionalText(page, 'seo_title', 160),
    meta_description: optionalText(page, 'meta_description', 320),
  }
}

async function readRequestBody(req: PayloadRequest): Promise<string> {
  const contentLength = req.headers.get('content-length')
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > MAX_BODY_BYTES) {
    throw new RequestBodyTooLargeError()
  }

  const reader = req.body?.getReader()
  if (!reader) throw new InvalidPageDataError()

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
    throw new InvalidPageDataError()
  }
}

async function parseRequest(req: PayloadRequest): Promise<unknown> {
  const contentType = req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') throw new InvalidPageDataError()

  const body = await readRequestBody(req)
  try {
    return JSON.parse(body)
  } catch {
    throw new InvalidPageDataError()
  }
}

function isAuthorized(req: PayloadRequest): boolean {
  const configuredSecret = process.env.NOVA_AI_SERVICE_SECRET
  const authorization = req.headers.get('authorization')
  const match = authorization?.match(/^Bearer ([^\s]+)$/i)

  if (!configuredSecret || !match) return false

  const expected = createHash('sha256').update(configuredSecret).digest()
  const provided = createHash('sha256').update(match[1]).digest()
  return timingSafeEqual(provided, expected)
}

function textNode(text: string): LexicalTextNode {
  return {
    type: 'text',
    detail: 0,
    format: 0,
    mode: 'normal',
    style: '',
    text,
    version: 1,
  }
}

function paragraph(text: string): LexicalBlockNode {
  return {
    type: 'paragraph',
    children: [textNode(text)],
    direction: null,
    format: '',
    indent: 0,
    version: 1,
  }
}

function heading(text: string): LexicalBlockNode {
  return {
    type: 'heading',
    children: [textNode(text)],
    direction: null,
    format: '',
    indent: 0,
    tag: 'h2',
    version: 1,
  }
}

function lexicalDocument(children: LexicalBlockNode[]): LexicalDocument {
  return {
    root: {
      type: 'root',
      children,
      direction: null,
      format: '',
      indent: 0,
      version: 1,
    },
  }
}

function toApprovedLayout(page: DraftPageInput): Page['layout'] {
  const layout: Page['layout'] = [
    {
      blockType: 'content',
      columns: [
        {
          size: 'full',
          richText: lexicalDocument([
            heading(page.title),
            ...(page.excerpt ? [paragraph(page.excerpt)] : []),
            ...(page.introduction ? [paragraph(page.introduction)] : []),
          ]),
        },
      ],
    },
  ]

  for (const section of page.sections ?? []) {
    layout.push({
      blockType: 'content',
      columns: [
        {
          size: 'full',
          richText: lexicalDocument([heading(section.heading), paragraph(section.body)]),
        },
      ],
    })
  }

  if (page.call_to_action) {
    layout.push({
      blockType: 'cta',
      richText: lexicalDocument([paragraph(page.call_to_action)]),
    })
  }

  return layout
}

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

function isDuplicateKeyError(error: unknown): boolean {
  return isRecord(error) && error.code === 11000
}

async function createAIDraft(req: PayloadRequest): Promise<Response> {
  if (!isAuthorized(req)) {
    return jsonResponse({ success: false, error: 'unauthorized' }, 401)
  }

  let page: DraftPageInput
  try {
    page = validatePageData(await parseRequest(req))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return jsonResponse({ success: false, error: 'request_too_large' }, 413)
    }
    if (error instanceof InvalidPageDataError) {
      return jsonResponse({ success: false, error: 'invalid_page_data' }, 422)
    }
    return jsonResponse({ success: false, error: 'internal_error' }, 500)
  }

  try {
    const existing = await req.payload.find({
      collection: 'pages',
      depth: 0,
      draft: true,
      limit: 1,
      overrideAccess: true,
      pagination: false,
      req,
      where: {
        slug: {
          equals: page.slug,
        },
      },
    })

    if (existing.docs.length > 0) {
      return jsonResponse({ success: false, error: 'slug_conflict' }, 409)
    }

    const created = await req.payload.create({
      collection: 'pages',
      draft: true,
      overrideAccess: true,
      req,
      depth: 0,
      context: { novaAIDraft: true },
      data: {
        title: page.title,
        slug: page.slug,
        _status: 'draft',
        hero: { type: 'none' },
        layout: toApprovedLayout(page),
        meta: {
          title: page.seo_title ?? page.title,
          ...(page.meta_description
            ? { description: page.meta_description }
            : page.excerpt
              ? { description: page.excerpt }
              : {}),
        },
      },
    })

    if (created._status !== 'draft') {
      return jsonResponse({ success: false, error: 'internal_error' }, 500)
    }

    return jsonResponse(
      {
        success: true,
        draft: {
          id: created.id,
          title: created.title,
          slug: created.slug,
          status: 'draft',
        },
      },
      201,
    )
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return jsonResponse({ success: false, error: 'slug_conflict' }, 409)
    }
    return jsonResponse({ success: false, error: 'internal_error' }, 500)
  }
}

export const aiPageDraftsEndpoint: Omit<Endpoint, 'root'> = {
  path: '/ai-drafts',
  method: 'post',
  handler: createAIDraft,
}
