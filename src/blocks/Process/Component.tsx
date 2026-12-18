import React from 'react'

import type { ProcessBlock as ProcessBlockProps } from '@/payload-types'

export const ProcessBlock: React.FC<ProcessBlockProps> = ({ eyebrow, heading, intro, steps }) => (
  <section className="container my-16">
    {eyebrow && <p className="text-sm uppercase tracking-widest">{eyebrow}</p>}
    <h2>{heading}</h2>
    {intro && <p>{intro}</p>}
    <ol className="grid gap-6 md:grid-cols-3">
      {steps?.map((step, index) => (
        <li className="border-t border-border pt-5" key={step.id ?? index}>
          <span className="text-sm">{String(index + 1).padStart(2, '0')}</span>
          <h3>{step.title}</h3>
          <p>{step.description}</p>
        </li>
      ))}
    </ol>
  </section>
)
