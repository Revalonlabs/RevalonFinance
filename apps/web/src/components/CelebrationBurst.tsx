'use client';

import { useEffect, useMemo } from 'react';
import { motion } from 'framer-motion';
import { prefersReducedMotion } from '@/lib/motion';

type Particle = {
  id: number;
  x: number;
  drift: number;
  delay: number;
  duration: number;
  size: number;
  color: string;
  rotate: number;
};

const PALETTE = ['var(--brand)', 'var(--green)', 'var(--gold)', 'var(--blue)'] as const;

function buildParticles(count: number): Particle[] {
  return Array.from({ length: count }, (_, id) => ({
    id,
    x: 14 + Math.random() * 72,
    drift: (Math.random() - 0.5) * 72,
    delay: Math.random() * 0.18,
    duration: 1.45 + Math.random() * 0.75,
    size: 4 + Math.random() * 5,
    color: PALETTE[id % PALETTE.length]!,
    rotate: Math.random() * 480,
  }));
}

type CelebrationBurstProps = {
  active: boolean;
  onComplete?: () => void;
};

/** Subtle one-shot confetti for milestone moments. Respects prefers-reduced-motion. */
export function CelebrationBurst({ active, onComplete }: CelebrationBurstProps) {
  const particles = useMemo(() => (active ? buildParticles(14) : []), [active]);

  useEffect(() => {
    if (!active) return;
    if (prefersReducedMotion() || particles.length === 0) {
      onComplete?.();
      return;
    }
    const maxMs = Math.max(...particles.map((p) => (p.delay + p.duration) * 1000), 1600) + 120;
    const timer = window.setTimeout(() => onComplete?.(), maxMs);
    return () => window.clearTimeout(timer);
  }, [active, onComplete, particles]);

  if (!active || prefersReducedMotion()) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[100] overflow-hidden" aria-hidden>
      {particles.map((p) => (
        <motion.span
          key={p.id}
          className="absolute rounded-[1px]"
          style={{
            left: `${p.x}%`,
            top: '6%',
            width: p.size,
            height: p.size * 0.55,
            backgroundColor: p.color,
          }}
          initial={{ opacity: 0, y: 0, x: 0, rotate: 0, scale: 0.5 }}
          animate={{
            opacity: [0, 0.9, 0.7, 0],
            y: [0, 100, 240],
            x: [0, p.drift * 0.35, p.drift],
            rotate: [0, p.rotate * 0.45, p.rotate],
            scale: [0.5, 1, 0.92],
          }}
          transition={{
            duration: p.duration,
            delay: p.delay,
            ease: [0.22, 1, 0.36, 1],
          }}
        />
      ))}
    </div>
  );
}
