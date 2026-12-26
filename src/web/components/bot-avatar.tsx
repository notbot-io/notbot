import { useEffect, useState } from 'react';
import type { ClayAvatarState } from '../lib/clay-avatar';
import { defaultNotBotClayAvatar, type ClayAvatarConfig } from '../../shared/clay-avatar';
import './bot-avatar.css';

type Size = 'sm' | 'md' | 'lg' | 'hero' | 'xl';

const stateImages: Record<ClayAvatarState, string> = {
  idle: '/mascot/default.png',
  thinking: '/mascot/cap.png',
  working: '/mascot/cap.png',
  asking: '/mascot/glasses-scarf.png',
  done: '/mascot/default.png',
  stuck: '/mascot/glasses-scarf.png',
  sleeping: '/mascot/travel.png',
};

const fallbackImage = '/mascot/default.png';

export function NotBotAvatar({
  config,
  state = 'idle',
  size = 'md',
  name,
  title,
  className = '',
}: {
  config?: ClayAvatarConfig;
  state?: ClayAvatarState;
  size?: Size;
  name?: string;
  avatar?: string;
  animated?: boolean;
  paused?: boolean;
  ground?: boolean;
  arrive?: boolean;
  bleed?: number;
  pokeable?: boolean;
  instant?: boolean;
  className?: string;
  title?: string;
}) {
  const hasValidConfig = config != null && typeof config.color === 'string' && config.color.length > 0;
  const effectiveConfig = hasValidConfig ? config : defaultNotBotClayAvatar;
  const [src, setSrc] = useState(stateImages[state] ?? fallbackImage);
  useEffect(() => setSrc(stateImages[state] ?? fallbackImage), [state]);
  return (
    <span
      className={`av av-${size} av-notbot notbot-avatar${className ? ` ${className}` : ''}`}
      data-avatar-color={effectiveConfig.color}
      data-state={state}
      title={title ?? name}
      aria-hidden="true"
    >
      <img
        src={src}
        alt=""
        draggable={false}
        onError={() => {
          if (src !== fallbackImage) setSrc(fallbackImage);
        }}
      />
    </span>
  );
}

export const BotAvatar = NotBotAvatar;
