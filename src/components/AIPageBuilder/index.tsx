'use client'

import { ArrowUpRight, CheckCircle2, FileText, Sparkles } from 'lucide-react'
import React, { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

import './index.scss'

type PageType = 'Landing Page' | 'About Us' | 'Services' | 'Contact' | 'Custom Page'
type Language = 'English' | 'French' | 'Arabic'

type Draft = {
  id: string
  title: string
  slug: string
  status: 'draft'
}

type PageDraftResponse = {
  success: true
  draft: Draft
}

const promptSuggestions = [
  'Create an About Us page for a creative digital agency.',
  'Describe our services and explain how we help growing businesses.',
  'Build a landing page for a new product launch.',
]

const pageTypeGuidance: Record<PageType, string> = {
  'Landing Page': 'Create a conversion-focused landing page',
  'About Us': 'Create a welcoming About Us page',
  Services: 'Create a clear services overview page',
  Contact: 'Create a helpful contact page',
  'Custom Page': 'Create a polished custom website page',
}

const errorMessages: Record<string, string> = {
  unauthorized: 'Your Payload session has expired. Sign in again and retry.',
  invalid_request: 'Enter a prompt before generating your page.',
  request_too_large: 'This prompt is too long. Shorten it and try again.',
  invalid_prompt: 'The prompt could not be validated. Please revise it.',
  ai_engine_authentication_failed:
    'The AI service could not be authenticated. Contact an administrator.',
  draft_conflict: 'A draft with this slug already exists. Try a more specific prompt.',
  generation_unavailable: 'AI generation is unavailable right now. Please try again shortly.',
  generation_timeout: 'Generation took too long. Please try again.',
  invalid_ai_response: 'The AI service returned an invalid response. Please try again.',
  generation_failed: 'Generation failed. Please revise your prompt and try again.',
}

function getErrorMessage(status: number, error: unknown): string {
  if (error && typeof error === 'object' && 'error' in error) {
    const code = error.error
    if (typeof code === 'string' && errorMessages[code]) {
      return errorMessages[code]
    }
  }

  if (status === 401) return errorMessages.unauthorized
  if (status === 422) return errorMessages.invalid_prompt
  if (status === 503) return errorMessages.generation_unavailable
  if (status === 504) return errorMessages.generation_timeout
  return errorMessages.generation_failed
}

function isPageDraftResponse(value: unknown): value is PageDraftResponse {
  if (!value || typeof value !== 'object' || !('success' in value) || value.success !== true) {
    return false
  }
  if (!('draft' in value) || !value.draft || typeof value.draft !== 'object') return false

  const { draft } = value
  return (
    'id' in draft &&
    (typeof draft.id === 'string' || typeof draft.id === 'number') &&
    'title' in draft &&
    typeof draft.title === 'string' &&
    'slug' in draft &&
    typeof draft.slug === 'string' &&
    'status' in draft &&
    draft.status === 'draft'
  )
}

const AIPageBuilder: React.FC = () => {
  const [prompt, setPrompt] = useState('')
  const [pageType, setPageType] = useState<PageType>('About Us')
  const [language, setLanguage] = useState<Language>('English')
  const [isGenerating, setIsGenerating] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const generateDraft = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedPrompt = prompt.trim()
    if (!trimmedPrompt || isGenerating) return

    setIsGenerating(true)
    setDraft(null)
    setErrorMessage(null)

    const composedPrompt = [
      `${pageTypeGuidance[pageType]} in ${language}.`,
      `Write all page content in ${language}.`,
      trimmedPrompt,
    ].join('\n\n')

    try {
      const response = await fetch('/api/ai-page-builder/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ prompt: composedPrompt }),
      })

      let result: unknown
      try {
        result = await response.json()
      } catch {
        result = null
      }

      if (!response.ok) {
        setErrorMessage(getErrorMessage(response.status, result))
        return
      }

      if (!isPageDraftResponse(result)) {
        setErrorMessage(errorMessages.invalid_ai_response)
        return
      }

      setDraft({
        ...result.draft,
        id: String(result.draft.id),
      })
    } catch {
      setErrorMessage(errorMessages.generation_unavailable)
    } finally {
      setIsGenerating(false)
    }
  }

  return (
    <main className="nova-builder">
      <div className="nova-builder__container">
        <header className="nova-builder__header">
          <div className="nova-builder__brand">
            <div className="nova-builder__brand-icon" aria-hidden="true">
              <Sparkles size={21} />
            </div>
            <div>
              <p className="nova-builder__eyebrow">NOVA STUDIO</p>
              <h1>NOVA AI Page Builder</h1>
            </div>
          </div>
          <p className="nova-builder__intro">
            Turn a simple idea into a polished page draft, ready for your review.
          </p>
        </header>

        <div className="nova-builder__layout">
          <section className="nova-builder__panel" aria-labelledby="builder-form-title">
            <div className="nova-builder__panel-heading">
              <span className="nova-builder__step">01</span>
              <div>
                <h2 id="builder-form-title">Describe your page</h2>
                <p>Tell NOVA what you want to create. You can refine the draft in the editor.</p>
              </div>
            </div>

            <form onSubmit={generateDraft}>
              <div className="nova-builder__field">
                <Label htmlFor="page-prompt">Your prompt</Label>
                <Textarea
                  id="page-prompt"
                  name="prompt"
                  rows={7}
                  maxLength={5000}
                  placeholder="Describe the page, your audience, key messages, and the action you want visitors to take..."
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  disabled={isGenerating}
                  required
                />
                <div className="nova-builder__field-note">
                  <span>Be specific for a more tailored first draft.</span>
                  <span>{prompt.length}/5000</span>
                </div>
              </div>

              <div className="nova-builder__suggestions" aria-label="Example prompts">
                <span className="nova-builder__suggestion-label">Try an example</span>
                <div className="nova-builder__suggestion-list">
                  {promptSuggestions.map((suggestion) => (
                    <button
                      className="nova-builder__suggestion"
                      key={suggestion}
                      type="button"
                      onClick={() => setPrompt(suggestion)}
                      disabled={isGenerating}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>

              <div className="nova-builder__options">
                <div className="nova-builder__field">
                  <Label htmlFor="page-type">Page type</Label>
                  <select
                    className="nova-builder__select"
                    id="page-type"
                    value={pageType}
                    onChange={(event) => setPageType(event.target.value as PageType)}
                    disabled={isGenerating}
                  >
                    {(
                      ['Landing Page', 'About Us', 'Services', 'Contact', 'Custom Page'] as const
                    ).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="nova-builder__field">
                  <Label htmlFor="page-language">Content language</Label>
                  <select
                    className="nova-builder__select"
                    id="page-language"
                    value={language}
                    onChange={(event) => setLanguage(event.target.value as Language)}
                    disabled={isGenerating}
                  >
                    {(['English', 'French', 'Arabic'] as const).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {errorMessage && (
                <div className="nova-builder__alert" role="alert">
                  <span className="nova-builder__alert-icon" aria-hidden="true">
                    !
                  </span>
                  <p>{errorMessage}</p>
                </div>
              )}

              <div className="nova-builder__submit-row">
                <p>Your page will be saved as an unpublished draft.</p>
                <Button
                  className="nova-builder__generate"
                  type="submit"
                  disabled={isGenerating || prompt.trim().length === 0}
                >
                  <Sparkles size={17} aria-hidden="true" />
                  {isGenerating ? 'Creating draft…' : 'Generate page'}
                </Button>
              </div>
            </form>
          </section>

          <aside className="nova-builder__result" aria-live="polite">
            {draft ? (
              <div className="nova-builder__success">
                <div className="nova-builder__success-icon" aria-hidden="true">
                  <CheckCircle2 size={26} />
                </div>
                <p className="nova-builder__result-label">DRAFT CREATED</p>
                <h2>Your page is ready for review</h2>
                <div className="nova-builder__draft-card">
                  <div className="nova-builder__draft-icon" aria-hidden="true">
                    <FileText size={20} />
                  </div>
                  <div className="nova-builder__draft-details">
                    <h3>{draft.title}</h3>
                    <p>/{draft.slug}</p>
                  </div>
                  <span className="nova-builder__status">Draft</span>
                </div>
                <a
                  className="nova-builder__open-link"
                  href={`/admin/collections/pages/${encodeURIComponent(draft.id)}`}
                >
                  Open draft in Payload
                  <ArrowUpRight size={16} aria-hidden="true" />
                </a>
                <p className="nova-builder__success-note">
                  Review the content and make any edits before publishing.
                </p>
              </div>
            ) : isGenerating ? (
              <div className="nova-builder__empty nova-builder__empty--loading">
                <span className="nova-builder__loader" aria-hidden="true">
                  <Sparkles size={24} />
                </span>
                <h2>Bringing your idea to life</h2>
                <p>NOVA is shaping your page. This usually takes a few moments.</p>
              </div>
            ) : (
              <div className="nova-builder__empty">
                <div className="nova-builder__empty-icon" aria-hidden="true">
                  <FileText size={23} />
                </div>
                <p className="nova-builder__result-label">YOUR WORKSPACE</p>
                <h2>Your next great page starts here</h2>
                <p>
                  Add a prompt and choose your page settings. Your generated draft will appear here
                  for a quick handoff to the editor.
                </p>
                <div className="nova-builder__empty-tip">
                  <Sparkles size={15} aria-hidden="true" />
                  <span>Generated pages are always saved as drafts.</span>
                </div>
              </div>
            )}
          </aside>
        </div>

        <footer className="nova-builder__footer">
          <span>AI-assisted content may need a final human review.</span>
          <span className="nova-builder__footer-status">
            <span aria-hidden="true" />
            Private workspace
          </span>
        </footer>
      </div>
    </main>
  )
}

export default AIPageBuilder
