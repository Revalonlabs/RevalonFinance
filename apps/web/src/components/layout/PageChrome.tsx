'use client';

import type { ReactNode } from 'react';

import { ChainBadge } from '@/components/layout/ChainBadge';
import { InfoTip } from '@/components/layout/InfoTip';

export function PageChrome({
  eyebrow,
  icon,
  title,
  description,
  aboutLabel,
  aboutContent,
  actions,
  className,
}: {
  eyebrow?: string;
  icon?: ReactNode;
  title: string;
  description?: string;
  aboutLabel?: string;
  aboutContent?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={className ?? 'space-y-3'}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight text-[var(--text)] sm:text-3xl">
            {icon}
            {title}
            {aboutContent ? (
              <InfoTip label={aboutLabel ?? `About ${title}`} content={aboutContent} />
            ) : null}
          </h1>
          {description ? (
            <p className="max-w-2xl text-sm leading-relaxed text-[var(--text-muted)]">
              {description}
            </p>
          ) : null}
          <ChainBadge />
        </div>
        {actions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
    </header>
  );
}
