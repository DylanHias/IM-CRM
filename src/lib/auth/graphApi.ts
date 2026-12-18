import { getAccessToken } from '@/lib/auth/authHelpers';

export interface GraphUserProfile {
  jobTitle: string | null;
  mobilePhone: string | null;
  businessPhones: string[];
  country: string | null;
  city: string | null;
  officeLocation: string | null;
  birthday: string | null;
}

export async function fetchUserProfile(): Promise<GraphUserProfile | null> {
  const token = await getAccessToken(['User.Read']);
  if (!token) return null;
  try {
    const res = await fetch(
      'https://graph.microsoft.com/v1.0/me?$select=jobTitle,mobilePhone,businessPhones,country,city,officeLocation,birthday',
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      jobTitle?: string | null;
      mobilePhone?: string | null;
      businessPhones?: string[] | null;
      country?: string | null;
      city?: string | null;
      officeLocation?: string | null;
      birthday?: string | null;
    };
    return {
      jobTitle: json.jobTitle?.trim() || null,
      mobilePhone: json.mobilePhone?.trim() || null,
      businessPhones: Array.isArray(json.businessPhones) ? json.businessPhones.filter(Boolean) : [],
      country: json.country?.trim() || null,
      city: json.city?.trim() || null,
      officeLocation: json.officeLocation?.trim() || null,
      birthday: json.birthday && !json.birthday.startsWith('0001') ? json.birthday : null,
    };
  } catch (err) {
    console.error('[auth] Failed to fetch user profile:', err);
    return null;
  }
}

export async function fetchBirthday(): Promise<string | null> {
  const profile = await fetchUserProfile();
  return profile?.birthday ?? null;
}

export async function fetchProfilePhoto(): Promise<string | null> {
  const token = await getAccessToken(['User.Read']);
  if (!token) return null;

  try {
    const res = await fetch('https://graph.microsoft.com/v1.0/me/photo/$value', {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) return null;

    const blob = await res.blob();
    return await blobToDataUri(blob);
  } catch (err) {
    console.error('[auth] Failed to fetch profile photo:', err);
    return null;
  }
}

async function graphErrorCode(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { code?: string } };
    return body.error?.code ?? 'no error code';
  } catch (err) {
    console.warn('[auth] Unreadable Graph error response:', err);
    return 'unreadable response';
  }
}

/**
 * Data URL on 200, `null` when the user has no photo (404), `'error'` when it failed for this user and
 * `'blocked'` when it would fail for every user (no token, 401, throttled).
 */
export async function fetchUserPhoto(email: string): Promise<string | null | 'error' | 'blocked'> {
  let token: string | null;
  try {
    token = await getAccessToken(['User.Read']);
  } catch (err) {
    console.error('[auth] Failed to get an access token for colleague photos:', err);
    return 'blocked';
  }
  if (!token) {
    console.error('[auth] No access token to fetch colleague photo');
    return 'blocked';
  }
  try {
    const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(email)}/photo/$value`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) {
      // Microsoft documents only the status for a missing photo, and Graph has changed the code before, so the
      // code is logged but doesn't decide.
      const code = await graphErrorCode(res);
      if (code !== 'ImageNotFound') console.warn('[auth] Colleague photo not found:', code);
      return null;
    }
    if (!res.ok) {
      console.error('[auth] Colleague photo request failed:', res.status);
      return res.status === 401 || res.status === 429 ? 'blocked' : 'error';
    }
    return await blobToDataUri(await res.blob());
  } catch (err) {
    console.error('[auth] Failed to fetch colleague photo:', err);
    return 'error';
  }
}

function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
