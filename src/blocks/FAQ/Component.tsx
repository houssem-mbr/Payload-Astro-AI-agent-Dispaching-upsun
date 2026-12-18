import React from 'react'

import type { FAQBlock as FAQBlockProps } from '@/payload-types'
import RichText from '@/components/RichText'

export const FAQBlock: React.FC<FAQBlockProps> = ({ eyebrow, heading, items }) => (
  <section className="container my-16">
    {eyebrow && <p className="text-sm uppercase tracking-widest">{eyebrow}</p>}
    <h2>{heading}</h2>
    <div>
      {items?.map((item, index) => (
        <details className="border-t border-border py-5" key={item.id ?? index}>
          <summary className="cursor-pointer font-semibold">{item.question}</summary>
          <RichText data={item.answer} />
        </details>
      ))}
    </div>
  </section>
)
