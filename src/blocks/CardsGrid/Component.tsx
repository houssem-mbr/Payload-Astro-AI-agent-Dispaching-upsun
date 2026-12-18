import React from 'react'

import type { CardsGridBlock as CardsGridBlockProps } from '@/payload-types'
import { Media } from '@/components/Media'
import { CMSLink } from '@/components/Link'

export const CardsGridBlock: React.FC<CardsGridBlockProps> = ({
  eyebrow,
  heading,
  intro,
  cards,
}) => (
  <section className="container my-16">
    <header className="mb-8 max-w-3xl">
      {eyebrow && <p className="text-sm uppercase tracking-widest">{eyebrow}</p>}
      <h2>{heading}</h2>
      {intro && <p>{intro}</p>}
    </header>
    <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
      {cards?.map((card, index) => (
        <article className="border border-border p-6" key={card.id ?? index}>
          {card.media && typeof card.media === 'object' && (
            <div className="mb-6">
              <Media resource={card.media} />
            </div>
          )}
          <h3>{card.title}</h3>
          <p>{card.description}</p>
          {card.link && <CMSLink {...card.link} />}
        </article>
      ))}
    </div>
  </section>
)
