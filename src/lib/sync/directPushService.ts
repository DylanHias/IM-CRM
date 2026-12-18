import { isOnline, isTauriApp } from '@/lib/utils/offlineUtils';
import { getAccessToken } from '@/lib/auth/authHelpers';
import { d365Request } from '@/lib/auth/msalConfig';
import { getD365Adapter } from '@/lib/sync/d365Adapter';
import { rowToActivity } from '@/lib/db/queries/activities';
import { rowToFollowUp } from '@/lib/db/queries/followups';
import { rowToOpportunity } from '@/lib/db/queries/opportunities';
import { queryContactPushInfo, rowToContact } from '@/lib/db/queries/contacts';
import {
  addAttempt, forgetUserDelete, markRowSynced, possibleVersions, queryStoredRow, removeAttempt, wasDeletedByUser, type SyncedRow,
} from '@/lib/db/queries/syncedBase';
import { NotAppliedError } from '@/lib/sync/onlyChanges';
import type { SyncedTable } from '@/lib/db/client';
import { insertPendingDelete } from '@/lib/db/queries/pendingDeletes';
import { queryOptionSetValue } from '@/lib/db/queries/optionSets';
import { queryLookupTableIds } from '@/lib/db/queries/lookupTables';
import type { LookupTableKey } from '@/types/lookupTable';
import type { Activity, Contact, FollowUp, Opportunity } from '@/types/entities';
import type { ActivityRow, ContactRow, FollowUpRow, OpportunityRow } from '@/types/db';
import type { OpportunityOptionValues, OpportunityLookupValues, AccountCloudOwners, AccountVendorIds } from '@/lib/sync/d365Adapter';

async function tryDirectPush<T>(
  pushFn: (token: string) => Promise<T>,
): Promise<{ success: true; result: T } | { success: false; error?: string }> {
  if (!isOnline()) {
    console.warn('[sync] Direct push skipped: offline');
    return { success: false, error: 'Offline — will sync when connection returns' };
  }
  if (!isTauriApp()) {
    console.warn('[sync] Direct push skipped: not Tauri app');
    return { success: false, error: 'Not running as Tauri app' };
  }
  try {
    const token = await getAccessToken(d365Request.scopes);
    if (!token) {
      console.warn('[sync] Direct push skipped: no access token');
      return { success: false, error: 'No D365 access token — sign in again' };
    }
    const result = await pushFn(token);
    return { success: true, result };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[sync] Direct push failed:', message);
    return { success: false, error: message };
  }
}

let cachedCallerD365Id: string | null = null;

async function getCallerD365Id(token: string): Promise<string | undefined> {
  if (cachedCallerD365Id) return cachedCallerD365Id;
  try {
    const adapter = getD365Adapter();
    cachedCallerD365Id = await adapter.whoAmI(token);
    return cachedCallerD365Id;
  } catch (err) {
    console.error('[sync] getCallerD365Id via WhoAmI failed:', err instanceof Error ? err.message : err);
    return undefined;
  }
}

const lastPush = new Map<string, Promise<unknown>>();

/** Runs the pushes of one record one after the other. A failed one doesn't stop the next, and requests have a time limit. */
function oneAtATime<T>(key: string, push: () => Promise<T>): Promise<T> {
  const previous = lastPush.get(key) ?? Promise.resolve();
  const current = previous.then(push, push);
  lastPush.set(key, current);
  const forget = () => {
    if (lastPush.get(key) === current) lastPush.delete(key);
  };
  current.then(forget, forget);
  return current;
}

/**
 * Sends a record as it is stored now, and marks it as synced. The caller's copy can predate a later edit, or an
 * earlier push that already created the record in D365. `versions` is what Dynamics may hold, empty when unknown.
 * Returns null when the record is gone: every caller stores it first, so it was deleted or the database was cleared.
 */
function pushStored<T extends { id: string }, Row extends SyncedRow>(
  table: SyncedTable,
  deleteType: (record: T) => string,
  record: T,
  toEntity: (row: Row) => T,
  send: (record: T, versions: T[]) => Promise<string>,
): Promise<string | null> {
  return oneAtATime(`${table}:${record.id}`, async () => {
    forgetUserDelete(table, record.id); // before reading the row, so that only a delete during this push counts
    const row = await queryStoredRow<Row>(table, record.id);
    if (!row) return null;
    await addAttempt(table, row);
    let remoteId = row.remote_id;
    try {
      remoteId = await send(toEntity(row), possibleVersions(row).map(toEntity));
      await markRowSynced(table, row, remoteId);
    } catch (err) {
      if (await queryStoredRow(table, row.id)) {
        if (err instanceof NotAppliedError) await removeAttempt(table, row);
        throw err;
      }
      console.warn(`[sync] Push failed for a record in ${table} that disappeared meanwhile:`, err);
    }
    if (await queryStoredRow(table, row.id)) return remoteId;
    // This push may have created it in Dynamics, also again after the user's delete.
    if (remoteId && wasDeletedByUser(table, row.id)) await insertPendingDelete(deleteType(toEntity(row)), remoteId);
    return null;
  });
}

const contactInfoOf = async (record: { contactId: string | null }) => {
  const info = record.contactId ? await queryContactPushInfo(record.contactId) : null;
  return { contactPhone: info?.phone ?? null, contactRemoteId: info?.remoteId ?? null };
};

const activityDeleteType = ({ type }: Activity) =>
  type === 'call' ? 'phonecall' : type === 'note' ? 'annotation' : 'appointment';

export function pushStoredActivity(token: string, activity: Activity, callerD365Id?: string): Promise<string | null> {
  const resolve = async (a: Activity) => ({ activity: a, ...(await contactInfoOf(a)) });
  return pushStored('activities', activityDeleteType, activity, (row: ActivityRow) => rowToActivity(row), async (stored, versions) => {
    const current = await resolve(stored);
    return getD365Adapter().pushActivity(
      token, stored, callerD365Id, current.contactPhone, current.contactRemoteId, await Promise.all(versions.map(resolve)),
    );
  });
}

export function pushStoredFollowUp(token: string, followUp: FollowUp): Promise<string | null> {
  return pushStored('follow_ups', () => 'task', followUp, (row: FollowUpRow) => rowToFollowUp(row), (stored, versions) =>
    getD365Adapter().pushFollowUp(token, stored, versions));
}

export function pushStoredContact(token: string, contact: Contact): Promise<string | null> {
  return pushStored('contacts', () => 'contact', contact, (row: ContactRow) => rowToContact(row), (stored, versions) =>
    getD365Adapter().pushContact(token, stored, versions));
}

export function pushStoredOpportunity(token: string, opportunity: Opportunity): Promise<string | null> {
  const resolve = async (o: Opportunity) => {
    const [optionValues, lookupValues, { contactRemoteId }] = await Promise.all([
      resolveOpportunityOptionValues(o),
      resolveOpportunityLookupValues(o),
      contactInfoOf(o),
    ]);
    return { opportunity: o, optionValues, lookupValues, contactRemoteId };
  };
  return pushStored('opportunities', () => 'opportunity', opportunity, (row: OpportunityRow) => rowToOpportunity(row), async (stored, versions) => {
    const current = await resolve(stored);
    return getD365Adapter().pushOpportunity(
      token, stored, current.optionValues, current.lookupValues, current.contactRemoteId, await Promise.all(versions.map(resolve)),
    );
  });
}

/** `deleted`: the record is no longer in the local database, so there is nothing to report. */
export type DirectPushResult = { remoteId: string } | { deleted: true } | { error: string } | null;

export async function directPushActivity(
  activity: Activity,
): Promise<DirectPushResult> {
  const result = await tryDirectPush(async (token) => pushStoredActivity(token, activity, await getCallerD365Id(token)));
  if (result.success) return result.result !== null ? { remoteId: result.result } : { deleted: true };
  if (result.error) return { error: result.error };
  return null;
}

export async function directPushFollowUp(
  followUp: FollowUp,
): Promise<DirectPushResult> {
  const result = await tryDirectPush((token) => pushStoredFollowUp(token, followUp));
  if (result.success) return result.result !== null ? { remoteId: result.result } : { deleted: true };
  if (result.error) return { error: result.error };
  return null;
}

export async function directPushContact(
  contact: Contact,
): Promise<{ remoteId: string } | null> {
  const result = await tryDirectPush((token) => pushStoredContact(token, contact));
  return result.success && result.result !== null ? { remoteId: result.result } : null;
}

export async function directDeleteContact(
  remoteId: string,
): Promise<boolean> {
  const result = await tryDirectPush(async (token) => {
    const adapter = getD365Adapter();
    await adapter.deleteContact(token, remoteId);
  });

  if (!result.success) {
    await insertPendingDelete('contact', remoteId);
  }
  return result.success;
}

export async function directDeleteActivity(
  remoteId: string,
  type: string,
): Promise<boolean> {
  const result = await tryDirectPush(async (token) => {
    const adapter = getD365Adapter();
    await adapter.deleteActivity(token, remoteId, type);
  });
  return result.success;
}

export async function directDeleteFollowUp(
  remoteId: string,
): Promise<boolean> {
  const result = await tryDirectPush(async (token) => {
    const adapter = getD365Adapter();
    await adapter.deleteFollowUp(token, remoteId);
  });
  return result.success;
}

export async function resolveOpportunityOptionValues(opportunity: Opportunity): Promise<OpportunityOptionValues> {
  const opt = (attr: string, label: string | null | undefined) =>
    label ? queryOptionSetValue('opportunity', attr, label) : Promise.resolve(null);
  const [stage, sellType, opportunityType, recordType, source,
    singleOrCrossSell, awsPartnerType, awsServiceType, apnTagging, endUserType,
    supportType, migrationType, publicSectorSegment] = await Promise.all([
    opt('im360_oppstage', opportunity.stage),
    opt('im360_opptype', opportunity.sellType),
    opt('im360_drpboxopptype', opportunity.opportunityType),
    opt('im360_recordtype', opportunity.recordType),
    opt('im360_source', opportunity.source),
    opt('im360_singleorcrosssell', opportunity.singleOrCrossSell),
    opt('im360_awspartnertype1', opportunity.awsPartnerType),
    opt('im360_awsservicetype', opportunity.awsServiceType),
    opt('im360_apntagging', opportunity.apnTagging),
    opt('im360_endusertype', opportunity.endUserType),
    opt('im360_supporttype', opportunity.supportType),
    opt('im360_migrationtype', opportunity.migrationType),
    opt('im360_publicsectorsegment', opportunity.publicSectorSegment),
  ]);
  return {
    stage, sellType, opportunityType, recordType, source,
    singleOrCrossSell, awsPartnerType, awsServiceType, apnTagging, endUserType,
    supportType, migrationType, publicSectorSegment,
  };
}

async function findIds(key: LookupTableKey, label: string): Promise<string[]> {
  const ids = await queryLookupTableIds(key, label);
  if (ids.length === 0) console.error(`[sync] No ${key} record matches this name, so it is not sent:`, label);
  return ids;
}

export async function resolveOpportunityLookupValues(opportunity: Opportunity): Promise<OpportunityLookupValues> {
  const lookup = (key: 'opportunity.primaryvendor' | 'opportunity.servicename' | 'opportunity.country' | 'opportunity.currency', label: string | null | undefined) =>
    label ? findIds(key, label) : Promise.resolve([]);
  const [primaryVendorIds, serviceNameIds, countryIds, currencyIds] = await Promise.all([
    lookup('opportunity.primaryvendor', opportunity.primaryVendor),
    lookup('opportunity.servicename', opportunity.serviceName),
    lookup('opportunity.country', opportunity.country),
    lookup('opportunity.currency', opportunity.currency),
  ]);
  return {
    primaryVendorIds,
    serviceNameId: serviceNameIds[0] ?? null,
    countryId: countryIds[0] ?? null,
    currencyId: currencyIds[0] ?? null,
  };
}

export async function directPushOpportunity(
  opportunity: Opportunity,
): Promise<DirectPushResult> {
  const result = await tryDirectPush((token) => pushStoredOpportunity(token, opportunity));
  if (result.success) return result.result !== null ? { remoteId: result.result } : { deleted: true };
  if (result.error) return { error: result.error };
  return null;
}

export async function directDeleteOpportunity(remoteId: string): Promise<boolean> {
  const result = await tryDirectPush(async (token) => {
    const adapter = getD365Adapter();
    await adapter.deleteOpportunity(token, remoteId);
  });
  return result.success;
}

export async function directPushPrimaryContact(
  accountId: string,
  contactRemoteId: string,
): Promise<{ success: true } | { success: false; error: string }> {
  const result = await tryDirectPush(async (token) => {
    const adapter = getD365Adapter();
    await adapter.setPrimaryContact(token, accountId, contactRemoteId);
  });
  if (result.success) return { success: true };
  return { success: false, error: result.error ?? 'Push failed' };
}

export async function directPushAccountCloudOwners(
  accountId: string,
  owners: AccountCloudOwners,
): Promise<{ success: true } | { success: false; error: string }> {
  const result = await tryDirectPush(async (token) => {
    const adapter = getD365Adapter();
    await adapter.pushAccountCloudOwners(token, accountId, owners);
  });
  if (result.success) return { success: true };
  return { success: false, error: result.error ?? 'Push failed' };
}

export async function directPushAccountVendorIds(
  accountId: string,
  vendorIds: AccountVendorIds,
): Promise<{ success: true } | { success: false; error: string }> {
  const result = await tryDirectPush(async (token) => {
    const adapter = getD365Adapter();
    await adapter.pushAccountVendorIds(token, accountId, vendorIds);
  });
  if (result.success) return { success: true };
  return { success: false, error: result.error ?? 'Push failed' };
}
