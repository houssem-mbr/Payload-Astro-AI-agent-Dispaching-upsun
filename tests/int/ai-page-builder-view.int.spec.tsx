import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AIPageBuilder from '@/components/AIPageBuilder'
import payloadConfig from '@/payload.config'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mountedRoots: Root[] = []

async function mountBuilder(): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mountedRoots.push(root)
  await act(async () => {
    root.render(createElement(AIPageBuilder))
  })
  return container
}

async function setValue(element: HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLSelectElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  await act(async () => {
    setter?.call(element, value)
    element.dispatchEvent(
      new Event(element instanceof HTMLTextAreaElement ? 'input' : 'change', {
        bubbles: true,
      }),
    )
  })
}

async function submitForm(container: HTMLElement) {
  const form = container.querySelector('form')
  if (!form) throw new Error('Builder form was not rendered.')
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
}

async function waitForText(container: HTMLElement, text: string) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (container.textContent?.includes(text)) return
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)))
  }
  throw new Error(`Timed out waiting for rendered text: ${text}`)
}

describe('Payload AI Page Builder view', () => {
  afterEach(() => {
    for (const root of mountedRoots.splice(0)) {
      act(() => root.unmount())
    }
    vi.unstubAllGlobals()
  })

  it('registers the custom view and authenticated proxy endpoint with Payload', async () => {
    const config = await payloadConfig

    expect(config.admin.components?.views?.aiPageBuilder).toMatchObject({
      path: '/ai-page-builder',
      exact: true,
    })
    expect(config.endpoints?.some(({ path }) => path === '/ai-page-builder/generate')).toBe(true)
  })

  it('loads the builder and presents an empty state without requiring AI configuration', async () => {
    const container = await mountBuilder()

    expect(container.querySelector('h1')?.textContent).toBe('NOVA AI Page Builder')
    expect(container.textContent).toContain('Your next great page starts here')
    expect(container.querySelector('textarea')?.getAttribute('placeholder')).toContain(
      'Describe the page',
    )
    expect(container.querySelector('#page-type')).not.toBeNull()
    expect(container.querySelector('#page-language')).not.toBeNull()
    expect(container.querySelector('button[type="submit"]')?.hasAttribute('disabled')).toBe(true)
  })

  it('sends the selected page type and language to the Payload proxy', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        success: true,
        draft: {
          id: 'draft-id',
          title: 'About the Studio',
          slug: 'about-the-studio',
          status: 'draft',
        },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const container = await mountBuilder()

    const prompt = container.querySelector('textarea')
    const pageType = container.querySelector<HTMLSelectElement>('select#page-type')
    const language = container.querySelector<HTMLSelectElement>('select#page-language')
    if (!prompt || !pageType || !language) throw new Error('Builder controls were not rendered.')

    await setValue(prompt, 'Tell visitors about our company.')
    await setValue(pageType, 'Services')
    await setValue(language, 'French')
    await submitForm(container)

    await waitForText(container, 'About the Studio')
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ai-page-builder/generate',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt:
            'Create a clear services overview page in French.\n\nWrite all page content in French.\n\nTell visitors about our company.',
        }),
      }),
    )
    expect(container.textContent).toContain('/about-the-studio')
    expect(container.querySelector('a[href="/admin/collections/pages/draft-id"]')).not.toBeNull()
  })

  it('displays sanitized proxy failures without showing internal details', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json(
          {
            success: false,
            error: 'generation_unavailable',
            message: 'private server detail',
          },
          { status: 503 },
        ),
      ),
    )
    const container = await mountBuilder()
    const prompt = container.querySelector('textarea')
    if (!prompt) throw new Error('Prompt editor was not rendered.')

    await setValue(prompt, 'Create a services page.')
    await submitForm(container)

    await waitForText(container, 'AI generation is unavailable right now.')
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'AI generation is unavailable right now.',
    )
    expect(container.textContent).not.toContain('private server detail')
  })
})
