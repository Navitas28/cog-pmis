# ADR 0002 - Tenancy and identity

Date: 2026-12-11. Status: accepted.

## Decision

- A tenant is a client organisation that buys the product. It is the hard data boundary.
- Every tenant-owned table has a `tenant_id` column, and every query filters by it. The API resolves `tenant_id` from the session, never from request input.
- Identity (login) and membership (link to one tenant, with roles) are separate tables.
- v1 allows one membership per identity. A vendor working for two tenants gets two identities.
- Email and phone are unique per tenant, not globally.

## Consequences

- Multi-tenant login can be enabled later by allowing more memberships, with no data migration.
- Postgres row-level security can be added later as a second safety net on top of query filtering.
