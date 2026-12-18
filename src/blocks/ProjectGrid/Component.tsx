import React from 'react'
import Link from 'next/link'

import type { ProjectGridBlock as ProjectGridBlockProps } from '@/payload-types'
import { Media } from '@/components/Media'

export const ProjectGridBlock: React.FC<ProjectGridBlockProps> = ({
  eyebrow,
  heading,
  intro,
  projects,
}) => (
  <section className="container my-16">
    {eyebrow && <p className="text-sm uppercase tracking-widest">{eyebrow}</p>}
    <h2>{heading}</h2>
    {intro && <p>{intro}</p>}
    <div className="grid gap-6 md:grid-cols-2">
      {projects?.map((project) => {
        if (typeof project === 'string') return null

        return (
          <article className="border border-border" key={project.id}>
            {project.coverImage && typeof project.coverImage === 'object' && (
              <Media resource={project.coverImage} />
            )}
            <div className="p-6">
              {project.isIllustrative && <p>Illustrative sample project</p>}
              <h3>{project.title}</h3>
              <p>{project.summary}</p>
              <Link href={`/work/${project.slug}/`}>Explore the study</Link>
            </div>
          </article>
        )
      })}
    </div>
  </section>
)
