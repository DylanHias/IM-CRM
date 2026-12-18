import { EmptyState } from '@/components/ui/empty-state';

export function PowerBiUnavailable({ className }: { className?: string }) {
  return <EmptyState title="Unavailable" description="Power BI is turned off in Settings › Sync." className={className} />;
}
