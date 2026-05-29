'use client';

import clsx from 'clsx';
import { CircleHelp } from 'lucide-react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export function InfoTip({
  content,
  label,
  className,
}: {
  content: string;
  label: string;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/*
          Rendered as a <span> (not <button>) on purpose: InfoTip is frequently
          placed inside other interactive elements (e.g. a CollapsibleTrigger
          button), and nesting <button> in <button> is invalid HTML and throws a
          hydration error. A focusable span keeps keyboard + hover access without
          the nesting violation.
        */}
        <span
          role="note"
          tabIndex={0}
          className={clsx(
            'inline-flex shrink-0 cursor-help rounded-md p-0.5 text-[var(--text-faint)] outline-none transition-colors hover:text-[var(--text)] focus-visible:ring-2 focus-visible:ring-[var(--blue)]/40',
            className,
          )}
          aria-label={label}
          onClick={(e) => e.stopPropagation()}
        >
          <CircleHelp className="h-3.5 w-3.5" aria-hidden />
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">
        {content}
      </TooltipContent>
    </Tooltip>
  );
}
