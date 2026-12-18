'use client';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

interface MentionAvatarProps {
  name: string;
  color?: string;
  className?: string;
}

export function MentionAvatar({ name, color, className }: MentionAvatarProps) {
  const initials = name
    .split(' ')
    .map((n) => n[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <Avatar aria-hidden className={cn('h-4 w-4 text-[8px]', className)}>
      <AvatarFallback className="text-[length:inherit]" style={color ? { backgroundColor: color, color: 'white' } : undefined}>
        {initials}
      </AvatarFallback>
    </Avatar>
  );
}

export function MentionPill({ name, color }: { name: string; color?: string }) {
  return (
    <span
      role="img"
      aria-label={name}
      // not-prose: typography styles would add margins to the circle
      className="not-prose inline-flex items-center gap-1 rounded-full bg-accent text-accent-foreground py-0.5 pl-0.5 pr-2 leading-4 text-[0.95em] align-baseline transition-colors hover:bg-primary/20"
    >
      <MentionAvatar name={name} color={color} />
      {/* a flex container takes its baseline from its first item; this item makes it the name's */}
      <span className="self-baseline">{name}</span>
    </span>
  );
}
