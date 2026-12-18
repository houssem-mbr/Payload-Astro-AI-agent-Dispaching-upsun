import type { Block } from 'payload'

import { link } from '@/fields/link'

export const CardsGrid: Block = {
  slug: 'cardsGrid',
  interfaceName: 'CardsGridBlock',
  fields: [
    {
      name: 'eyebrow',
      type: 'text',
    },
    {
      name: 'heading',
      type: 'text',
      required: true,
    },
    {
      name: 'intro',
      type: 'textarea',
    },
    {
      name: 'variant',
      type: 'select',
      defaultValue: 'services',
      options: [
        { label: 'Services', value: 'services' },
        { label: 'Solutions', value: 'solutions' },
        { label: 'Products', value: 'products' },
      ],
      required: true,
    },
    {
      name: 'cards',
      type: 'array',
      minRows: 1,
      fields: [
        {
          name: 'title',
          type: 'text',
          required: true,
        },
        {
          name: 'description',
          type: 'textarea',
          required: true,
        },
        {
          name: 'media',
          type: 'upload',
          relationTo: 'media',
        },
        link(),
      ],
    },
  ],
}
