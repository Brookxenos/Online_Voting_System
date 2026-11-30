#include "store.h"
#include "crypto.h"

#include <ctime>
#include <fstream>
#include <sstream>
#include <algorithm>
#include <stdexcept>
#include <iostream>
#include <map>
#include <set>

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

static std::string nowIso() {
    std::time_t t = std::time(nullptr);
    std::tm tm{};
    ::gmtime_r(&t, &tm);
    char buf[32];
    std::strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &tm);
    return buf;
}

static std::string isoInHours(int hours) {
    std::time_t t = std::time(nullptr) + (std::time_t)hours * 3600;
    std::tm tm{};
    ::gmtime_r(&t, &tm);
    char buf[32];
    std::strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &tm);
    return buf;
}

static std::string isoInMinutes(int minutes) {
    std::time_t t = std::time(nullptr) + (std::time_t)minutes * 60;
    std::tm tm{};
    ::gmtime_r(&t, &tm);
    char buf[32];
    std::strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &tm);
    return buf;
}

// Audit details must not contain delimiters or control characters.
static std::string sanitizeDetail(std::string s) {
    std::string out;
    for (char c : s) {
        unsigned char u = (unsigned char)c;
        if (c == '|' || c == '\n' || c == '\r' || u < 0x20) out.push_back(' ');
        else out.push_back(c);
    }
    if (out.size() > 512) out.resize(512);
    return out;
}

static Election electionFromRow(const Database::Row& r) {
    Election e;
    e.id = std::stoll(r.at("id"));
    e.orgId = std::stoll(r.at("org_id"));
    e.name = r.at("name");
    e.description = r.at("description");
    e.status = r.at("status");
    e.resultsPublic = r.at("results_public") == "1";
    e.discoverable = r.count("discoverable") && r.at("discoverable") == "1";
    e.showLiveResults = r.at("show_live_results") == "1";
    e.startAt = r.at("start_at");
    e.endAt = r.at("end_at");
    e.createdBy = r.at("created_by").empty() ? 0 : std::stoll(r.at("created_by"));
    e.createdAt = r.at("created_at");
    e.publishedAt = r.count("published_at") ? r.at("published_at") : "";
    return e;
}

static User userFromRow(const Database::Row& r) {
    User u;
    u.id = std::stoll(r.at("id"));
    u.username = r.at("username");
    u.displayName = r.at("display_name");
    u.passwordHash = r.at("password_hash");
    u.role = r.at("role");
    u.orgId = r.at("org_id").empty() ? 0 : std::stoll(r.at("org_id"));
    u.nationalId = r.count("national_id") ? r.at("national_id") : "";
    u.disabled = r.at("disabled") == "1";
    u.deleted = r.count("deleted") && r.at("deleted") == "1";
    u.mustChangePassword = r.count("must_change_password") && r.at("must_change_password") == "1";
    u.passwordResetExpiresAt = r.count("password_reset_expires_at") ? r.at("password_reset_expires_at") : "";
    u.passwordResetUsed = r.count("password_reset_used") && r.at("password_reset_used") == "1";
    u.createdAt = r.at("created_at");
    return u;
}

static Organization orgFromRow(const Database::Row& r) {
    Organization o;
    o.id = std::stoll(r.at("id"));
    o.name = r.at("name");
    o.slug = r.at("slug");
    o.allowSelfRegistration = r.at("allow_self_registration") == "1";
    o.createdAt = r.at("created_at");
    return o;
}

// ---------------------------------------------------------------------------
// Schema migrations (versioned, applied in order, tracked by user_version)
// ---------------------------------------------------------------------------

static const std::vector<std::string> kMigrations = {
    // 1 — core schema
    R"SQL(
CREATE TABLE organizations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    allow_self_registration INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);
CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('platform_admin','org_admin','observer','voter')),
    org_id INTEGER REFERENCES organizations(id),
    national_id TEXT NOT NULL DEFAULT '',
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX idx_users_org ON users(org_id);
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE TABLE elections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER NOT NULL REFERENCES organizations(id),
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft','open','closed','published','archived')),
    results_public INTEGER NOT NULL DEFAULT 0,
    show_live_results INTEGER NOT NULL DEFAULT 0,
    start_at TEXT,
    end_at TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
);
CREATE INDEX idx_elections_org ON elections(org_id);
CREATE TABLE candidates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    party TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_candidates_election ON candidates(election_id);
CREATE TABLE eligibility (
    election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (election_id, user_id)
);
CREATE TABLE participation (
    -- Identity side of a ballot: records THAT a user voted in an election,
    -- never WHAT they voted for.
    election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    voted_at TEXT NOT NULL,
    PRIMARY KEY (election_id, user_id)
);
CREATE TABLE ballots (
    -- Choice side of a ballot: records WHAT was chosen for an election,
    -- never WHO chose it. No user reference is stored or derivable from
    -- this table alone.
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    candidate_id INTEGER NOT NULL REFERENCES candidates(id),
    cast_at TEXT NOT NULL,
    receipt_nonce TEXT NOT NULL
);
CREATE INDEX idx_ballots_election ON ballots(election_id);
CREATE TABLE tally_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
    total_ballots INTEGER NOT NULL,
    total_participations INTEGER NOT NULL,
    integrity_ok INTEGER NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE tally_results (
    tally_id INTEGER NOT NULL REFERENCES tally_runs(id) ON DELETE CASCADE,
    candidate_id INTEGER NOT NULL,
    votes INTEGER NOT NULL,
    PRIMARY KEY (tally_id, candidate_id)
);
CREATE TABLE audit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    election_id INTEGER,
    detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_audit_election ON audit_events(election_id);
)SQL",
    // 2 — legacy import marker (kept as a table so migrations stay append-only)
    R"SQL(
CREATE TABLE IF NOT EXISTS migration_markers (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
);
)SQL",
    // 3 — opt-in public discovery and publication timestamp. Existing
    // elections stay private because discoverable defaults to false.
    R"SQL(
ALTER TABLE elections ADD COLUMN discoverable INTEGER NOT NULL DEFAULT 0;
ALTER TABLE elections ADD COLUMN published_at TEXT;
CREATE INDEX idx_elections_public_status ON elections(discoverable, status, start_at);
CREATE INDEX idx_elections_published ON elections(results_public, status, published_at);
UPDATE elections SET published_at=(SELECT MAX(created_at) FROM tally_runs WHERE tally_runs.election_id=elections.id)
WHERE results_public=1 AND status IN ('published','archived');
)SQL",
    // 4 — deleted account tombstones preserve foreign-key-linked election
    // history while preventing authentication and removing accounts from
    // administration lists.
    R"SQL(
ALTER TABLE users ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;
)SQL",
    // 5 — password reset security: temporary reset passwords expire in 3 minutes,
    // can be used only once, and flag the account to require a password change.
    R"SQL(
ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN password_reset_expires_at TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN password_reset_used INTEGER NOT NULL DEFAULT 0;
)SQL",
};

// ---------------------------------------------------------------------------
// Construction / initialization
// ---------------------------------------------------------------------------

Store::Store(Database& db) : db_(db) {}

void Store::initialize(const std::string& legacyDataDir) {
    db_.migrate(kMigrations);
    importLegacyCsvIfPresent(legacyDataDir);
}

// ---------------------------------------------------------------------------
// Organizations
// ---------------------------------------------------------------------------

std::optional<Organization> Store::getOrganization(long long id) {
    auto rows = db_.query("SELECT * FROM organizations WHERE id=?", {std::to_string(id)});
    if (rows.empty()) return std::nullopt;
    return orgFromRow(rows[0]);
}

std::optional<Organization> Store::getOrganizationBySlug(const std::string& slug) {
    auto rows = db_.query("SELECT * FROM organizations WHERE slug=?", {slug});
    if (rows.empty()) return std::nullopt;
    return orgFromRow(rows[0]);
}

std::vector<Organization> Store::listOrganizations() {
    std::vector<Organization> out;
    for (const auto& r : db_.query("SELECT * FROM organizations ORDER BY id")) {
        out.push_back(orgFromRow(r));
    }
    return out;
}

Organization Store::createOrganization(const std::string& name, const std::string& slug,
                                       bool allowSelfRegistration) {
    db_.exec("INSERT INTO organizations(name,slug,allow_self_registration,created_at) VALUES(?,?,?,?)",
             {name, slug, allowSelfRegistration ? "1" : "0", nowIso()});
    Organization o;
    o.id = db_.lastInsertId();
    o.name = name; o.slug = slug;
    o.allowSelfRegistration = allowSelfRegistration;
    o.createdAt = nowIso();
    return o;
}

void Store::updateOrganization(long long id, const std::string& name, const std::string& slug,
                               bool allowSelfRegistration) {
    db_.exec("UPDATE organizations SET name=?, slug=?, allow_self_registration=? WHERE id=?",
             {name, slug, allowSelfRegistration ? "1" : "0", std::to_string(id)});
}

Store::DeleteOrganizationResult Store::deleteOrganizationSafely(long long id) {
    DeleteOrganizationResult result = DeleteOrganizationResult::NotFound;
    db_.tx([&] {
        auto org = db_.query("SELECT id FROM organizations WHERE id=?", {std::to_string(id)});
        if (org.empty()) return;
        auto users = db_.query("SELECT id FROM users WHERE org_id=? LIMIT 1", {std::to_string(id)});
        auto elections = db_.query("SELECT id FROM elections WHERE org_id=? LIMIT 1", {std::to_string(id)});
        if (!users.empty() || !elections.empty()) { result = DeleteOrganizationResult::HasRecords; return; }
        db_.exec("DELETE FROM organizations WHERE id=?", {std::to_string(id)});
        result = DeleteOrganizationResult::Deleted;
    });
    return result;
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

Store::CreateUserResult Store::createUser(User& user) {
    CreateUserResult result = CreateUserResult::Ok;
    try {
        db_.tx([&] {
            if (user.orgId != 0 && !getOrganization(user.orgId)) {
                result = CreateUserResult::OrgNotFound;
                return;
            }
            // Login lookup is case-insensitive. Apply the same identity rule
            // here, inside an IMMEDIATE transaction, to prevent case-variant
            // accounts from shadowing each other or racing during creation.
            const auto existing = db_.query(
                "SELECT id FROM users WHERE LOWER(username)=LOWER(?)", {user.username});
            if (!existing.empty()) {
                result = CreateUserResult::DuplicateUsername;
                return;
            }
            db_.exec(
                "INSERT INTO users(username,display_name,password_hash,role,org_id,national_id,disabled,created_at) "
                "VALUES(?,?,?,?,?,?,0,?)",
                {user.username, user.displayName, user.passwordHash, user.role,
                 user.orgId == 0 ? DbValue::null() : DbValue(user.orgId), user.nationalId, nowIso()});
            user.id = db_.lastInsertId();
            user.createdAt = nowIso();
        });
    } catch (const std::runtime_error&) {
        // Preserve the duplicate result if a concurrent/external writer wins.
        auto rows = db_.query("SELECT id FROM users WHERE LOWER(username)=LOWER(?)", {user.username});
        return rows.empty() ? CreateUserResult::OrgNotFound : CreateUserResult::DuplicateUsername;
    }
    return result;
}

std::optional<User> Store::findUserByUsername(const std::string& username) {
    auto rows = db_.query("SELECT * FROM users WHERE LOWER(username)=LOWER(?) AND deleted=0", {username});
    if (rows.empty()) return std::nullopt;
    return userFromRow(rows[0]);
}

std::optional<User> Store::findUserByDisplayName(const std::string& displayName) {
    auto rows = db_.query("SELECT * FROM users WHERE LOWER(display_name)=LOWER(?) AND deleted=0", {displayName});
    if (rows.size() == 1) return userFromRow(rows[0]);
    return std::nullopt;
}

bool Store::updateUsername(long long userId, const std::string& username) {
    bool updated = false;
    try {
        db_.tx([&] {
            auto existing = db_.query(
                "SELECT id FROM users WHERE LOWER(username)=LOWER(?) AND id!=? AND deleted=0",
                {username, std::to_string(userId)});
            if (!existing.empty()) return;
            db_.exec("UPDATE users SET username=? WHERE id=?", {username, std::to_string(userId)});
            updated = true;
        });
    } catch (const std::runtime_error& error) {
        if (std::string(error.what()).find("UNIQUE constraint failed") != std::string::npos)
            return false;
        throw;
    }
    return updated;
}

std::optional<User> Store::findUserById(long long id) {
    auto rows = db_.query("SELECT * FROM users WHERE id=?", {std::to_string(id)});
    if (rows.empty()) return std::nullopt;
    return userFromRow(rows[0]);
}

std::vector<User> Store::listUsers(std::optional<long long> orgId) {
    std::vector<User> out;
    if (orgId) {
        for (const auto& r : db_.query("SELECT * FROM users WHERE org_id=? AND deleted=0 ORDER BY id",
                                       {std::to_string(*orgId)})) out.push_back(userFromRow(r));
    } else {
        for (const auto& r : db_.query("SELECT * FROM users WHERE deleted=0 ORDER BY id")) out.push_back(userFromRow(r));
    }
    return out;
}

void Store::updateDisplayName(long long userId, const std::string& displayName) {
    db_.exec("UPDATE users SET display_name=? WHERE id=?",
             {displayName, std::to_string(userId)});
}

void Store::updateUserRoleAndOrg(long long userId, const std::string& role, long long orgId) {
    if (orgId != 0 && !getOrganization(orgId)) throw std::runtime_error("Organization not found");
    db_.exec("UPDATE users SET role=?, org_id=? WHERE id=?",
             {role, orgId == 0 ? DbValue::null() : DbValue(orgId), std::to_string(userId)});
}

void Store::updatePasswordHash(long long userId, const std::string& hash) {
    db_.exec("UPDATE users SET password_hash=?, must_change_password=0, "
             "password_reset_expires_at='', password_reset_used=0 WHERE id=?",
             {hash, std::to_string(userId)});
}

void Store::resetPassword(long long userId, const std::string& hash, int expireMinutes) {
    std::string expiresAt = isoInMinutes(expireMinutes);
    db_.exec("UPDATE users SET password_hash=?, must_change_password=1, "
             "password_reset_expires_at=?, password_reset_used=0 WHERE id=? AND deleted=0",
             {hash, expiresAt, std::to_string(userId)});
}

void Store::markResetPasswordUsed(long long userId) {
    db_.exec("UPDATE users SET password_reset_used=1 WHERE id=? AND deleted=0",
             {std::to_string(userId)});
}

void Store::setUserDisabled(long long userId, bool disabled) {
    db_.exec("UPDATE users SET disabled=? WHERE id=? AND deleted=0", {disabled ? "1" : "0", std::to_string(userId)});
    if (disabled) revokeAllSessions(userId);
}

Store::DeleteUserResult Store::deleteUserSafely(long long userId, const std::string& actor) {
    DeleteUserResult result = DeleteUserResult::NotFound;
    db_.tx([&] {
        const auto users = db_.query("SELECT username,role,disabled,deleted FROM users WHERE id=?",
                                     {std::to_string(userId)});
        if (users.empty()) return;
        const auto& user = users.front();
        if (user.at("deleted") == "1") return;
        if (user.at("role") == "platform_admin") {
            result = DeleteUserResult::Protected;
            return;
        }
        if (user.at("disabled") != "1") {
            result = DeleteUserResult::NotDisabled;
            return;
        }
        const auto linked = db_.query(
            "SELECT (SELECT COUNT(*) FROM participation WHERE user_id=?) + "
            "(SELECT COUNT(*) FROM eligibility WHERE user_id=?) + "
            "(SELECT COUNT(*) FROM elections WHERE created_by=?) AS n",
            {std::to_string(userId), std::to_string(userId), std::to_string(userId)});
        addAudit(actor, "USER_DELETED", 0,
                 "user id " + std::to_string(userId) + " username " + user.at("username"));
        if (!linked.empty() && std::stoll(linked.front().at("n")) > 0) {
            // Keep the stable user ID referenced by historical eligibility,
            // participation, and election ownership. Replace login and
            // personal profile data, hide the tombstone from admin lists,
            // and ensure no existing session survives.
            const std::string tombstone = "deleted-account-" + std::to_string(userId);
            db_.exec("UPDATE users SET username=?,display_name='Deleted account',password_hash='!deleted!',"
                     "national_id='',disabled=1,deleted=1 WHERE id=?",
                     {tombstone, std::to_string(userId)});
            revokeAllSessions(userId);
            result = DeleteUserResult::Retained;
        } else {
            db_.exec("DELETE FROM users WHERE id=?", {std::to_string(userId)});
            result = DeleteUserResult::Deleted;
        }
    });
    return result;
}

std::string Store::participationAt(long long electionId, long long userId) {
    auto rows = db_.query("SELECT voted_at FROM participation WHERE election_id=? AND user_id=?",
                          {std::to_string(electionId), std::to_string(userId)});
    return rows.empty() ? "" : rows[0].at("voted_at");
}

AdminSummary Store::adminSummary(std::optional<long long> orgId) {
    const std::string electionFilter = orgId ? " WHERE org_id=?" : "";
    const std::string joinFilter = orgId ? " AND e.org_id=?" : "";
    std::vector<DbValue> binds;
    if (orgId) {
        for (int i = 0; i < 9; ++i) binds.emplace_back(*orgId);
    }
    std::string sql =
        "SELECT "
        "(SELECT COUNT(*) FROM elections" + electionFilter + ") AS elections,"
        "(SELECT COUNT(*) FROM elections e WHERE status='open'" + joinFilter + ") AS active_elections,"
        "(SELECT COUNT(*) FROM elections e WHERE status='draft'" + joinFilter + ") AS upcoming_elections,"
        "(SELECT COUNT(*) FROM elections e WHERE status IN ('published','archived')" + joinFilter + ") AS published_elections,"
        "(SELECT COUNT(*) FROM candidates c JOIN elections e ON e.id=c.election_id WHERE 1=1" + joinFilter + ") AS candidates,"
        "(SELECT COUNT(*) FROM users WHERE role='voter' AND disabled=0" + (orgId ? " AND org_id=?" : "") + ") AS active_voters,"
        "(SELECT COUNT(*) FROM eligibility el JOIN elections e ON e.id=el.election_id WHERE 1=1" + joinFilter + ") AS eligible_voters,"
        "(SELECT COUNT(*) FROM participation p JOIN elections e ON e.id=p.election_id WHERE 1=1" + joinFilter + ") AS participations,"
        "(SELECT COUNT(*) FROM ballots b JOIN elections e ON e.id=b.election_id WHERE 1=1" + joinFilter + ") AS accepted_ballots";
    auto rows = db_.query(sql, binds);
    AdminSummary s;
    if (!rows.empty()) {
        const auto& r = rows[0];
        s.elections = std::stoll(r.at("elections"));
        s.activeElections = std::stoll(r.at("active_elections"));
        s.upcomingElections = std::stoll(r.at("upcoming_elections"));
        s.publishedElections = std::stoll(r.at("published_elections"));
        s.candidates = std::stoll(r.at("candidates"));
        s.activeVoters = std::stoll(r.at("active_voters"));
        s.eligibleVoters = std::stoll(r.at("eligible_voters"));
        s.participations = std::stoll(r.at("participations"));
        s.acceptedBallots = std::stoll(r.at("accepted_ballots"));
    }
    return s;
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

std::string Store::createSession(long long userId, int hoursValid) {
    std::string token = crypto::randomHex(32);
    std::string hash = crypto::sha256Hex(token);
    db_.exec("INSERT INTO sessions(token_hash,user_id,created_at,expires_at,revoked) VALUES(?,?,?,?,0)",
             {hash, std::to_string(userId), nowIso(), isoInHours(hoursValid)});
    return token;
}

std::optional<User> Store::userForSessionToken(const std::string& token) {
    if (token.empty()) return std::nullopt;
    std::string hash = crypto::sha256Hex(token);
    auto rows = db_.query(
        "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id "
        "WHERE s.token_hash=? AND s.revoked=0 AND s.expires_at > ?",
        {hash, nowIso()});
    if (rows.empty()) return std::nullopt;
    User u = userFromRow(rows[0]);
    if (u.disabled || u.deleted) return std::nullopt;
    return u;
}

void Store::revokeSession(const std::string& token) {
    std::string hash = crypto::sha256Hex(token);
    db_.exec("UPDATE sessions SET revoked=1 WHERE token_hash=?", {hash});
}

void Store::revokeAllSessions(long long userId) {
    db_.exec("UPDATE sessions SET revoked=1 WHERE user_id=?", {std::to_string(userId)});
}

// ---------------------------------------------------------------------------
// Elections
// ---------------------------------------------------------------------------

Store::CreateElectionResult Store::createElection(Election& e) {
    if (!getOrganization(e.orgId)) return CreateElectionResult::OrgNotFound;
    db_.exec(
        "INSERT INTO elections(org_id,name,description,status,results_public,discoverable,show_live_results,"
        "start_at,end_at,created_by,created_at) VALUES(?,?,?,?,?,?,?,COALESCE(NULLIF(?,''),NULL),"
        "COALESCE(NULLIF(?,''),NULL),?,?)",
        {DbValue(e.orgId), e.name, e.description, "draft",
         e.resultsPublic ? "1" : "0", e.discoverable ? "1" : "0", e.showLiveResults ? "1" : "0",
         e.startAt, e.endAt,
         e.createdBy == 0 ? DbValue::null() : DbValue(e.createdBy), nowIso()});
    e.id = db_.lastInsertId();
    e.status = "draft";
    e.createdAt = nowIso();
    return CreateElectionResult::Ok;
}

Store::DeleteElectionResult Store::deleteDraftElectionSafely(long long electionId,
                                                              const std::string& actor) {
    DeleteElectionResult result = DeleteElectionResult::NotFound;
    db_.tx([&] {
        const auto elections = db_.query(
            "SELECT name,status,results_public,published_at FROM elections WHERE id=?",
            {std::to_string(electionId)});
        if (elections.empty()) return;
        const auto& election = elections.front();
        if (election.at("status") != "draft") {
            result = DeleteElectionResult::NotDraft;
            return;
        }
        const auto linked = db_.query(
            "SELECT (SELECT COUNT(*) FROM ballots WHERE election_id=?) + "
            "(SELECT COUNT(*) FROM participation WHERE election_id=?) + "
            "(SELECT COUNT(*) FROM tally_runs WHERE election_id=?) AS n",
            {std::to_string(electionId), std::to_string(electionId), std::to_string(electionId)});
        const bool published = election.at("results_public") == "1" || !election.at("published_at").empty();
        if (published || (!linked.empty() && std::stoll(linked.front().at("n")) > 0)) {
            result = DeleteElectionResult::HasVotingRecords;
            return;
        }
        addAudit(actor, "ELECTION_DELETED", electionId, election.at("name"));
        db_.exec("DELETE FROM elections WHERE id=? AND status='draft'", {std::to_string(electionId)});
        result = DeleteElectionResult::Deleted;
    });
    return result;
}

Store::PurgeElectionOutcome Store::purgeElectionSafely(long long electionId,
                                                       const std::string& actor,
                                                       const std::string& confirmName) {
    PurgeElectionOutcome out;
    db_.tx([&] {
        const auto elections = db_.query(
            "SELECT name,status,org_id FROM elections WHERE id=?",
            {std::to_string(electionId)});
        if (elections.empty()) return;
        const auto& election = elections.front();
        if (election.at("status") != "published" && election.at("status") != "archived") {
            out.status = PurgeElectionResult::NotPosted;
            return;
        }
        // Exact-name confirmation is checked inside the transaction so the
        // record cannot change between the caller's check and the delete.
        if (confirmName != election.at("name")) {
            out.status = PurgeElectionResult::NameMismatch;
            return;
        }
        const auto counts = db_.query(
            "SELECT (SELECT COUNT(*) FROM ballots WHERE election_id=?) AS ballots,"
            "(SELECT COUNT(*) FROM participation WHERE election_id=?) AS participations,"
            "(SELECT COUNT(*) FROM candidates WHERE election_id=?) AS candidates,"
            "(SELECT COUNT(*) FROM eligibility WHERE election_id=?) AS eligible",
            {std::to_string(electionId), std::to_string(electionId),
             std::to_string(electionId), std::to_string(electionId)});
        if (!counts.empty()) {
            out.ballots = std::stoll(counts.front().at("ballots"));
            out.participations = std::stoll(counts.front().at("participations"));
            out.candidates = std::stoll(counts.front().at("candidates"));
            out.eligible = std::stoll(counts.front().at("eligible"));
        }
        // Record a sanitized snapshot before deleting. It contains aggregate
        // counts only: never ballot choices, voter identities or credentials.
        // audit_events has no foreign key, so this row survives the purge.
        addAudit(actor, "ELECTION_PURGED", electionId,
                 "org=" + election.at("org_id") +
                 ";name=" + election.at("name") +
                 ";status=" + election.at("status") +
                 ";ballots=" + std::to_string(out.ballots) +
                 ";participations=" + std::to_string(out.participations) +
                 ";candidates=" + std::to_string(out.candidates) +
                 ";eligible=" + std::to_string(out.eligible));
        // Delete dependants explicitly in dependency order. ballots references
        // candidates without ON DELETE CASCADE, so relying on election cascade
        // ordering alone would be fragile.
        db_.exec("DELETE FROM tally_results WHERE tally_id IN "
                 "(SELECT id FROM tally_runs WHERE election_id=?)",
                 {std::to_string(electionId)});
        db_.exec("DELETE FROM tally_runs WHERE election_id=?", {std::to_string(electionId)});
        db_.exec("DELETE FROM ballots WHERE election_id=?", {std::to_string(electionId)});
        db_.exec("DELETE FROM participation WHERE election_id=?", {std::to_string(electionId)});
        db_.exec("DELETE FROM eligibility WHERE election_id=?", {std::to_string(electionId)});
        db_.exec("DELETE FROM candidates WHERE election_id=?", {std::to_string(electionId)});
        db_.exec("DELETE FROM elections WHERE id=? AND status IN ('published','archived')",
                 {std::to_string(electionId)});
        out.status = PurgeElectionResult::Purged;
    });
    return out;
}

std::optional<Election> Store::getElection(long long id) {
    auto rows = db_.query("SELECT * FROM elections WHERE id=?", {std::to_string(id)});
    if (rows.empty()) return std::nullopt;
    return electionFromRow(rows[0]);
}

std::vector<Election> Store::listElectionsForOrg(long long orgId) {
    std::vector<Election> out;
    for (const auto& r : db_.query("SELECT * FROM elections WHERE org_id=? ORDER BY id",
                                   {std::to_string(orgId)})) {
        out.push_back(electionFromRow(r));
    }
    return out;
}

static ElectionPage pageElections(Database& db, const std::string& baseWhere,
                                  std::vector<DbValue> binds, const std::string& query,
                                  const std::string& from, const std::string& to,
                                  const std::string& sort, int limit, int offset) {
    std::string where = baseWhere;
    if (!query.empty()) { where += " AND instr(lower(e.name || ' ' || e.description),lower(?))>0"; binds.emplace_back(query); }
    if (!from.empty()) { where += " AND substr(COALESCE(e.start_at,e.created_at),1,10)>=?"; binds.emplace_back(from); }
    if (!to.empty()) { where += " AND substr(COALESCE(e.start_at,e.created_at),1,10)<=?"; binds.emplace_back(to); }
    auto count = db.query("SELECT COUNT(*) AS n FROM elections e WHERE " + where, binds);
    ElectionPage page;
    if (!count.empty()) page.total = std::stoll(count[0].at("n"));

    std::string order = "e.start_at ASC,e.id ASC";
    if (sort == "start-desc") order = "e.start_at DESC,e.id DESC";
    else if (sort == "title") order = "lower(e.name) ASC,e.id ASC";
    else if (sort == "newest") order = "e.created_at DESC,e.id DESC";
    binds.emplace_back((long long)limit);
    binds.emplace_back((long long)offset);
    for (const auto& r : db.query("SELECT e.* FROM elections e WHERE " + where +
                                  " ORDER BY " + order + " LIMIT ? OFFSET ?", binds)) {
        page.elections.push_back(electionFromRow(r));
    }
    return page;
}

ElectionPage Store::listPublicElections(const std::string& query, const std::string& status,
                                       const std::string& from, const std::string& to,
                                       const std::string& sort, int limit, int offset) {
    std::string where = "e.discoverable=1 AND e.status IN ('open','closed','published','archived')";
    if (!status.empty()) where += " AND e.status=?";
    std::vector<DbValue> binds;
    if (!status.empty()) binds.emplace_back(status);
    return pageElections(db_, where, std::move(binds), query, from, to, sort, limit, offset);
}

ElectionPage Store::listPublicResults(const std::string& query, const std::string& from,
                                      const std::string& to, const std::string& sort,
                                      int limit, int offset) {
    return pageElections(db_, "e.results_public=1 AND e.status IN ('published','archived')",
                         {}, query, from, to, sort, limit, offset);
}

std::vector<Election> Store::listElectionsVisibleTo(const User& user) {
    std::vector<Election> out;
    if (user.role == "platform_admin") {
        for (const auto& r : db_.query("SELECT * FROM elections ORDER BY id")) {
            out.push_back(electionFromRow(r));
        }
        return out;
    }
    if ((user.role == "org_admin" || user.role == "observer") && user.orgId != 0) {
        return listElectionsForOrg(user.orgId);
    }
    // Voters: elections of organizations that allow self-registration
    // (any non-draft status) plus elections where they are eligible or
    // have already participated.
    for (const auto& r : db_.query(
             "SELECT DISTINCT e.* FROM elections e "
             "JOIN organizations o ON o.id = e.org_id "
             "WHERE e.status != 'draft' AND o.allow_self_registration = 1 "
             "UNION "
             "SELECT e.* FROM elections e JOIN eligibility el ON el.election_id = e.id "
             "WHERE el.user_id = ? "
             "UNION "
             "SELECT e.* FROM elections e JOIN participation p ON p.election_id = e.id "
             "WHERE p.user_id = ? ORDER BY id",
             {std::to_string(user.id), std::to_string(user.id)})) {
        out.push_back(electionFromRow(r));
    }
    return out;
}

bool Store::updateElectionDraft(long long electionId, const Election& changes) {
    bool updated = false;
    db_.tx([&]{
        auto eOpt = getElection(electionId);
        if (!eOpt || eOpt->status != "draft") return;
        db_.exec(
            "UPDATE elections SET name=?, description=?, discoverable=?, show_live_results=?, "
            "start_at=?, end_at=? WHERE id=? AND status='draft'",
            {changes.name, changes.description, changes.discoverable ? "1" : "0", changes.showLiveResults ? "1" : "0",
             changes.startAt, changes.endAt, std::to_string(electionId)});
        auto count = db_.query("SELECT changes() AS n");
        updated = !count.empty() && std::stoll(count[0].at("n")) == 1;
    });
    return updated;
}

bool Store::transitionElection(long long electionId, const std::string& newStatus,
                               const std::string& actor) {
    bool transitioned = false;
    db_.tx([&]{
    auto eOpt = getElection(electionId);
    if (!eOpt) return;
    const std::string cur = eOpt->status;

    // Valid lifecycle transitions:
    //   draft -> open            (election starts)
    //   draft -> archived        (cancelled draft; retain record privately)
    //   open -> closed           (voting ends; no more ballots)
    //   closed -> published      (tally run + results publication)
    //   published -> archived    (record keeping)
    static const std::map<std::string, std::vector<std::string>> valid = {
        {"draft",     {"open", "archived"}},
        {"open",      {"closed"}},
        {"closed",    {"published"}},
        {"published", {"archived"}},
    };

    auto it = valid.find(cur);
    if (it == valid.end()) return;
    if (std::find(it->second.begin(), it->second.end(), newStatus) == it->second.end()) {
        return;
    }

    if (newStatus == "open") {
        if (!eOpt->startAt.empty() && eOpt->startAt > nowIso()) return;
        auto candidates = db_.query("SELECT COUNT(*) AS n FROM candidates WHERE election_id=?",
                                    {std::to_string(electionId)});
        if (candidates.empty() || std::stoll(candidates[0].at("n")) == 0) return;
        // Stamp actual open time if no start time was configured.
        db_.exec("UPDATE elections SET status='open', "
                 "start_at=COALESCE(NULLIF(start_at,''), ?) WHERE id=? AND status='draft'",
                 {nowIso(), std::to_string(electionId)});
        auto changed = db_.query("SELECT changes() AS n");
        if (changed.empty() || std::stoll(changed[0].at("n")) != 1) return;
        addAudit(actor, "ELECTION_OPEN", electionId, "");
        transitioned = true;
        return;
    }

    if (newStatus == "published") {
        // A tally must exist and be internally consistent before publication.
        auto tally = tallyElection(electionId);
        if (!tally || !tally->integrityOk) {
            addAudit(actor, "PUBLISH_BLOCKED", electionId,
                     "tally integrity check failed; results not published");
            return;
        }
        db_.exec("UPDATE elections SET status='published', results_public=1, published_at=? WHERE id=? AND status='closed'",
                 {nowIso(), std::to_string(electionId)});
        auto changed = db_.query("SELECT changes() AS n");
        if (changed.empty() || std::stoll(changed[0].at("n")) != 1) return;
        addAudit(actor, "ELECTION_PUBLISHED", electionId, "tally id " + std::to_string(tally->id));
        transitioned = true;
        return;
    }

    if (cur == "draft" && newStatus == "archived") {
        // Archiving retains the complete draft record while making sure a
        // previously opted-in draft does not become visible through public
        // discovery when its status changes.
        db_.exec("UPDATE elections SET status='archived', discoverable=0, "
                 "show_live_results=0, results_public=0 WHERE id=? AND status='draft'",
                 {std::to_string(electionId)});
        auto changed = db_.query("SELECT changes() AS n");
        if (changed.empty() || std::stoll(changed[0].at("n")) != 1) return;
        addAudit(actor, "ELECTION_ARCHIVED", electionId, "draft archived");
        transitioned = true;
        return;
    }

    if (cur == "published" && newStatus == "archived") {
        // Keep the published tally and result visibility for the historical
        // record, while removing the archived election from active discovery.
        db_.exec("UPDATE elections SET status='archived', discoverable=0 WHERE id=? AND status='published'",
                 {std::to_string(electionId)});
    } else {
        db_.exec("UPDATE elections SET status=? WHERE id=? AND status=?",
                 {newStatus, std::to_string(electionId), cur});
    }
    auto changed = db_.query("SELECT changes() AS n");
    if (changed.empty() || std::stoll(changed[0].at("n")) != 1) return;
    addAudit(actor, newStatus == "closed" ? "ELECTION_CLOSED" : "ELECTION_ARCHIVED",
             electionId, "");
    transitioned = true;
    });
    return transitioned;
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

Store::AddCandidateResult Store::addCandidate(Candidate& c) {
    AddCandidateResult result = AddCandidateResult::ElectionNotFound;
    db_.tx([&]{
        auto eOpt = getElection(c.electionId);
        if (!eOpt) return;
        if (eOpt->status != "draft") { result = AddCandidateResult::NotEditable; return; }
        db_.exec(
            "INSERT INTO candidates(election_id,name,party,description,position) VALUES(?,?,?,?,?)",
            {std::to_string(c.electionId), c.name, c.party, c.description,
             std::to_string(c.position)});
        c.id = db_.lastInsertId();
        result = AddCandidateResult::Ok;
    });
    return result;
}

std::vector<Candidate> Store::listCandidates(long long electionId) {
    std::vector<Candidate> out;
    for (const auto& r : db_.query(
             "SELECT * FROM candidates WHERE election_id=? ORDER BY position, id",
             {std::to_string(electionId)})) {
        Candidate c;
        c.id = std::stoll(r.at("id"));
        c.electionId = std::stoll(r.at("election_id"));
        c.name = r.at("name");
        c.party = r.at("party");
        c.description = r.at("description");
        c.position = std::stoll(r.at("position"));
        out.push_back(c);
    }
    return out;
}

bool Store::updateCandidateDraft(long long electionId, Candidate& changes) {
    bool updated = false;
    db_.tx([&]{
        auto eOpt = getElection(electionId);
        if (!eOpt || eOpt->status != "draft") return;
        auto existing = db_.query("SELECT 1 AS present FROM candidates WHERE id=? AND election_id=?",
                                  {std::to_string(changes.id), std::to_string(electionId)});
        if (existing.empty()) return;
        db_.exec("UPDATE candidates SET name=?,party=?,description=?,position=? WHERE id=? AND election_id=?",
                 {changes.name, changes.party, changes.description, std::to_string(changes.position),
                  std::to_string(changes.id), std::to_string(electionId)});
        updated = true;
    });
    return updated;
}

bool Store::removeCandidate(long long candidateId, long long electionId) {
    bool removed = false;
    db_.tx([&]{
        auto eOpt = getElection(electionId);
        if (!eOpt || eOpt->status != "draft") return;
        db_.exec("DELETE FROM candidates WHERE id=? AND election_id=?",
                 {std::to_string(candidateId), std::to_string(electionId)});
        auto changed = db_.query("SELECT changes() AS n");
        removed = !changed.empty() && std::stoll(changed[0].at("n")) == 1;
    });
    return removed;
}

// ---------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------

bool Store::grantEligibility(long long electionId, long long userId) {
    bool accepted = false;
    db_.tx([&]{
        auto election = getElection(electionId);
        if (!election || election->status != "draft" || !findUserById(userId)) return;
        db_.exec("INSERT OR IGNORE INTO eligibility(election_id,user_id) VALUES(?,?)",
                 {std::to_string(electionId), std::to_string(userId)});
        accepted = true;
    });
    return accepted;
}

bool Store::revokeEligibility(long long electionId, long long userId) {
    bool accepted = false;
    db_.tx([&]{
        auto election = getElection(electionId);
        if (!election || election->status != "draft") return;
        db_.exec("DELETE FROM eligibility WHERE election_id=? AND user_id=?",
                 {std::to_string(electionId), std::to_string(userId)});
        accepted = true;
    });
    return accepted;
}

std::vector<User> Store::listEligibleUsers(long long electionId) {
    std::vector<User> out;
    for (const auto& r : db_.query(
             "SELECT u.* FROM eligibility el JOIN users u ON u.id = el.user_id "
             "WHERE el.election_id=? ORDER BY u.id",
             {std::to_string(electionId)})) {
        out.push_back(userFromRow(r));
    }
    return out;
}

bool Store::isEligible(long long electionId, long long userId) {
    auto rows = db_.query(
        "SELECT 1 AS one FROM eligibility WHERE election_id=? AND user_id=?",
        {std::to_string(electionId), std::to_string(userId)});
    return !rows.empty();
}

bool Store::hasParticipation(long long electionId, long long userId) {
    auto rows = db_.query(
        "SELECT 1 AS one FROM participation WHERE election_id=? AND user_id=?",
        {std::to_string(electionId), std::to_string(userId)});
    return !rows.empty();
}

// ---------------------------------------------------------------------------
// Voting — the transactional core
// ---------------------------------------------------------------------------

Store::CastResult Store::castBallot(long long electionId, long long userId, long long candidateId,
                                   const std::string& actor) {
    CastResult res;
    res.status = CastResult::Status::ElectionNotFound;

    std::lock_guard<std::recursive_mutex> lk(db_.mutex());
    db_.tx([&]{
        auto eOpt = getElection(electionId);
        if (!eOpt) return;
        const Election& e = *eOpt;

        if (e.status != "open") { res.status = CastResult::Status::ElectionNotOpen; return; }

        std::string now = nowIso();
        if (!e.startAt.empty() && now < e.startAt) { res.status = CastResult::Status::OutsideVotingWindow; return; }
        if (!e.endAt.empty() && now > e.endAt)     { res.status = CastResult::Status::OutsideVotingWindow; return; }

        auto voter = findUserById(userId);
        if (!voter || voter->disabled || voter->role != "voter" || voter->orgId != e.orgId) {
            res.status = CastResult::Status::NotEligible;
            return;
        }
        if (!isEligible(electionId, userId)) { res.status = CastResult::Status::NotEligible; return; }

        auto cand = db_.query("SELECT id FROM candidates WHERE id=? AND election_id=?",
                              {std::to_string(candidateId), std::to_string(electionId)});
        if (cand.empty()) { res.status = CastResult::Status::InvalidCandidate; return; }

        // Duplicate-vote prevention: the participation primary key
        // (election_id, user_id) makes a second insert impossible inside
        // this transaction.
        auto already = db_.query(
            "SELECT 1 AS one FROM participation WHERE election_id=? AND user_id=?",
            {std::to_string(electionId), std::to_string(userId)});
        if (!already.empty()) { res.status = CastResult::Status::AlreadyVoted; return; }

        // Write the two separated records. No cross-reference exists
        // between them.
        std::string nonce = crypto::randomHex(16);
        db_.exec("INSERT INTO participation(election_id,user_id,voted_at) VALUES(?,?,?)",
                 {std::to_string(electionId), std::to_string(userId), now});
        db_.exec("INSERT INTO ballots(election_id,candidate_id,cast_at,receipt_nonce) VALUES(?,?,?,?)",
                 {std::to_string(electionId), std::to_string(candidateId), now, nonce});

        long long ballotId = db_.lastInsertId();
        // Non-revealing receipt: binds ballot row, choice and nonce, but
        // carries no user identity and is not published on any endpoint.
        res.receipt = crypto::sha256Hex(
            "ov-receipt|" + std::to_string(ballotId) + "|" +
            std::to_string(candidateId) + "|" + nonce).substr(0, 24);
        addAudit(actor, "VOTE_CAST", electionId, "");
        res.status = CastResult::Status::Ok;
    });
    return res;
}

// ---------------------------------------------------------------------------
// Tally and results
// ---------------------------------------------------------------------------

std::optional<Tally> Store::tallyElection(long long electionId) {
    auto eOpt = getElection(electionId);
    if (!eOpt) return std::nullopt;

    Tally computed;
    computed.electionId = electionId;
    std::lock_guard<std::recursive_mutex> lk(db_.mutex());
    db_.tx([&]{
        long long totalBallots = 0, totalParts = 0;
        auto b = db_.query("SELECT COUNT(*) AS n FROM ballots WHERE election_id=?",
                           {std::to_string(electionId)});
        auto p = db_.query("SELECT COUNT(*) AS n FROM participation WHERE election_id=?",
                           {std::to_string(electionId)});
        auto valid = db_.query(
            "SELECT COUNT(*) AS n FROM ballots b JOIN candidates c "
            "ON c.id=b.candidate_id AND c.election_id=b.election_id WHERE b.election_id=?",
            {std::to_string(electionId)});
        if (!b.empty()) totalBallots = std::stoll(b[0].at("n"));
        if (!p.empty()) totalParts = std::stoll(p[0].at("n"));
        long long validBallots = valid.empty() ? 0 : std::stoll(valid[0].at("n"));

        bool integrityOk = (totalBallots == totalParts && totalBallots == validBallots);

        // Calculate every candidate total within the same snapshot as the
        // consistency counts, then verify their sum before persisting a run.
        std::vector<std::pair<long long, long long>> candidateVotes;
        long long calculatedBallots = 0;
        for (const auto& c : listCandidates(electionId)) {
            auto cnt = db_.query("SELECT COUNT(*) AS n FROM ballots WHERE election_id=? AND candidate_id=?",
                                 {std::to_string(electionId), std::to_string(c.id)});
            long long votes = cnt.empty() ? 0 : std::stoll(cnt[0].at("n"));
            candidateVotes.emplace_back(c.id, votes);
            calculatedBallots += votes;
        }
        integrityOk = integrityOk && calculatedBallots == totalBallots;

        computed.totalBallots = totalBallots;
        computed.totalParticipations = totalParts;
        computed.createdAt = nowIso();
        for (const auto& result : candidateVotes) {
            auto candidates = listCandidates(electionId);
            auto found = std::find_if(candidates.begin(), candidates.end(), [&](const Candidate& c) {
                return c.id == result.first;
            });
            if (found != candidates.end()) {
                computed.candidates.push_back({found->id, found->name, found->party, result.second});
            }
        }

        // An integrity failure is returned to the caller for the publication
        // gate, but never becomes a persisted tally or partial result set.
        if (!integrityOk) {
            computed.integrityOk = false;
            return;
        }

        db_.exec("INSERT INTO tally_runs(election_id,total_ballots,total_participations,"
                 "integrity_ok,created_at) VALUES(?,?,?,?,?)",
                 {std::to_string(electionId), std::to_string(totalBallots),
                  std::to_string(totalParts), integrityOk ? "1" : "0", nowIso()});
        long long tallyId = db_.lastInsertId();
        computed.id = tallyId;

        for (const auto& result : candidateVotes) {
            db_.exec("INSERT INTO tally_results(tally_id,candidate_id,votes) VALUES(?,?,?)",
                     {std::to_string(tallyId), std::to_string(result.first), std::to_string(result.second)});
        }

        // Verify what SQLite actually stored, so triggers or storage-side
        // inconsistencies cannot turn a calculated tally into published data.
        auto stored = db_.query(
            "SELECT COUNT(*) AS rows, COALESCE(SUM(votes),0) AS total FROM tally_results WHERE tally_id=?",
            {std::to_string(tallyId)});
        bool storedOk = !stored.empty() &&
            std::stoll(stored[0].at("rows")) == static_cast<long long>(candidateVotes.size()) &&
            std::stoll(stored[0].at("total")) == totalBallots;
        if (storedOk) {
            for (const auto& result : candidateVotes) {
                auto row = db_.query("SELECT votes FROM tally_results WHERE tally_id=? AND candidate_id=?",
                    {std::to_string(tallyId), std::to_string(result.first)});
                if (row.empty() || std::stoll(row[0].at("votes")) != result.second) {
                    storedOk = false;
                    break;
                }
            }
        }
        if (!storedOk) {
            db_.exec("DELETE FROM tally_runs WHERE id=?", {std::to_string(tallyId)});
            computed.id = 0;
            computed.integrityOk = false;
            return;
        }
        computed.integrityOk = true;
    });

    return computed;
}

std::optional<Tally> Store::latestTally(long long electionId) {
    auto runs = db_.query(
        "SELECT * FROM tally_runs WHERE election_id=? ORDER BY id DESC LIMIT 1",
        {std::to_string(electionId)});
    if (runs.empty()) return std::nullopt;
    Tally t;
    t.id = std::stoll(runs[0].at("id"));
    t.electionId = std::stoll(runs[0].at("election_id"));
    t.totalBallots = std::stoll(runs[0].at("total_ballots"));
    t.totalParticipations = std::stoll(runs[0].at("total_participations"));
    t.integrityOk = runs[0].at("integrity_ok") == "1";
    t.createdAt = runs[0].at("created_at");

    for (const auto& c : listCandidates(electionId)) {
        TallyResult tr;
        tr.candidateId = c.id;
        tr.name = c.name;
        tr.party = c.party;
        tr.votes = 0;
        auto cnt = db_.query("SELECT votes FROM tally_results WHERE tally_id=? AND candidate_id=?",
                             {std::to_string(t.id), std::to_string(c.id)});
        if (!cnt.empty()) tr.votes = std::stoll(cnt[0].at("votes"));
        t.candidates.push_back(tr);
    }
    return t;
}

long long Store::ballotCount(long long electionId) {
    auto b = db_.query("SELECT COUNT(*) AS n FROM ballots WHERE election_id=?",
                       {std::to_string(electionId)});
    return b.empty() ? 0 : std::stoll(b[0].at("n"));
}

long long Store::participationCount(long long electionId) {
    auto p = db_.query("SELECT COUNT(*) AS n FROM participation WHERE election_id=?",
                       {std::to_string(electionId)});
    return p.empty() ? 0 : std::stoll(p[0].at("n"));
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

void Store::addAudit(const std::string& actor, const std::string& action,
                     long long electionId, const std::string& detail) {
    db_.exec("INSERT INTO audit_events(ts,actor,action,election_id,detail) VALUES(?,?,?,?,?)",
             {nowIso(), actor.empty() ? "system" : actor, sanitizeDetail(action),
              electionId == 0 ? DbValue::null() : DbValue(electionId), sanitizeDetail(detail)});
}

std::vector<AuditEvent> Store::listAudit(long long electionId, size_t limit) {
    std::vector<AuditEvent> out;
    std::string sql = "SELECT * FROM audit_events";
    std::vector<DbValue> binds;
    if (electionId != 0) {
        sql += " WHERE election_id=?";
        binds.push_back(std::to_string(electionId));
    }
    sql += " ORDER BY id DESC LIMIT " + std::to_string(limit);
    for (const auto& r : db_.query(sql, binds)) {
        AuditEvent e;
        e.id = std::stoll(r.at("id"));
        e.ts = r.at("ts");
        e.actor = r.at("actor");
        e.action = r.at("action");
        e.electionId = r.at("election_id").empty() ? 0 : std::stoll(r.at("election_id"));
        e.detail = r.at("detail");
        out.push_back(e);
    }
    return out;
}

std::vector<AuditEvent> Store::listAuditForOrganization(long long orgId,
                                                        long long electionId,
                                                        size_t limit) {
    std::vector<AuditEvent> out;
    if (orgId <= 0) return out;
    std::string sql =
        "SELECT a.* FROM audit_events a WHERE ("
        "a.election_id IN (SELECT id FROM elections WHERE org_id=?) "
        "OR (a.action='ELECTION_PURGED' AND a.detail LIKE ?))";
    std::vector<DbValue> binds{std::to_string(orgId), "org=" + std::to_string(orgId) + ";%"};
    if (electionId != 0) {
        sql += " AND a.election_id=?";
        binds.emplace_back(std::to_string(electionId));
    }
    sql += " ORDER BY a.id DESC LIMIT " + std::to_string(limit);
    for (const auto& r : db_.query(sql, binds)) {
        AuditEvent e;
        e.id = std::stoll(r.at("id"));
        e.ts = r.at("ts");
        e.actor = r.at("actor");
        e.action = r.at("action");
        e.electionId = std::stoll(r.at("election_id"));
        e.detail = r.at("detail");
        out.push_back(e);
    }
    return out;
}

// ---------------------------------------------------------------------------
// Legacy CSV import (never deletes; CSV files are left untouched)
// ---------------------------------------------------------------------------

static std::vector<std::string> splitCsv(const std::string& line) {
    std::vector<std::string> fields;
    std::string cur;
    bool inQuotes = false;
    for (size_t i = 0; i < line.size(); ++i) {
        char c = line[i];
        if (inQuotes) {
            if (c == '"') {
                if (i + 1 < line.size() && line[i+1] == '"') { cur.push_back('"'); ++i; }
                else inQuotes = false;
            } else cur.push_back(c);
        } else {
            if (c == '"') inQuotes = true;
            else if (c == ',') { fields.push_back(cur); cur.clear(); }
            else cur.push_back(c);
        }
    }
    fields.push_back(cur);
    return fields;
}

static std::string unescapeCsv(const std::string& s) {
    if (s.size() >= 2 && s.front() == '"' && s.back() == '"') return s.substr(1, s.size() - 2);
    return s;
}

// std::getline removes the line feed but leaves the carriage return from
// CRLF files. Strip it (and any stray trailing CR) before parsing fields so
// the final field does not silently become unusable.
static void chompLine(std::string& line) {
    while (!line.empty() && line.back() == '\r') line.pop_back();
}

long long Store::importOrg(const std::string& name, const std::string& slug,
                           bool allowSelfRegistration) {
    db_.exec("INSERT INTO organizations(name,slug,allow_self_registration,created_at) VALUES(?,?,?,?)",
             {name, slug, allowSelfRegistration ? "1" : "0", nowIso()});
    return db_.lastInsertId();
}

void Store::importLegacyCsvIfPresent(const std::string& dataDir) {
    // Import runs once, only into a fresh database, and only if the legacy
    // files exist. Nothing is ever deleted; the CSV files stay in place.
    // Files that exist but contain no data rows (header only / empty) are
    // skipped: they produce no users, no organization, no election and no
    // migration marker, so a later populated CSV set is still picked up.
    auto markers = db_.query("SELECT 1 AS one FROM migration_markers WHERE name='legacy_csv'");
    auto userCount = db_.query("SELECT COUNT(*) AS n FROM users");
    bool dbHasUsers = !userCount.empty() && std::stoll(userCount[0].at("n")) > 0;
    if (!markers.empty() || dbHasUsers) return;

    std::ifstream votersFile(dataDir + "/voters.csv");
    std::ifstream adminsFile(dataDir + "/admins.csv");
    std::ifstream candFile(dataDir + "/candidates.csv");
    std::ifstream votesFile(dataDir + "/votes.csv");
    if (!votersFile && !adminsFile && !candFile) return; // nothing to import

    // --- Parse everything into memory first so empty files import nothing ---
    struct LegacyCandidate { std::string legacyId; std::string name; std::string party;
                             std::string symbol; std::string position; };
    std::vector<LegacyCandidate> legacyCandidates;
    if (candFile) {
        std::string line;
        std::getline(candFile, line); // header
        while (std::getline(candFile, line)) {
            chompLine(line);
            if (line.empty()) continue;
            auto f = splitCsv(line);
            if (f.size() < 6) continue;
            legacyCandidates.push_back({
                unescapeCsv(f[0]), unescapeCsv(f[1]), unescapeCsv(f[2]),
                unescapeCsv(f[3]), unescapeCsv(f[4])
            });
        }
    }

    struct LegacyAdmin { std::string username; std::string hash; };
    std::vector<LegacyAdmin> legacyAdmins;
    if (adminsFile) {
        std::string line;
        std::getline(adminsFile, line); // header
        while (std::getline(adminsFile, line)) {
            chompLine(line);
            if (line.empty()) continue;
            auto f = splitCsv(line);
            if (f.size() < 2) continue;
            legacyAdmins.push_back({ unescapeCsv(f[0]), unescapeCsv(f[1]) });
        }
    }

    struct LegacyVoter { std::string username; std::string displayName; std::string hash;
                         std::string nationalId; bool hasVoted; };
    std::vector<LegacyVoter> legacyVoters;
    if (votersFile) {
        std::string line;
        std::getline(votersFile, line); // header
        while (std::getline(votersFile, line)) {
            chompLine(line);
            if (line.empty()) continue;
            auto f = splitCsv(line);
            if (f.size() < 5) continue;
            legacyVoters.push_back({
                unescapeCsv(f[0]), unescapeCsv(f[1]), unescapeCsv(f[2]),
                unescapeCsv(f[3]),
                unescapeCsv(f[4]) == "1" || unescapeCsv(f[4]) == "true"
            });
        }
    }

    long long importable = (long long)legacyCandidates.size() +
                           (long long)legacyAdmins.size() +
                           (long long)legacyVoters.size();
    if (importable == 0) return; // only headers/empty rows: nothing to migrate

    // One transaction: a partial failure rolls the whole import back so a
    // later startup can retry instead of leaving an unusable half-import.
    db_.tx([&] {
        addAudit("system", "LEGACY_IMPORT_BEGIN", 0,
                 "importing historical CSV data; historical records are identity-linked and not anonymous");

        // The imported organization is archival and must not expose public
        // self-registration into identity-linked legacy data.
        long long orgId = importOrg("Imported (legacy CSV data)", "legacy-import", false);

        // Admins -> platform_admin with legacy-format password hashes.
        // (Verification of the old SHA-256 scheme happens on first login, after
        // which the hash is upgraded to Argon2id.)
        for (const auto& la : legacyAdmins) {
            User u;
            u.username = la.username;
            u.displayName = la.username;
            u.role = "platform_admin";
            // Old format "<salt>$<hash>" -> tagged "sha256$<salt>$<hash>".
            u.passwordHash = "sha256$" + la.hash;
            if (createUser(u) != CreateUserResult::Ok) {
                addAudit("system", "LEGACY_IMPORT_SKIP_ADMIN", 0, "username " + u.username);
            }
        }

        // Voters -> voter role in the import organization.
        std::map<std::string, long long> voterIds;      // legacy "V001" -> new user id
        std::map<std::string, bool> voterHasVoted;
        for (const auto& lv : legacyVoters) {
            User u;
            u.username = lv.username;                    // legacy voter ID as username
            u.displayName = lv.displayName;
            u.role = "voter";
            u.orgId = orgId;
            u.passwordHash = "sha256$" + lv.hash;
            u.nationalId = lv.nationalId;
            voterHasVoted[u.username] = lv.hasVoted;
            if (createUser(u) == CreateUserResult::Ok) {
                voterIds[u.username] = u.id;
            } else {
                addAudit("system", "LEGACY_IMPORT_SKIP_VOTER", 0, "username " + u.username);
            }
        }

        // Candidates + votes -> one closed "imported" election, so the historical
        // records are preserved and consistent, and can never be mixed with new
        // ballots. Candidate vote counts from the CSV are NOT trusted; the actual
        // votes.csv rows are imported as ballots instead (discrepancies audited).
        // No election is created when the CSV had no candidate rows.
        if (!legacyCandidates.empty()) {
            Election e;
            e.orgId = orgId;
            e.name = "Imported legacy election";
            e.description =
                "Historical election data migrated from the legacy CSV system. "
                "These records are identity-linked (voter and choice were stored "
                "together by the old system) and are NOT anonymous.";
            e.createdBy = 0;
            if (createElection(e) == CreateElectionResult::Ok) {
                long long legacyElectionId = e.id;
                std::map<std::string, long long> candIds; // legacy candidate id -> new id
                long long pos = 0;
                for (const auto& lc : legacyCandidates) {
                    Candidate c;
                    c.electionId = legacyElectionId;
                    c.name = lc.name;
                    c.party = lc.party;
                    c.description = "legacy symbol: " + lc.symbol + ", position: " + lc.position;
                    c.position = ++pos;
                    if (addCandidate(c) == AddCandidateResult::Ok) {
                        candIds[lc.legacyId] = c.id;
                    }
                }
                addAudit("system", "LEGACY_IMPORT_ELECTION", legacyElectionId, "imported candidates in CSV order");

                long long votesImported = 0, votesSkipped = 0;
                std::set<std::string> importedVoters;
                if (votesFile) {
                    std::string vline;
                    std::getline(votesFile, vline); // header
                    while (std::getline(votesFile, vline)) {
                        chompLine(vline);
                        if (vline.empty()) continue;
                        auto f = splitCsv(vline);
                        if (f.size() < 4) continue;
                        std::string legacyVoter = unescapeCsv(f[0]);
                        std::string legacyCand = unescapeCsv(f[1]);
                        auto vi = voterIds.find(legacyVoter);
                        auto ci = candIds.find(legacyCand);
                        if (vi == voterIds.end() || ci == candIds.end()) { votesSkipped++; continue; }
                        // votes.csv is a historical log, not a ballot-box
                        // constraint: a duplicate row must not create a second
                        // ballot for the same voter and break tally integrity.
                        if (!importedVoters.insert(legacyVoter).second) { votesSkipped++; continue; }
                        // Historical record: identity and choice are imported
                        // together because they were linked in the source data.
                        // Marked as legacy participation; NOT anonymous.
                        db_.exec("INSERT OR IGNORE INTO participation(election_id,user_id,voted_at) VALUES(?,?,?)",
                                 {std::to_string(legacyElectionId), std::to_string(vi->second),
                                  unescapeCsv(f[2])});
                        db_.exec("INSERT INTO ballots(election_id,candidate_id,cast_at,receipt_nonce) VALUES(?,?,?,?)",
                                 {std::to_string(legacyElectionId), std::to_string(ci->second),
                                  unescapeCsv(f[2]), "legacy"});
                        votesImported++;
                    }
                }
                if (votesImported != (long long)voterIds.size() &&
                    std::any_of(voterHasVoted.begin(), voterHasVoted.end(),
                                [](auto& kv){ return kv.second; })) {
                    addAudit("system", "LEGACY_IMPORT_MISMATCH", legacyElectionId,
                             "votes.csv rows do not cover every voter marked as voted");
                }
                db_.exec("UPDATE elections SET status='closed', results_public=0 WHERE id=?",
                         {std::to_string(legacyElectionId)});
                addAudit("system", "LEGACY_IMPORT_DONE", legacyElectionId,
                         "votes imported: " + std::to_string(votesImported) +
                         ", skipped: " + std::to_string(votesSkipped) +
                         " (duplicate or unmatched rows)");
            }
        }

        // Only mark the migration as complete when something was actually
        // imported; otherwise a later populated CSV set is still picked up.
        db_.exec("INSERT INTO migration_markers(name,applied_at) VALUES('legacy_csv',?)", {nowIso()});
        addAudit("system", "LEGACY_IMPORT_COMPLETE", 0, "");
    });
}
