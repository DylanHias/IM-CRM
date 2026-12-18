# D365 Entity Schema Reference

Field names and navigation properties used by the IM-CRM sync adapter (`src/lib/sync/d365Adapter.ts`).

All custom fields use the `im360_` prefix. OData API version: `v9.2`.

---

## Accounts (`/api/data/v9.2/accounts`)

### Pull Fields
| Field | Description |
|---|---|
| `accountid` | Primary key |
| `name` | Account name |
| `accountnumber` | Account number |
| `industrycode` | Industry code (numeric option set) |
| `telephone1` | Phone |
| `emailaddress1` | Email |
| `address1_line1` | Street |
| `address1_city` | City |
| `address1_country` | Country code (`BE`, `NL`, `L`) |
| `websiteurl` | Website |
| `im360_bcn` | BCN (custom) |
| `im360_cloudpurchaser` | Cloud purchaser flag (custom boolean) |
| `im360_mainsegmentation` | Main segmentation (custom option set) |
| `statecode` | Status (0 = active) |
| `modifiedon` | Last modified |
| `_ownerid_value` | Owner system user ID |
| `primarycontactid` | Navigation → primary contact |

### Push: N/A (read-only)

---

## Contacts (`/api/data/v9.2/contacts`)

### Pull Fields
| Field | Description |
|---|---|
| `contactid` | Primary key |
| `_parentcustomerid_value` | Parent account ID |
| `firstname` | First name |
| `lastname` | Last name |
| `jobtitle` | Job title (standard, legacy) |
| `im360_jobfunctions` | Job Functions (custom string — preferred for read/write) |
| `emailaddress1` | Email |
| `telephone1` | Phone |
| `mobilephone` | Mobile |
| `im360_contacttype` | Legacy Contact Type option set (read-only fallback) |
| `_im360_contacttypes_value` | Contact Type lookup → `im360_contacttype` |
| `_im360_countryid_value` | Country lookup → `im360_country` |
| `im360_cloudcontact` | Cloud Contact flag (custom boolean) |
| `modifiedon` | Last modified |

### Push Fields
| Field | Description |
|---|---|
| `firstname` | First name |
| `lastname` | Last name |
| `im360_jobfunctions` | Job Functions (replaces `jobtitle` — that field is not the one the business uses) |
| `emailaddress1` | Email |
| `telephone1` | Phone |
| `mobilephone` | Mobile |
| `parentcustomerid_account@odata.bind` | Parent account lookup (`/accounts(id)`) |
| `im360_countryId@odata.bind` | Country lookup (`/im360_countries(id)`) |
| `im360_contacttypes@odata.bind` | Contact Type lookup (`/im360_contacttypes(id)`) |
| `im360_cloudcontact` | Cloud Contact flag (boolean) |

**Note:** The legacy `im360_contacttype` option set is not pushed — only `_im360_contacttypes_value` (the lookup) is. `notes` is local-only.

---

## Phone Calls (`/api/data/v9.2/phonecalls`)

### Pull Fields
| Field | Description |
|---|---|
| `activityid` | Primary key |
| `subject` | Subject |
| `description` | Description |
| `im360_internalcomments` | Internal comments (custom) |
| `_im360_account_value` | Custom account lookup ID (preferred) |
| `_regardingobjectid_value` | Standard D365 regarding account ID (fallback when custom field is null) |
| `_im360_contact_value` | Custom contact lookup ID |
| `_ownerid_value` | Owner system user ID |
| `directioncode` | Direction (`true` = outgoing) |
| `actualend` | Actual end |
| `createdon` | Created |
| `statecode` | State (0=open, 1=completed, 2=cancelled) |
| `modifiedon` | Last modified |
| `_modifiedby_value` | Last editor system user ID, pull only; name via its FormattedValue annotation (not verified against live metadata) |

### Push Fields
| Field | Description |
|---|---|
| `subject` | Subject |
| `description` | Description |
| `actualend` | Actual end |
| `scheduledend` | Scheduled end |
| `directioncode` | Direction |
| `phonenumber` | Contact phone (optional) |
| `statecode` | State (separate PATCH) |
| `statuscode` | Status code (separate PATCH) |

### Push OData Bindings
| Binding | Target |
|---|---|
| `regardingobjectid_account@odata.bind` | `/accounts({id})` |
| `{accountNav}@odata.bind` | Resolved via `resolveNavProperty('phonecall', 'im360_account')` |
| `{contactNav}@odata.bind` | Resolved via `resolveNavProperty('phonecall', 'im360_contact')` |

### Activity Parties (`phonecall_activity_parties`)
| Binding | Mask |
|---|---|
| `partyid_systemuser@odata.bind` → `/systemusers({id})` | 1 (organizer) |
| `partyid_contact@odata.bind` → `/contacts({id})` | 2 (attendee) |

---

## Appointments (`/api/data/v9.2/appointments`)

### Pull Fields
| Field | Description |
|---|---|
| `activityid` | Primary key |
| `subject` | Subject |
| `description` | Description (may contain HTML) |
| `im360_appointmenttype` | Type: 0=meeting, 2=visit (custom) |
| `_im360_account_value` | Custom account lookup ID (preferred) |
| `_regardingobjectid_value` | Standard D365 regarding account ID (fallback when custom field is null) |
| `_im360_contact_value` | Custom contact lookup ID |
| `_ownerid_value` | Owner system user ID |
| `scheduledstart` | Scheduled start |
| `scheduledend` | Scheduled end |
| `statecode` | State |
| `createdon` | Created |
| `modifiedon` | Last modified |
| `_modifiedby_value` | Last editor system user ID, pull only; name via its FormattedValue annotation (not verified against live metadata) |

### Push Fields
| Field | Description |
|---|---|
| `subject` | Subject |
| `description` | Description |
| `scheduledstart` | Scheduled start |
| `scheduledend` | Scheduled end |
| `im360_appointmenttype` | Type: 0=meeting, 2=visit |
| `statecode` | State (separate PATCH) |
| `statuscode` | Status code (separate PATCH) |

### Push OData Bindings
| Binding | Target |
|---|---|
| `regardingobjectid_account@odata.bind` | `/accounts({id})` |
| `{accountNav}@odata.bind` | Resolved via `resolveNavProperty('appointment', 'im360_account')` |
| `{contactNav}@odata.bind` | Resolved via `resolveNavProperty('appointment', 'im360_contact')` |

### Activity Parties (`appointment_activity_parties`)
| Binding | Mask |
|---|---|
| `partyid_systemuser@odata.bind` → `/systemusers({id})` | 7 (organizer) |
| `partyid_contact@odata.bind` → `/contacts({id})` | 5 (attendee) |

---

## Annotations / Notes (`/api/data/v9.2/annotations`)

### Pull Fields
| Field | Description |
|---|---|
| `annotationid` | Primary key |
| `subject` | Subject |
| `notetext` | Content |
| `_objectid_value` | Related account ID |
| `objecttypecode` | Object type (filtered: `account`) |
| `_ownerid_value` | Owner system user ID |
| `createdon` | Created |
| `modifiedon` | Last modified |
| `_modifiedby_value` | Last editor system user ID, pull only; name via its FormattedValue annotation (not verified against live metadata) |

### Push Fields
| Field | Description |
|---|---|
| `subject` | Subject |
| `notetext` | Content |

### Push OData Bindings
| Binding | Target |
|---|---|
| `objectid_account@odata.bind` | `/accounts({id})` |

---

## Tasks / Follow-ups (`/api/data/v9.2/tasks`)

### Pull Fields
| Field | Description |
|---|---|
| `activityid` | Primary key |
| `subject` | Subject |
| `description` | Description |
| `_regardingobjectid_value` | Related account ID |
| `_ownerid_value` | Owner system user ID |
| `scheduledend` | Due date |
| `_im360_account_value` | Custom account lookup ID |
| `statecode` | State (0=open, 1=completed) |
| `actualend` | Actual completion |
| `im360_completedon` | Custom completion date |
| `createdon` | Created |
| `modifiedon` | Last modified |

### Push Fields
| Field | Description |
|---|---|
| `subject` | Subject |
| `description` | Description |
| `scheduledend` | Due date |
| `statecode` | State: 0=open, 1=completed (separate PATCH) |
| `statuscode` | Status: 3=open, 5=completed (separate PATCH) |

### Push OData Bindings
| Binding | Target |
|---|---|
| `regardingobjectid_account@odata.bind` | `/accounts({id})` |
| `{accountNav}@odata.bind` | Resolved via `resolveNavProperty('task', 'im360_account')` |

---

## System Users (`/api/data/v9.2/teams/{teamId}/teammembership_association`)

### Pull Fields
| Field | Description |
|---|---|
| `systemuserid` | Primary key |
| `fullname` | Full name |
| `internalemailaddress` | Email |
| `jobtitle` | Job title |
| `isdisabled` | Disabled flag |
| `_businessunitid_value` | Business unit ID |
| `modifiedon` | Last modified |

---

## Opportunities (`/api/data/v9.2/opportunities`)

### Pull Fields
| Field | Description |
|---|---|
| `opportunityid` | Primary key |
| `name` | Subject |
| `statecode` | State (0=open, 1=won, 2=lost) |
| `statuscode` | Status reason (formatted on close) |
| `estimatedvalue` | Estimated revenue |
| `estimatedclosedate` | Standard close date |
| `actualvalue` | Actual revenue at close (won only) |
| `actualclosedate` | Actual close date |
| `closeprobability` | Probability % |
| `customerneed` | Customer need |
| `description` | Description / close notes |
| `im360_bcn` | BCN (custom) |
| `im360_multivendoropportunity` | Multi-vendor flag |
| `im360_oppstage` | Stage (picklist) |
| `im360_opptype` | Sell type — `New` / `Install` (picklist) |
| `im360_drpboxopptype` | Opportunity type (picklist) |
| `im360_recordtype` | Record type (picklist) |
| `im360_source` | Source (picklist) |
| `im360_singleorcrosssell` | Single / Cross Sell (picklist) |
| `im360_apnid` | APN ID (text) |
| `im360_awspartnertype1` | AWS Partner Type (picklist) |
| `im360_awsservicetype` | AWS Service Type (picklist) |
| `im360_apntagging` | APN Tagging (picklist) |
| `im360_endusertype` | End User Type (picklist) |
| `im360_supporttype` | Support Type (picklist) |
| `im360_payeraccount` | Payer Account (text) |
| `im360_existingpayeeaccount` | Existing Payee Account (text) |
| `im360_consolidationacceptancedate` | Consolidation Acceptance Date |
| `im360_mscsptenant` | MS CSP Tenant (text) |
| `im360_mpnid` | MPN ID (text) |
| `im360_migrationtype` | Migration Type (picklist) |
| `im360_competitivewinback` | Competitive Winback — string `Yes`/`No`/`Unknown` |
| `im360_publicsectorsegment` | Public Sector Segment (picklist) |
| `im360_estimatedmrr` | Estimated MRR (money) |
| `im360_annualrevenue` | Annual Revenue (money) |
| `im360_estimatedmarginvalue` | Est. Margin (money) |
| `_im360_primaryvendor_value` | Legacy primary vendor lookup |
| `_im360_primaryvendorid_value` | Primary vendor → `im360_vendor` lookup (preferred) |
| `_im360_servicename1_value` | Service Name → `im360_servicename` lookup |
| `_im360_country_value` | Country → `im360_country` lookup |
| `_transactioncurrencyid_value` | Currency lookup |
| `_parentaccountid_value` | Parent account ID |
| `_parentcontactid_value` | Contact ID |
| `_ownerid_value` | Owner system user ID |
| `createdon` / `modifiedon` | Timestamps |
| `_modifiedby_value` | Last editor system user ID, pull only; name via its FormattedValue annotation (not verified against live metadata) |

### Push Fields
All pull fields above except `_modifiedby_value` are pushed (when set). Lookups push as `@odata.bind` (see below). Close-as-won/lost issues two PATCHes after the create/update: first writes `actualvalue` / `actualclosedate` / `description`, then `statecode` + `statuscode` (status reason).

### Push OData Bindings
| Binding | Target |
|---|---|
| `parentaccountid@odata.bind` | `/accounts({id})` |
| `parentcontactid@odata.bind` | `/contacts({id})` |
| `im360_primaryvendorid@odata.bind` | `/im360_vendors({id})` |
| `im360_ServiceName1@odata.bind` | `/im360_servicenames({id})` |
| `im360_Country@odata.bind` | `/im360_countries({id})` |
| `transactioncurrencyid@odata.bind` | `/transactioncurrencies({id})` |

---

## Option Sets (via metadata API)

Fetched from `EntityDefinitions(LogicalName='{entity}')/Attributes(LogicalName='{attribute}')/Microsoft.Dynamics.CRM.PicklistAttributeMetadata`

| Key | Entity | Attribute |
|---|---|---|
| `account.industrycode` | `account` | `industrycode` |
| `opportunity.stage` | `opportunity` | `im360_oppstage` |
| `opportunity.selltype` | `opportunity` | `im360_opptype` |
| `opportunity.opptype` | `opportunity` | `im360_drpboxopptype` |
| `opportunity.recordtype` | `opportunity` | `im360_recordtype` |
| `opportunity.source` | `opportunity` | `im360_source` |
| `opportunity.singleorcrosssell` | `opportunity` | `im360_singleorcrosssell` |
| `opportunity.awspartnertype` | `opportunity` | `im360_awspartnertype1` |
| `opportunity.awsservicetype` | `opportunity` | `im360_awsservicetype` |
| `opportunity.apntagging` | `opportunity` | `im360_apntagging` |
| `opportunity.endusertype` | `opportunity` | `im360_endusertype` |
| `opportunity.supporttype` | `opportunity` | `im360_supporttype` |
| `opportunity.migrationtype` | `opportunity` | `im360_migrationtype` |
| `opportunity.publicsectorsegment` | `opportunity` | `im360_publicsectorsegment` |

---

## Lookup Tables (cached locally for name → GUID resolution on push)

Cached during full sync via `fetchLookupTables` and stored in the `lookup_tables` SQLite table.

| Key | D365 entity set | Select |
|---|---|---|
| `opportunity.primaryvendor` | `im360_vendors` | `im360_vendorid,im360_name` |
| `opportunity.servicename` | `im360_servicenames` | `im360_servicenameid,im360_name` |
| `opportunity.country` | `im360_countries` | `im360_countryid,im360_name` |
| `opportunity.currency` | `transactioncurrencies` | `transactioncurrencyid,isocurrencycode` |

---

## Navigation Property Resolution

Custom lookups (`im360_account`, `im360_contact`) are resolved dynamically via:

```
GET /api/data/v9.2/EntityDefinitions(LogicalName='{entity}')/ManyToOneRelationships
  ?$filter=ReferencingAttribute eq '{attribute}'
  &$select=ReferencingEntityNavigationPropertyName
```

Results are cached in `navPropertyCache`. Used for phone calls, appointments, and annotations.

---

## Common OData Patterns

- **Formatted values**: `{field}@OData.Community.Display.V1.FormattedValue`
- **Lookup IDs**: `_{field}_value` (e.g., `_ownerid_value`)
- **Pagination**: `@odata.nextLink` (max page size: 5000)
- **Headers**: `Prefer: odata.include-annotations="*",odata.maxpagesize=5000`
- **Minimal response**: `Prefer: return=minimal` (for POST/PATCH)
