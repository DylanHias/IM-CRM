import type { Customer, Contact, Activity, FollowUp, ActivityType, Opportunity, OpportunityStatus } from '@/types/entities';
import type {
  D365Customer, D365Contact, D365ODataResponse,
  D365PhoneCall, D365Appointment, D365Annotation, D365Task, D365Opportunity,
} from '@/types/api';
import { v4 as uuidv4 } from 'uuid';
import { formatDisplayName } from '@/lib/utils/nameUtils';
import { EMPTY_OPP_EXTRA_FIELDS, getStatusReasonCode as getStatusReasonCodeForPush } from '@/lib/opportunityRules';
import { NotAppliedError, onlyChanges, pushError } from '@/lib/sync/onlyChanges';
import { OPTION_SET_FIELDS, type OptionSetFieldKey } from '@/lib/sync/optionSetConfig';
import type { LookupTableItem, LookupTableKey } from '@/types/lookupTable';
import { mockCustomers } from '@/lib/mock/customers';
import { mockContacts } from '@/lib/mock/contacts';

interface OptionSetData {
  entityName: string;
  attributeName: string;
  options: Array<{ value: number; label: string; displayOrder: number }>;
}

export interface OpportunityOptionValues {
  stage: number | null;
  sellType: number | null;
  opportunityType: number | null;
  recordType: number | null;
  source: number | null;
  singleOrCrossSell: number | null;
  awsPartnerType: number | null;
  awsServiceType: number | null;
  apnTagging: number | null;
  endUserType: number | null;
  supportType: number | null;
  migrationType: number | null;
  publicSectorSegment: number | null;
}

export interface OpportunityLookupValues {
  /** Every vendor with the chosen name; business units each have their own copy. */
  primaryVendorIds: string[];
  serviceNameId: string | null;
  countryId: string | null;
  currencyId: string | null;
}

/** A version of a record that Dynamics may hold: an update sends only what differs from one of them. */
export interface ActivityVersion {
  activity: Activity;
  contactPhone: string | null;
  contactRemoteId: string | null;
}

export interface OpportunityVersion {
  opportunity: Opportunity;
  optionValues: OpportunityOptionValues;
  lookupValues: OpportunityLookupValues;
  contactRemoteId: string | null;
}

export interface LookupTableFetchResult {
  key: LookupTableKey;
  items: LookupTableItem[];
}

export interface ID365Adapter {
  fetchCustomers(token: string, lastSync?: string): Promise<Customer[]>;
  fetchContacts(token: string, customerIds: Set<string>, lastSync?: string, fetchAgain?: string[]): Promise<Contact[]>;
  fetchPhoneCalls(token: string, customerIds: Set<string>, lastSync?: string, fetchAgain?: string[]): Promise<Activity[]>;
  fetchAppointments(token: string, customerIds: Set<string>, lastSync?: string, fetchAgain?: string[]): Promise<Activity[]>;
  fetchAnnotations(token: string, customerIds: Set<string>, lastSync?: string, fetchAgain?: string[]): Promise<Activity[]>;
  fetchTasks(token: string, customerIds: Set<string>, lastSync?: string, fetchAgain?: string[]): Promise<FollowUp[]>;
  fetchOptionSets(token: string): Promise<OptionSetData[]>;
  whoAmI(token: string): Promise<string>;
  pushActivity(token: string, activity: Activity, callerD365Id?: string, contactPhone?: string | null, contactRemoteId?: string | null, versions?: ActivityVersion[]): Promise<string>;
  pushFollowUp(token: string, followUp: FollowUp, versions?: FollowUp[]): Promise<string>;
  deleteActivity(token: string, remoteId: string, type: string): Promise<void>;
  deleteFollowUp(token: string, remoteId: string): Promise<void>;
  fetchOpportunities(token: string, customerIds: Set<string>, ownerIds: Set<string>, lastSync?: string, fetchAgain?: string[]): Promise<Opportunity[]>;
  pushOpportunity(token: string, opportunity: Opportunity, optionValues: OpportunityOptionValues, lookupValues: OpportunityLookupValues, contactRemoteId?: string | null, versions?: OpportunityVersion[]): Promise<string>;
  deleteOpportunity(token: string, remoteId: string): Promise<void>;
  fetchLookupTables(token: string): Promise<LookupTableFetchResult[]>;
  pushContact(token: string, contact: Contact, versions?: Contact[]): Promise<string>;
  deleteContact(token: string, remoteId: string): Promise<void>;
  setPrimaryContact(token: string, accountId: string, contactRemoteId: string): Promise<void>;
  pushAccountCloudOwners(token: string, accountId: string, owners: AccountCloudOwners): Promise<void>;
  pushAccountVendorIds(token: string, accountId: string, vendorIds: AccountVendorIds): Promise<void>;
}

export interface AccountCloudOwners {
  customerSuccessManagerId: string | null;
  awsOwnerId: string | null;
  azureOwnerId: string | null;
  insideSalesOwnerId: string | null;
  accountManagerId: string | null;
}

export interface AccountVendorIds {
  mpnId: string | null;
  apnId: string | null;
}

// D365 standard industry code → label mapping
const INDUSTRY_CODE_MAP: Record<number, string> = {
  1: 'Accounting',
  2: 'Agriculture and Non-petrol Natural Resource Extraction',
  3: 'Broadcasting Printing and Publishing',
  4: 'Brokers',
  5: 'Building Supply Retail',
  6: 'Business Services',
  7: 'Consulting',
  8: 'Consumer Services',
  9: 'Design, Direction and Creative Management',
  10: 'Distributors, Dispatchers and Processors',
  11: 'Doctor\'s Offices and Clinics',
  12: 'Durable Manufacturing',
  13: 'Eating and Drinking Places',
  14: 'Entertainment Retail',
  15: 'Equipment Rental and Leasing',
  16: 'Financial',
  17: 'Food and Tobacco Processing',
  18: 'Inbound Capital Intensive Processing',
  19: 'Inbound Repair and Services',
  20: 'Insurance',
  21: 'Legal Services',
  22: 'Non-Durable Merchandise Retail',
  23: 'Outbound Consumer Service',
  24: 'Petrochemical Extraction and Distribution',
  25: 'Service Retail',
  26: 'SIC Code 01 - Crops',
  27: 'SIC Code 02 - Livestock and Animal Specialties',
  28: 'SIC Code 07 - Agricultural Services',
  29: 'SIC Code 08 - Forestry',
  30: 'SIC Code 09 - Fishing, Hunting, and Trapping',
  31: 'SIC Code 10 - Metal Mining',
  32: 'SIC Code 12 - Coal Mining',
  33: 'SIC Code 13 - Oil and Gas Extraction',
  34: 'SIC Code 14 - Nonmetallic Minerals, Except Fuels',
  35: 'Snack Food Production and Distribution',
  36: 'Transportation',
  37: 'Utility Creation and Distribution',
  38: 'Vehicle Retail',
  39: 'Wholesale',
};

function mapD365CustomerToCustomer(d365: D365Customer, now: string): Customer {
  return {
    id: d365.accountid,
    name: d365.name,
    accountNumber: d365.accountnumber,
    bcn: d365.im360_bcn,
    resellerId: d365.im360_cloudresellerid ?? null,
    armId: d365.im360_armid ? d365.im360_armid.replace(/^'|'$/g, '') || null : null,
    industry: d365.industrycode != null
      ? (d365['industrycode@OData.Community.Display.V1.FormattedValue'] ?? INDUSTRY_CODE_MAP[d365.industrycode] ?? String(d365.industrycode))
      : null,
    segment: d365['im360_mainsegmentation@OData.Community.Display.V1.FormattedValue'] ?? null,
    ownerId: d365._ownerid_value,
    ownerName: d365['_ownerid_value@OData.Community.Display.V1.FormattedValue'] ?? null,
    customerSuccessManagerId: d365._im360_cloudowner_value ?? null,
    customerSuccessManagerName: d365['_im360_cloudowner_value@OData.Community.Display.V1.FormattedValue'] ?? null,
    awsOwnerId: d365.im360_clouddetailId?._im360_awsowneruser_value ?? null,
    awsOwnerName: d365.im360_clouddetailId?.['_im360_awsowneruser_value@OData.Community.Display.V1.FormattedValue'] ?? null,
    azureOwnerId: d365.im360_clouddetailId?._im360_azureowneruyser_value ?? null,
    azureOwnerName: d365.im360_clouddetailId?.['_im360_azureowneruyser_value@OData.Community.Display.V1.FormattedValue'] ?? null,
    insideSalesOwnerId: d365.im360_clouddetailId?._im360_servicessalesowneruser_value ?? null,
    insideSalesOwnerName: d365.im360_clouddetailId?.['_im360_servicessalesowneruser_value@OData.Community.Display.V1.FormattedValue'] ?? null,
    accountManagerId: d365._im360_outsidesales1_value ?? null,
    accountManagerName: d365['_im360_outsidesales1_value@OData.Community.Display.V1.FormattedValue'] ?? null,
    mpnId: d365.im360_mpnid ?? null,
    apnId: d365.im360_apnid ?? null,
    phone: d365.telephone1,
    email: d365.emailaddress1,
    addressStreet: d365.address1_line1,
    addressCity: d365.address1_city,
    addressCountry: d365.address1_country,
    website: d365.websiteurl,
    cloudCustomer: null, // derived from contacts after sync (see recomputeCloudCustomerStatus)
    healthScore: null, // derived post-sync (see recomputeCustomerHealthScores)
    arr: null,
    arrCurrency: null,
    status: d365.statecode === 0 ? 'active' : 'inactive',
    lastActivityAt: null,
    syncedAt: now,
    createdAt: now,
    updatedAt: d365.modifiedon,
  };
}

function mapD365ContactToContact(d365: D365Contact, now: string): Contact {
  return {
    id: d365.contactid,
    customerId: d365._parentcustomerid_value,
    firstName: d365.firstname ?? '',
    lastName: d365.lastname ?? '',
    jobTitle: d365.im360_jobfunctions ?? d365.jobtitle,
    email: d365.emailaddress1,
    phone: d365.telephone1,
    mobile: d365.mobilephone,
    notes: null,
    contactType: d365['_im360_contacttypes_value@OData.Community.Display.V1.FormattedValue']
      ?? d365['im360_contacttype@OData.Community.Display.V1.FormattedValue']
      ?? null,
    contactTypeId: d365._im360_contacttypes_value ?? null,
    countryId: d365._im360_countryid_value ?? null,
    countryName: d365['_im360_countryid_value@OData.Community.Display.V1.FormattedValue'] ?? null,
    cloudContact: d365.im360_cloudcontact ?? null,
    isPrimary: false,
    syncStatus: 'synced',
    remoteId: d365.contactid,
    source: 'd365',
    syncedAt: now,
    createdAt: now,
    updatedAt: d365.modifiedon,
  };
}


const entityLogicalOf = (type: ActivityType) =>
  type === 'call' ? 'phonecall' : type === 'note' ? 'annotation' : 'appointment';

function activityStatusToD365State(
  status: Activity['activityStatus'],
  type: Activity['type'],
): { statecode: number; statuscode: number } {
  if (status === 'rejected') {
    // Cancelled state — phonecall: 3, appointment: 4
    return type === 'call' ? { statecode: 2, statuscode: 3 } : { statecode: 2, statuscode: 4 };
  }
  // completed + expired both map to Completed — phonecall: 2 (Made), appointment: 3
  return type === 'call' ? { statecode: 1, statuscode: 2 } : { statecode: 1, statuscode: 3 };
}

function mapD365StateToActivityStatus(statecode: number): Activity['activityStatus'] {
  if (statecode === 0) return 'open';
  if (statecode === 2) return 'rejected';
  return 'completed';
}

function lastEditor(d365: {
  _modifiedby_value?: string | null;
  '_modifiedby_value@OData.Community.Display.V1.FormattedValue'?: string;
}): { modifiedById: string | null; modifiedByName: string | null } {
  const name = d365['_modifiedby_value@OData.Community.Display.V1.FormattedValue'];
  return { modifiedById: d365._modifiedby_value ?? null, modifiedByName: name ? formatDisplayName(name) : null };
}

function mapD365PhoneCallToActivity(d365: D365PhoneCall, now: string): Activity {
  return {
    id: uuidv4(),
    customerId: d365._im360_account_value ?? d365._regardingobjectid_value ?? '',
    contactId: d365._im360_contact_value ?? null,
    type: 'call' as ActivityType,
    subject: d365.subject ?? 'Phone Call',
    description: d365.description ?? d365.im360_internalcomments ?? null,
    occurredAt: d365.actualend ?? d365.createdon,
    startTime: null,
    activityStatus: mapD365StateToActivityStatus(d365.statecode),
    direction: d365.directioncode === true ? 'outgoing' : d365.directioncode === false ? 'incoming' : null,
    createdById: d365._ownerid_value ?? '',
    createdByName: d365['_ownerid_value@OData.Community.Display.V1.FormattedValue'] ?? 'Unknown',
    syncStatus: 'synced',
    remoteId: d365.activityid,
    source: 'd365',
    createdAt: d365.createdon,
    updatedAt: d365.modifiedon,
    ...lastEditor(d365),
  };
}

function mapD365AppointmentToActivity(d365: D365Appointment, now: string): Activity {
  const type: ActivityType = d365.im360_appointmenttype === 2 ? 'visit' : 'meeting';

  return {
    id: uuidv4(),
    customerId: d365._im360_account_value ?? d365._regardingobjectid_value ?? '',
    contactId: d365._im360_contact_value ?? null,
    type,
    subject: d365.subject ?? 'Appointment',
    description: d365.description ?? null,
    occurredAt: d365.scheduledend ?? d365.createdon,
    startTime: d365.scheduledstart ?? null,
    activityStatus: mapD365StateToActivityStatus(d365.statecode),
    direction: null,
    createdById: d365._ownerid_value ?? '',
    createdByName: d365['_ownerid_value@OData.Community.Display.V1.FormattedValue'] ?? 'Unknown',
    syncStatus: 'synced',
    remoteId: d365.activityid,
    source: 'd365',
    createdAt: d365.createdon,
    updatedAt: d365.modifiedon,
    ...lastEditor(d365),
  };
}

function mapD365AnnotationToActivity(d365: D365Annotation, now: string): Activity {
  return {
    id: uuidv4(),
    customerId: d365._objectid_value ?? '',
    contactId: null,
    type: 'note' as ActivityType,
    subject: d365.subject ?? 'Note',
    description: d365.notetext ?? null,
    occurredAt: d365.createdon,
    startTime: null,
    activityStatus: 'completed',
    direction: null,
    createdById: d365._ownerid_value ?? '',
    createdByName: d365['_ownerid_value@OData.Community.Display.V1.FormattedValue'] ?? 'Unknown',
    syncStatus: 'synced',
    remoteId: d365.annotationid,
    source: 'd365',
    createdAt: d365.createdon,
    updatedAt: d365.modifiedon,
    ...lastEditor(d365),
  };
}

function mapD365TaskToFollowUp(d365: D365Task, now: string): FollowUp {
  const completed = d365.statecode === 1;
  return {
    id: uuidv4(),
    customerId: d365._regardingobjectid_value ?? '',
    activityId: null,
    title: d365.subject ?? 'Task',
    description: d365.description ?? null,
    dueDate: d365.scheduledend ? d365.scheduledend.split('T')[0] : now.split('T')[0],
    completed,
    completedAt: completed ? (d365.actualend ?? d365.im360_completedon ?? d365.modifiedon) : null,
    createdById: d365._ownerid_value ?? '',
    createdByName: d365['_ownerid_value@OData.Community.Display.V1.FormattedValue'] ?? 'Unknown',
    syncStatus: 'synced',
    remoteId: d365.activityid,
    source: 'd365',
    createdAt: d365.createdon,
    updatedAt: d365.modifiedon,
  };
}

/** Extract the GUID from D365's OData-EntityId response header and normalize to lowercase.
 *  D365 returns uppercase GUIDs in POST response headers but lowercase in GET responses —
 *  lowercasing everywhere prevents duplicate rows on the next sync (see migration v25). */
function parseEntityIdHeader(header: string | null): string {
  const value = header ?? '';
  const match = value.match(/\(([^)]+)\)$/);
  return (match ? match[1] : value).toLowerCase();
}

async function fetchAllPages<T>(
  firstUrl: string,
  token: string,
  label?: string,
): Promise<T[]> {
  const results: T[] = [];
  let url: string | undefined = firstUrl;
  let page = 0;

  while (url) {
    page++;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        'OData-MaxVersion': '4.0',
        'OData-Version': '4.0',
        Accept: 'application/json',
        Prefer: 'odata.include-annotations="*",odata.maxpagesize=5000',
      },
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`D365 API error ${res.status}: ${text}`);
    }

    const json: D365ODataResponse<T> = await res.json();
    results.push(...json.value);
    console.log(`[sync] ${label ?? 'D365'} page ${page}: ${json.value.length} records (total so far: ${results.length})`);
    url = json['@odata.nextLink'];
  }

  console.log(`[sync] ${label ?? 'D365'} fetch complete: ${results.length} records across ${page} page(s)`);
  return results;
}

/** D365's @OData.Community.Display.V1.FormattedValue for a currency lookup is the
 *  human-readable currencyname (e.g. "US Dollar", "Euro"). The local Opportunity stores
 *  ISO code (USD, EUR) so Intl.NumberFormat works. Map the few names we expect. */
function currencyNameToIso(name: string | undefined): string {
  if (!name) return 'EUR';
  const trimmed = name.trim();
  if (/^[A-Z]{3}$/.test(trimmed)) return trimmed; // already ISO
  const map: Record<string, string> = {
    'us dollar': 'USD',
    'euro': 'EUR',
    'pound sterling': 'GBP',
    'swiss franc': 'CHF',
    'schweizer franken': 'CHF',
    'danish kroner': 'DKK',
    'norwegian kroner': 'NOK',
    'swedish kronor': 'SEK',
    'czech koruna': 'CZK',
    'česká koruna': 'CZK',
    'polish zloty': 'PLN',
    'złoty polski': 'PLN',
    'forint': 'HUF',
    'turkish lira': 'TRY',
    'saudi riyal': 'SAR',
    'qatari riyal': 'QAR',
    'united arab emirates dirham': 'AED',
    'bahraini dinar': 'BHD',
    'kuwaiti dinar': 'KWD',
    'omani rial': 'OMR',
    'egyptian pound': 'EGP',
  };
  return map[trimmed.toLowerCase()] ?? 'EUR';
}

function mapD365OpportunityToOpportunity(r: D365Opportunity, now: string): Opportunity {
  const statusMap: Record<number, OpportunityStatus> = { 0: 'Open', 1: 'Won', 2: 'Lost' };
  const status = statusMap[r.statecode] ?? 'Open';
  const expiration = r.estimatedclosedate;
  // Prefer im360_primaryvendorid (the populated lookup), fallback to legacy im360_primaryvendor
  const primaryVendor =
    r['_im360_primaryvendorid_value@OData.Community.Display.V1.FormattedValue']
    ?? r['_im360_primaryvendor_value@OData.Community.Display.V1.FormattedValue']
    ?? null;
  return {
    ...EMPTY_OPP_EXTRA_FIELDS,
    id: uuidv4(),
    customerId: r._parentaccountid_value ?? '',
    contactId: r._parentcontactid_value ?? null,
    status,
    subject: r.name ?? '',
    bcn: r.im360_bcn ?? null,
    multiVendorOpportunity: r.im360_multivendoropportunity ?? false,
    sellType: r['im360_opptype@OData.Community.Display.V1.FormattedValue'] ?? '',
    primaryVendor,
    opportunityType: r['im360_drpboxopptype@OData.Community.Display.V1.FormattedValue'] ?? null,
    stage: r['im360_oppstage@OData.Community.Display.V1.FormattedValue'] ?? 'Prospecting',
    probability: r.closeprobability ?? 5,
    expirationDate: expiration ? expiration.split('T')[0] : null,
    estimatedRevenue: r.estimatedvalue ?? null,
    currency: currencyNameToIso(r['_transactioncurrencyid_value@OData.Community.Display.V1.FormattedValue']),
    country: r['_im360_country_value@OData.Community.Display.V1.FormattedValue'] ?? 'Belgium',
    source: r['im360_source@OData.Community.Display.V1.FormattedValue'] ?? 'cloud',
    recordType: r['im360_recordtype@OData.Community.Display.V1.FormattedValue'] ?? 'Sales',
    customerNeed: r.customerneed ?? null,
    syncStatus: 'synced',
    remoteId: r.opportunityid,
    opportunityNumber: r.im360_oppid ?? null,
    createdById: r._ownerid_value ?? '',
    createdByName: r['_ownerid_value@OData.Community.Display.V1.FormattedValue'] ?? 'Unknown',
    createdAt: r.createdon ?? now,
    updatedAt: r.modifiedon ?? now,
    ...lastEditor(r),
    singleOrCrossSell: r['im360_singleorcrosssell@OData.Community.Display.V1.FormattedValue'] ?? null,
    estimatedMRR: r.im360_estimatedmrr ?? null,
    estimatedMargin: r.im360_estimatedmarginvalue ?? null,
    annualRevenue: r.im360_annualrevenue ?? null,
    apnId: r.im360_apnid ?? null,
    awsPartnerType: r['im360_awspartnertype1@OData.Community.Display.V1.FormattedValue'] ?? null,
    awsServiceType: r['im360_awsservicetype@OData.Community.Display.V1.FormattedValue'] ?? null,
    apnTagging: r['im360_apntagging@OData.Community.Display.V1.FormattedValue'] ?? null,
    endUserType: r['im360_endusertype@OData.Community.Display.V1.FormattedValue'] ?? null,
    supportType: r['im360_supporttype@OData.Community.Display.V1.FormattedValue'] ?? null,
    payerAccount: r.im360_payeraccount ?? null,
    existingPayeeAccount: r.im360_existingpayeeaccount ?? null,
    consolidationAcceptanceDate: r.im360_consolidationacceptancedate ? r.im360_consolidationacceptancedate.split('T')[0] : null,
    msCspTenant: r.im360_mscsptenant ?? null,
    mpnId: r.im360_mpnid ?? null,
    migrationType: r['im360_migrationtype@OData.Community.Display.V1.FormattedValue'] ?? null,
    serviceName: r['_im360_servicename1_value@OData.Community.Display.V1.FormattedValue'] ?? null,
    competitiveWinback: r.im360_competitivewinback ?? null,
    publicSectorSegment: r['im360_publicsectorsegment@OData.Community.Display.V1.FormattedValue'] ?? null,
    statusReason: status === 'Open' ? null : (r['statuscode@OData.Community.Display.V1.FormattedValue'] ?? null),
    actualRevenue: r.actualvalue ?? null,
    closeDate: status === 'Open' ? null : (r.actualclosedate ? r.actualclosedate.split('T')[0] : null),
    competitorId: null,
    closeDescription: status === 'Open' ? null : (r.description ?? null),
    secondaryOwnerId: r._im360_secondaryowner_value ?? null,
    secondaryOwnerName: r['_im360_secondaryowner_value@OData.Community.Display.V1.FormattedValue'] ?? null,
  };
}

/** Without a limit one request that never gets an answer would hold up every later push of the same record. */
const PUSH_TIMEOUT_MS = 2 * 60_000;
const pushFetch = (url: string, init: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(PUSH_TIMEOUT_MS) });

/** Limits a fetch to what changed since the last sync, plus the records asked for by id. */
function changedSince(lastSync: string | undefined, idField: string, fetchAgain: string[] = []): string {
  if (!lastSync) return '';
  // One malformed id would make Dynamics refuse the whole request.
  const ids = fetchAgain.filter((id) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id));
  return ` and (${[`modifiedon gt ${lastSync}`, ...ids.map((id) => `${idField} eq ${id}`)].join(' or ')})`;
}

class RealD365Adapter implements ID365Adapter {
  private baseUrl = (process.env.NEXT_PUBLIC_D365_BASE_URL ?? '').replace(/\/+$/, '');
  private navPropertyCache = new Map<string, string | null>();

  /** Resolve the correct navigation property name for a custom lookup via D365 metadata. */
  private async resolveNavProperty(
    token: string,
    entityLogicalName: string,
    attributeLogicalName: string,
  ): Promise<string | null> {
    const cacheKey = `${entityLogicalName}.${attributeLogicalName}`;
    if (this.navPropertyCache.has(cacheKey)) return this.navPropertyCache.get(cacheKey)!;

    try {
      const url =
        `${this.baseUrl}/api/data/v9.2/EntityDefinitions(LogicalName='${entityLogicalName}')` +
        `/ManyToOneRelationships?$filter=ReferencingAttribute eq '${attributeLogicalName}'` +
        `&$select=ReferencingEntityNavigationPropertyName`;
      const res = await pushFetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          'OData-MaxVersion': '4.0',
          'OData-Version': '4.0',
          Accept: 'application/json',
        },
      });
      if (!res.ok) {
        console.error(`[sync] Failed to resolve nav property for ${cacheKey}: ${res.status}`);
        this.navPropertyCache.set(cacheKey, null);
        return null;
      }
      const data = (await res.json()) as { value: Array<{ ReferencingEntityNavigationPropertyName: string }> };
      const navName = data.value[0]?.ReferencingEntityNavigationPropertyName ?? null;
      console.log(`[sync] Resolved nav property for ${cacheKey}: ${navName}`);
      this.navPropertyCache.set(cacheKey, navName);
      return navName;
    } catch (err) {
      console.error(`[sync] Error resolving nav property for ${cacheKey}:`, err);
      this.navPropertyCache.set(cacheKey, null);
      return null;
    }
  }

  async fetchCustomers(token: string, lastSync?: string): Promise<Customer[]> {
    const select = [
      'accountid', 'name', 'accountnumber', 'im360_bcn', 'im360_armid', 'im360_cloudresellerid', 'industrycode',
      '_ownerid_value',
      '_im360_cloudowner_value', '_im360_clouddetailid_value',
      '_im360_outsidesales1_value',
      'im360_mpnid', 'im360_apnid',
      'telephone1', 'emailaddress1', 'address1_line1',
      'address1_city', 'address1_country', 'websiteurl',
      'im360_mainsegmentation',
      'statecode', 'modifiedon',
    ].join(',');
    const expand = 'im360_clouddetailId($select=im360_accountclouddetailid,_im360_awsowneruser_value,_im360_azureowneruyser_value,_im360_servicessalesowneruser_value)';

    let filter = "statecode eq 0 and (address1_country eq 'BE' or address1_country eq 'NL' or address1_country eq 'LU')";
    if (lastSync) filter += ` and modifiedon gt ${lastSync}`;
    const url = `${this.baseUrl}/api/data/v9.2/accounts?$select=${select}&$expand=${encodeURIComponent(expand)}&$filter=${encodeURIComponent(filter)}`;
    const now = new Date().toISOString();
    const records = await fetchAllPages<D365Customer>(url, token, 'Accounts');
    const mapped = records.map((r) => mapD365CustomerToCustomer(r, now));
    const valid = mapped.filter((c) => c.name != null && c.name.trim() !== '');
    const dropped = mapped.length - valid.length;
    if (dropped > 0) {
      console.warn(`[sync] Dropped ${dropped} D365 account(s) with missing name`);
    }
    return valid;
  }

  async fetchContacts(token: string, customerIds: Set<string>, lastSync?: string, fetchAgain?: string[]): Promise<Contact[]> {
    const select = [
      'contactid', '_parentcustomerid_value', 'firstname', 'lastname',
      'jobtitle', 'im360_jobfunctions', 'emailaddress1', 'telephone1', 'mobilephone',
      'im360_contacttype', '_im360_contacttypes_value', '_im360_countryid_value',
      'im360_cloudcontact', 'modifiedon',
    ].join(',');

    let filter = 'statecode eq 0 and _parentcustomerid_value ne null';
    filter += changedSince(lastSync, 'contactid', fetchAgain);
    const url = `${this.baseUrl}/api/data/v9.2/contacts?$select=${select}&$filter=${encodeURIComponent(filter)}`;
    const now = new Date().toISOString();
    const records = await fetchAllPages<D365Contact>(url, token, 'Contacts');
    return records
      .map((r) => mapD365ContactToContact(r, now))
      .filter((c) => customerIds.has(c.customerId));
  }

  async fetchPhoneCalls(token: string, customerIds: Set<string>, lastSync?: string, fetchAgain?: string[]): Promise<Activity[]> {
    const select = [
      'activityid', 'subject', 'description', 'im360_internalcomments',
      '_im360_account_value', '_regardingobjectid_value', '_im360_contact_value', '_ownerid_value',
      'directioncode', 'actualend', 'createdon', 'statecode', 'modifiedon', '_modifiedby_value',
    ].join(',');

    let filter = 'statecode ne 2 and (_im360_account_value ne null or _regardingobjectid_value ne null)';
    filter += changedSince(lastSync, 'activityid', fetchAgain);
    const url = `${this.baseUrl}/api/data/v9.2/phonecalls?$select=${select}&$filter=${encodeURIComponent(filter)}`;
    const now = new Date().toISOString();
    const records = await fetchAllPages<D365PhoneCall>(url, token, 'Phone Calls');
    return records
      .map((r) => mapD365PhoneCallToActivity(r, now))
      .filter((a) => customerIds.has(a.customerId));
  }

  async fetchAppointments(token: string, customerIds: Set<string>, lastSync?: string, fetchAgain?: string[]): Promise<Activity[]> {
    const select = [
      'activityid', 'subject', 'description', 'im360_appointmenttype',
      '_im360_account_value', '_regardingobjectid_value', '_im360_contact_value', '_ownerid_value',
      'scheduledstart', 'scheduledend', 'statecode', 'createdon', 'modifiedon', '_modifiedby_value',
    ].join(',');

    let filter = 'statecode ne 2 and (_im360_account_value ne null or _regardingobjectid_value ne null) and im360_appointmenttype ne 1';
    filter += changedSince(lastSync, 'activityid', fetchAgain);
    const url = `${this.baseUrl}/api/data/v9.2/appointments?$select=${select}&$filter=${encodeURIComponent(filter)}`;
    const now = new Date().toISOString();
    const records = await fetchAllPages<D365Appointment>(url, token, 'Appointments');
    return records
      .map((r) => mapD365AppointmentToActivity(r, now))
      .filter((a) => customerIds.has(a.customerId));
  }

  async fetchAnnotations(token: string, customerIds: Set<string>, lastSync?: string, fetchAgain?: string[]): Promise<Activity[]> {
    const select = [
      'annotationid', 'subject', 'notetext', '_objectid_value',
      'objecttypecode', '_ownerid_value', 'createdon', 'modifiedon', '_modifiedby_value',
    ].join(',');

    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
    const minDate = oneYearAgo.toISOString();

    let filter = `objecttypecode eq 'account' and createdon gt ${minDate}`;
    filter += changedSince(lastSync, 'annotationid', fetchAgain);
    const url = `${this.baseUrl}/api/data/v9.2/annotations?$select=${select}&$filter=${encodeURIComponent(filter)}`;
    const now = new Date().toISOString();
    const records = await fetchAllPages<D365Annotation>(url, token, 'Annotations');
    return records
      .map((r) => mapD365AnnotationToActivity(r, now))
      .filter((a) => customerIds.has(a.customerId));
  }

  async fetchTasks(token: string, customerIds: Set<string>, lastSync?: string, fetchAgain?: string[]): Promise<FollowUp[]> {
    const select = [
      'activityid', 'subject', 'description', '_regardingobjectid_value',
      '_ownerid_value', 'scheduledend', 'statecode', 'actualend',
      'im360_completedon', 'createdon', 'modifiedon',
    ].join(',');

    let filter = '_regardingobjectid_value ne null';
    filter += changedSince(lastSync, 'activityid', fetchAgain);
    const url = `${this.baseUrl}/api/data/v9.2/tasks?$select=${select}&$filter=${encodeURIComponent(filter)}`;
    const now = new Date().toISOString();
    const records = await fetchAllPages<D365Task>(url, token, 'Tasks');
    return records
      .map((r) => mapD365TaskToFollowUp(r, now))
      .filter((t) => customerIds.has(t.customerId));
  }

  async fetchOpportunities(token: string, customerIds: Set<string>, ownerIds: Set<string>, lastSync?: string, fetchAgain?: string[]): Promise<Opportunity[]> {
    if (ownerIds.size === 0) {
      console.warn('[sync] No team owner ids provided — skipping opportunity fetch');
      return [];
    }

    const select = [
      'opportunityid', 'im360_oppid', 'name', 'statecode', 'statuscode',
      'estimatedvalue', 'estimatedclosedate', 'actualvalue', 'actualclosedate',
      'closeprobability', 'customerneed', 'description',
      'im360_bcn', 'im360_multivendoropportunity',
      'im360_oppstage', 'im360_opptype', 'im360_drpboxopptype', 'im360_recordtype',
      'im360_source', 'im360_singleorcrosssell',
      'im360_apnid', 'im360_awspartnertype1', 'im360_awsservicetype', 'im360_apntagging',
      'im360_endusertype', 'im360_supporttype', 'im360_payeraccount',
      'im360_existingpayeeaccount', 'im360_consolidationacceptancedate',
      'im360_mscsptenant', 'im360_mpnid', 'im360_migrationtype',
      'im360_competitivewinback', 'im360_publicsectorsegment',
      'im360_estimatedmrr', 'im360_annualrevenue',
      'im360_estimatedmarginvalue',
      '_im360_primaryvendor_value', '_im360_primaryvendorid_value',
      '_im360_servicename1_value', '_im360_country_value', '_transactioncurrencyid_value',
      '_parentaccountid_value', '_parentcontactid_value', '_ownerid_value',
      '_im360_secondaryowner_value',
      'createdon', 'modifiedon', '_modifiedby_value',
    ].join(',');

    const ownerClause = Array.from(ownerIds).map((id) => `_ownerid_value eq ${id}`).join(' or ');
    let filter = `statecode ne 3 and _parentaccountid_value ne null and (${ownerClause})`;
    filter += changedSince(lastSync, 'opportunityid', fetchAgain);
    const url = `${this.baseUrl}/api/data/v9.2/opportunities?$select=${select}&$filter=${encodeURIComponent(filter)}`;
    const now = new Date().toISOString();
    const records = await fetchAllPages<D365Opportunity>(url, token, 'Opportunities');
    return records
      .map((r) => mapD365OpportunityToOpportunity(r, now))
      .filter((o) => o.customerId && customerIds.has(o.customerId));
  }

  async fetchOptionSets(token: string): Promise<OptionSetData[]> {
    const entries = Object.entries(OPTION_SET_FIELDS) as [OptionSetFieldKey, typeof OPTION_SET_FIELDS[OptionSetFieldKey]][];

    const promises = entries.map(async ([, config]): Promise<OptionSetData | null> => {
      try {
        const url = `${this.baseUrl}/api/data/v9.2/EntityDefinitions(LogicalName='${config.entityName}')/Attributes(LogicalName='${config.attributeName}')/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?$select=LogicalName&$expand=OptionSet($select=Options)`;
        const res = await fetch(url, {
          headers: {
            Authorization: `Bearer ${token}`,
            'OData-MaxVersion': '4.0',
            'OData-Version': '4.0',
            Accept: 'application/json',
          },
        });

        if (!res.ok) {
          console.error(`[sync] Failed to fetch option set ${config.entityName}.${config.attributeName}: ${res.status}`);
          return null;
        }

        const json = await res.json();
        const options = (json.OptionSet?.Options ?? []).map((opt: { Value: number; Label: { UserLocalizedLabel?: { Label: string } | null; LocalizedLabels?: Array<{ Label: string }> } }, idx: number) => ({
          value: opt.Value,
          label: opt.Label?.UserLocalizedLabel?.Label ?? opt.Label?.LocalizedLabels?.[0]?.Label ?? String(opt.Value),
          displayOrder: idx,
        }));

        return { entityName: config.entityName, attributeName: config.attributeName, options };
      } catch (err) {
        console.error(`[sync] Error fetching option set ${config.entityName}.${config.attributeName}:`, err);
        return null;
      }
    });

    const results = await Promise.all(promises);
    return results.filter((v): v is OptionSetData => v !== null);
  }

  async whoAmI(token: string): Promise<string> {
    const res = await fetch(`${this.baseUrl}/api/data/v9.2/WhoAmI`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'OData-MaxVersion': '4.0',
        'OData-Version': '4.0',
      },
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`D365 WhoAmI failed ${res.status}: ${text}`);
    }
    const data = await res.json() as { UserId: string };
    return data.UserId;
  }

  /**
   * Creates a record, or updates it with `changes`. Without `If-Match` Dynamics creates a missing record
   * from an update, and from the changes alone that would be a half-empty one. So when it is gone, all of it is sent.
   */
  private async writeRecord(
    token: string,
    entitySet: string,
    label: string,
    remoteId: string | null,
    body: Record<string, unknown>,
    changes: Record<string, unknown> | null,
  ): Promise<{ id: string; recreated: boolean }> {
    if (remoteId && changes && Object.keys(changes).length === 0) return { id: remoteId, recreated: false };
    const write = (content: Record<string, unknown>, headers?: Record<string, string>) =>
      pushFetch(`${this.baseUrl}/api/data/v9.2/${entitySet}${remoteId ? `(${remoteId})` : ''}`, {
        method: remoteId ? 'PATCH' : 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'OData-MaxVersion': '4.0',
          'OData-Version': '4.0',
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
          ...headers,
        },
        body: JSON.stringify(content),
      });

    let res = await (changes ? write(changes, { 'If-Match': '*' }) : write(body));
    const recreated = !!changes && res.status === 404;
    if (recreated) res = await write(body);
    if (!res.ok) {
      const text = await res.text();
      throw pushError(res.status, `D365 push ${label} failed ${res.status}: ${text}`);
    }
    return { id: remoteId ?? parseEntityIdHeader(res.headers.get('OData-EntityId')), recreated };
  }

  async pushActivity(
    token: string,
    activity: Activity,
    callerD365Id?: string,
    contactPhone?: string | null,
    contactRemoteId?: string | null,
    versions: ActivityVersion[] = [],
  ): Promise<string> {
    const accountBind = `/accounts(${activity.customerId})`;

    // Activities reference contacts by D365 GUID (remoteId), not local UUID
    if (activity.contactId && !contactRemoteId) {
      throw new NotAppliedError(`Contact ${activity.contactId} not yet synced to D365`);
    }

    // Resolve custom lookup nav property names (cached after first call)
    // Annotations use the standard polymorphic objectid lookup, not custom im360_* lookups
    const entityLogical = entityLogicalOf(activity.type);
    const isAnnotation = entityLogical === 'annotation';
    const [accountNav, contactNav] = await Promise.all([
      isAnnotation ? Promise.resolve(null) : this.resolveNavProperty(token, entityLogical, 'im360_account'),
      !isAnnotation && contactRemoteId ? this.resolveNavProperty(token, entityLogical, 'im360_contact') : Promise.resolve(null),
    ]);

    const entitySet = `${entityLogical}s`;
    if (!isAnnotation && !callerD365Id) throw new NotAppliedError(`D365 push activity: callerD365Id required for ${entityLogical === 'phonecall' ? 'call' : 'appointment'}`);

    const buildBody = (a: Activity, phone?: string | null, contactId?: string | null): Record<string, unknown> => {
      const customerBind = `/accounts(${a.customerId})`;
      // Custom lookup bindings use the resolved navigation property names
      const customBindings: Record<string, string> = {};
      if (accountNav) customBindings[`${accountNav}@odata.bind`] = customerBind;
      if (contactNav && contactId) customBindings[`${contactNav}@odata.bind`] = `/contacts(${contactId})`;

      const parties = (caller: number, contact: number): Record<string, unknown>[] => [
        { 'partyid_systemuser@odata.bind': `/systemusers(${callerD365Id})`, participationtypemask: caller },
        ...(contactId ? [{ 'partyid_contact@odata.bind': `/contacts(${contactId})`, participationtypemask: contact }] : []),
      ];

      if (entityLogical === 'phonecall') {
        return {
          subject: a.subject,
          description: a.description ?? '',
          actualend: a.occurredAt,
          scheduledend: a.occurredAt,
          directioncode: a.direction !== 'incoming',
          ...(phone && { phonenumber: phone }),
          'regardingobjectid_account@odata.bind': customerBind,
          ...customBindings,
          phonecall_activity_parties: parties(1, 2),
        };
      }
      if (isAnnotation) {
        return {
          subject: a.subject,
          notetext: a.description ?? '',
          'objectid_account@odata.bind': customerBind,
        };
      }
      // 'meeting' and 'visit' both map to appointment
      return {
        subject: a.subject,
        // the subject now, also for the last synced version: renaming is not a change of an empty description
        description: a.description || activity.subject,
        scheduledstart: a.startTime ?? a.occurredAt,
        scheduledend: a.occurredAt,
        im360_appointmenttype: a.type === 'visit' ? 2 : 0,
        'regardingobjectid_account@odata.bind': customerBind,
        ...customBindings,
        appointment_activity_parties: parties(7, 5),
      };
    };

    // A change between call, note and appointment addresses another table, where none of it is known yet.
    const sameTable = (v: ActivityVersion) => entityLogicalOf(v.activity.type) === entityLogical;
    const known = versions.length > 0 && sameTable(versions[0]) ? versions.filter(sameTable) : [];
    const body = buildBody(activity, contactPhone, contactRemoteId);
    const changes = known.length > 0
      ? onlyChanges(body, known.map((v) => buildBody(v.activity, v.contactPhone, v.contactRemoteId)))
      : null;
    const closed = !isAnnotation && activity.activityStatus !== 'open';
    const sendStatus = closed && (known.length === 0 || known.some((v) => v.activity.activityStatus !== activity.activityStatus));
    // Dynamics views hide activities without this account, so every update carries it.
    if (changes && accountNav && (sendStatus || Object.keys(changes).length > 0)) changes[`${accountNav}@odata.bind`] = accountBind;

    const { id: resolvedId, recreated } = await this.writeRecord(token, entitySet, 'activity', activity.remoteId, body, changes);

    // D365 won't accept statecode/statuscode in the main body — set state via separate PATCH
    // Skip if open — D365 creates records as Open by default
    if (sendStatus || (recreated && closed)) {
      const stateBody = activityStatusToD365State(activity.activityStatus, activity.type);
      const closeRes = await pushFetch(
        `${this.baseUrl}/api/data/v9.2/${entitySet}(${resolvedId})`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'OData-MaxVersion': '4.0',
            'OData-Version': '4.0',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(stateBody),
        },
      );
      if (!closeRes.ok) {
        console.error(`[sync] Failed to set ${activity.type} status to ${activity.activityStatus} (${resolvedId}):`, await closeRes.text());
      }
    }

    return resolvedId;
  }

  async pushFollowUp(token: string, followUp: FollowUp, versions: FollowUp[] = []): Promise<string> {
    const isUpdate = !!followUp.remoteId;
    const accountBind = `/accounts(${followUp.customerId})`;

    // Resolve custom im360_account lookup (same pattern as phone calls / appointments)
    const accountNav = await this.resolveNavProperty(token, 'task', 'im360_account');

    const buildBody = (f: FollowUp): Record<string, unknown> => ({
      subject: f.title,
      description: f.description ?? '',
      scheduledend: f.dueDate,
      'regardingobjectid_account@odata.bind': `/accounts(${f.customerId})`,
      ...(accountNav && { [`${accountNav}@odata.bind`]: `/accounts(${f.customerId})` }),
    });
    const body = buildBody(followUp);
    const changes = versions.length > 0 ? onlyChanges(body, versions.map(buildBody)) : null;
    const sendStatus = versions.length > 0 ? versions.some((v) => v.completed !== followUp.completed) : followUp.completed || isUpdate;
    // Dynamics views hide tasks without this account, so every update carries it.
    if (changes && accountNav && (sendStatus || Object.keys(changes).length > 0)) changes[`${accountNav}@odata.bind`] = accountBind;

    const { id: resolvedId, recreated } = await this.writeRecord(token, 'tasks', 'follow-up', followUp.remoteId, body, changes);

    // D365 won't accept statecode/statuscode in the main body — set state via separate PATCH
    // Task states: 0=Open/statuscode 3, 1=Completed/statuscode 5
    const currentlyCompleted = followUp.completed;
    if (sendStatus || (recreated && currentlyCompleted)) {
      const stateBody = currentlyCompleted
        ? { statecode: 1, statuscode: 5 }
        : { statecode: 0, statuscode: 3 };
      const stateRes = await pushFetch(
        `${this.baseUrl}/api/data/v9.2/tasks(${resolvedId})`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'OData-MaxVersion': '4.0',
            'OData-Version': '4.0',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(stateBody),
        },
      );
      if (!stateRes.ok) {
        console.error(`[sync] Failed to set task state to ${currentlyCompleted ? 'completed' : 'open'} (${resolvedId}):`, await stateRes.text());
      }
    }

    return resolvedId;
  }

  /**
   * D365 checks AppendTo rights on every lookup in a PATCH, even when its value is unchanged,
   * and server-side logic can run for any column present in the request. So updates send only real changes.
   */
  private async dropUnchangedOpportunityFields(
    token: string,
    opportunity: Opportunity,
    body: Record<string, unknown>,
  ): Promise<void> {
    const columns = Object.keys(body).filter((key) => !key.endsWith('@odata.bind'));
    const select = [
      ...columns,
      '_parentaccountid_value', '_parentcontactid_value',
      '_im360_primaryvendorid_value', '_im360_primaryvendor_value',
      '_im360_servicename1_value', '_im360_country_value', '_transactioncurrencyid_value',
      '_im360_secondaryowner_value',
    ].join(',');
    const res = await pushFetch(`${this.baseUrl}/api/data/v9.2/opportunities(${opportunity.remoteId})?$select=${select}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'OData-MaxVersion': '4.0',
        'OData-Version': '4.0',
        Accept: 'application/json',
        Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"',
      },
    });
    if (!res.ok) {
      throw new NotAppliedError(`D365 read opportunity failed ${res.status}: ${await res.text()}`);
    }
    const current = (await res.json()) as D365Opportunity;

    const currentColumns = new Map<string, unknown>(Object.entries(current));
    for (const column of columns) {
      const next = body[column];
      // An unset D365 boolean is shown as "no" in the app, so it is not a change.
      const currentValue = currentColumns.get(column) ?? (next === false ? false : '');
      if (String(currentValue).replace(/T00:00:00Z$/, '') === String(next)) delete body[column];
    }

    const currentIds: Record<string, string | null | undefined> = {
      'parentaccountid@odata.bind': current._parentaccountid_value,
      'parentcontactid@odata.bind': current._parentcontactid_value,
      'im360_primaryvendorid@odata.bind': current._im360_primaryvendorid_value ?? current._im360_primaryvendor_value,
      'im360_ServiceName1@odata.bind': current._im360_servicename1_value,
      'im360_Country@odata.bind': current._im360_country_value,
      'transactioncurrencyid@odata.bind': current._transactioncurrencyid_value,
      'im360_SecondaryOwner@odata.bind': current._im360_secondaryowner_value,
    };
    for (const [key, currentId] of Object.entries(currentIds)) {
      const bind = body[key];
      const nextId = typeof bind === 'string' ? bind.slice(bind.indexOf('(') + 1, -1) : null;
      if ((nextId?.toLowerCase() ?? null) === (currentId?.toLowerCase() ?? null)) delete body[key];
    }

    // Ids are resolved by name, so a duplicate name can yield a different id for the same record.
    const currentVendor =
      current['_im360_primaryvendorid_value@OData.Community.Display.V1.FormattedValue']
      ?? current['_im360_primaryvendor_value@OData.Community.Display.V1.FormattedValue'];
    if (currentVendor && currentVendor.toLowerCase() === opportunity.primaryVendor?.toLowerCase()) {
      delete body['im360_primaryvendorid@odata.bind'];
    }
    const currentService = current['_im360_servicename1_value@OData.Community.Display.V1.FormattedValue'];
    if (currentService && currentService.toLowerCase() === opportunity.serviceName?.toLowerCase()) {
      delete body['im360_ServiceName1@odata.bind'];
    }
  }

  async pushOpportunity(
    token: string,
    opportunity: Opportunity,
    optionValues: OpportunityOptionValues,
    lookupValues: OpportunityLookupValues,
    contactRemoteId?: string | null,
    versions: OpportunityVersion[] = [],
  ): Promise<string> {
    const isUpdate = !!opportunity.remoteId;

    if (opportunity.contactId && !contactRemoteId) {
      throw new NotAppliedError(`Contact ${opportunity.contactId} not yet synced to D365`);
    }

    const buildBody = (o: Opportunity, options: OpportunityOptionValues, lookups: OpportunityLookupValues, contactId?: string | null): Record<string, unknown> => {
      const body: Record<string, unknown> = {
        name: o.subject,
        closeprobability: o.probability,
        im360_multivendoropportunity: o.multiVendorOpportunity,
        'parentaccountid@odata.bind': `/accounts(${o.customerId})`,
      };

      if (o.estimatedRevenue != null) body.estimatedvalue = o.estimatedRevenue;
      if (o.expirationDate) {
        body.estimatedclosedate = o.expirationDate;
      }
      if (o.customerNeed) body.customerneed = o.customerNeed;
      if (o.bcn) body.im360_bcn = o.bcn;
      if (contactId) body['parentcontactid@odata.bind'] = `/contacts(${contactId})`;

      // Picklists (numeric option set values)
      if (options.stage != null) body.im360_oppstage = options.stage;
      if (options.sellType != null) body.im360_opptype = options.sellType;
      if (options.opportunityType != null) body.im360_drpboxopptype = options.opportunityType;
      if (options.recordType != null) body.im360_recordtype = options.recordType;
      if (options.source != null) body.im360_source = options.source;
      if (options.singleOrCrossSell != null) body.im360_singleorcrosssell = options.singleOrCrossSell;
      if (options.awsPartnerType != null) body.im360_awspartnertype1 = options.awsPartnerType;
      if (options.awsServiceType != null) body.im360_awsservicetype = options.awsServiceType;
      if (options.apnTagging != null) body.im360_apntagging = options.apnTagging;
      if (options.endUserType != null) body.im360_endusertype = options.endUserType;
      if (options.supportType != null) body.im360_supporttype = options.supportType;
      if (options.migrationType != null) body.im360_migrationtype = options.migrationType;
      if (options.publicSectorSegment != null) body.im360_publicsectorsegment = options.publicSectorSegment;

      // Strings + scalars
      if (o.estimatedMRR != null) body.im360_estimatedmrr = o.estimatedMRR;
      if (o.annualRevenue != null) body.im360_annualrevenue = o.annualRevenue;
      if (o.estimatedMargin != null) body.im360_estimatedmarginvalue = o.estimatedMargin;
      if (o.apnId) body.im360_apnid = o.apnId;
      if (o.payerAccount) body.im360_payeraccount = o.payerAccount;
      if (o.existingPayeeAccount) body.im360_existingpayeeaccount = o.existingPayeeAccount;
      if (o.consolidationAcceptanceDate) body.im360_consolidationacceptancedate = o.consolidationAcceptanceDate;
      if (o.msCspTenant) body.im360_mscsptenant = o.msCspTenant;
      if (o.mpnId) body.im360_mpnid = o.mpnId;
      if (o.competitiveWinback) body.im360_competitivewinback = o.competitiveWinback;

      // Lookups
      const vendorIds = lookups.primaryVendorIds;
      if (vendorIds.length > 0) {
        body['im360_primaryvendorid@odata.bind'] = `/im360_vendors(${vendorIds[0]})`;
      }
      if (lookups.serviceNameId) {
        body['im360_ServiceName1@odata.bind'] = `/im360_servicenames(${lookups.serviceNameId})`;
      }
      if (lookups.countryId) {
        body['im360_Country@odata.bind'] = `/im360_countries(${lookups.countryId})`;
      }
      if (lookups.currencyId) {
        body['transactioncurrencyid@odata.bind'] = `/transactioncurrencies(${lookups.currencyId})`;
      }
      // Secondary owner: bind to systemuser, or explicitly clear with null when removed.
      if (o.secondaryOwnerId) {
        body['im360_SecondaryOwner@odata.bind'] = `/systemusers(${o.secondaryOwnerId})`;
      } else if (isUpdate) {
        body['im360_SecondaryOwner@odata.bind'] = null;
      }
      return body;
    };

    const vendorIds = lookupValues.primaryVendorIds;
    const body = onlyChanges(
      buildBody(opportunity, optionValues, lookupValues, contactRemoteId),
      versions.map((v) => buildBody(v.opportunity, v.optionValues, v.lookupValues, v.contactRemoteId)),
    );

    if (isUpdate && Object.keys(body).length > 0) await this.dropUnchangedOpportunityFields(token, opportunity, body);
    const sentFields = Object.keys(body);

    const endpoint = isUpdate
      ? `${this.baseUrl}/api/data/v9.2/opportunities(${opportunity.remoteId})`
      : `${this.baseUrl}/api/data/v9.2/opportunities`;

    let resolvedId = opportunity.remoteId ?? '';
    if (sentFields.length > 0) {
      const write = () => pushFetch(endpoint, {
        method: isUpdate ? 'PATCH' : 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'OData-MaxVersion': '4.0',
          'OData-Version': '4.0',
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify(body),
      });

      let res = await write();
      let errorText = res.ok ? '' : await res.text();
      let vendorsTried = 1;
      // Users can only link their own business unit's copy of a vendor; D365 rejects the others by id.
      while (
        'im360_primaryvendorid@odata.bind' in body
        && vendorsTried < vendorIds.length
        && res.status === 403
        && errorText.includes('AppendToAccess')
        && errorText.toLowerCase().includes(vendorIds[vendorsTried - 1].toLowerCase())
      ) {
        body['im360_primaryvendorid@odata.bind'] = `/im360_vendors(${vendorIds[vendorsTried]})`;
        vendorsTried++;
        res = await write();
        errorText = res.ok ? '' : await res.text();
      }

      if (!res.ok) {
        const tried = vendorsTried > 1 ? ` [vendors tried: ${vendorsTried}]` : '';
        throw pushError(res.status, `D365 push opportunity failed ${res.status}: ${errorText} [sent: ${sentFields.join(', ')}]${tried}`);
      }
      if (!isUpdate) resolvedId = parseEntityIdHeader(res.headers.get('OData-EntityId'));
    }

    // Close-as-won/lost flow: D365 rejects PATCH on statecode for opportunities — must use
    // the dedicated WinOpportunity/LoseOpportunity actions, which take the close activity inline
    // and set actualvalue/actualclosedate on the opportunity automatically.
    const closeRequest = (o: Opportunity) => {
      const opportunityClose: Record<string, unknown> = {
        // the subject now, also for the last synced version: renaming does not close it again
        subject: `${o.status}: ${opportunity.subject}`.slice(0, 200),
        'opportunityid@odata.bind': `/opportunities(${resolvedId})`,
      };
      if (o.actualRevenue != null) opportunityClose.actualrevenue = o.actualRevenue;
      if (o.closeDate) opportunityClose.actualend = o.closeDate;
      if (o.closeDescription) opportunityClose.description = o.closeDescription;
      const statusReason = o.statusReason && o.status !== 'Open' ? getStatusReasonCodeForPush(o.statusReason, o.status) : null;
      return { Status: statusReason ?? (o.status === 'Won' ? 3 : 4), OpportunityClose: opportunityClose };
    };
    const closing = closeRequest(opportunity);
    if (opportunity.status !== 'Open' && Object.keys(onlyChanges(closing, versions.map((v) => closeRequest(v.opportunity)))).length > 0) {
      const action = opportunity.status === 'Won' ? 'WinOpportunity' : 'LoseOpportunity';

      const actionRes = await pushFetch(`${this.baseUrl}/api/data/v9.2/${action}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'OData-MaxVersion': '4.0',
          'OData-Version': '4.0',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(closing),
      });
      if (!actionRes.ok) {
        console.error(`[opportunity] Failed to set opportunity status to ${opportunity.status} (${resolvedId}):`, await actionRes.text());
      }
    }

    return resolvedId;
  }

  async fetchLookupTables(token: string): Promise<LookupTableFetchResult[]> {
    const headers = {
      Authorization: `Bearer ${token}`,
      'OData-MaxVersion': '4.0',
      'OData-Version': '4.0',
      Accept: 'application/json',
    };

    const fetchOne = async (
      url: string,
      idField: string,
      nameField: string,
    ): Promise<LookupTableItem[]> => {
      const res = await fetch(url, { headers });
      if (!res.ok) {
        console.error(`[sync] Lookup fetch failed ${res.status}: ${url}`);
        return [];
      }
      const json = (await res.json()) as { value: Array<Record<string, unknown>> };
      return json.value
        .map((r) => ({ remoteId: String(r[idField] ?? ''), label: String(r[nameField] ?? '') }))
        .filter((x) => x.remoteId && x.label);
    };

    // im360_contacttypes: name lives in `im360_contacttype` (not `im360_name`),
    // records are country-scoped (BE/NL/LU duplicates), and inactive rows hold "DO NOT USE THIS TYPE" entries.
    const fetchContactTypes = async (): Promise<LookupTableItem[]> => {
      const url = `${this.baseUrl}/api/data/v9.2/im360_contacttypes?$select=im360_contacttypeid,im360_contacttype,im360_contacttypecountrycode,statecode&$filter=statecode eq 0`;
      const res = await fetch(url, { headers });
      if (!res.ok) {
        console.error(`[sync] Contact types fetch failed ${res.status}: ${await res.text()}`);
        return [];
      }
      const json = (await res.json()) as { value: Array<Record<string, unknown>> };
      return json.value
        .map((r) => {
          const type = String(r.im360_contacttype ?? '').trim();
          const cc = String(r.im360_contacttypecountrycode ?? '').trim();
          const country = cc.split('/').pop()?.trim() ?? '';
          return {
            remoteId: String(r.im360_contacttypeid ?? ''),
            label: country ? `${type} (${country})` : type,
          };
        })
        .filter((x) => x.remoteId && x.label && !x.label.toUpperCase().includes('DO NOT USE'));
    };

    // Only fetch cloud vendors whose name STARTS with AWS / MICROSOFT / Azure — full table has hundreds of hardware vendors,
    // and substring matches like "A&C - MICROSOFT SMARTPHONE" leak through `contains`.
    const vendorFilter = encodeURIComponent(
      "startswith(im360_name,'AWS') or startswith(im360_name,'MICROSOFT') or startswith(im360_name,'Microsoft') or startswith(im360_name,'AZURE') or startswith(im360_name,'Azure')",
    );
    const [vendors, serviceNames, countries, currencies, contactTypes] = await Promise.all([
      fetchOne(`${this.baseUrl}/api/data/v9.2/im360_vendors?$select=im360_vendorid,im360_name&$filter=${vendorFilter}`, 'im360_vendorid', 'im360_name'),
      fetchOne(`${this.baseUrl}/api/data/v9.2/im360_servicenames?$select=im360_servicenameid,im360_name`, 'im360_servicenameid', 'im360_name'),
      fetchOne(`${this.baseUrl}/api/data/v9.2/im360_countries?$select=im360_countryid,im360_name`, 'im360_countryid', 'im360_name'),
      fetchOne(`${this.baseUrl}/api/data/v9.2/transactioncurrencies?$select=transactioncurrencyid,isocurrencycode&$filter=isocurrencycode eq 'EUR' or isocurrencycode eq 'USD'`, 'transactioncurrencyid', 'isocurrencycode'),
      fetchContactTypes(),
    ]);
    console.log(`[sync] Lookup tables fetched — contacttypes: ${contactTypes.length}, countries: ${countries.length}, vendors: ${vendors.length}, services: ${serviceNames.length}, currencies: ${currencies.length}`);

    return [
      { key: 'opportunity.primaryvendor', items: vendors },
      { key: 'opportunity.servicename', items: serviceNames },
      { key: 'opportunity.country', items: countries },
      { key: 'opportunity.currency', items: currencies },
      { key: 'contact.contacttype', items: contactTypes },
    ];
  }

  async pushContact(token: string, contact: Contact, versions: Contact[] = []): Promise<string> {
    const body = this.buildContactBody(contact);
    const changes = versions.length > 0 ? onlyChanges(body, versions.map((v) => this.buildContactBody(v))) : null;
    return (await this.writeRecord(token, 'contacts', 'contact', contact.remoteId, body, changes)).id;
  }

  private buildContactBody(contact: Contact): Record<string, unknown> {
    const body: Record<string, unknown> = {
      firstname: contact.firstName,
      lastname: contact.lastName,
      'parentcustomerid_account@odata.bind': `/accounts(${contact.customerId})`,
    };
    if (contact.jobTitle) body.im360_jobfunctions = contact.jobTitle;
    if (contact.email) body.emailaddress1 = contact.email;
    if (contact.phone) body.telephone1 = contact.phone;
    if (contact.mobile) body.mobilephone = contact.mobile;
    if (contact.cloudContact != null) body.im360_cloudcontact = contact.cloudContact;
    if (contact.countryId) body['im360_countryId@odata.bind'] = `/im360_countries(${contact.countryId})`;
    if (contact.contactTypeId) body['im360_contacttypes@odata.bind'] = `/im360_contacttypes(${contact.contactTypeId})`;

    return body;
  }

  async deleteContact(token: string, remoteId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/data/v9.2/contacts(${remoteId})`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'OData-MaxVersion': '4.0',
        'OData-Version': '4.0',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ statecode: 1, statuscode: 2 }),
    });
    if (res.status === 403) {
      console.warn(`[sync] Cannot deactivate contacts(${remoteId}) — record owned by another user, skipping`);
      return;
    }
    if (!res.ok && res.status !== 404) {
      const text = await res.text();
      throw new Error(`D365 deactivate contact failed ${res.status}: ${text}`);
    }
  }

  async setPrimaryContact(token: string, accountId: string, contactRemoteId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/data/v9.2/accounts(${accountId})`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'OData-MaxVersion': '4.0',
        'OData-Version': '4.0',
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ 'primarycontactid@odata.bind': `/contacts(${contactRemoteId})` }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`D365 set primary contact failed ${res.status}: ${text}`);
    }
  }

  /** Patch the cloud-services owner lookups for an account.
   *  CSM (im360_cloudowner) and Account Manager (im360_outsidesales1) live on the account itself.
   *  AWS/Azure owners live on the related im360_accountclouddetail record;
   *  if the account has no clouddetail, one is created and linked. */
  async pushAccountCloudOwners(token: string, accountId: string, owners: AccountCloudOwners): Promise<void> {
    const [csmNav, amNav] = await Promise.all([
      this.resolveNavProperty(token, 'account', 'im360_cloudowner'),
      this.resolveNavProperty(token, 'account', 'im360_outsidesales1'),
    ]);
    const csmKey = `${csmNav ?? 'im360_cloudowner'}@odata.bind`;
    const amKey = `${amNav ?? 'im360_outsidesales1'}@odata.bind`;
    const accountBody: Record<string, unknown> = {
      [csmKey]: owners.customerSuccessManagerId
        ? `/systemusers(${owners.customerSuccessManagerId})`
        : null,
      [amKey]: owners.accountManagerId
        ? `/systemusers(${owners.accountManagerId})`
        : null,
    };
    const accountRes = await fetch(`${this.baseUrl}/api/data/v9.2/accounts(${accountId})`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'OData-MaxVersion': '4.0',
        'OData-Version': '4.0',
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(accountBody),
    });
    if (!accountRes.ok) {
      const text = await accountRes.text();
      throw new Error(`D365 push account owners failed ${accountRes.status}: ${text}`);
    }

    const lookupRes = await fetch(
      `${this.baseUrl}/api/data/v9.2/accounts(${accountId})?$select=_im360_clouddetailid_value`,
      { headers: { Authorization: `Bearer ${token}`, 'OData-MaxVersion': '4.0', 'OData-Version': '4.0', Accept: 'application/json' } },
    );
    if (!lookupRes.ok) {
      const text = await lookupRes.text();
      throw new Error(`D365 fetch clouddetailid failed ${lookupRes.status}: ${text}`);
    }
    const lookupJson = (await lookupRes.json()) as { _im360_clouddetailid_value: string | null };
    let cloudDetailId = lookupJson._im360_clouddetailid_value;

    const [awsNav, azureNav, servicesNav] = await Promise.all([
      this.resolveNavProperty(token, 'im360_accountclouddetail', 'im360_awsowneruser'),
      this.resolveNavProperty(token, 'im360_accountclouddetail', 'im360_azureowneruyser'),
      this.resolveNavProperty(token, 'im360_accountclouddetail', 'im360_servicessalesowneruser'),
    ]);
    const awsBindKey = `${awsNav ?? 'im360_awsowneruser'}@odata.bind`;
    const azureBindKey = `${azureNav ?? 'im360_azureowneruyser'}@odata.bind`;
    const servicesBindKey = `${servicesNav ?? 'im360_servicessalesowneruser'}@odata.bind`;
    const ownerBody: Record<string, unknown> = {
      [awsBindKey]: owners.awsOwnerId ? `/systemusers(${owners.awsOwnerId})` : null,
      [azureBindKey]: owners.azureOwnerId ? `/systemusers(${owners.azureOwnerId})` : null,
      [servicesBindKey]: owners.insideSalesOwnerId ? `/systemusers(${owners.insideSalesOwnerId})` : null,
    };

    if (!cloudDetailId) {
      const createRes = await fetch(`${this.baseUrl}/api/data/v9.2/im360_accountclouddetails`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'OData-MaxVersion': '4.0',
          'OData-Version': '4.0',
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify(ownerBody),
      });
      if (!createRes.ok) {
        const text = await createRes.text();
        throw new Error(`D365 create clouddetail failed ${createRes.status}: ${text}`);
      }
      const created = (await createRes.json()) as { im360_accountclouddetailid: string };
      cloudDetailId = created.im360_accountclouddetailid;

      const linkNav = (await this.resolveNavProperty(token, 'account', 'im360_clouddetailid')) ?? 'im360_clouddetailId';
      const linkRes = await fetch(`${this.baseUrl}/api/data/v9.2/accounts(${accountId})`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'OData-MaxVersion': '4.0',
          'OData-Version': '4.0',
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({ [`${linkNav}@odata.bind`]: `/im360_accountclouddetails(${cloudDetailId})` }),
      });
      if (!linkRes.ok) {
        const text = await linkRes.text();
        throw new Error(`D365 link clouddetail to account failed ${linkRes.status}: ${text}`);
      }
      return;
    }

    const patchRes = await fetch(`${this.baseUrl}/api/data/v9.2/im360_accountclouddetails(${cloudDetailId})`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'OData-MaxVersion': '4.0',
        'OData-Version': '4.0',
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(ownerBody),
    });
    if (!patchRes.ok) {
      const text = await patchRes.text();
      throw new Error(`D365 patch clouddetail failed ${patchRes.status}: ${text}`);
    }
  }

  /** Patch MPN ID / APN ID text fields on an account. Empty/null clears the field. */
  async pushAccountVendorIds(token: string, accountId: string, vendorIds: AccountVendorIds): Promise<void> {
    const body: Record<string, unknown> = {
      im360_mpnid: vendorIds.mpnId ?? null,
      im360_apnid: vendorIds.apnId ?? null,
    };

    const res = await fetch(`${this.baseUrl}/api/data/v9.2/accounts(${accountId})`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'OData-MaxVersion': '4.0',
        'OData-Version': '4.0',
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`D365 push account vendor IDs failed ${res.status}: ${text}`);
    }
  }

  async deleteActivity(token: string, remoteId: string, type: string): Promise<void> {
    let entitySet: string;
    if (type === 'call') entitySet = 'phonecalls';
    else if (type === 'note') entitySet = 'annotations';
    else entitySet = 'appointments';

    const res = await fetch(`${this.baseUrl}/api/data/v9.2/${entitySet}(${remoteId})`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        'OData-MaxVersion': '4.0',
        'OData-Version': '4.0',
      },
    });

    if (res.status === 403) {
      console.warn(`[sync] Cannot delete ${entitySet}(${remoteId}) — record owned by another user, skipping`);
      return;
    }
    if (!res.ok && res.status !== 404) {
      const text = await res.text();
      throw new Error(`D365 delete activity failed ${res.status}: ${text}`);
    }
  }

  async deleteFollowUp(token: string, remoteId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/data/v9.2/tasks(${remoteId})`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        'OData-MaxVersion': '4.0',
        'OData-Version': '4.0',
      },
    });

    if (res.status === 403) {
      console.warn(`[sync] Cannot delete tasks(${remoteId}) — record owned by another user, skipping`);
      return;
    }
    if (!res.ok && res.status !== 404) {
      const text = await res.text();
      throw new Error(`D365 delete follow-up failed ${res.status}: ${text}`);
    }
  }

  async deleteOpportunity(token: string, remoteId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/data/v9.2/opportunities(${remoteId})`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        'OData-MaxVersion': '4.0',
        'OData-Version': '4.0',
      },
    });
    if (res.status === 403) {
      console.warn(`[sync] Cannot delete opportunities(${remoteId}) — record owned by another user, skipping`);
      return;
    }
    if (!res.ok && res.status !== 404) {
      const text = await res.text();
      throw new Error(`D365 delete opportunity failed ${res.status}: ${text}`);
    }
  }
}

// Mock implementation — returns static data, simulates network delay
class MockD365Adapter implements ID365Adapter {
  async fetchCustomers(_token: string, _lastSync?: string): Promise<Customer[]> {
    await delay(600);
    return mockCustomers.map((c) => ({ ...c, syncedAt: new Date().toISOString() }));
  }

  async fetchContacts(_token: string, customerIds: Set<string>, _lastSync?: string): Promise<Contact[]> {
    await delay(400);
    return mockContacts
      .map((c) => ({ ...c, syncedAt: new Date().toISOString() }))
      .filter((c) => customerIds.has(c.customerId));
  }

  async fetchPhoneCalls(_token: string, _customerIds: Set<string>, _lastSync?: string): Promise<Activity[]> {
    await delay(200);
    return [];
  }

  async fetchAppointments(_token: string, _customerIds: Set<string>, _lastSync?: string): Promise<Activity[]> {
    await delay(200);
    return [];
  }

  async fetchAnnotations(_token: string, _customerIds: Set<string>, _lastSync?: string): Promise<Activity[]> {
    await delay(200);
    return [];
  }

  async fetchTasks(_token: string, _customerIds: Set<string>, _lastSync?: string): Promise<FollowUp[]> {
    await delay(200);
    return [];
  }

  async fetchOptionSets(_token: string): Promise<OptionSetData[]> {
    await delay(200);
    return Object.entries(OPTION_SET_FIELDS).map(([, config]) => ({
      entityName: config.entityName,
      attributeName: config.attributeName,
      options: config.fallbackOptions.map((opt, idx) => ({ ...opt, displayOrder: idx })),
    }));
  }

  async whoAmI(_token: string): Promise<string> {
    await delay(100);
    return 'mock-system-user-id';
  }

  async pushActivity(_token: string, activity: Activity, _callerD365Id?: string, _contactPhone?: string | null, _contactRemoteId?: string | null): Promise<string> {
    await delay(200);
    return `D365-ACT-${activity.id.slice(0, 8).toUpperCase()}`;
  }

  async pushFollowUp(_token: string, followUp: FollowUp): Promise<string> {
    await delay(200);
    return `D365-FU-${followUp.id.slice(0, 8).toUpperCase()}`;
  }

  async deleteActivity(_token: string, _remoteId: string, _type: string): Promise<void> {
    await delay(200);
  }

  async deleteFollowUp(_token: string, _remoteId: string): Promise<void> {
    await delay(200);
  }

  async fetchOpportunities(_token: string, _customerIds: Set<string>, _ownerIds: Set<string>, _lastSync?: string): Promise<Opportunity[]> {
    await delay(200);
    return [];
  }

  async pushOpportunity(_token: string, opportunity: Opportunity, _optionValues: OpportunityOptionValues, _lookupValues: OpportunityLookupValues, _contactRemoteId?: string | null): Promise<string> {
    await delay(200);
    return `D365-OPP-${opportunity.id.slice(0, 8).toUpperCase()}`;
  }

  async fetchLookupTables(_token: string): Promise<LookupTableFetchResult[]> {
    await delay(100);
    return [
      { key: 'opportunity.primaryvendor', items: [] },
      { key: 'opportunity.servicename', items: [] },
      { key: 'opportunity.country', items: [
        { remoteId: '49b13989-71a5-e911-a97c-000d3a38c0ab', label: 'Belgium' },
        { remoteId: 'f3c312b9-71a5-e911-a97c-000d3a38c0ab', label: 'Netherlands' },
      ] },
      { key: 'opportunity.currency', items: [
        { remoteId: '364a4125-d95d-e811-a956-000d3a38c01d', label: 'EUR' },
        { remoteId: '0fd21096-6859-e811-a95f-000d3a2760f2', label: 'USD' },
      ] },
    ];
  }

  async deleteOpportunity(_token: string, _remoteId: string): Promise<void> {
    await delay(200);
  }

  async pushContact(_token: string, contact: Contact): Promise<string> {
    await delay(200);
    return `D365-CON-${contact.id.slice(0, 8).toUpperCase()}`;
  }

  async deleteContact(_token: string, _remoteId: string): Promise<void> {
    await delay(200);
  }

  async setPrimaryContact(_token: string, _accountId: string, _contactRemoteId: string): Promise<void> {
    await delay(200);
  }

  async pushAccountCloudOwners(_token: string, _accountId: string, _owners: AccountCloudOwners): Promise<void> {
    await delay(200);
  }

  async pushAccountVendorIds(_token: string, _accountId: string, _vendorIds: AccountVendorIds): Promise<void> {
    await delay(200);
  }
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getD365Adapter(): ID365Adapter {
  if (process.env.NEXT_PUBLIC_D365_BASE_URL) {
    return new RealD365Adapter();
  }
  return new MockD365Adapter();
}
