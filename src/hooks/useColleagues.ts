'use client';

import { useEffect, useState } from 'react';
import { queryAllCloudBeluxUsers } from '@/lib/db/queries/cloudBeluxUsers';
import { queryColleaguePhotos } from '@/lib/db/queries/colleaguePhotos';
import { formatDisplayName } from '@/lib/utils/nameUtils';
import type { MentionColleague } from '@/lib/mentions/mentionText';

let cache: Promise<MentionColleague[]> | null = null;
const listeners = new Set<() => void>();

async function loadColleagues(): Promise<MentionColleague[]> {
  const [users, photos] = await Promise.all([
    queryAllCloudBeluxUsers(),
    queryColleaguePhotos().catch((err: unknown): Awaited<ReturnType<typeof queryColleaguePhotos>> => {
      console.error('[mention] failed to load colleague photos:', err);
      return new Map();
    }),
  ]);
  return users
    .map((u) => ({
      id: u.id,
      name: formatDisplayName(u.name),
      email: u.email,
      photo: photos.get(u.id)?.photo ?? null,
      jobTitle: u.jobTitle,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getColleagues(): Promise<MentionColleague[]> {
  if (!cache) {
    const pending = loadColleagues();
    cache = pending;
    // a failed load must not stay cached
    pending.catch(() => {
      if (cache === pending) cache = null;
    });
  }
  return cache;
}

/** Call after the user list or photos change; mounted hooks reload. */
export function invalidateColleagues(): void {
  cache = null;
  listeners.forEach((l) => l());
}

export function useColleagues(): { colleagues: MentionColleague[]; loading: boolean } {
  const [colleagues, setColleagues] = useState<MentionColleague[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let latest = 0; // only the newest load may set state, a stale one can land last
    const load = async () => {
      const mine = ++latest;
      try {
        const list = await getColleagues();
        if (active && mine === latest) setColleagues(list);
      } catch (err) {
        console.error('[mention] failed to load colleagues:', err);
      } finally {
        if (active && mine === latest) setLoading(false);
      }
    };
    load();
    listeners.add(load);
    return () => {
      active = false;
      listeners.delete(load);
    };
  }, []);

  return { colleagues, loading };
}
