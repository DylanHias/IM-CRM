export interface Customer {
  id: string;
  name: string;
  accountNumber: string | null;
  bcn: string | null;
  resellerId: string | null;
  armId: string | null;
  industry: string | null;
  segment: string | null;
  ownerId: string | null;
  ownerName: string | null;
  customerSuccessManagerId: string | null;
  customerSuccessManagerName: string | null;
  awsOwnerId: string | null;
  awsOwnerName: string | null;
  azureOwnerId: string | null;
  azureOwnerName: string | null;
  insideSalesOwnerId: string | null;
  insideSalesOwnerName: string | null;
  accountManagerId: string | null;
  accountManagerName: string | null;
  mpnId: string | null;
  apnId: string | null;
  phone: string | null;
  email: string | null;
  addressStreet: string | null;
  addressCity: string | null;
  addressCountry: string | null;
  website: string | null;
  cloudCustomer: boolean | null;
  arr: number | null;
  arrCurrency: string | null;
  status: 'active' | 'inactive';
  lastActivityAt: string | null;
  healthScore: number | null;
  syncedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface Contact {
  id: string;
  customerId: string;
  firstName: string;
  lastName: string;
  jobTitle: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  notes: string | null;
  contactType: string | null;
  contactTypeId: string | null;
  countryId: string | null;
  countryName: string | null;
  cloudContact: boolean | null;
  isPrimary: boolean;
  syncStatus: 'pending' | 'synced' | 'error';
  remoteId: string | null;
  source: 'local' | 'd365';
  syncedAt: string;
  createdAt: string;
  updatedAt: string;
}

export type ActivityType = 'meeting' | 'visit' | 'call' | 'note';

export type ActivitySource = 'local' | 'd365';

export type ActivityStatus = 'open' | 'completed' | 'rejected' | 'expired';

export interface Activity {
  id: string;
  customerId: string;
  contactId: string | null;
  type: ActivityType;
  subject: string;
  description: string | null;
  occurredAt: string;
  startTime: string | null;
  activityStatus: ActivityStatus;
  direction: 'outgoing' | 'incoming' | null;
  createdById: string;
  createdByName: string;
  syncStatus: 'pending' | 'synced' | 'error';
  remoteId: string | null;
  source: ActivitySource;
  createdAt: string;
  updatedAt: string;
  /** Last editor in Dynamics; only set on freshly pulled records, never stored. */
  modifiedById?: string | null;
  modifiedByName?: string | null;
}

export type FollowUpSource = 'local' | 'd365';

export interface FollowUp {
  id: string;
  customerId: string;
  activityId: string | null;
  title: string;
  description: string | null;
  dueDate: string;
  completed: boolean;
  completedAt: string | null;
  createdById: string;
  createdByName: string;
  syncStatus: 'pending' | 'synced' | 'error';
  remoteId: string | null;
  source: FollowUpSource;
  createdAt: string;
  updatedAt: string;
}

export type OpportunityStatus = 'Open' | 'Won' | 'Lost';
export type OpportunityType = string;
export type OpportunityStage = string;
export type SellType = string;
export type PrimaryVendor = string;

export interface Opportunity {
  id: string;
  customerId: string;
  contactId: string | null;
  status: OpportunityStatus;
  subject: string;
  bcn: string | null;
  multiVendorOpportunity: boolean;
  sellType: SellType;
  primaryVendor: PrimaryVendor | null;
  opportunityType: OpportunityType | null;
  stage: OpportunityStage;
  probability: number;
  expirationDate: string | null;
  estimatedRevenue: number | null;
  currency: string;
  country: string;
  source: string;
  recordType: string;
  customerNeed: string | null;
  syncStatus: 'pending' | 'synced' | 'error';
  remoteId: string | null;
  opportunityNumber: string | null;
  createdById: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  /** Last editor in Dynamics; only set on freshly pulled records, never stored. */
  modifiedById?: string | null;
  modifiedByName?: string | null;
  singleOrCrossSell: string | null;
  estimatedMRR: number | null;
  estimatedMargin: number | null;
  annualRevenue: number | null;
  apnId: string | null;
  awsPartnerType: string | null;
  awsServiceType: string | null;
  apnTagging: string | null;
  endUserType: string | null;
  supportType: string | null;
  payerAccount: string | null;
  existingPayeeAccount: string | null;
  consolidationAcceptanceDate: string | null;
  msCspTenant: string | null;
  mpnId: string | null;
  migrationType: string | null;
  serviceName: string | null;
  competitiveWinback: string | null;
  publicSectorSegment: string | null;
  statusReason: string | null;
  actualRevenue: number | null;
  closeDate: string | null;
  competitorId: string | null;
  closeDescription: string | null;
  secondaryOwnerId: string | null;
  secondaryOwnerName: string | null;
}

export type TimelineEvent =
  | ({ kind: 'activity' } & Activity)
  | ({ kind: 'followup' } & FollowUp)
  | ({ kind: 'opportunity' } & Opportunity);
