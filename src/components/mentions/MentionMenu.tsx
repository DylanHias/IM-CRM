'use client';

import { useEffect, useMemo, useRef } from 'react';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import type { MentionColleague } from '@/lib/mentions/mentionText';
import { cn } from '@/lib/utils';
import { MentionAvatar } from './MentionPill';

export const mentionOptionId = (listId: string, index: number) => `${listId}-${index}`;

interface MentionMenuProps {
  listId: string;
  items: MentionColleague[];
  activeIndex: number;
  emptyText: string;
  /** The editable: scrolling any of its parents moves the menu along. */
  contextElement: Element;
  clientRect?: (() => DOMRect | null) | null;
  onActiveIndexChange: (index: number) => void;
  onPick: (colleague: MentionColleague) => void;
  onClose: () => void;
}

/** Presentational: focus and keyboard handling stay in the editor. */
export function MentionMenu({
  listId,
  items,
  activeIndex,
  emptyText,
  contextElement,
  clientRect,
  onActiveIndexChange,
  onPick,
  onClose,
}: MentionMenuProps) {
  const activeRef = useRef<HTMLDivElement>(null);
  // a new object per clientRect makes Radix reposition
  const virtualRef = useMemo(() => {
    const anchor = {
      contextElement,
      getBoundingClientRect: () => clientRect?.() ?? contextElement.getBoundingClientRect(),
    };
    return { current: anchor };
  }, [clientRect, contextElement]);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, items]);

  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverAnchor virtualRef={virtualRef} />
      <PopoverContent
        id={listId}
        role={items.length > 0 ? 'listbox' : 'status'}
        aria-label="Colleagues"
        side="top"
        align="start"
        sideOffset={4}
        avoidCollisions
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        // clicks in the editor count as "outside"; the editor decides when to close
        onInteractOutside={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        // the dialog's scroll lock cancels wheel and touch moves on anything outside its content
        onWheel={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        className="max-h-[min(266px,var(--radix-popover-content-available-height))] overflow-y-auto overflow-x-hidden p-1"
      >
        {items.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">{emptyText}</p>}
        {items.map((colleague, index) => (
          <div
            key={colleague.id}
            ref={index === activeIndex ? activeRef : undefined}
            id={mentionOptionId(listId, index)}
            role="option"
            aria-selected={index === activeIndex}
            onMouseMove={() => index !== activeIndex && onActiveIndexChange(index)}
            onClick={() => onPick(colleague)}
            className={cn(
              'flex h-8 cursor-default select-none items-center gap-2 rounded-sm px-2 text-sm',
              index === activeIndex && 'bg-accent text-accent-foreground',
            )}
          >
            <MentionAvatar name={colleague.name} color={colleague.color} className="h-5 w-5 text-[9px]" />
            <span className="max-w-full shrink-0 truncate">{colleague.name}</span>
            {colleague.jobTitle && (
              <span className="min-w-0 truncate text-xs text-muted-foreground">{colleague.jobTitle}</span>
            )}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
