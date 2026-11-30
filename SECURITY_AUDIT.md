# ElectraVote Security and Functionality Audit

Audit date: 2026-11-30
Scope: local source review, isolated-database automated tests, and safe HTTP
probes against the local integration server. This is not a penetration test,
certification, or production-readiness assessment.

## Findings and fixes

### Case-insensitive account identity

Username authentication used SQLite `LOWER(username)` lookups, while account
creation relied on the schema's case-sensitive `UNIQUE(username)` constraint.
As a result, creating `alice` and `ALICE` could create two accounts whose
case-insensitive login lookup resolved ambiguously. The login throttle also
used the submitted username verbatim, so alternating case variants received
separate failure buckets.

**Fix:** `Store::createUser` now checks case-insensitive uniqueness and inserts
under an immediate transaction, including legacy-import and bootstrap callers.
Profile username changes also keep their duplicate check and update in one
transaction. The login throttle key now normalizes case using the same ASCII
case-insensitive username convention as login lookup.

**Reproduction/verification:** New service tests failed for both cases before
the fix. After the fix, the duplicate registration is rejected and a sixth
failed attempt with alternating case is throttled.

### Cross-origin state-changing requests

State-changing routes previously accepted requests without checking browser
origin metadata. The cookie's `SameSite=Lax` attribute and JSON-only bodies
already limited common cross-site form attacks, but logout and future routes
could still be exposed to cross-origin requests in same-site or unusual client
contexts.

**Fix:** `HttpServer` now rejects state-changing requests when a supplied
`Origin` authority differs from `Host`, when the origin is malformed/opaque, or
when `Sec-Fetch-Site` is `cross-site`. Requests without browser metadata remain
supported for non-browser API clients. Same-origin requests remain accepted.

**Reproduction/verification:** I built the pre-fix HTTP handler from Git HEAD
and ran it against a new temporary database bound to loopback. An authenticated
logout with `Origin: https://attacker.invalid` returned HTTP 200, and the same
session then received HTTP 401. After the fix, the cross-origin and cross-site
Fetch Metadata probes are rejected, the session remains valid, and a
same-origin login succeeds.

### Bootstrap reopened after final administrator self-demotion

The account-role update route allowed the last platform administrator to
change their own role. Once no enabled platform admin remained, the public
one-time bootstrap route accepted an unauthenticated account creation while
the server was still running.

**Fix:** A platform administrator cannot change their own role away from
`platform_admin`. Other authorized account management is unchanged.

**Reproduction/verification:** On a fresh temporary database, self-demotion
returned HTTP 200, bootstrap status changed to `needsSetup: true`, and an
unauthenticated `/api/bootstrap/setup` request returned HTTP 201. After the
fix, an HTTP regression check confirms self-demotion is denied and bootstrap
remains closed.

## Audit coverage and results

- **SQL injection:** Reviewed SQL construction in `src/store.cpp` and
  `src/db.cpp`. User-controlled values are bound parameters; dynamic filter and
  sort fragments use fixed application-controlled choices. A SQL injection
  login payload is treated as an invalid username, and an injection-shaped
  public search query is treated as a literal search string in the HTTP suite.
- **XSS:** Reviewed user-controlled values inserted by `web/app.js`. Dynamic
  HTML text and attribute values use `escapeHtml`; dialogs and inline feedback
  assign user-facing text through `textContent`. A Node check extracted and ran
  the actual `escapeHtml` function against an `<img onerror>` payload and
  verified HTML metacharacter encoding. No executable XSS was reproduced. The
  static serving traversal probe also received `403 Forbidden` when sent
  without client-side path normalization. This was source review and targeted
  checking, not browser-driven DOM fuzzing.
- **Authentication and sessions:** Reviewed server-side session resolution,
  Argon2id password hashing, hashed opaque session tokens, disabled/deleted
  account checks, session revocation on password change/disable, and
  `HttpOnly`/`SameSite=Lax` cookie settings. `Secure` remains opt-in and must be
  enabled behind correctly configured HTTPS.
- **Bootstrap and admin escalation:** The pre-fix last-admin self-demotion
  path reopened unauthenticated bootstrap; the final-admin self-demotion guard
  and regression check close that path.
- **Authorization and data visibility:** Existing integration coverage checks
  voter/admin separation, organization scoping, account management, election
  lifecycle rules, and unpublished-result privacy. Observer accounts can read
  their organization's user roster in read-only mode; this is the current
  service permission and is now described accurately in `API.md`.
- **Duplicate voting and election deletion:** Existing service and HTTP tests
  cover concurrent duplicate submissions, transaction rollback, draft-only
  deletion, irreversible purge confirmation, organization scoping, and
  retained aggregate audit snapshots.
- **Functional regression:** The full existing suite and the new regression
  probes passed after the fixes.

## Remaining risks and limits

- Login throttling remains in-process and is not shared across server
  instances or restarts. It is keyed by client IP and normalized submitted
  identifier; distinct display-name aliases or distributed IPs can still
  receive separate buckets.
- Requests without `Origin` and Fetch Metadata headers remain accepted for
  API-client compatibility. Browser cookies still rely on `SameSite=Lax` in
  that case. The origin comparison checks host authority; HTTPS termination
  and `Secure` cookie configuration remain deployment responsibilities.
- The custom HTTP server is not a hardened general-purpose internet-facing
  server. It has not undergone protocol fuzzing or an independent penetration
  test. Use a maintained TLS reverse proxy, restrict the backend to loopback,
  and review firewall, logs, backups, and permissions.
- Observers receive a scoped roster containing usernames, display names,
  roles, disabled state, and password-reset-required state. Confirm this
  visibility matches the organization's privacy policy.
- Ballot/participation separation does not provide cryptographic anonymity.
  Tally verification is internal, tie resolution is unspecified, audit rows
  are not tamper-evident, and no legal, accessibility, privacy, or election
  certification review is claimed.
- The repository contains tracked runtime data. Review it for sensitive or
  personal information before publishing or deploying a checkout; this audit
  did not inspect database contents.

## Commands and actual results

- `make test-auth` before fixes: **failed as expected** on the two new
  regression cases, reproducing both case-variant issues.
- `make test-auth` after fixes: **passed**, including both regression cases.
- `make -j2` from a clean build state: **passed**.
- Clean `make test` after all fixes, including the final-admin/bootstrap
  regression: **259 passed, 0 failed**. The clean run rebuilt the server and
  service test binaries before executing the suite.
- `bash -n start.sh tests/smoke.sh voting_system/start.sh`: **passed**.
- `node --check web/app.js`: **passed**.
- An ephemeral Node harness against the actual `escapeHtml` function:
  **passed** for HTML injection metacharacters.
- `git diff --check`: **passed** after final documentation changes.
- `cppcheck`, `semgrep`, `gitleaks`, and `clang-tidy` were not available in the
  environment; no results are claimed for those tools.
