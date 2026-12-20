import { Sparkles } from 'lucide-react'

const AIPageBuilderNavLink = () => (
  <a
    className="nav__link"
    href="/admin/ai-page-builder"
    style={{
      alignItems: 'center',
      display: 'flex',
      gap: '0.5rem',
    }}
  >
    <Sparkles aria-hidden="true" size={16} />
    <span>AI Page Builder</span>
  </a>
)

export default AIPageBuilderNavLink
