const configuredPayloadURL =
  process.env.PAYLOAD_URL ?? import.meta.env.PAYLOAD_URL;

if (!configuredPayloadURL) {
  throw new Error(
    'PAYLOAD_URL is missing. Set it in the Astro environment or .env file.'
  );
}

const PAYLOAD_URL = configuredPayloadURL.replace(/\/+$/, '');
const PAGE_LIMIT = 100;
export const PAYLOAD_API_BASE = PAYLOAD_URL;

export interface LexicalNode {
  type: string;
  text?: string;
  format?: number;
  tag?: string;
  listType?: string;
  children?: LexicalNode[];
  fields?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface LexicalDocument {
  root?: {
    children?: LexicalNode[];
    [key: string]: unknown;
  };
}

export interface PayloadMedia {
  id: string | number;
  alt?: string | null;
  caption?: LexicalDocument | null;
  url?: string | null;
  filename?: string | null;
  width?: number | null;
  height?: number | null;
  sizes?: Record<string, { url?: string | null } | undefined>;
}

export interface PayloadCategory {
  id: string | number;
  title: string;
  slug: string;
  parent?: PayloadCategory | string | null;
}

export interface PayloadLinkTarget {
  type?: 'reference' | 'custom' | null;
  newTab?: boolean | null;
  reference?:
    | {
        relationTo: 'pages' | 'posts';
        value: { slug?: string | null } | string;
      }
    | null;
  url?: string | null;
  label?: string | null;
  appearance?: 'default' | 'outline' | null;
}

export interface PayloadLink {
  link: PayloadLinkTarget;
  id?: string | null;
}

export interface PayloadFormField {
  blockType: string;
  name?: string;
  label?: string | null;
  required?: boolean | null;
  defaultValue?: string | boolean | null;
  options?: Array<{ label: string; value: string }>;
  message?: LexicalDocument;
}

export interface PayloadForm {
  id: string | number;
  title: string;
  fields?: PayloadFormField[] | null;
  submitButtonLabel?: string | null;
  confirmationType?: 'message' | 'redirect' | null;
  confirmationMessage?: LexicalDocument | null;
}

interface BaseBlock {
  id?: string | null;
  blockName?: string | null;
  blockType: string;
}

export interface ContentBlock extends BaseBlock {
  blockType: 'content';
  columns?: Array<{
    size?: string | null;
    richText?: LexicalDocument | null;
    enableLink?: boolean | null;
    link?: PayloadLinkTarget | null;
  }> | null;
}

export interface CallToActionBlock extends BaseBlock {
  blockType: 'cta';
  richText?: LexicalDocument | null;
  links?: PayloadLink[] | null;
}

export interface MediaBlock extends BaseBlock {
  blockType: 'mediaBlock';
  media?: PayloadMedia | string | null;
}

export interface ArchiveBlock extends BaseBlock {
  blockType: 'archive';
  introContent?: LexicalDocument | null;
  populateBy?: 'collection' | 'selection' | null;
  categories?: Array<PayloadCategory | string> | null;
  limit?: number | null;
  selectedDocs?: Array<{ relationTo: 'posts'; value: PayloadPost | string }> | null;
}

export interface FormBlock extends BaseBlock {
  blockType: 'formBlock';
  form?: PayloadForm | string | null;
  enableIntro?: boolean | null;
  introContent?: LexicalDocument | null;
}

export interface CardsGridBlock extends BaseBlock {
  blockType: 'cardsGrid';
  eyebrow?: string | null;
  heading: string;
  intro?: string | null;
  variant: 'services' | 'solutions' | 'products';
  cards?: Array<{
    title: string;
    description: string;
    media?: PayloadMedia | string | null;
    link?: PayloadLinkTarget | null;
  }> | null;
}

export interface ProcessBlock extends BaseBlock {
  blockType: 'process';
  eyebrow?: string | null;
  heading: string;
  intro?: string | null;
  steps?: Array<{ title: string; description: string }> | null;
}

export interface FAQBlock extends BaseBlock {
  blockType: 'faq';
  eyebrow?: string | null;
  heading: string;
  items?: Array<{ question: string; answer: LexicalDocument }> | null;
}

export interface ProjectGridBlock extends BaseBlock {
  blockType: 'projectGrid';
  eyebrow?: string | null;
  heading: string;
  intro?: string | null;
  projects?: Array<PayloadProject | string> | null;
}

export type PayloadPageBlock =
  | ContentBlock
  | CallToActionBlock
  | MediaBlock
  | ArchiveBlock
  | FormBlock
  | CardsGridBlock
  | ProcessBlock
  | FAQBlock
  | ProjectGridBlock;

export interface PayloadSEO {
  title?: string | null;
  description?: string | null;
  image?: PayloadMedia | string | null;
}

export interface PayloadPage {
  id: string | number;
  title: string;
  slug: string;
  hero?: {
    type?: string | null;
    richText?: LexicalDocument | null;
    links?: PayloadLink[] | null;
    media?: PayloadMedia | string | null;
    backgroundImage?: PayloadMedia | string | null;
  } | null;
  layout?: PayloadPageBlock[] | null;
  meta?: PayloadSEO | null;
  publishedAt?: string | null;
  _status?: 'draft' | 'published' | null;
}

export interface PayloadPost {
  id: string | number;
  title: string;
  slug: string;
  content: LexicalDocument;
  heroImage?: PayloadMedia | string | null;
  categories?: Array<PayloadCategory | string> | null;
  authors?: Array<{ name?: string | null } | string> | null;
  populatedAuthors?: Array<{ id?: string; name?: string | null }> | null;
  meta?: PayloadSEO | null;
  publishedAt?: string | null;
  _status?: 'draft' | 'published' | null;
}

export interface PayloadProject {
  id: string | number;
  title: string;
  slug: string;
  summary: string;
  coverImage?: PayloadMedia | string | null;
  isIllustrative?: boolean | null;
  content: LexicalDocument;
  meta?: PayloadSEO | null;
  publishedAt?: string | null;
  _status?: 'draft' | 'published' | null;
}

interface PayloadResponse<T> {
  docs: T[];
  totalDocs: number;
  totalPages: number;
}

async function fetchCollection<T>(
  collection: string,
  search: Record<string, string> = {}
): Promise<T[]> {
  const firstPage = await fetchCollectionPage<T>(collection, search, 1);
  const docs = [...firstPage.docs];

  for (let page = 2; page <= firstPage.totalPages; page += 1) {
    const result = await fetchCollectionPage<T>(collection, search, page);
    docs.push(...result.docs);
  }

  return docs;
}

async function fetchCollectionPage<T>(
  collection: string,
  search: Record<string, string>,
  page: number
): Promise<PayloadResponse<T>> {
  const url = new URL(`${PAYLOAD_URL}/api/${collection}`);
  url.searchParams.set('depth', '3');
  url.searchParams.set('limit', String(PAGE_LIMIT));
  url.searchParams.set('page', String(page));

  for (const [key, value] of Object.entries(search)) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Payload ${collection} API error: ${response.status}`);
  }

  return response.json();
}

async function findBySlug<T>(collection: string, slug: string): Promise<T | null> {
  const docs = await fetchCollection<T>(collection, {
    'where[slug][equals]': slug,
    'where[_status][equals]': 'published',
  });

  return docs[0] ?? null;
}

export function getPages(): Promise<PayloadPage[]> {
  return fetchCollection<PayloadPage>('pages', {
    'where[_status][equals]': 'published',
    sort: 'slug',
  });
}

export function getPageBySlug(slug: string): Promise<PayloadPage | null> {
  return findBySlug<PayloadPage>('pages', slug);
}

export function getPosts(categoryID?: string): Promise<PayloadPost[]> {
  return fetchCollection<PayloadPost>('posts', {
    'where[_status][equals]': 'published',
    sort: '-publishedAt',
    ...(categoryID ? { 'where[categories][in]': categoryID } : {}),
  });
}

export function getPostBySlug(slug: string): Promise<PayloadPost | null> {
  return findBySlug<PayloadPost>('posts', slug);
}

export function getCategories(): Promise<PayloadCategory[]> {
  return fetchCollection<PayloadCategory>('categories', { sort: 'title' });
}

export function getProjects(): Promise<PayloadProject[]> {
  return fetchCollection<PayloadProject>('projects', {
    'where[_status][equals]': 'published',
    sort: '-publishedAt',
  });
}

export function getProjectBySlug(slug: string): Promise<PayloadProject | null> {
  return findBySlug<PayloadProject>('projects', slug);
}

export async function getMediaByID(id: string | number): Promise<PayloadMedia> {
  const url = new URL(`${PAYLOAD_URL}/api/media/${encodeURIComponent(String(id))}`);
  url.searchParams.set('depth', '2');

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Payload media API error: ${response.status}`);
  }

  return response.json();
}

export async function getMediaURL(
  media: PayloadMedia | string | null | undefined
): Promise<string | null> {
  const record =
    typeof media === 'string'
      ? await getMediaByID(media)
      : media ?? null;

  return resolveMediaURL(record);
}

export async function getFormByID(id: string | number): Promise<PayloadForm> {
  const url = new URL(`${PAYLOAD_URL}/api/forms/${encodeURIComponent(String(id))}`);
  url.searchParams.set('depth', '2');

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Payload forms API error: ${response.status}`);
  }

  return response.json();
}

export function resolveMediaURL(media: PayloadMedia | string | null | undefined): string | null {
  if (!media || typeof media === 'string' || !media.url) return null;

  return new URL(media.url, `${PAYLOAD_URL}/`).toString();
}

export function resolvePayloadLink(link?: PayloadLinkTarget | null): string | null {
  if (!link) return null;

  if (link.type === 'reference' && link.reference) {
    const { relationTo, value } = link.reference;
    if (typeof value !== 'object' || !value.slug) return null;

    return relationTo === 'posts'
      ? `/insights/${value.slug}/`
      : value.slug === 'home'
        ? '/'
        : `/${value.slug}/`;
  }

  if (!link.url) return null;
  if (link.url.startsWith('/') && !link.url.startsWith('//')) return link.url;

  try {
    const url = new URL(link.url);
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)
      ? link.url
      : null;
  } catch {
    return null;
  }
}
