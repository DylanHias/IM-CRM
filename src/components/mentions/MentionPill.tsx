'use client';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

interface MentionAvatarProps {
  name: string;
  photo: string | null;
  className?: string;
}

export function MentionAvatar({ name, photo, className }: MentionAvatarProps) {
  const initials = name
    .split(' ')
    .map((n) => n[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <Avatar aria-hidden className={cn('h-4 w-4 text-[8px]', className)}>
      {photo && <AvatarImage src={photo} alt="" />}
      <AvatarFallback className="text-[length:inherit]">{initials}</AvatarFallback>
    </Avatar>
  );
}

export function MentionPill({ name, photo }: { name: string; photo: string | null }) {
  return (
    <span
      role="img"
      aria-label={name}
      // not-prose: typography styles would add margins to the photo
      className="not-prose inline-flex items-center gap-1 rounded-full bg-accent text-accent-foreground px-1.5 py-px text-[0.95em] align-baseline"
    >
      <MentionAvatar name={name} photo={photo} />
      {name}
    </span>
  );
}
