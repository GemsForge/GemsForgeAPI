# Service Accounts

Service Accounts are the API's user-facing name for records stored in the
existing `Services` table. They identify recurring services and obligations
that may generate expense transactions; they are not individual purchases.

## Existing table mapping

`Sources/Models/Table/ServiceAccount.swift` maps the existing table without
renaming or recreating it:

```text
ServiceID          stable integer identifier
Service            display name
LogoFileMetadataID  current service logo attachment reference
Type               service classification
ExpenseGroup       recurring-expense grouping
MonthlyAmount      recurring amount when applicable
InterestRate / APR financial rate metadata when applicable
Due / Occurrence   payment timing metadata
Status             active, paused, or historical state
Since              service start date or text value
Website / Notes    reference information
NotionPage         legacy/reference page value
PaymentMethod      payment method description
AccountNumber      existing account reference; masked in responses (#676)
EmailUpdated       existing email-update metadata
AssociatedAddress existing address reference value
ServiceKey         stable service key when present
```

`DateCreated` and `DateUpdated` remain database-managed text columns and are
not claimed by the Fluent model in this first mapping.

## Account number masking

**Decided (#676):** `accountNumber` is returned as `••••` plus its last four characters
(or `••••` alone for four characters or fewer) by every `/service-accounts` response and
by the record views. `GET /service-accounts/:id?reveal=accountNumber` is the only request
that returns it in full. A write that sends the masked value back keeps the stored number.

**Example:** a stored `1234567890` lists as `••••7890`; a `PATCH` with
`{"notes": "Checked", "accountNumber": "••••7890"}` changes only the notes.

**Console Reveal (#686):** the Service Catalog's table and record inspector show the masked
number with a **Reveal** button beside it. Reveal makes the one `?reveal=accountNumber`
request and shows the full number for that record only; **Hide** masks it again. The full
number lives only in that button's state, never in the query cache, and sorting, copying
and editing still see the masked value. A failed reveal keeps the number masked and shows
**Retry**; the inspector also shows the error message.

**Example:** in the table, `••••7890 Reveal` becomes `1234567890 Hide`; in the inspector,
the full number appears under `••••7890`, which stays the edit trigger.

## API contract

The route layer uses the clearer Service Account concept while preserving the
database's historical table name:

```text
GET    /service-accounts
POST   /service-accounts
GET    /service-accounts/:id
PUT    /service-accounts/:id
DELETE /service-accounts/:id
```

The service layer owns list, find, save, and delete operations. Routes validate
the required service name and reject negative amounts or rates.

## Relationship boundary

Transactions represent documented purchases. Service Accounts represent the
recurring service or obligation behind those purchases. This issue does not
add a foreign key to `Transactions`; that relationship must be designed after
the existing schema and transaction identity rules are reviewed.

Logo bytes are stored in FileMetadata and service records point directly to
them through `LogoFileMetadataID`. `LogoKey` remains as a legacy database value
for compatibility, but the Console and API no longer resolve it to an image.
`AssociatedAddress` also remains an existing value until a validated
normalized relationship is designed.

For the Notion workspace migration tracked in [#545](https://github.com/GemsForge/GemsForgeAPI/issues/545),
the importer must normalize `Due Date` labels through a reviewed mapping and
store only the final four numeric characters of an account number. The pure
`NotionImportValueMapper` supports ordinal days, month-and-day labels, and
weekday labels; unsupported values are left for the dry-run report to flag.
The mapper never handles credentials or writes data itself.

## Migration boundary

`CreateServiceAccounts` mirrors the existing table for isolated tests only. The
production API does not run it against the real Gem Life database at startup.
