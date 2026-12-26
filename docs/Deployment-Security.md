# API authentication and tenant-isolation deployment gate

The API must remain private and must not be advertised as a public or multi-account service until this document's rollout checks pass in the target deployment.

## Authentication and authorization

- `GET /health` and `POST /auth/local` are the only unauthenticated API routes. `GET` and `HEAD` under `/app` also need no session: they return the built Console's static files, including its sign-in page, and never database records or attachments. The health response contains no account data. Logout requires a valid API session.
- All other API requests require a bearer token for a server-side session that is present, unexpired, and not revoked. Account identity and the account's hub are resolved from that session; clients cannot select either value.
- A client token (`gfc_…`) takes the place of a session only on the routes its scopes name, and never on operator routes. See [`Notebooks.md`](Notebooks.md#how-a-tool-signs-in) and [`Owner-Dashboard-API.md`](Owner-Dashboard-API.md).
- User-owned records and attachment metadata are queried by the resolved hub ID. Legacy records with no hub remain inaccessible until explicitly migrated.
- Administrative database/schema operations and shared domain mutations additionally require `GEM_LIFE_OPERATOR_ACCOUNT_ID` to match the authenticated account ID. These operations fail closed when the setting is missing or empty. Never accept an operator identity from a request body or header.

## Existing database rollout

1. Keep the API private and take a verified backup before applying ownership migrations.
2. If a legacy local database cannot yet establish a bearer session, use the offline dev-only bootstrap in [`Legacy-Database-Bootstrap-301.md`](Legacy-Database-Bootstrap-301.md). It backs up first and applies the repository migration profile without opening a public migration route. The authentication, hub, and nullable ownership-field migrations intentionally do not infer ownership from row contents or assign existing records to the first account that signs in.
3. Review the target database and decide explicitly which account owns each historical row before assigning any `HubID`. Do not bulk-assign ambiguous data. The operator-only `GET /operator/hub-ownership/preview` endpoint reports the unowned row count per managed table for the authenticated operator's own hub. Review those counts and the data before calling `POST /operator/hub-ownership/assign` with the returned `expectedUnownedCounts` and the exact confirmation `assign-unowned-records-to-my-hub`. Assignment is transactional and rejects stale previews. It assigns only rows whose `HubID` is null, so it is repeat-safe; verify counts and representative records before and after the operation.
4. Confirm that every record and attachment intended for use has the expected hub, while unassigned rows remain invisible. Exercise account A/account B list, detail, mutation, relationship, and file-download cases.
5. Confirm missing, invalid, expired, and revoked sessions are rejected; confirm only the health and local sign-in routes, and the static files under `/app`, are public; confirm operator endpoints fail closed without the configured operator account.
6. Run `swift build`, `swift test`, and `git diff --check` on the exact release commit. Deploy privately first and only lift the privacy gate after the checks and the operator-reviewed data migration are complete.

## Operator configuration

Set `LOCAL_AUTH_USERNAME` and `LOCAL_AUTH_PASSWORD` in the API server's private environment configuration, along with `GEM_LIFE_OPERATOR_ACCOUNT_ID` set to the existing account ID authorized for administrative database/schema endpoints. Never put these values in the Console build environment. If the operator account ID is unset, sign-in is unavailable, and administrative operations and domain writes fail closed.
