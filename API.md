# ElectraVote API reference

The server exposes JSON endpoints under `/api/`. Success responses use
`{"ok":true,...}`; failures use `{"ok":false,"error":"..."}`. Sessions use
the HttpOnly `ov_session` cookie. Do not trust a role supplied by a client.
Treat route methods and paths, request/response fields, status codes, cookie
behavior, and role-based visibility as compatibility contracts. The live
handlers are registered in `src/api.cpp`; compare changes there with this
reference and the frontend API calls in `web/app.js`.

## Authentication and account

| Method and route | Access | Request | Result |
| --- | --- | --- | --- |
| `GET /api/bootstrap/status` | Public | — | `needsSetup` |
| `POST /api/bootstrap/setup` | Public, only before an enabled platform admin exists | `username`, `password` | `user`; 400 validation, 409 already configured |
| `POST /api/auth/register` | Public, if an organization allows registration | `username`, `password`, optional `displayName` | `user`; creates a voter, 400 invalid, 409 duplicate, 429 throttled |
| `POST /api/auth/login` | Public | `username`, `password` | `user` and session cookie; accepts username (case-insensitive) or unique display name; 401 uniform credential failure, 429 throttled |
| `POST /api/auth/logout` | Public/session optional | — | Revokes current session and clears cookie |
| `GET /api/me` | Authenticated | — | Current user's permitted profile |
| `GET /api/me/dashboard` | Voter | — | Visible elections and own participation timestamps; no ballot choices |
| `POST /api/me/profile` | Authenticated | `displayName`, optional `username` | Updates display name and optionally unique login username; 400 invalid, 409 duplicate |
| `POST /api/auth/password` | Authenticated | `currentPassword`, `newPassword` | Updates password and revokes all sessions |

## Public discovery

| Method and route | Access | Query/request | Result |
| --- | --- | --- | --- |
| `GET /api/public/elections` | Public | optional `q`, `status`, `from`, `to`, `sort`, `limit`, `offset` | Discoverable non-draft elections and page metadata |
| `GET /api/public/elections/:id` | Public | — | Discoverable election details and candidate information; hidden records return 404 |
| `GET /api/public/results` | Public | optional `q`, `from`, `to`, `sort`, `limit`, `offset` | Published/public election index with publication time |

`status` is `open`, `closed`, `published`, or `archived`. `from`/`to` use
`YYYY-MM-DD`; `sort` is `start-asc`, `start-desc`, `title`, or `newest`;
`limit` is 1–100 (default 20), and `offset` is 0–1,000,000 (default 0).
Search text is limited to 100 characters. Public discovery requires an
administrator to opt an election in while it is a draft. Existing elections
are not discoverable after migration unless opted in.

## Organizations, elections, voting and results

| Method and route | Access | Request | Result |
| --- | --- | --- | --- |
| `GET /api/orgs` | Authenticated; platform admin sees all, others their organization | — | `orgs` |
| `POST /api/orgs` | Platform admin | `name`, `slug`, optional `allowSelfRegistration` | Created `org`; 409 duplicate slug |
| `DELETE /api/orgs/:id` | Platform admin | — | Deletes only an organization with no linked users or elections; 404 missing organization, 409 linked records. Deletion is audited. |
| `GET /api/elections` | Authenticated | — | Elections visible to the session; voters also receive `eligible` and `hasVoted` |
| `POST /api/elections` | Platform admin or organization admin for `orgId` | `orgId`, `name`, optional `description`, `discoverable`, `showLiveResults`, `startAt`, `endAt` | Created draft election |
| `GET /api/elections/:id` | Authenticated and election-visible | — | Election, candidates, permitted participation state |
| `POST /api/elections/:id` | Election administrator; draft only | Any supported election fields: `name`, `description`, `discoverable`, `showLiveResults`, `startAt`, `endAt` | Updated election; 409 outside draft |
| `POST /api/elections/:id/status` | Organization administrator for its organization or platform administrator | `status`: `open`, `closed`, `published`, or `archived` | Updated lifecycle state; invalid transitions return 409. A draft may be archived; the record is retained and removed from public discovery. Rejected authorized lifecycle requests are audited. |
| `DELETE /api/elections/:id` | Platform admin or organization admin for the election's organization | — | Deletes only a draft with no ballots, participation, tally records, or published results; candidates and eligibility attached to that unused draft are removed. The deletion is audited. Other elections must be archived to retain their records. |
| `POST /api/elections/:id/purge` | Platform admin or organization admin for the election's organization | `confirmName` (exact election name) and `acknowledgeIrreversible: true` | Permanently deletes a `published` or `archived` election and its candidates, eligibility, participation, ballots and stored tally results. Requires the exact election name and explicit acknowledgement; 400 on missing acknowledgement or name mismatch, 409 for draft/open elections, 403 for out-of-scope callers. A sanitized `ELECTION_PURGED` audit snapshot containing aggregate counts only is retained. |
| `GET /api/elections/:id/candidates` | Authenticated and election-visible | — | Candidates and election status |
| `POST /api/elections/:id/candidates` | Election administrator; draft only | `name` (1–200 chars), optional `party` (≤200), `description` (≤2000), `position` (nonnegative) | Created candidate |
| `POST /api/elections/:id/candidates/:candidateId` | Election administrator; draft only | Optional `name`, `party`, `description`, `position` | Updated candidate |
| `POST /api/elections/:id/candidates/remove` | Election administrator; draft only | `candidateId` | Removes candidate |
| `GET /api/elections/:id/eligibility` | Election administrator or observer | — | Eligible voter identities for that election |
| `POST /api/elections/:id/eligibility` | Election administrator; draft only | `username` or `userId`, `action` (`grant`/`revoke`) | Updated eligibility; grant accepts only an active voter from the election's organization and duplicate grants are idempotent |
| `POST /api/elections/:id/vote` | Authenticated eligible voter | `candidateId` | Non-revealing confirmation receipt; no choice is returned |
| `GET /api/elections/:id/results` | Public after publication; otherwise permitted observer/admin or configured live-results viewer | — | Persisted candidate totals, vote percentages, ballot and participation totals, publication state, and tally integrity metadata; reads never run a tally |
| `GET /api/elections/:id/results.csv` | Public after publication; otherwise permitted observer/admin or configured live-results viewer | — | CSV export from the persisted tally; reads never run a tally |

Election timestamps use UTC `YYYY-MM-DDTHH:MM:SSZ`; end must follow start.
An election cannot be opened before its configured start or without at least
one candidate. Ballot submission is rejected by the backend outside the
configured start/end window and whenever the election is not open. Archiving a draft is terminal and does not delete its election,
candidate, or audit records; it clears public discovery and live-results flags.
Candidate information and voter eligibility can be changed only while an
election remains a draft. Registration alone does not grant election
eligibility. Ballot, participation, eligibility and publication checks happen on the server.
For the current nonbinding demo, `closed -> published` runs the tally and makes
results public after the internal tally-integrity check passes. There is no
separate reviewer approval state or independent tally verification.

## Administration and audit

| Method and route | Access | Request | Result |
| --- | --- | --- | --- |
| `GET /api/admin/summary` | Platform admin (global) or organization admin (scoped) | — | Election, candidate, active voter, eligible voter, participation and accepted-ballot counts |
| `GET /api/users` | Platform admin (all or selected organization), organization admin (own organization), or observer (own organization, read-only) | optional `orgId` for platform admin | User records without password hashes |
| `POST /api/users` | Platform admin or organization admin (scoped) | `username`, `password`, optional `displayName`, `role`, `orgId` | Created account; organization-bound roles require an existing organization; org admins are fixed to their own organization and cannot grant platform-admin role |
| `POST /api/users/:id` | Platform admin or organization admin for the target's organization | `displayName`, `role`, `orgId` | Updates account profile and role; organization-bound roles require an existing organization; platform-admin accounts have no organization assignment; a platform admin cannot demote their own account |
| `POST /api/users/:id/disable` | Platform admin or organization admin in same organization | optional `disabled` (defaults true) | Changes account state; disabling revokes sessions |
| `DELETE /api/users/:id` | Platform admin or organization admin in same organization | — | Removes a disabled non-platform-admin account and revokes sessions. Active accounts must be disabled first (409 otherwise), which prevents accidental removal of working accounts. Accounts without election links are hard-deleted; linked accounts become hidden tombstones so eligibility, participation, ballots, results, and election ownership remain intact. Audit history is retained. |
| `POST /api/users/:id/password` | Platform admin or organization admin for a different user in the same organization | optional `password` (8–256 characters; auto-generated if omitted) | Sets a temporary reset password that expires in 2 minutes, is single-use, flags the account with `mustChangePassword: true`, revokes existing sessions and records an audit event. Returns the temporary password. Self-service password changes via `POST /api/auth/password` clear the flag and establish a permanent password. |
| `GET /api/audit` | Platform admin (platform-wide), organization admin or observer (own-organization election events only) | optional `electionId` | Recent sanitized audit events; no audit mutation or deletion route is exposed. Organization-scoped reads include retained `ELECTION_PURGED` snapshots for elections in that organization. |

## Current limits

- State-changing requests reject a supplied `Origin` whose authority differs
  from the request `Host`, and reject `Sec-Fetch-Site: cross-site`. Requests
  without these browser headers remain supported for non-browser API clients;
  browser cookie sessions also use `SameSite=Lax`.

- Password recovery is administrator-initiated; reset passwords are restricted to single-use within 2 minutes and require an immediate password change upon sign-in. Self-service email recovery is not yet implemented. A separate result-review/finalization state is
  deferred until reviewer roles and approval rules are specified.
- Tally publication uses the current single-choice model. Tie resolution is
  undefined; the API does not claim an official winner.
- Participation and ballot records have no direct shared key, but the design
  is not cryptographic anonymity. Timing, privileged database access,
  application access, and backups remain correlation risks.
- The HTTP service is a development server. Production requires independently
  reviewed HTTPS deployment, durable rate limiting, backup/restore operations,
  and security review.
