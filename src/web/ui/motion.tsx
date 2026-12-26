import { useEffect, useRef, useState, type CSSProperties, type HTMLAttributes } from 'react';
import { clsx as cn } from 'clsx';
import './motion.css';

export function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}

type GlyphReaction = { kind: 'on' | 'off'; count: number };

export function NotBotGlyph({
  size = 32,
  mode = 'idle',
  reaction,
  className,
  progress,
  waiting = false,
}: {
  size?: number;
  mode?: 'idle' | 'thinking' | 'still' | 'bounce';
  reaction?: GlyphReaction | null;
  className?: string;
  progress?: number;
  waiting?: boolean;
}) {
  const active =
    mode === 'bounce' || mode === 'thinking' || (progress !== undefined && progress < 1);
  return (
    <span
      className={cn(
        'ob-glyph',
        mode === 'bounce' && 'ob-glyph-bounce',
        mode === 'thinking' && 'ob-glyph-thinking',
        progress !== undefined && progress < 1 && !waiting && 'ob-glyph-busy',
        waiting && 'ob-glyph-waiting',
        reaction && 'ob-glyph-react',
        className,
      )}
      data-active={active || undefined}
      data-reaction={reaction?.kind}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img src="/notbot-mark.png" alt="" draggable={false} />
    </span>
  );
}

export function Rise({
  show = true,
  index = 0,
  className,
  style,
  ...props
}: HTMLAttributes<HTMLDivElement> & { show?: boolean; index?: number }) {
  return (
    <div
      className={cn('ob-rise', className)}
      data-show={show}
      inert={!show}
      style={{ '--rise-delay': `${index * 70}ms`, ...style } as CSSProperties}
      {...props}
    />
  );
}
