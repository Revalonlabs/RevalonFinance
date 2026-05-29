'use client';

/**
 * shadcn/ui-style Calendar, built on react-day-picker v10.
 *
 * react-day-picker v10 ships no default CSS — every style is provided via
 * Tailwind through the `classNames` prop. Tokens come from the project's
 * theme variables (`var(--surface)`, `var(--line)`, `var(--text)`, `var(--blue)`)
 * so the calendar matches the Borrow / Earn / Loans surfaces.
 *
 * Layout notes:
 *   - Weekday header and each week row use `grid grid-cols-7` so columns line
 *     up to the pixel regardless of single- vs double-digit day numbers.
 *   - The month caption is a single `h-8` row with the nav chevrons absolutely
 *     positioned inside it — keeps the label perfectly centred.
 *   - Day buttons are circular `h-8 w-8` for an unmistakable "selected" pill.
 *
 * Pass-through: all DayPicker props are forwarded — `mode="single"`,
 * `selected`, `onSelect`, `disabled`, `startMonth`, `endMonth`, etc.
 */

import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { DayPicker } from 'react-day-picker';

import { cn } from '@/lib/utils';

export type CalendarProps = React.ComponentProps<typeof DayPicker>;

export function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  ...props
}: CalendarProps) {
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn('w-fit select-none p-0', className)}
      classNames={{
        root: 'rdp-revalon',
        months: 'flex flex-col gap-2 sm:flex-row sm:gap-4',
        month: 'flex flex-col gap-2',

        // Caption row holds the month label + nav chevrons.
        month_caption: 'relative mb-1 flex h-7 items-center justify-center px-7',
        caption_label:
          'pointer-events-none text-[12px] font-medium tracking-tight text-[var(--text)]',

        // Chevrons — z-10 so they stay above the centred caption label.
        nav: 'absolute inset-x-0 top-0 z-10 flex h-7 items-center justify-between px-0.5',
        button_previous: cn(
          'relative z-10 inline-flex h-6 w-6 items-center justify-center rounded-full',
          'text-[var(--text-muted)] hover:bg-[var(--surface)] hover:text-[var(--text)]',
          'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--blue)]/40',
          'disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[var(--text-muted)]',
        ),
        button_next: cn(
          'relative z-10 inline-flex h-6 w-6 items-center justify-center rounded-full',
          'text-[var(--text-muted)] hover:bg-[var(--surface)] hover:text-[var(--text)]',
          'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--blue)]/40',
          'disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[var(--text-muted)]',
        ),

        // Grid-based rows guarantee column alignment.
        month_grid: 'w-full border-collapse',
        weekdays: 'grid grid-cols-7 mb-0.5',
        weekday:
          'h-6 text-center text-[9px] font-medium uppercase tracking-[0.06em] text-[var(--text-faint)] leading-6',
        week: 'grid grid-cols-7',
        day: 'p-0 text-center',
        day_button: cn(
          'mx-auto inline-flex h-7 w-7 items-center justify-center rounded-full text-[12px] font-medium tabular-nums',
          'text-[var(--text)] hover:bg-[var(--surface)]',
          'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--blue)]/40',
          'disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent',
        ),

        // Modifier styling. RDP wraps the <button> inside the gridcell so we
        // target the descendant button via the `[&_button]` arbitrary selector.
        selected:
          '[&_button]:bg-[var(--text)] [&_button]:text-[var(--bg)] [&_button:hover]:bg-[var(--text)] [&_button:hover]:opacity-90',
        today:
          'aria-selected:[&_button]:!text-[var(--bg)] [&_button]:font-semibold [&_button]:text-[var(--blue)]',
        outside: '[&_button]:text-[var(--text-faint)] [&_button]:opacity-40',
        disabled: '[&_button]:pointer-events-none [&_button]:opacity-30',

        // Range modifiers — currently unused by the borrow flow but kept so
        // the component is a reusable shadcn primitive.
        range_middle: '[&_button]:bg-[var(--surface)] [&_button]:rounded-none',
        range_start: '[&_button]:rounded-l-full',
        range_end: '[&_button]:rounded-r-full',
        hidden: 'invisible',
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation, ...rest }) => {
          if (orientation === 'left') return <ChevronLeft className="h-4 w-4" {...rest} />;
          return <ChevronRight className="h-4 w-4" {...rest} />;
        },
      }}
      {...props}
    />
  );
}

Calendar.displayName = 'Calendar';
