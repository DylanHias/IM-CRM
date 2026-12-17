import { getDb } from '@/lib/db/client';

interface ColleaguePhotoRow {
  user_id: string;
  photo: string | null;
  fetched_at: string;
}

export async function queryColleaguePhotos(): Promise<Map<string, { photo: string | null; fetchedAt: string }>> {
  const db = await getDb();
  const rows = await db.select<ColleaguePhotoRow[]>(`SELECT user_id, photo, fetched_at FROM colleague_photos`);
  return new Map(rows.map((r) => [r.user_id, { photo: r.photo, fetchedAt: r.fetched_at }]));
}

/** `photo = null` records "no photo" so it isn't refetched on every sync. */
export async function upsertColleaguePhoto(userId: string, photo: string | null, fetchedAt: string): Promise<void> {
  const db = await getDb();
  await db.execute(
    `INSERT INTO colleague_photos (user_id, photo, fetched_at) VALUES ($1, $2, $3)
     ON CONFLICT(user_id) DO UPDATE SET photo = excluded.photo, fetched_at = excluded.fetched_at`,
    [userId, photo, fetchedAt],
  );
}
