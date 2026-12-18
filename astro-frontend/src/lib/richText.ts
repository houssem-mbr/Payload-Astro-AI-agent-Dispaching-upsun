import { resolveMediaURL } from './payload';
import type { LexicalDocument, LexicalNode, PayloadMedia } from './payload';

const escapeHTML = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };

    return entities[character] ?? character;
  });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function renderText(node: LexicalNode): string {
  let html = escapeHTML(typeof node.text === 'string' ? node.text : '');
  const format = typeof node.format === 'number' ? node.format : 0;

  if (format & 16) html = `<code>${html}</code>`;
  if (format & 8) html = `<u>${html}</u>`;
  if (format & 4) html = `<s>${html}</s>`;
  if (format & 2) html = `<em>${html}</em>`;
  if (format & 1) html = `<strong>${html}</strong>`;

  return html;
}

function renderChildren(node: LexicalNode): string {
  return Array.isArray(node.children)
    ? node.children.map(renderLexicalNode).join('')
    : '';
}

function getLexicalLink(fields: Record<string, unknown>): {
  href: string;
  newTab: boolean;
} | null {
  if (typeof fields.url === 'string') {
    const href = safeHref(fields.url);
    return href ? { href, newTab: fields.newTab === true } : null;
  }

  if (fields.linkType !== 'internal' || !isRecord(fields.doc)) return null;

  const relationTo = fields.doc.relationTo;
  const value = fields.doc.value;
  if (
    (relationTo !== 'pages' && relationTo !== 'posts') ||
    !isRecord(value) ||
    typeof value.slug !== 'string'
  ) {
    return null;
  }

  const href =
    relationTo === 'posts'
      ? `/insights/${value.slug}/`
      : value.slug === 'home'
        ? '/'
        : `/${value.slug}/`;

  return { href, newTab: fields.newTab === true };
}

function safeHref(value: string): string | null {
  if (value.startsWith('/') && !value.startsWith('//')) return value;

  try {
    const url = new URL(value);
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)
      ? value
      : null;
  } catch {
    return null;
  }
}

function renderMediaBlock(fields: Record<string, unknown>): string {
  const media = fields.media;
  if (!isRecord(media)) return '';

  const url = resolveMediaURL(media as PayloadMedia);
  if (!url) return '';

  const alt = typeof media.alt === 'string' ? escapeHTML(media.alt) : '';
  return `<figure class="rich-media"><img src="${escapeHTML(url)}" alt="${alt}" loading="lazy"></figure>`;
}

function renderBlock(fields: Record<string, unknown>): string {
  const blockType = fields.blockType;

  if (blockType === 'mediaBlock') return renderMediaBlock(fields);

  if (blockType === 'code') {
    const language =
      typeof fields.language === 'string' ? escapeHTML(fields.language) : 'text';
    const code = typeof fields.code === 'string' ? escapeHTML(fields.code) : '';
    return `<figure class="code-sample"><pre><code class="language-${language}">${code}</code></pre></figure>`;
  }

  if (blockType === 'banner') {
    const style =
      fields.style === 'warning' || fields.style === 'error' || fields.style === 'success'
        ? fields.style
        : 'info';
    const content = isRecord(fields.content)
      ? renderLexicalDocument(fields.content as LexicalDocument)
      : '';
    return `<aside class="rich-callout rich-callout--${style}">${content}</aside>`;
  }

  return '';
}

function renderLexicalNode(node: LexicalNode): string {
  if (node.type === 'text') return renderText(node);
  if (node.type === 'linebreak') return '<br>';
  if (node.type === 'horizontalrule') return '<hr>';

  if (node.type === 'block' && isRecord(node.fields)) {
    return renderBlock(node.fields);
  }

  const children = renderChildren(node);

  switch (node.type) {
    case 'root':
      return children;
    case 'paragraph':
      return `<p>${children}</p>`;
    case 'heading': {
      const requestedTag = typeof node.tag === 'string' ? node.tag : 'h2';
      const tag = /^h[1-6]$/.test(requestedTag)
        ? requestedTag === 'h1'
          ? 'h2'
          : requestedTag
        : 'h2';
      return `<${tag}>${children}</${tag}>`;
    }
    case 'quote':
      return `<blockquote>${children}</blockquote>`;
    case 'list':
      return node.listType === 'number' ? `<ol>${children}</ol>` : `<ul>${children}</ul>`;
    case 'listitem':
      return `<li>${children}</li>`;
    case 'link':
    case 'autolink': {
      const link = isRecord(node.fields) ? getLexicalLink(node.fields) : null;
      if (!link) return children;

      const target = link.newTab ? ' target="_blank" rel="noopener noreferrer"' : '';
      return `<a href="${escapeHTML(link.href)}"${target}>${children}</a>`;
    }
    default:
      return children;
  }
}

export function renderLexicalDocument(document?: LexicalDocument | null): string {
  if (!document?.root || !Array.isArray(document.root.children)) return '';

  return document.root.children.map(renderLexicalNode).join('');
}
