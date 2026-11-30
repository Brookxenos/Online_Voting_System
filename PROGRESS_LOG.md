# AI Progress Log

## 2026-11-30 — Security and functionality audit

**Approved task:** Audit ElectraVote for common web/API vulnerabilities and
broken workflows, reproduce issues, fix verified issues, run the full build
and test suite, and document findings and remaining risks.

**Implementation:**

- Account creation now enforces the same case-insensitive username identity
  rule as login, inside a database transaction. This prevents ambiguous
  case-variant accounts and concurrent creation races.
- Profile username changes now perform the case-insensitive duplicate check
  and update within the same immediate transaction.
- Failed-login throttling normalizes username case so variants share a bucket.
- State-changing HTTP requests reject mismatched/malformed `Origin` authority
  and cross-site Fetch Metadata when those headers are present. Same-origin
  browser requests and headerless non-browser API clients remain supported.
- The final enabled platform administrator cannot demote their own account,
  preventing the public bootstrap endpoint from reopening during a live run.
- Added unit and HTTP regression checks for the reproduced issues, SQL
  injection-shaped login/search input, CSRF headers, and path traversal.
- Updated API, architecture, README, security audit, and repository guidance.

**Files changed:** `src/store.cpp`, `src/services/auth_service.cpp`,
`src/http.cpp`, `tests/auth_service.cpp`, `tests/smoke.sh`, `API.md`,
`docs/SYSTEM_ARCHITECTURE.md`, `README.md`, `AGENTS.md`,
`SECURITY_AUDIT.md`, and `PROGRESS_LOG.md`.

**Reproduction:** Before fixes, `make test-auth` failed the two new
case-variant regression checks: case-insensitive duplicate registration and
case-variant rate-limit grouping. Both passed after the fixes. I also built the
pre-fix HTTP handler from Git HEAD and reproduced cross-origin logout using a
temporary database: logout returned HTTP 200 and the session then returned
HTTP 401. The fixed handler rejects the request without revoking the session.
On a fresh temporary server, I also reproduced the bootstrap escalation:
self-demotion returned HTTP 200, bootstrap status changed to `needsSetup: true`,
and unauthenticated bootstrap returned HTTP 201. A regression check now
verifies the demotion is denied and bootstrap stays closed.

**Commands and results:**

- Clean `make -j2`: passed.
- Clean `make test` after all fixes, including the final-admin guard:
  259 passed, 0 failed. The clean run rebuilt the server and service test
  binaries before executing the suite.
- `bash -n start.sh tests/smoke.sh voting_system/start.sh`: passed.
- `node --check web/app.js`: passed.
- An ephemeral Node harness extracted and exercised the actual frontend
  `escapeHtml` function with an `<img onerror>` payload: passed.
- `git diff --check`: passed.
- Dedicated `cppcheck`, `semgrep`, `gitleaks`, and `clang-tidy` tools were not
  installed; no results are claimed for them.

**Known risks:** Rate limiting is process-local and identifiers submitted as
distinct display-name aliases or from different IPs may still use separate
failure buckets. The server remains a custom HTTP implementation without
protocol fuzzing or independent penetration testing. HTTPS, secure cookies,
backups, and runtime data handling remain deployment responsibilities. This
audit did not inspect tracked database contents. See `SECURITY_AUDIT.md` for
scope and additional limits.

**Next task:** Review production environment configuration, observer roster
visibility, and tracked runtime data with the data owner before deployment.
