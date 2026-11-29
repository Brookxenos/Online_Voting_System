/* ==========================================================================
   ElectraVote — Frontend Application
   Vanilla JS, no dependencies. Talks to the C++ backend's JSON API.
   Authentication is a HttpOnly session cookie set by the server; the
   frontend never stores passwords and never decides permissions itself —
   it only renders what the server allows.
   ========================================================================== */

(function () {
'use strict';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const state = {
  user: null,          // {id, username, displayName, role, orgId} from /api/me
  view: 'home',
  params: {},          // route params
  elections: [],
  orgs: [],
  users: [],
  audit: [],
  resultsCache: {},
  selectedCandidate: null,   // candidate pending confirmation
  election: null,            // currently loaded election detail
  hasLiveElection: false,    // whether at least one election is active/open
  liveCount: 0,
  liveElection: null,
};

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

async function api(path, opts) {
  opts = opts || {};
  const init = {
    method: opts.method || 'GET',
    headers: {},
    credentials: 'same-origin',
  };
  if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body);
    init.headers['Content-Type'] = 'application/json';
  }
  const res = await fetch('/api/' + path, init);
  let data = null;
  try { data = await res.json(); } catch (e) { /* non-JSON (e.g. CSV) */ }
  if (!res.ok) {
    if (res.status === 401 && state.user && !path.startsWith('auth/login') && !path.startsWith('auth/register')) {
      state.user = null;
      toast('Your session has ended. Please log in again.', 'error');
      go('#/login');
    }
    const msg = (data && data.error) || ('HTTP ' + res.status);
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function escapeHtml(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function arrowIcon() {
  return '<svg class="direction-arrow" aria-hidden="true" viewBox="0 0 20 20"><path d="M4 10h11M10 5l5 5-5 5"/></svg>';
}

const iconPaths = {
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="m3 3 18 18M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.1 3.9M6.2 6.3C3.5 8.1 2 12 2 12s3.6 7 10 7a10 10 0 0 0 3-.5"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6"/>',
  pencil: '<path d="m16 4 4 4M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16l-1 4Z"/>',
  save: '<path d="M5 3h12l4 4v14H3V3h2Zm2 0v6h10V3M7 21v-8h10v8"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  key: '<circle cx="8" cy="15" r="5"/><path d="m11.5 11.5 8-8 2 2-2 2 2 2-3 3-2-2-2 2"/>',
  userOff: '<circle cx="10" cy="8" r="4"/><path d="M3 21v-2a7 7 0 0 1 12-4.9M19 8v6m-3-3h6"/>',
  userOn: '<circle cx="10" cy="8" r="4"/><path d="M3 21v-2a7 7 0 0 1 11-5.7m1.5 4.2 2 2 4-4"/>',
  close: '<path d="m18 6-12 12M6 6l12 12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4m4-5 5 5 5-5m-5 5V3"/>',
  arrowLeft: '<path d="m12 19-7-7 7-7M5 12h14"/>'
};
function icon(name, className = '') {
  return `<svg class="ui-icon ${className}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${iconPaths[name] || ''}</svg>`;
}

function toast(message, type) {
  const region = document.getElementById('toast-region');
  if (!region || !message) return;
  const existing = region.querySelector('.inline-feedback');
  if (existing && existing.textContent === String(message)) return;
  region.replaceChildren();
  const el = document.createElement('div');
  el.className = 'inline-feedback inline-feedback-' + (type || 'info');
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.textContent = message;
  region.appendChild(el);
  setTimeout(() => { if (el.isConnected) el.remove(); }, 4200);
}

let activeConfirmDialog = null;
function confirmInApp({ title = 'Confirm action', description = '', confirmLabel = 'Confirm',
                        cancelLabel = 'Cancel', danger = false } = {}) {
  if (activeConfirmDialog) return activeConfirmDialog.promise;
  let dialog = document.getElementById('app-confirm-dialog');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'app-confirm-dialog';
    dialog.className = 'app-confirm-dialog';
    dialog.setAttribute('aria-labelledby', 'app-confirm-title');
    dialog.innerHTML = '<form method="dialog" class="app-confirm-card"><h2 id="app-confirm-title"></h2><p id="app-confirm-description"></p><div class="app-confirm-actions"><button type="submit" value="cancel" class="btn btn-secondary" data-confirm-cancel></button><button type="submit" value="confirm" class="btn" data-confirm-accept></button></div></form>';
    document.body.appendChild(dialog);
  }
  dialog.querySelector('#app-confirm-title').textContent = title;
  dialog.querySelector('#app-confirm-description').textContent = description;
  const cancel = dialog.querySelector('[data-confirm-cancel]');
  const accept = dialog.querySelector('[data-confirm-accept]');
  cancel.textContent = cancelLabel;
  accept.textContent = confirmLabel;
  accept.className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary');
  let resolvePromise;
  const promise = new Promise(resolve => { resolvePromise = resolve; });
  activeConfirmDialog = { promise };
  const finish = value => {
    if (!activeConfirmDialog) return;
    dialog.removeEventListener('close', onClose);
    activeConfirmDialog = null;
    resolvePromise(value);
  };
  const onClose = () => finish(dialog.returnValue === 'confirm');
  dialog.addEventListener('close', onClose, { once: true });
  dialog.returnValue = '';
  dialog.showModal();
  cancel.focus();
  return promise;
}

function fmtStatus(status) {
  const map = { draft: 'Draft', open: 'Open', closed: 'Closed',
                published: 'Published', archived: 'Archived' };
  return map[status] || status;
}

function roleLabel(role) {
  const map = { platform_admin: 'Platform admin', org_admin: 'Org admin',
                observer: 'Observer', voter: 'Voter' };
  return map[role] || role;
}

function dashboardPath(user) {
  if (user && (user.role === 'platform_admin' || user.role === 'org_admin')) return '#/admin';
  if (user && user.role === 'observer') return '#/observer';
  return '#/dashboard';
}

function bindPasswordToggles(form) {
  const keepFrozenAuthDesign = !!form.closest('.login-form,.registration-form');
  form.querySelectorAll('[data-password-toggle]').forEach(button => {
    const render = revealed => {
      if (keepFrozenAuthDesign) button.textContent = revealed ? 'Hide' : 'Show';
      else {
        button.innerHTML = icon(revealed ? 'eyeOff' : 'eye');
        button.setAttribute('aria-label', revealed ? 'Hide password' : 'Show password');
        button.title = revealed ? 'Hide password' : 'Show password';
      }
      button.setAttribute('aria-pressed', String(revealed));
    };
    if (!keepFrozenAuthDesign) render(false);
    button.addEventListener('click', () => {
      const input = document.getElementById(button.getAttribute('aria-controls'));
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      render(reveal);
    });
  });
}

// ---------------------------------------------------------------------------
// Router (hash-based)
// ---------------------------------------------------------------------------

const routes = [
  { name: 'home',       pattern: /^#?\/?$/ },
  { name: 'howItWorks', pattern: /^#\/how-it-works$/ },
  { name: 'about',      pattern: /^#\/about$/ },
  { name: 'login',      pattern: /^#\/login$/ },
  { name: 'register',   pattern: /^#\/register$/ },
  { name: 'dashboard',  pattern: /^#\/dashboard$/ },
  { name: 'elections',  pattern: /^#\/elections$/ },
  { name: 'resultsIndex', pattern: /^#\/results$/ },
  { name: 'candidate',  pattern: /^#\/candidate\/(\d+)\/(\d+)$/, params: ['electionId', 'candidateId'] },
  { name: 'election',   pattern: /^#\/election\/(\d+)$/, params: ['id'] },
  { name: 'results',    pattern: /^#\/results\/(\d+)$/, params: ['id'] },
  { name: 'admin',      pattern: /^#\/admin$/ },
  { name: 'adminElection', pattern: /^#\/admin\/election\/(\d+)$/, params: ['id'] },
  { name: 'observer',   pattern: /^#\/observer$/ },
  { name: 'settings',   pattern: /^#\/settings$/ },
  { name: 'changePassword', pattern: /^#\/change-password$/ },
];

function navigate() {
  const hash = location.hash || '#/';
  if (state.user && state.user.mustChangePassword && hash !== '#/change-password' && hash !== '#/settings' && !hash.startsWith('#/login')) {
    go('#/change-password');
    return;
  }
  for (const r of routes) {
    const m = hash.match(r.pattern);
    if (m) {
      state.view = r.name;
      state.params = {};
      if (r.params) r.params.forEach((p, i) => { state.params[p] = m[i + 1]; });
      state.selectedCandidate = null;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
  }
  state.view = 'notfound';
  render();
}

window.addEventListener('hashchange', navigate);

function go(path) { location.hash = path; }

// ---------------------------------------------------------------------------
// Shell rendering
// ---------------------------------------------------------------------------

const app = document.getElementById('app');

function navHtml() {
  const u = state.user;
  const preserveFrozenNavArrow = ['home','about','login','register','results','resultsIndex'].includes(state.view);
  const links = [['#/', 'Home'], ['#/elections', 'Elections'], ['#/how-it-works', 'How it works'], ['#/results', 'Results'], ['#/about', 'About']];
  if (u && u.role === 'voter') links.splice(1, 0, ['#/dashboard', 'Dashboard']);
  if (u && (u.role === 'org_admin' || u.role === 'platform_admin')) links.splice(1, 0, ['#/admin', 'Administration']);
  if (u && u.role === 'observer') links.splice(1, 0, ['#/observer', 'Observer view']);
  let html = `<nav class="topnav${preserveFrozenNavArrow ? '' : ' topnav-refined'}" aria-label="Main navigation">`;
  html += '<a class="brand" href="#/" aria-label="ElectraVote home"><img class="brand-logo-image" src="/assets/electravote-logo-light.png" alt="ElectraVote"></a>';
  html += '<div class="nav-links">';
  for (const [href, label] of links) {
    const route = href === '#/' ? 'home' : href.slice(2).split('/')[0];
    const active = state.view === route ||
      (route === 'how-it-works' && state.view === 'howItWorks') ||
      (route === 'admin' && (state.view === 'adminElection' || state.view === 'admin')) ||
      (route === 'elections' && (state.view === 'election' || state.view === 'candidate' || state.view === 'elections')) ||
      (route === 'results' && (state.view === 'results' || state.view === 'resultsIndex'));
    html += `<a href="${href}"${active ? ' aria-current="page"' : ''}><span>${label}</span></a>`;
  }
  html += '</div>';
  html += '<div class="nav-user">';
  if (u) {
    html += `<a class="btn nav-profile-action" href="#/settings" aria-label="Profile: ${escapeHtml(u.displayName)}"${state.view === 'settings' ? ' aria-current="page"' : ''}><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="6.2" r="3.1"/><path d="M3.8 17a6.2 6.2 0 0 1 12.4 0"/></svg><span>Profile</span></a>`;
    html += '<button class="btn btn-link nav-profile-action" id="btn-logout"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 3H4.5A1.5 1.5 0 0 0 3 4.5v11A1.5 1.5 0 0 0 4.5 17H8M11 6l4 4-4 4M7 10h8"/></svg><span>Log out</span></button>';
  } else {
    html += '<a class="btn btn-link nav-signin" href="#/login">Log in</a>';
    html += `<a class="btn btn-primary nav-start" href="#/register">Get started${preserveFrozenNavArrow ? ' ' + arrowIcon() : ''}</a>`;
  }
  html += '</div></nav>';
  return html;
}

function awarenessBannerHtml() {
  if (!state.user || !state.user.mustChangePassword) return '';
  return `<aside class="password-reset-alert-banner" role="alert" aria-live="polite">
    <div class="password-reset-alert-content">
      <span class="password-reset-alert-icon" aria-hidden="true">⚠️</span>
      <div>
        <strong>Password change required:</strong> You signed in using a temporary reset password. For your security, you must update your password now.
      </div>
    </div>
    <button class="btn btn-secondary password-reset-alert-btn" id="btn-banner-change-password" type="button">Change password</button>
  </aside>`;
}

function render() {
  app.innerHTML = navHtml() + awarenessBannerHtml() + '<div id="view"></div>';
  const logout = document.getElementById('btn-logout');
  if (logout) {
    logout.addEventListener('click', async () => {
      if (logout.disabled) return;
      logout.disabled = true;
      logout.setAttribute('aria-busy','true');
      try {
        await api('auth/logout', { method: 'POST' });
        state.user = null;
        toast('You have been logged out.');
        go('#/');
        render();
      } catch (err) {
        toast('Could not log out. Please try again.', 'error');
        logout.disabled = false;
        logout.removeAttribute('aria-busy');
      }
    });
  }
  const view = document.getElementById('view');
  const renderers = {
    home: renderHome,
    howItWorks: renderHowItWorks,
    about: renderAbout,
    login: renderLogin,
    register: renderRegister,
    dashboard: renderDashboard,
    elections: renderElections,
    resultsIndex: renderResultsIndex,
    candidate: renderCandidateProfile,
    election: renderElectionDetail,
    results: renderResults,
    admin: renderAdmin,
    adminElection: renderAdminElection,
    observer: renderObserver,
    settings: renderSettings,
    changePassword: renderChangePassword,
    notfound: renderNotFound,
  };
  (renderers[state.view] || renderNotFound)(view);
}

function renderNotFound(view) {
  view.innerHTML = `
    <section class="card">
      <h2>Page not found</h2>
      <p class="muted">The page you requested does not exist.</p>
      <a class="btn btn-primary" href="#/">Back to home</a>
    </section>`;
}

function renderAbout(view) {
  view.innerHTML = `
    <section class="card about-page">
      <p class="section-kicker">ElectraVote</p>
      <h1>Every Voice Matters. Every Vote Counts.</h1>
      <p class="muted">ElectraVote helps communities and organizations share election information, participate in available ballots, and review published outcomes.</p>
      <div class="feature-grid">
        <article class="feature-card"><h2>Explore</h2><p>Review elections and the information available to you.</p></article>
        <article class="feature-card"><h2>Participate</h2><p>Eligible voters can submit a ballot while an election is open.</p></article>
        <article class="feature-card"><h2>Review</h2><p>Published results are available through the results page.</p></article>
      </div>
      <div class="btn-row"><a class="btn btn-primary" href="#/elections">Discover Elections</a><a class="btn btn-secondary" href="#/register">Get Started</a></div>
    </section>`;
}

function renderHowItWorks(view) {
  view.innerHTML = `
    <section class="card about-page how-it-works-page">
      <p class="section-kicker">A simple guide</p>
      <h1>How to use ElectraVote</h1>
      <p class="muted">Follow these steps to find an election, cast a ballot when you are eligible, and check results when they are published.</p>
      <ol class="how-it-works-steps">
        <li><span class="how-step-number">1</span><div><h2>Sign in or create an account</h2><p>Use your account to see elections available to you. If your organization has not provided an account, choose <a href="#/register">Get started</a> to register.</p></div></li>
        <li><span class="how-step-number">2</span><div><h2>Find an election</h2><p>Open <a href="#/elections">Discover Elections</a> or your dashboard. Select an election to read its description, schedule, and ballot options. If you cannot see an election, ask its organizer to check your access.</p></div></li>
        <li><span class="how-step-number">3</span><div><h2>Review the ballot</h2><p>When voting is open and you are eligible, choose one option. Read your selection carefully on the review screen. You can go back and change it before submitting.</p></div></li>
        <li><span class="how-step-number">4</span><div><h2>Confirm your vote</h2><p>Select <strong>Confirm and submit vote</strong> only when you are ready. The app will show a confirmation after submission. The ballot cannot be changed after it is submitted.</p></div></li>
        <li><span class="how-step-number">5</span><div><h2>Check published results</h2><p>Use <a href="#/results">Results</a> to browse outcomes once they have been published. Results may not be available while an election is still open.</p></div></li>
      </ol>
      <aside class="how-help"><h2>Need help?</h2><p>For account access or election eligibility questions, contact the organization running the election. For sign-in trouble, return to <a href="#/login">Log in</a>.</p></aside>
    </section>`;
}

function electionPhase(e, now) {
  if (e.status === 'draft') return 'upcoming';
  if (e.status === 'closed' || e.status === 'published' || e.status === 'archived') return 'completed';
  const start = e.startAt ? Date.parse(e.startAt) : NaN;
  const end = e.endAt ? Date.parse(e.endAt) : NaN;
  if (Number.isFinite(start) && start > now) return 'upcoming';
  if (Number.isFinite(end) && end < now) return 'completed';
  return e.status === 'open' ? 'active' : 'upcoming';
}

function electionWhen(e) {
  const start = e.startAt ? Date.parse(e.startAt) : NaN;
  const end = e.endAt ? Date.parse(e.endAt) : NaN;
  const showDate = value => Number.isFinite(value)
    ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  if (showDate(end)) return `Closes ${showDate(end)}`;
  if (showDate(start)) return `Opens ${showDate(start)}`;
  return e.status === 'open' ? 'Open now' : fmtStatus(e.status);
}

function readableElectionDate(value) {
  const stamp = Date.parse(value || '');
  return Number.isFinite(stamp)
    ? new Date(stamp).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'Not scheduled';
}

function utcToLocalInput(value) {
  const stamp = Date.parse(value || '');
  if (!Number.isFinite(stamp)) return '';
  const local = new Date(stamp - new Date(stamp).getTimezoneOffset() * 60000);
  return local.toISOString().slice(0,16);
}

function localInputToUtc(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString().replace(/\.\d{3}Z$/,'Z');
}

function readSchedule(form) {
  const fd = new FormData(form);
  const startRaw = String(fd.get('startAt') || '');
  const endRaw = String(fd.get('endAt') || '');
  const startAt = localInputToUtc(startRaw);
  const endAt = localInputToUtc(endRaw);
  if (startAt === null || endAt === null) throw new Error('Enter valid start and end dates.');
  if (startAt && endAt && Date.parse(endAt) <= Date.parse(startAt)) throw new Error('The end date must be after the start date.');
  return { startAt, endAt };
}

function renderDashboard(view) {
  if (!state.user) { go('#/login'); return; }
  if (state.user.role === 'platform_admin' || state.user.role === 'org_admin') { go('#/admin'); return; }
  if (state.user.role === 'observer') { go('#/observer'); return; }
  if (state.voterRefreshTimer) clearInterval(state.voterRefreshTimer);
  view.innerHTML = `
    <section class="card voter-dashboard">
      <header class="dashboard-welcome"><div><p class="section-kicker">Voter dashboard</p><h1>Welcome back, ${escapeHtml(state.user.displayName || state.user.username)}!</h1><p class="muted">Stay informed, explore elections, and make your voice count.</p></div><a class="btn btn-primary" href="#/elections">Explore elections</a></header>
      <div class="dashboard-stats" id="voter-stats" aria-label="Election summary"><div class="stat-card"><span>Available Elections</span><strong>—</strong></div><div class="stat-card"><span>Votes Cast</span><strong>—</strong></div><div class="stat-card"><span>Upcoming Elections</span><strong>—</strong></div><div class="stat-card"><span>Completed Elections</span><strong>—</strong></div></div>
      <div id="voter-dashboard-content" class="dashboard-content" aria-live="polite"><div class="loading-state">Loading your elections…</div></div>
    </section>`;
  const refreshVoterDashboard = () => api('me/dashboard').then(data => {
    if (state.view !== 'dashboard') return;
    const list = data.elections || [];
    const now = Date.now();
    const phases = list.map(e => ({ e, phase: electionPhase(e, now) }));
    const available = phases.filter(({e, phase}) => e.eligible === true && !e.hasVoted && phase !== 'completed').length;
    const voted = list.filter(e => e.hasVoted === true).length;
    const upcoming = phases.filter(x => x.phase === 'upcoming').length;
    const completed = phases.filter(x => x.phase === 'completed').length;
    document.getElementById('voter-stats').innerHTML = [
      ['Available Elections', available], ['Votes Cast', voted], ['Upcoming Elections', upcoming], ['Completed Elections', completed]
    ].map(([label, value]) => `<div class="stat-card"><span>${label}</span><strong>${value}</strong></div>`).join('');
    const activeItems = phases.filter(x => x.phase === 'active');
    const upcomingItems = phases.filter(x => x.phase === 'upcoming');
    const activityItems = list.filter(e => e.hasVoted === true);
    const section = (title, items, empty, actionFor) => `<section class="dashboard-section"><h2>${title}</h2>${items.length ? `<div class="dashboard-election-list">${items.map(({e}) => `<article class="dashboard-election ${electionPhase(e,Date.now()) === 'active' ? 'is-live' : ''}"><div class="dashboard-election-info">${electionPhase(e,Date.now()) === 'active' ? '<div class="dashboard-live-tag"><span class="live-indicator"><i aria-hidden="true"></i> LIVE · VOTING OPEN</span></div>' : ''}<h3>${escapeHtml(e.name)}</h3><p>${escapeHtml(e.description || '')}</p><span class="muted small">${escapeHtml(electionWhen(e))}</span>${e.hasVoted && e.votedAt ? `<span class="muted small">Participation recorded ${escapeHtml(new Date(e.votedAt).toLocaleString())}</span>` : ''}${e.eligible === false && !e.hasVoted ? '<span class="muted small">Not on the voter list</span>' : ''}</div><div class="dashboard-election-actions"><a class="btn ${e.eligible && !e.hasVoted && electionPhase(e,Date.now()) === 'active' ? 'btn-primary' : 'btn-secondary'}" href="#/election/${e.id}">${actionFor(e)}</a></div></article>`).join('')}</div>` : `<p class="empty">${empty}</p>`}</section>`;
    document.getElementById('voter-dashboard-content').innerHTML =
      section('Active Elections', activeItems.filter(({e}) => !e.hasVoted), 'No active elections are available for participation right now.', e => e.eligible ? 'Vote Now' : 'View Details') +
      section('Upcoming Elections', upcomingItems, 'There are no upcoming elections available to you.', () => 'View Details') +
        section('My Voting Activity', activityItems.map(e => ({e})), 'Your participation history will appear here after you vote.', () => 'View Details');
  }).catch(err => {
    if (state.view !== 'dashboard') return;
    const box = document.getElementById('voter-dashboard-content');
    if (box) box.innerHTML = `<div class="error-state" role="alert">Could not load your elections. ${escapeHtml(err.message)} <button class="btn btn-secondary" id="retry-voter-dashboard">Try again</button></div>`;
    const retry = document.getElementById('retry-voter-dashboard');
    if (retry) retry.addEventListener('click', () => renderDashboard(view));
  });
  refreshVoterDashboard();
  state.voterRefreshTimer = setInterval(() => {
    if (state.view === 'dashboard') refreshVoterDashboard();
  }, 30000);
}

// ---------------------------------------------------------------------------
// Views: home
// ---------------------------------------------------------------------------

async function renderHome(view) {
  const u = state.user;
  const electionsHtml = `
    <section class="card home-elections-card">
      <header class="section-head-inline">
        <div>
          <h2>Open elections</h2>
          <p class="muted">Live elections currently open for community voting.</p>
        </div>
      </header>
      <div id="home-elections" class="election-list"><div class="loading-state">Loading elections…</div></div>
      <div class="btn-row">
        <a class="btn btn-secondary" href="#/elections">Browse all elections ${arrowIcon()}</a>
        ${u && (u.role === 'platform_admin' || u.role === 'org_admin') ? `<a class="btn btn-primary" href="#/admin">Administration ${arrowIcon()}</a>` : ''}
        ${u && u.role === 'observer' ? `<a class="btn btn-secondary" href="#/observer">Observer view ${arrowIcon()}</a>` : ''}
      </div>
    </section>`;
  view.innerHTML = `
    <header class="hero">
      <div class="hero-inner">
        <p class="hero-kicker"><span class="kicker-dot"></span> THE FUTURE OF DIGITAL DEMOCRACY</p>
        <h1>Every Voice Matters.<br><em>Every Vote Counts.</em></h1>
        <p class="subtitle">Experience a clearer way to participate in democracy. Explore elections, understand your options, and make your voice count in your community.</p>
        <div class="hero-actions">
          ${!u ? `<a class="btn btn-outline btn-lg hero-discover-link" href="#/elections">Discover Elections ${arrowIcon()}</a>` : `<a class="btn btn-primary btn-lg" href="#/dashboard">Open your dashboard ${arrowIcon()}</a>`}
        </div>
        <p class="hero-note"><span aria-hidden="true">✓</span> Built for transparency. Designed for participation.</p>
      </div>
      <div class="hero-art" aria-label="Illustration of a verified digital ballot" role="img">
        <div class="art-orbit orbit-one"></div><div class="art-orbit orbit-two"></div>
        <div class="ballot-card"><div class="ballot-top"><img class="ballot-logo-image" src="/assets/electravote-logo.png" alt="ElectraVote"><span class="ballot-live"><i></i> BALLOT PREVIEW</span></div><div class="ballot-rule"></div><span class="ballot-eyebrow">COMMUNITY ELECTION</span><strong class="ballot-title">Your voice<br>shapes tomorrow.</strong><div class="ballot-option"><span class="option-ring"></span><span><b>Option one</b><small>Your choice matters</small></span></div><div class="ballot-option chosen"><span class="option-ring">✓</span><span><b>Option two</b><small>Selected by you</small></span><span class="selected-tag">SELECTED</span></div><div class="ballot-submit"><span>Submit your ballot</span>${arrowIcon()}</div><div class="ballot-foot"><span>● Sample election interface</span><span>1 of 1</span></div></div>
        <div class="float-chip chip-verified"><span>✓</span><div><b>Vote verified</b><small>Confirmation received</small></div></div><div class="float-chip chip-participate"><span class="chip-bars">▥</span><div><b>Every voice counts</b><small>Participation made simple</small></div></div>
        <span class="art-spark spark-a">✳</span><span class="art-spark spark-b">+</span>
      </div>
    </header>
    <section class="trust-strip" aria-label="ElectraVote principles"><span>SECURE BY DESIGN</span><i></i><span>TRANSPARENT PROCESS</span><i></i><span>OPEN TO EVERY VOICE</span></section>
    <section class="feature-section" id="how-it-works"><div class="section-heading"><span class="section-kicker">A better way to decide</span><h2>Democracy, made <em>accessible.</em></h2><p>Everything your organization needs to bring people into the decisions that matter.</p></div><div class="feature-grid">
      <article class="feature-card"><span class="feature-icon icon-lock" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></svg></span><h3>Secure voting</h3><p>Clear eligibility and a confirmation step help protect the integrity of each ballot.</p></article>
      <article class="feature-card"><span class="feature-icon icon-eye" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg></span><h3>Transparent results</h3><p>Published outcomes and election records make the process easier to understand.</p></article>
      <article class="feature-card"><span class="feature-icon icon-people" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m2-9a3 3 0 1 0-1-5.8M18 14a5 5 0 0 1 3 4.6V20"/></svg></span><h3>Accessible participation</h3><p>Thoughtful, responsive experiences help eligible voters take part wherever they are.</p></article>
    </div></section>
    ${electionsHtml}
    <section class="closing-cta"><div><span class="section-kicker">Your community. Your choice.</span><h2>Make your voice part of the decision.</h2></div><a class="btn btn-primary" href="${u ? '#/elections' : '#/register'}">${u ? 'View elections' : 'Create your account'} ${arrowIcon()}</a></section>
    <footer class="site-footer"><a class="footer-brand" href="#/" aria-label="ElectraVote home"><img class="footer-brand-image" src="/assets/electravote-logo.png" alt="ElectraVote"></a><span>Every Voice Matters. Every Vote Counts.</span><span>For community and organizational elections.</span></footer>`;
  try {
    const data = await api(u ? 'elections' : 'public/elections?limit=100');
    const box = document.getElementById('home-elections');
    if (state.view !== 'home' || !box) return;
    const all = data.elections || [];
    const open = all.filter(e => electionPhase(e, Date.now()) === 'active' || e.status === 'open');
    if (open.length > 0) {
      state.hasLiveElection = true;
      state.liveElection = open[0];
      state.liveCount = open.length;
    }
    if (open.length === 0) {
      box.innerHTML = '<div class="empty">No elections are open for voting right now.</div>';
    } else {
      box.innerHTML = open.map(e => electionRowHtml(e, state.user)).join('');
      bindElectionRows(box);
    }
  } catch (err) {
    const box = document.getElementById('home-elections');
    if (state.view === 'home' && box) box.innerHTML = `<div class="error-state" role="alert"><p>Could not load elections. ${escapeHtml(err.message)}</p><a class="btn btn-secondary" href="#/elections">Open election discovery</a></div>`;
  }
}

function electionRowHtml(e, user) {
  const phase = electionPhase(e,Date.now());
  const isLive = phase === 'active' || e.status === 'open';
  const badgeClass = { active: 'success', upcoming: 'warn', completed: 'info' }[phase] || 'muted-badge';
  let voterInfo = '';
  if (user && user.role === 'voter') {
    if (e.hasVoted) voterInfo = '<span class="pill pill-info">You have voted</span>';
    else if (e.status === 'open' || phase === 'active') voterInfo = e.eligible
      ? '<span class="pill pill-success">Eligible to vote</span>'
      : '<span class="pill pill-muted">Not on the voter list</span>';
  }
  const link = (user && (user.role === 'platform_admin' || user.role === 'org_admin'))
    ? `#/admin/election/${e.id}` : `#/election/${e.id}`;
  const actionBtn = isLive
    ? (user && user.role === 'voter' && e.eligible && !e.hasVoted
      ? `<a class="btn btn-primary election-row-action" href="#/election/${e.id}">Vote now</a>`
      : `<a class="btn btn-secondary election-row-action" href="${link}">View election</a>`)
    : '';
  const resultsBtn = (e.status === 'published' || (e.status === 'archived' && e.resultsPublic))
    ? `<a class="btn btn-link election-results-link" href="#/results/${e.id}">Results</a>`
    : '';
  return `
    <div class="election-row ${isLive ? 'is-live' : ''}">
      <div class="election-row-main">
        <div class="election-title-line">
          ${isLive ? '<span class="live-indicator"><i aria-hidden="true"></i> LIVE</span>' : ''}
          <a href="${link}" class="election-title">${escapeHtml(e.name)}</a>
        </div>
        <div class="muted small election-desc">${escapeHtml(e.description || '')}</div>
        <div class="muted small election-meta">${escapeHtml(electionWhen(e))}</div>
      </div>
      <div class="election-row-side">
        <span class="pill pill-${badgeClass}">${isLive ? 'Active' : (phase[0].toUpperCase() + phase.slice(1))}</span>
        ${voterInfo}
        ${actionBtn}
        ${resultsBtn}
      </div>
    </div>`;
}

function bindElectionRows(box) {
  box.querySelectorAll('a.election-title, a.election-row-action').forEach(a => {
    a.addEventListener('click', (ev) => {
      ev.preventDefault();
      go(a.getAttribute('href'));
    });
  });
}

// ---------------------------------------------------------------------------
// Views: login / register
// ---------------------------------------------------------------------------

function renderLogin(view) {
  view.innerHTML = `
    <section class="login-layout" aria-labelledby="login-title">
      <aside class="login-aside">
        <img class="login-photo" src="/assets/vote-teal-studio-backdrop.png" alt="A voter holding a sign that says Vote against a teal studio backdrop">
        <span class="login-eyebrow">ELECTRAVOTE · PARTICIPANT ACCESS</span>
        <div class="login-aside-copy">
          <h2>Your voice matters.</h2>
        </div>
      </aside>
      <div class="login-panel">
        <img class="login-brand-image" src="/assets/electravote-logo.png" alt="ElectraVote">
        <header class="login-heading">
          <span class="login-kicker">ACCOUNT ACCESS</span>
          <h1 id="login-title">Sign in</h1>
          <p>Use your username and password to continue.</p>
        </header>
        <form id="form-login" class="stack-form login-form">
          <label for="login-username">Username
            <input id="login-username" type="text" name="username" autocomplete="username" placeholder="Enter your username" required>
          </label>
          <label for="login-password">Password
            <span class="password-input-wrap"><input id="login-password" type="password" name="password" autocomplete="current-password" placeholder="Enter your password" required><button class="password-toggle" type="button" data-password-toggle aria-controls="login-password" aria-pressed="false">Show</button></span>
          </label>
          <div class="error-box" id="login-error" role="alert" aria-live="polite" hidden></div>
          <button type="submit" class="btn btn-primary login-submit">Sign in</button>
          <p class="login-register-prompt login-help">Forgot your password? Contact your organization administrator to reset it.</p>
          <p class="login-register-prompt">New to ElectraVote? <a href="#/register">Create an account ${arrowIcon()}</a></p>
        </form>
      </div>
    </section>`;
  const form = document.getElementById('form-login');
  bindPasswordToggles(form);
  const submitButton = form.querySelector('button[type="submit"]');
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (submitButton.disabled) return;
    const fd = new FormData(form);
    const errBox = document.getElementById('login-error');
    errBox.hidden = true;
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy', 'true');
    submitButton.textContent = 'Signing in…';
    try {
      const r = await api('auth/login', {
        method: 'POST',
        body: { username: fd.get('username'), password: fd.get('password') }
      });
      state.user = r.user;
      if (r.user.mustChangePassword) {
        state.temporaryPassword = fd.get('password');
        toast('Temporary password in use. Please set your permanent password now.');
        go('#/change-password');
      } else {
        toast('Welcome, ' + r.user.displayName + '!');
        go(dashboardPath(r.user));
      }
    } catch (err) {
      errBox.textContent = err.message;
      errBox.hidden = false;
      submitButton.disabled = false;
      submitButton.removeAttribute('aria-busy');
      submitButton.textContent = 'Sign in';
    }
  });
}

function renderRegister(view) {
  view.innerHTML = `
    <section class="login-layout registration-layout" aria-labelledby="register-title">
      <aside class="login-aside">
        <img class="login-photo" src="/assets/vote-teal-studio-backdrop.png" alt="">
        <span class="login-eyebrow">ELECTRAVOTE · PARTICIPANT ACCESS</span>
        <div class="login-aside-copy"><h2>Your voice matters.</h2></div>
      </aside>
      <div class="login-panel">
        <header class="login-heading">
          <span class="login-kicker">ACCOUNT SETUP</span>
          <h1 id="register-title">Create your account</h1>
          <p>Set up your details to take part in community elections.</p>
        </header>
        <form id="form-register" class="stack-form login-form registration-form">
          <label for="register-username">Username
            <input id="register-username" type="text" name="username" autocomplete="username" minlength="3" maxlength="32" placeholder="Choose a username" required>
          </label>
          <label for="register-display-name"><span class="register-label-row"><span>Display name</span><span class="register-optional">Optional</span></span>
            <input id="register-display-name" type="text" name="displayName" maxlength="100" autocomplete="name" placeholder="How your name will appear">
          </label>
          <label for="register-password"><span class="register-label-row"><span>Password</span><span class="register-field-hint">At least 8 characters</span></span>
            <span class="password-input-wrap"><input id="register-password" type="password" name="password" minlength="8" autocomplete="new-password" placeholder="Create a password" required><button class="password-toggle" type="button" data-password-toggle aria-controls="register-password" aria-pressed="false">Show</button></span>
          </label>
          <label for="register-confirm-password">Confirm password
            <span class="password-input-wrap"><input id="register-confirm-password" type="password" name="confirmPassword" minlength="8" autocomplete="new-password" placeholder="Enter your password again" required><button class="password-toggle" type="button" data-password-toggle aria-controls="register-confirm-password" aria-pressed="false">Show</button></span>
          </label>
          <div class="error-box" id="reg-error" role="alert" aria-live="polite" hidden></div>
          <button type="submit" class="btn btn-primary login-submit">Create account</button>
          <p class="login-register-prompt">Already have an account? <a href="#/login">Sign in ${arrowIcon()}</a></p>
        </form>
      </div>
    </section>`;
  const form = document.getElementById('form-register');
  bindPasswordToggles(form);
  const submitButton = form.querySelector('button[type="submit"]');
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const errBox = document.getElementById('reg-error');
    errBox.hidden = true;
    const password = fd.get('password');
    const confirmPassword = fd.get('confirmPassword');
    const confirmInput = document.getElementById('register-confirm-password');
    if (password !== confirmPassword) {
      errBox.textContent = 'The passwords do not match. Please check both fields.';
      errBox.hidden = false;
      confirmInput.setAttribute('aria-invalid', 'true');
      confirmInput.focus();
      return;
    }
    confirmInput.removeAttribute('aria-invalid');
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy','true');
    submitButton.textContent = 'Creating account…';
    try {
      await api('auth/register', {
        method: 'POST',
        body: {
          username: fd.get('username'),
          displayName: fd.get('displayName') || fd.get('username'),
          password,
        }
      });
      toast('Account created. Please log in.');
      go('#/login');
    } catch (err) {
      errBox.textContent = err.message;
      errBox.hidden = false;
      submitButton.disabled = false;
      submitButton.removeAttribute('aria-busy');
      submitButton.textContent = 'Create account';
    }
  });
}

// ---------------------------------------------------------------------------
// Views: elections list (voter dashboard)
// ---------------------------------------------------------------------------

async function renderElections(view) {
  view.innerHTML = `
    <section class="card discovery-page">
      <header class="page-head-inline">
        <div><p class="section-kicker">ElectraVote</p><h1>Discover Elections</h1></div>
      </header>
      <p class="muted">${state.user ? 'Explore elections available to your account.' : 'Browse elections that organizers have chosen to list publicly. Sign in to see elections shared with your account.'}</p>
      <div id="discovery-controls" class="discovery-controls" hidden>
        <label>Search elections<input type="search" id="election-search" placeholder="Search title or description"></label>
        <label>Status<select id="election-status"><option value="all">All statuses</option><option value="upcoming">Upcoming</option><option value="active">Active</option><option value="completed">Completed</option></select></label>
        <label>From date<input id="election-from" type="date"></label><label>To date<input id="election-to" type="date"></label>
        <label>Sort by<select id="election-sort"><option value="start-asc">Soonest first</option><option value="start-desc">Latest first</option><option value="title">Title</option></select></label>
      </div>
      <div id="election-list" class="election-list"><div class="loading-state">Loading elections…</div></div>
    </section>`;
  try {
    const data = await api(state.user ? 'elections' : 'public/elections?limit=100');
    const box = document.getElementById('election-list');
    const list = (data.elections || []).slice();
    const publicTotal = Number(data.total || list.length);
    if (state.view !== 'elections') return;
    if (state.user && ['platform_admin','org_admin'].includes(state.user.role)) { go('#/admin'); return; }
    if (state.user && state.user.role === 'observer') { go('#/observer'); return; }
    const liveItems = list.filter(e => electionPhase(e, Date.now()) === 'active' || e.status === 'open');
    if (liveItems.length > 0) {
      state.hasLiveElection = true;
      state.liveElection = liveItems[0];
      state.liveCount = liveItems.length;
    }
    if (list.length === 0) {
      box.innerHTML = `<div class="empty-state"><h2>No elections are available yet</h2><p>${state.user ? 'Elections available to your account will appear here.' : 'Publicly listed elections will appear here. Sign in to see elections shared with your account.'}</p>${!state.user ? '<a class="btn btn-secondary" href="#/login">Log in</a>' : ''}</div>`;
      return;
    }
    const controls = ['election-search','election-status','election-from','election-to','election-sort'].map(id => document.getElementById(id));
    document.getElementById('discovery-controls').hidden = false;
    let visibleCount = 8;
    const draw = () => {
      const [search,status,from,to,sort] = controls;
      const query = search.value.trim().toLocaleLowerCase();
      const filtered = list.filter(e => {
        const date = Date.parse(e.startAt || e.createdAt || '');
        return (!query || `${e.name} ${e.description || ''}`.toLocaleLowerCase().includes(query)) &&
          (status.value === 'all' || electionPhase(e,Date.now()) === status.value) &&
          (!from.value || (Number.isFinite(date) && date >= Date.parse(from.value))) &&
          (!to.value || (Number.isFinite(date) && date <= Date.parse(to.value + 'T23:59:59')));
      });
      filtered.sort((a,b) => sort.value === 'title' ? a.name.localeCompare(b.name) :
        ((Date.parse(a.startAt || '') || 0) - (Date.parse(b.startAt || '') || 0)) * (sort.value === 'start-desc' ? -1 : 1));
      const shown = filtered.slice(0,visibleCount);
      box.innerHTML = !filtered.length ? '<div class="empty-state"><h2>No matching elections</h2><p>Try changing your search or filters.</p><button class="btn btn-secondary" id="clear-election-filters">Clear filters</button></div>' :
        `${shown.map(e => electionRowHtml(e,state.user)).join('')}${filtered.length > shown.length ? '<button class="btn btn-secondary" id="load-more-elections">Load more</button>' : ''}`;
      bindElectionRows(box);
      const more = document.getElementById('load-more-elections');
      if (more) more.addEventListener('click', () => { visibleCount += 8; draw(); });
      const clear = document.getElementById('clear-election-filters');
      if (clear) clear.addEventListener('click', () => { controls.forEach(el => el.value = el.id === 'election-status' ? 'all' : el.id === 'election-sort' ? 'start-asc' : ''); draw(); });
      if (!state.user && list.length < publicTotal) {
        box.insertAdjacentHTML('beforeend', '<button class="btn btn-secondary" id="load-more-public-elections">Load more public elections</button>');
        document.getElementById('load-more-public-elections').addEventListener('click', async ev => {
          ev.currentTarget.disabled = true;
          try {
            const next = await api(`public/elections?limit=100&offset=${list.length}`);
            list.push(...(next.elections || []));
            draw();
          } catch (err) { toast(err.message, 'error'); ev.currentTarget.disabled = false; }
        });
      }
    };
    controls.forEach(control => control.addEventListener('input',draw));
    draw();
  } catch (err) {
    const box = document.getElementById('election-list');
    if (!box || state.view !== 'elections') return;
    box.innerHTML = `<div class="error-state" role="alert"><h2>Could not load elections</h2><p>${escapeHtml(err.message)}</p>${err.status === 401 ? '<p>Public discovery is not available from the current API.</p><a class="btn btn-primary" href="#/login">Log in</a>' : '<button class="btn btn-secondary" id="retry-election-list">Try again</button>'}</div>`;
    const retry = document.getElementById('retry-election-list');
    if (retry) retry.addEventListener('click', () => renderElections(view));
  }
}

// ---------------------------------------------------------------------------
// Views: election detail + ballot
// ---------------------------------------------------------------------------

async function renderElectionDetail(view) {
  view.innerHTML = '<section class="card election-detail-page"><div class="empty">Loading…</div></section>';
  let e;
  try {
    e = await api((state.user ? 'elections/' : 'public/elections/') + state.params.id);
  } catch (err) {
    view.innerHTML = `<section class="card election-detail-page"><h2>Election unavailable</h2>
      <p class="muted">${escapeHtml(err.message)}</p>
      ${err.status === 401 ? '<p>Sign in to see election details available to your account.</p><a class="btn btn-primary" href="#/login">Log in</a>' : ''}
      <a class="btn btn-secondary" href="#/elections">Back to elections</a></section>`;
    return;
  }
  state.election = e;
  const isVoter = !!state.user && state.user.role === 'voter';
  const phase = electionPhase(e,Date.now());
  const isLive = phase === 'active' || e.status === 'open';
  const canVoteNow = isVoter && isLive && e.eligible && !e.hasVoted;

  const statusPill = isLive
    ? `<span class="live-indicator live-indicator-lg"><i aria-hidden="true"></i> LIVE · VOTING OPEN</span>`
    : `<span class="pill pill-${{active:'success',upcoming:'warn',completed:'info'}[phase]}">${fmtStatus(e.status)}</span>`;
  const nextStep = isVoter
    ? (e.hasVoted ? 'Your participation is recorded. You cannot submit another ballot.'
      : e.status === 'published' || (e.status === 'archived' && e.resultsPublic) ? 'Results are available to view.'
      : e.status === 'closed' || e.status === 'archived' ? 'Voting has ended.'
      : phase === 'upcoming' ? 'Voting has not started yet.'
      : isLive && !e.eligible ? 'Voting is open, but you are not on this election’s voter list. Contact the organizer.'
      : isLive ? 'Voting is open. Select your preferred candidate below, then review and submit your vote.'
      : 'Voting has ended for this election.')
    : e.status === 'published' || (e.status === 'archived' && e.resultsPublic) ? 'Published results are available.'
    : e.status === 'closed' ? 'Voting has ended. Results will appear after the organizer publishes them.'
    : phase === 'upcoming' ? 'Voting has not started yet.'
    : isLive ? 'Voting is open. Sign in with an eligible voter account to cast your ballot.'
    : 'Voting has ended for this election.';

  let ballotStatusBanner = '';
  if (isVoter) {
    if (e.hasVoted) {
      ballotStatusBanner = `<div class="banner banner-info">✓ You have already voted in this election. Your ballot has been recorded and can no longer be changed.</div>`;
    } else if (isLive && !e.eligible) {
      ballotStatusBanner = `<div class="banner banner-warn">You are not on the voter list for this election. Contact the organizer to check your access.</div>`;
    } else if (!isLive && phase === 'upcoming') {
      ballotStatusBanner = `<div class="banner banner-muted">Voting has not started yet. ${e.startAt ? 'Scheduled to open ' + escapeHtml(readableElectionDate(e.startAt)) + '.' : 'The organizer has not opened voting yet.'}</div>`;
    } else if (!isLive) {
      ballotStatusBanner = `<div class="banner banner-muted">Voting has ended for this election.</div>`;
    }
  } else if (!state.user) {
    if (isLive) {
      ballotStatusBanner = '<div class="election-login-callout"><div class="banner banner-info">Log in with an eligible voter account to participate in this election.</div><div class="btn-row"><a class="btn btn-primary" href="#/login">Log in to vote</a></div></div>';
    } else if (phase === 'upcoming') {
      ballotStatusBanner = '<div class="banner banner-muted">Voting opens soon.</div>';
    } else if (e.status === 'published' || (e.status === 'archived' && e.resultsPublic)) {
      ballotStatusBanner = `<a class="btn btn-primary" href="#/results/${e.id}">View Election Results</a>`;
    }
  } else {
    // Non-voter role (admin or observer)
    if (isLive) {
      ballotStatusBanner = `<div class="banner banner-info">This election is currently open for voting. You are signed in as an administrator (${escapeHtml(state.user.role)}). To cast an official ballot, sign in with an eligible voter account.</div>`;
    }
  }

  const cands = e.candidates || [];
  const candList = cands.length === 0
    ? '<div class="empty">No ballot options have been published yet.</div>'
    : cands.map(c => `
      <article class="candidate-entry">
        <div class="candidate-card" data-cid="${c.id}" ${isLive ? 'role="radio" aria-checked="false" tabindex="0"' : ''}>
          <div class="candidate-card-header">
            <div class="candidate-name">${escapeHtml(c.name)}</div>
            ${isLive ? '<span class="candidate-radio-ring" aria-hidden="true"><span class="radio-check">✓</span></span>' : ''}
          </div>
          ${c.party ? `<div class="candidate-party">${escapeHtml(c.party)}</div>` : ''}
          ${c.description ? `<div class="candidate-desc">${escapeHtml(c.description)}</div>` : ''}
        </div>
        <a class="candidate-profile-link" href="#/candidate/${e.id}/${c.id}">Candidate information</a>
      </article>`).join('');

  view.innerHTML = `
    <section class="card voter-election-detail election-detail-page">
      <header class="page-head-inline election-detail-heading">
        <h2>${escapeHtml(e.name)}</h2>
        ${statusPill}
      </header>
      <p class="muted">${escapeHtml(e.description || '')}</p>
      <section class="election-next-step" aria-live="polite"><strong>What happens next</strong><p>${escapeHtml(nextStep)}</p></section>
      <div class="meta-grid election-schedule">
        <div><span class="meta-label">Voting opens</span>${escapeHtml(e.startAt ? readableElectionDate(e.startAt) : e.status === 'open' ? 'Open now' : 'Not scheduled')}</div>
        <div><span class="meta-label">Voting closes</span>${escapeHtml(e.endAt ? readableElectionDate(e.endAt) : 'No closing time set')}</div>
        ${isVoter ? `<div><span class="meta-label">Your eligibility</span>${e.hasVoted ? 'Participation recorded' : e.eligible ? 'On the voter list' : 'Not on the voter list'}</div>` : ''}
      </div>

      <h3 id="candidate-section-title">${isLive ? 'Choose a candidate' : 'Candidate and ballot-option information'}</h3>
      <p class="muted">${isLive ? 'Select one option below. No option is preselected.' : 'Review candidate details and profiles.'}</p>
      <div class="candidate-grid" id="ballot-grid" role="radiogroup" aria-label="Ballot options">${candList}</div>

      ${ballotStatusBanner}

      ${canVoteNow ? `
        <div class="btn-row" id="ballot-action-row">
          <button class="btn btn-primary" id="btn-cast" disabled>Review selection</button>
        </div>
        <section class="vote-review" id="vote-review" aria-labelledby="vote-review-title" hidden>
          <h3 id="vote-review-title">Review your selection</h3><p>You are about to submit this ballot. Once submitted, your participation cannot be withdrawn or changed.</p>
          <p class="vote-review-choice"><span class="meta-label">Selected candidate</span><strong id="vote-review-candidate"></strong></p>
          <div class="btn-row"><button class="btn btn-primary" id="btn-confirm-vote">Confirm and submit vote</button><button class="btn btn-secondary" id="btn-back-vote">Go back</button></div>
          <div class="error-box" id="vote-error" role="alert" aria-live="polite" hidden></div>
        </section>` : ''}
    </section>`;

  if (isLive) {
    const castBtn = document.getElementById('btn-cast');
    const select = (card) => {
      const candidateId = Number(card.getAttribute('data-cid'));
      if (state.selectedCandidate === candidateId) {
        card.classList.remove('selected');
        card.setAttribute('aria-checked', 'false');
        state.selectedCandidate = null;
        if (castBtn) castBtn.disabled = true;
        const review = document.getElementById('vote-review');
        if (review) review.hidden = true;
        return;
      }
      view.querySelectorAll('.candidate-card').forEach(el => {
        el.classList.remove('selected');
        el.setAttribute('aria-checked', 'false');
      });
      card.classList.add('selected');
      card.setAttribute('aria-checked', 'true');
      state.selectedCandidate = candidateId;
      const candName = card.querySelector('.candidate-name').textContent;
      const reviewChoice = document.getElementById('vote-review-candidate');
      if (reviewChoice) reviewChoice.textContent = candName;
      if (castBtn) {
        castBtn.disabled = false;
        toast('Selection ready. Review before submitting.');
      } else if (!state.user) {
        toast('Selection preview only. Log in to cast a ballot.');
      } else if (isVoter && !e.eligible) {
        toast('Selection preview only. Your account is not eligible for this election.');
      } else {
        toast('Selection preview only. Administrator accounts cannot cast ballots.');
      }
    };
    view.querySelectorAll('.candidate-card').forEach(card => {
      card.addEventListener('click', () => select(card));
      card.addEventListener('keydown', (ev) => {
        if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); select(card); }
      });
    });
    view.querySelectorAll('.candidate-profile-link').forEach(link => {
      link.addEventListener('click', ev => ev.stopPropagation());
      link.addEventListener('keydown', ev => ev.stopPropagation());
    });
  }

  if (canVoteNow) {
    const castBtn = document.getElementById('btn-cast');
    if (castBtn) {
      castBtn.addEventListener('click', () => {
        if (!state.selectedCandidate) return;
        const choiceName = view.querySelector('.candidate-card.selected .candidate-name').textContent;
        document.getElementById('vote-review-candidate').textContent = choiceName;
        const reviewBox = document.getElementById('vote-review');
        reviewBox.hidden = false;
        castBtn.hidden = true;
        reviewBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        document.getElementById('btn-confirm-vote').focus();
      });
    }
    const backBtn = document.getElementById('btn-back-vote');
    if (backBtn) {
      backBtn.addEventListener('click', () => {
        document.getElementById('vote-review').hidden = true;
        if (castBtn) {
          castBtn.hidden = false;
          castBtn.focus();
        }
      });
    }
    const confirmButton = document.getElementById('btn-confirm-vote');
    if (confirmButton) {
      confirmButton.addEventListener('click', async () => {
        if (!state.selectedCandidate || confirmButton.disabled) return;
        const errBox = document.getElementById('vote-error');
        errBox.hidden = true;
        confirmButton.disabled = true;
        confirmButton.setAttribute('aria-busy','true');
        confirmButton.textContent = 'Submitting…';
        try {
          const r = await api('elections/' + e.id + '/vote', {
            method: 'POST',
            body: { candidateId: state.selectedCandidate }
          });
          state.selectedCandidate = null;
          const receipt = typeof r.receipt === 'string' && r.receipt ? `<div class="receipt-box"><span class="meta-label">Submission reference</span><code>${escapeHtml(r.receipt)}</code></div>` : '';
          view.innerHTML = `
            <section class="card narrow center">
              <div class="big-icon" aria-hidden="true">✓</div>
              <h2>Your Participation Has Been Recorded.</h2>
              <p>${escapeHtml(e.name)} · Confirmation received from ElectraVote.</p>
              ${receipt}
              <div class="btn-row center">
                <a class="btn btn-primary" href="#/dashboard">Return to Dashboard</a>
                <a class="btn btn-secondary" href="#/elections">Discover Elections</a>
              </div>
            </section>`;
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
          confirmButton.disabled = false;
          confirmButton.removeAttribute('aria-busy');
          confirmButton.textContent = 'Confirm and submit vote';
        }
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Views: results
// ---------------------------------------------------------------------------

async function renderResultsIndex(view) {
  view.innerHTML = `<section class="card results-discovery"><p class="section-kicker">ElectraVote</p><h1>Published Results</h1><p class="muted">Browse published outcomes for elections visible to your account.</p><label class="results-search-label">Search published results<input id="results-search" type="search" placeholder="Search by election title"></label><div id="results-election-list" class="election-list"><div class="loading-state">Loading published results…</div></div></section>`;
  try {
    const data = await api(state.user ? 'elections' : 'public/results?limit=100');
    if (state.view !== 'resultsIndex') return;
    const published = (data.elections || []).filter(e =>
      e.resultsPublic && (e.status === 'published' || e.status === 'archived'));
    const publicTotal = Number(data.total || published.length);
    const box = document.getElementById('results-election-list');
    const draw = () => {
      const q = document.getElementById('results-search').value.trim().toLocaleLowerCase();
      const matches = published.filter(e => e.name.toLocaleLowerCase().includes(q));
      box.innerHTML = matches.length ? matches.map(e => `<article class="election-row"><div><h2>${escapeHtml(e.name)}</h2><p class="muted">${escapeHtml(e.description || '')}</p><span class="pill pill-info">${fmtStatus(e.status)}</span></div><a class="btn btn-primary" href="#/results/${e.id}">View Results</a></article>`).join('') : '<div class="empty-state"><h2>No matching results</h2><p>Try another election title.</p></div>';
      if (!state.user && published.length < publicTotal) {
        box.insertAdjacentHTML('beforeend', '<button class="btn btn-secondary" id="load-more-public-results">Load more results</button>');
        document.getElementById('load-more-public-results').addEventListener('click', async ev => {
          ev.currentTarget.disabled = true;
          try {
            const next = await api(`public/results?limit=100&offset=${published.length}`);
            published.push(...(next.elections || []));
            draw();
          } catch (err) { toast(err.message, 'error'); ev.currentTarget.disabled = false; }
        });
      }
    };
    document.getElementById('results-search').addEventListener('input',draw);
    draw();
  } catch (err) {
    const box = document.getElementById('results-election-list');
    if (!box || state.view !== 'resultsIndex') return;
    box.innerHTML = `<div class="${err.status === 401 ? 'empty-state' : 'error-state'}"><h2>${err.status === 401 ? 'Results discovery requires sign in' : 'Could not load results'}</h2><p>${escapeHtml(err.message)}</p>${err.status === 401 ? '<a class="btn btn-primary" href="#/login">Log in to browse available results</a>' : '<button class="btn btn-secondary" id="retry-results-index">Try again</button>'}</div>`;
    const retry = document.getElementById('retry-results-index');
    if (retry) retry.addEventListener('click', () => renderResultsIndex(view));
  }
}

async function renderCandidateProfile(view) {
  const { electionId, candidateId } = state.params;
  view.innerHTML = '<section class="card"><div class="loading-state">Loading candidate information…</div></section>';
  try {
    const election = await api('elections/' + electionId);
    const candidate = (election.candidates || []).find(c => String(c.id) === String(candidateId));
    if (!candidate) throw new Error('Candidate information is unavailable for this election.');
    view.innerHTML = `<section class="card candidate-profile-page"><a class="btn btn-link" href="#/election/${election.id}">Back to ${escapeHtml(election.name)}</a><p class="section-kicker">Candidate information</p><h1>${escapeHtml(candidate.name)}</h1>${candidate.party ? `<p class="candidate-affiliation">${escapeHtml(candidate.party)}</p>` : ''}<section class="candidate-bio"><h2>About</h2><p>${escapeHtml(candidate.description || 'Additional profile information is not available.')}</p></section><p class="muted small">Candidate information is provided as returned by the election.</p></section>`;
  } catch (err) {
    view.innerHTML = `<section class="card"><h1>Candidate information unavailable</h1><p class="muted">${escapeHtml(err.message)}</p>${err.status === 401 ? '<a class="btn btn-primary" href="#/login">Log in to view this election</a>' : `<a class="btn btn-secondary" href="#/election/${escapeHtml(electionId)}">Back to election</a>`}</section>`;
  }
}

async function renderResults(view) {
  view.innerHTML = '<section class="card"><div class="empty">Loading…</div></section>';
  let r;
  try {
    r = await api('elections/' + state.params.id + '/results');
  } catch (err) {
    view.innerHTML = `
      <section class="card narrow">
        <h2>Results</h2>
        <div class="banner banner-muted">${escapeHtml(err.message)}</div>
        <p class="muted small">Vote totals are hidden until the administrators
        publish the results. This prevents influencing voters while the election
        is running.</p>
        <a class="btn btn-secondary" href="#/elections">← Back</a>
      </section>`;
    return;
  }
  const results = Array.isArray(r.results) ? r.results : [];
  const total = results.reduce((s, c) => s + Number(c.votes || 0), 0);
  const rows = results.map(c => {
    const pct = total > 0 ? (c.votes * 100.0 / total) : 0;
    return `
      <tr>
        <td>${escapeHtml(c.name)}</td>
        <td>${escapeHtml(c.party || '')}</td>
        <td>${c.votes}</td>
        <td>${pct.toFixed(1)}%
          <div class="vote-bar"><span style="width:${pct.toFixed(1)}%"></span></div>
        </td>
      </tr>`;
  }).join('');
  view.innerHTML = `
    <section class="card">
      <header class="page-head-inline">
        <h2>Results — ${escapeHtml(r.electionName)}</h2>
        <span class="pill pill-${r.published ? 'info' : 'warn'}">${r.published ? 'Published' : 'Not published'}</span>
      </header>
      <div class="meta-grid">
        <div><span class="meta-label">Valid votes</span>${total}</div>
        <div><span class="meta-label">Candidates</span>${results.length}</div>
        <div><span class="meta-label">Participants</span>${r.totalParticipations}</div>
        <div><span class="meta-label">Results status</span>${r.integrityOk ? 'Integrity check passed' : 'Integrity check needs review'}</div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Option</th><th>Party</th><th>Votes</th><th>Share</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="btn-row">
        <a class="btn btn-secondary" href="/api/elections/${r.electionId}/results.csv">Download CSV report</a>
        <a class="btn btn-link" href="#/results">All results</a>
      </div>
    </section>`;
}

// ---------------------------------------------------------------------------
// Views: admin dashboard
// ---------------------------------------------------------------------------

async function renderAdmin(view) {
  if (state.adminRefreshTimer) clearInterval(state.adminRefreshTimer);
  if (!state.user || (state.user.role !== 'platform_admin' && state.user.role !== 'org_admin')) {
    go('#/elections'); return;
  }
  view.innerHTML = `
    <section class="card admin-dashboard">
      <header class="page-head-inline admin-dashboard-heading"><div><p class="section-kicker">ElectraVote</p><h1>Administration</h1><p class="muted">Manage elections, organizations, accounts and the audit trail.</p></div><button class="btn btn-primary" id="btn-new-election" type="button" aria-expanded="false" aria-controls="form-new-election">+ New election</button></header>
      <div class="dashboard-stats" id="admin-statistics" aria-label="Administration summary"><div class="stat-card"><span>Total Elections</span><strong>—</strong></div><div class="stat-card"><span>Active Elections</span><strong>—</strong></div><div class="stat-card"><span>Total Candidates</span><strong>—</strong></div><div class="stat-card"><span>Registered Voters</span><strong>—</strong></div><div class="stat-card"><span>Votes Cast</span><strong>—</strong></div></div>
      <nav class="tabs" role="tablist">
        <button class="tab active" id="admin-tab-elections" data-tab="elections" role="tab" aria-selected="true" aria-controls="tab-elections" tabindex="0">Elections</button>
        ${state.user.role === 'platform_admin' ? '<button class="tab" id="admin-tab-orgs" data-tab="orgs" role="tab" aria-selected="false" aria-controls="tab-orgs" tabindex="-1">Organizations</button>' : ''}
        <button class="tab" id="admin-tab-users" data-tab="users" role="tab" aria-selected="false" aria-controls="tab-users" tabindex="-1">Users</button>
        <button class="tab" id="admin-tab-audit" data-tab="audit" role="tab" aria-selected="false" aria-controls="tab-audit" tabindex="-1">Audit log</button>
      </nav>
      <div id="tab-elections" class="tab-panel active">
        <div class="admin-section-heading"><div><h2>Elections</h2><p>Manage schedules, voter access and publication.</p></div></div>
        <form id="form-new-election" class="stack-form panel admin-create-form" hidden>
          <div class="admin-form-heading"><h2>Create an election</h2><p class="muted">Set the organization, schedule and visibility. Add candidates and eligible voters after creating the draft.</p></div>
          ${state.user.role === 'platform_admin' ? `
          <label>Organization
            <select name="orgId" id="ne-org" required></select>
          </label>` : ''}
          <label>Election name
            <input type="text" name="name" maxlength="200" required>
          </label>
          <label class="admin-form-wide">Description
            <textarea name="description" rows="2" maxlength="2000"></textarea>
          </label>
          <label class="check-label">
            <input type="checkbox" name="discoverable">
            List election publicly for visitors
          </label>
          <label class="check-label">
            <input type="checkbox" name="showLiveResults">
            Show live vote totals while the election is open (deliberate configuration)
          </label>
          <div class="form-row">
            <label>Start date<input type="datetime-local" name="startAt"></label>
            <label>End date<input type="datetime-local" name="endAt"></label>
          </div>
          <div class="btn-row">
            <button type="submit" class="btn btn-primary">Create election</button>
            <button type="button" class="btn btn-link" id="ne-cancel">Cancel</button>
          </div>
          <div class="error-box" id="ne-error" hidden></div>
        </form>
        <div class="admin-election-controls"><label>Search elections<input id="admin-election-search" type="search" placeholder="Search title or description"></label><label>Status<select id="admin-election-status"><option value="all">All statuses</option><option value="draft">Draft</option><option value="open">Open</option><option value="closed">Closed</option><option value="published">Published</option><option value="archived">Archived</option></select></label><label>Sort by<select id="admin-election-sort"><option value="start">Start date</option><option value="title">Title</option></select></label></div>
        <div id="admin-election-list" class="election-list"><div class="loading-state">Loading elections…</div></div>
      </div>
      ${state.user.role === 'platform_admin' ? `
      <div id="tab-orgs" class="tab-panel">
        <div class="admin-section-heading"><div><h2>Organizations</h2><p>Manage organization settings and registration.</p></div><button class="btn btn-primary" id="btn-new-org" type="button" aria-expanded="false" aria-controls="form-new-org">${icon('plus')}<span>New organization</span></button></div>
        <form id="form-new-org" class="stack-form panel" hidden>
          <label>Name<input type="text" name="name" maxlength="100" required></label>
          <label>Slug (URL-safe identifier)<input type="text" name="slug" maxlength="32" required></label>
          <label class="check-label"><input type="checkbox" name="allowSelfRegistration" checked>
            Allow public self-registration into this organization</label>
          <div class="error-box" id="no-error" hidden></div>
          <div class="btn-row"><button type="submit" class="btn btn-primary">${icon('plus')}<span>Create</span></button>
          <button type="button" class="btn btn-link" id="no-cancel">Cancel</button></div>
        </form>
        <div id="org-list" class="table-wrap"><div class="empty">Loading…</div></div>
      </div>` : ''}
      <div id="tab-users" class="tab-panel">
        <div class="admin-section-heading"><div><h2>Users</h2><p>Manage accounts, roles and access.</p></div><button class="btn btn-primary" id="btn-new-user" type="button" aria-expanded="false" aria-controls="form-new-user">${icon('plus')}<span>New user</span></button></div>
        <div id="admin-users-live-alert"></div>
        <form id="form-new-user" class="stack-form panel" hidden>
          <label>Username<input type="text" name="username" maxlength="32" required></label>
          <label>Display name<input type="text" name="displayName" maxlength="100"></label>
          <label>Role
            <select name="role">
              <option value="voter">Voter</option>
              <option value="org_admin">Organization admin</option>
              <option value="observer">Observer</option>
              ${state.user.role === 'platform_admin' ? '<option value="platform_admin">Platform admin</option>' : ''}
            </select>
          </label>
          ${state.user.role === 'platform_admin' ? `
          <label>Organization
            <select name="orgId" id="nu-org"></select>
          </label>` : ''}
          <label>Password<input type="password" name="password" minlength="8" required></label>
          <div class="error-box" id="nu-error" hidden></div>
          <div class="btn-row"><button type="submit" class="btn btn-primary">Create user</button>
          <button type="button" class="btn btn-link" id="nu-cancel">Cancel</button></div>
        </form>
        <div class="admin-user-controls"><label>Search users<span class="admin-search-field">${icon('search')}<input id="admin-user-search" type="search" placeholder="Search username or display name"></span></label><label>Role<select id="admin-user-role"><option value="all">All roles</option><option value="voter">Voter</option><option value="org_admin">Organization admin</option><option value="platform_admin">Platform admin</option><option value="observer">Observer</option></select></label><label>Status<select id="admin-user-status"><option value="all">All accounts</option><option value="active">Active</option><option value="disabled">Disabled</option></select></label><label>Sort by<select id="admin-user-sort"><option value="username">Username</option><option value="displayName">Display name</option><option value="role">Role</option></select></label></div>
        <div id="user-list" class="table-wrap"><div class="loading-state">Loading users…</div></div>
        <dialog id="admin-password-dialog" class="admin-password-dialog" aria-labelledby="admin-password-title">
          <div class="admin-password-form">
            <header><p class="section-kicker">User management</p><h2 id="admin-password-title">Reset password</h2><p>Reset access for <strong id="admin-reset-username"></strong>.</p><span class="pill pill-muted" id="admin-reset-account-status"></span></header>
            <div id="admin-reset-initial-view">
              <p class="muted small admin-reset-time-notice">Resetting this user's password will immediately revoke all active sessions. A secure temporary password will be automatically generated upon confirmation. The user will be required to change it upon sign-in.</p>
              <label class="check-label admin-reset-confirm"><input id="admin-reset-confirm" type="checkbox" required> I confirm this reset. The user's current sessions will be revoked.</label>
              <div id="admin-password-feedback" class="error-box" role="alert" aria-live="polite" hidden></div>
              <div class="btn-row"><button class="btn btn-primary" id="btn-admin-do-reset" type="button">Reset password</button><button class="btn btn-link" id="admin-password-cancel" type="button">Cancel</button></div>
            </div>
            <div id="admin-reset-success-view" hidden>
              <div class="alert-box alert-success admin-reset-success-callout" role="alert">
                <strong>Password reset successfully!</strong> A new temporary password was generated. Active sessions were revoked.
              </div>
              <div class="admin-reset-result-card">
                <div class="admin-reset-card-header">
                  <span class="admin-reset-pill">Temporary password</span>
                  <span class="muted small admin-reset-expiry-note">Expires in 2 minutes · Single use</span>
                </div>
                <div class="admin-reset-credential-box">
                  <input id="admin-reset-password" type="text" readonly class="admin-credential-input" autocomplete="off" aria-label="Generated temporary password">
                  <button type="button" class="btn-copy-icon" id="admin-password-copy" title="Copy temporary password" aria-label="Copy temporary password">
                    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M5 6H4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-1"/></svg>
                  </button>
                </div>
                <div id="admin-password-copy-feedback" class="success-box" role="status" aria-live="polite" hidden></div>
                <div class="admin-reset-copy-extra">
                  <button type="button" class="btn btn-secondary" id="admin-account-copy">
                    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M5 6H4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-1"/></svg>
                    <span>Copy account details</span>
                  </button>
                </div>
              </div>
              <div class="btn-row"><button class="btn btn-primary" id="admin-reset-done" type="button">Done</button></div>
            </div>
          </div>
        </dialog>
      </div>
      <div id="tab-audit" class="tab-panel">
        <div class="admin-section-heading"><div><h2>Audit log</h2><p>Read-only history of administrative and election activity.</p></div><button class="btn btn-secondary" id="btn-refresh-audit">Refresh</button></div>
        <label class="admin-audit-search">Search audit events<input id="admin-audit-search" type="search" placeholder="Search actor, action, election or details"></label>
        <div id="audit-list" class="table-wrap"><div class="loading-state">Loading audit events…</div></div>
      </div>
    </section>`;

  bindTabs(view);

  // ---- tabs helpers ----
  function bindTabs(view) {
    const tabs = [...view.querySelectorAll('.tab')];
    const activate = tab => {
      tabs.forEach(t => {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
        t.tabIndex = active ? 0 : -1;
      });
      view.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + tab.dataset.tab));
    };
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activate(tab));
      tab.addEventListener('keydown', ev => {
        if (!['ArrowLeft','ArrowRight','Home','End'].includes(ev.key)) return;
        ev.preventDefault();
        const next = ev.key === 'Home' ? 0 : ev.key === 'End' ? tabs.length - 1 : (index + (ev.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
        tabs[next].focus(); activate(tabs[next]);
      });
    });
  }

  // ---- org dropdowns (platform admin) ----
  async function loadOrgSelects() {
    if (state.user.role !== 'platform_admin') return;
    const data = await api('orgs');
    state.orgs = data.orgs || [];
    for (const selId of ['ne-org', 'nu-org']) {
      const sel = document.getElementById(selId);
      if (sel) {
        sel.innerHTML = state.orgs.map(o =>
          `<option value="${o.id}">${escapeHtml(o.name)} (${escapeHtml(o.slug)})</option>`).join('');
      }
    }
  }
  await loadOrgSelects();

  // ---- elections list ----
  const listEl = document.getElementById('admin-election-list');
  let adminElectionRecords = [];
  let adminUsers = [];
  let adminUsersLoaded = false;
  let adminElectionPageSize = 10;
  let adminElectionMetrics = {};
  let adminOrganizationNames = {};
  const drawAdminElections = () => {
    const q = document.getElementById('admin-election-search').value.trim().toLocaleLowerCase();
    const status = document.getElementById('admin-election-status').value;
    const sort = document.getElementById('admin-election-sort').value;
    const filtered = adminElectionRecords.filter(e => (!q || `${e.name} ${e.description || ''}`.toLocaleLowerCase().includes(q)) && (status === 'all' || e.status === status));
    filtered.sort((a,b) => sort === 'title' ? a.name.localeCompare(b.name) : (Date.parse(a.startAt || '') || 0) - (Date.parse(b.startAt || '') || 0));
    const liveAdmin = adminElectionRecords.find(e => e.status === 'open');
    if (liveAdmin) {
      state.hasLiveElection = true;
      state.liveElection = liveAdmin;
    }
    const shown = filtered.slice(0,adminElectionPageSize);
    listEl.innerHTML = shown.length ? shown.map(e => `
      <div class="election-row ${e.status === 'open' ? 'is-live' : ''}">
        <div class="election-row-main"><div class="admin-election-title-line">${e.status === 'open' ? '<span class="admin-live-indicator"><i aria-hidden="true"></i> LIVE</span>' : ''}<a href="#/admin/election/${e.id}" class="election-title">${escapeHtml(e.name)}</a></div><div class="muted small">${escapeHtml(adminOrganizationNames[e.orgId] || ('Organization ' + e.orgId))} · ${escapeHtml(e.description || 'No description')}</div><div class="muted small">${e.startAt ? new Date(e.startAt).toLocaleString() : 'No start date'} — ${e.endAt ? new Date(e.endAt).toLocaleString() : 'No end date'}</div><div class="admin-election-metrics"><span>${adminElectionMetrics[e.id] ? adminElectionMetrics[e.id].candidates : '—'} candidates</span><span>${adminElectionMetrics[e.id] ? adminElectionMetrics[e.id].eligible : '—'} eligible voters</span><span>${adminElectionMetrics[e.id] && adminElectionMetrics[e.id].votes >= 0 ? adminElectionMetrics[e.id].votes + ' votes cast' : 'Votes hidden'}</span></div></div>
        <div class="election-row-side"><span class="pill pill-${{open:'success',closed:'warn',published:'info',draft:'muted-badge',archived:'muted-badge'}[e.status] || 'muted-badge'}">${fmtStatus(e.status)}</span><a class="btn btn-secondary" href="#/admin/election/${e.id}">Manage</a>${e.status === 'draft' ? `<button class="btn btn-link btn-danger" type="button" data-delete-election="${e.id}" data-name="${escapeHtml(e.name)}">Delete</button>` : ''}</div>
      </div>`).join('') : '<div class="empty-state"><h2>No matching elections</h2><p>Change your search or status filter.</p></div>';
    if (shown.length && filtered.length > shown.length) listEl.innerHTML += '<button class="btn btn-secondary" id="admin-election-load-more">Load more</button>';
    const more = document.getElementById('admin-election-load-more');
    if (more) more.addEventListener('click',() => { adminElectionPageSize += 10; drawAdminElections(); });
    listEl.querySelectorAll('[data-delete-election]').forEach(btn => btn.addEventListener('click', async () => {
      const name = btn.dataset.name;
      if (!await confirmInApp({title:'Delete draft election?',description:`Permanently delete “${name}”? Only drafts without ballots, participation, published results, or tally records can be removed. Candidate and eligibility records for this unused draft will also be removed; audit history is retained.`,confirmLabel:'Delete election',danger:true})) return;
      btn.disabled = true;
      try { await api('elections/' + btn.dataset.deleteElection, {method:'DELETE'}); toast('Draft election deleted.'); await loadElections(); }
      catch (err) { toast(err.message, 'error'); btn.disabled = false; }
    }));
  };
  document.getElementById('admin-election-search').addEventListener('input',() => { adminElectionPageSize = 10; drawAdminElections(); });
  document.getElementById('admin-election-status').addEventListener('change',() => { adminElectionPageSize = 10; drawAdminElections(); });
  document.getElementById('admin-election-sort').addEventListener('change',() => { adminElectionPageSize = 10; drawAdminElections(); });
  async function updateAdminStats() {
    const container = document.getElementById('admin-statistics');
    const summaryRequest = api('admin/summary');
    const detailPairs = await Promise.all(adminElectionRecords.map(async e => {
      try {
        const [detail,eligible] = await Promise.all([api('elections/' + e.id),api('elections/' + e.id + '/eligibility')]);
        return {id:e.id,votes: detail.participationCount, eligible:(eligible.eligible || []).length,candidates:(detail.candidates || []).length};
      } catch (_) { return null; }
    }));
    let summary = null;
    try { summary = (await summaryRequest).summary; } catch (_) { /* keep summary unavailable */ }
    adminElectionMetrics = Object.fromEntries(detailPairs.filter(Boolean).map(x => [x.id,x]));
    const values = summary ? [summary.totalElections,summary.activeElections,summary.totalCandidates,summary.activeVoters,summary.acceptedBallots] : [null,null,null,null,null];
    const labels = ['Total Elections','Active Elections','Total Candidates','Registered Voters','Votes Cast'];
    container.innerHTML = labels.map((label,i) => `<div class="stat-card"><span>${label}</span><strong>${values[i] === null ? '—' : values[i]}</strong></div>`).join('');
    drawAdminElections();
  }
  async function loadElections() {
    try {
      try { const orgData = await api('orgs'); adminOrganizationNames = Object.fromEntries((orgData.orgs || []).map(o => [o.id,o.name])); } catch (_) { /* organization label may be unavailable */ }
      const data = await api('elections');
      adminElectionRecords = (data.elections || []).filter(e =>
        state.user.role === 'platform_admin' || e.orgId === state.user.orgId);
      drawAdminElections();
      await updateAdminStats();
    } catch (err) {
      listEl.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
    }
  }
  await loadElections();

  // ---- new election ----
  const neForm = document.getElementById('form-new-election');
  document.getElementById('btn-new-election').addEventListener('click', (ev) => {
    neForm.hidden = !neForm.hidden;
    ev.currentTarget.setAttribute('aria-expanded', String(!neForm.hidden));
    if (!neForm.hidden) neForm.querySelector('input[name="name"]').focus();
  });
  document.getElementById('ne-cancel').addEventListener('click', () => { neForm.reset(); neForm.hidden = true; document.getElementById('btn-new-election').setAttribute('aria-expanded','false'); });
  neForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(neForm);
    const errBox = document.getElementById('ne-error');
    errBox.hidden = true;
    const body = {
      name: fd.get('name'),
      description: fd.get('description') || '',
      discoverable: fd.get('discoverable') === 'on',
      showLiveResults: fd.get('showLiveResults') === 'on',
    };
    try { Object.assign(body, readSchedule(neForm)); }
    catch (err) { errBox.textContent = err.message; errBox.hidden = false; return; }
    if (state.user.role === 'platform_admin') body.orgId = Number(fd.get('orgId'));
    else body.orgId = state.user.orgId;
    const submitButton = neForm.querySelector('button[type="submit"]');
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy','true');
    submitButton.textContent = 'Creating…';
    try {
      const r = await api('elections', { method: 'POST', body });
      toast('Election created.');
      neForm.reset(); neForm.hidden = true; document.getElementById('btn-new-election').setAttribute('aria-expanded','false');
      go('#/admin/election/' + r.election.id);
    } catch (err) {
      errBox.textContent = err.message; errBox.hidden = false;
      submitButton.disabled = false;
      submitButton.removeAttribute('aria-busy');
      submitButton.textContent = 'Create election';
    }
  });

  // ---- organizations (platform admin) ----
  if (state.user.role === 'platform_admin') {
    const orgList = document.getElementById('org-list');
    const noForm = document.getElementById('form-new-org');
    document.getElementById('btn-new-org').addEventListener('click', ev => { noForm.hidden = !noForm.hidden; ev.currentTarget.setAttribute('aria-expanded',String(!noForm.hidden)); });
    document.getElementById('no-cancel').addEventListener('click', () => { noForm.reset(); noForm.hidden = true; document.getElementById('btn-new-org').setAttribute('aria-expanded','false'); });
    noForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(noForm);
      const errBox = document.getElementById('no-error');
      errBox.hidden = true;
      try {
        await api('orgs', {
          method: 'POST',
          body: {
            name: fd.get('name'), slug: fd.get('slug'),
            allowSelfRegistration: fd.get('allowSelfRegistration') === 'on'
          }
        });
        toast('Organization created.');
        noForm.reset(); noForm.hidden = true; document.getElementById('btn-new-org').setAttribute('aria-expanded','false');
        await loadOrgSelects(); await loadOrgs();
      } catch (err) {
        errBox.textContent = err.message; errBox.hidden = false;
      }
    });
    async function loadOrgs() {
      const data = await api('orgs');
      const orgs = data.orgs || [];
      orgList.innerHTML = orgs.length === 0 ? '<div class="empty-state"><h2>No organizations yet</h2><p>Create an organization to start managing its elections and users.</p></div>' :
        `<table><thead><tr><th>ID</th><th>Name</th><th>Slug</th><th>Self-registration</th><th>Actions</th></tr></thead><tbody>` +
        orgs.map(o => `<tr><td data-label="ID">${o.id}</td><td data-label="Name">${escapeHtml(o.name)}</td><td data-label="Slug"><code>${escapeHtml(o.slug)}</code></td><td data-label="Self-registration"><span class="pill ${o.allowSelfRegistration ? 'pill-success' : 'pill-muted'}">${o.allowSelfRegistration ? 'Enabled' : 'Disabled'}</span></td><td data-label="Actions"><div class="btn-row"><button class="btn btn-secondary" type="button" data-org-edit="${o.id}" aria-expanded="false" aria-controls="org-edit-${o.id}">${icon('pencil')}<span>Edit settings</span></button><button class="btn btn-danger" type="button" data-org-delete="${o.id}" data-name="${escapeHtml(o.name)}">${icon('trash')}<span>Delete</span></button></div><form id="org-edit-${o.id}" class="admin-org-edit" data-org-form="${o.id}" hidden><label>Name<input name="name" maxlength="100" value="${escapeHtml(o.name)}" required></label><label>Slug<input name="slug" maxlength="32" value="${escapeHtml(o.slug)}" required></label><label class="check-label"><input type="checkbox" name="allowSelfRegistration" ${o.allowSelfRegistration ? 'checked' : ''}> Allow self-registration</label><div class="btn-row"><button class="btn btn-primary" type="submit">${icon('save')}<span>Save settings</span></button><button class="btn btn-link" type="button" data-org-cancel="${o.id}">Cancel</button></div><div class="error-box" hidden></div></form></td></tr>`).join('') +
        '</tbody></table>';
      orgList.querySelectorAll('[data-org-edit]').forEach(button => button.addEventListener('click', () => {
        const form = document.getElementById(`org-edit-${button.dataset.orgEdit}`);
        form.hidden = !form.hidden;
        button.setAttribute('aria-expanded', String(!form.hidden));
      }));
      orgList.querySelectorAll('[data-org-delete]').forEach(button => button.addEventListener('click', async () => {
        if (!await confirmInApp({title:'Delete organization?',description:`Delete “${button.dataset.name}”? Organizations with users or elections cannot be deleted.`,confirmLabel:'Delete organization',danger:true})) return;
        button.disabled = true;
        try {
          await api(`orgs/${button.dataset.orgDelete}`, {method:'DELETE'});
          toast('Organization deleted.');
          await loadOrgs(); await loadOrgSelects();
        } catch (err) {
          const row = button.closest('tr');
          let feedback = row.querySelector('.org-delete-feedback');
          if (!feedback) { feedback = document.createElement('div'); feedback.className = 'org-delete-feedback inline-feedback inline-feedback-error'; feedback.setAttribute('role','alert'); button.parentElement.after(feedback); }
          feedback.textContent = err.message;
          button.disabled = false;
        }
      }));
      orgList.querySelectorAll('[data-org-cancel]').forEach(button => button.addEventListener('click', () => {
        const form = orgList.querySelector(`[data-org-form="${button.dataset.orgCancel}"]`);
        form.hidden = true;
        orgList.querySelector(`[data-org-edit="${button.dataset.orgCancel}"]`).setAttribute('aria-expanded','false');
      }));
      orgList.querySelectorAll('[data-org-form]').forEach(form => form.addEventListener('submit', async ev => {
        ev.preventDefault();
        const fd = new FormData(form), submit = form.querySelector('[type="submit"]'), error = form.querySelector('.error-box');
        error.hidden = true; submit.disabled = true;
        try {
          await api(`orgs/${form.dataset.orgForm}`, {method:'POST',body:{name:fd.get('name'),slug:fd.get('slug'),allowSelfRegistration:fd.get('allowSelfRegistration') === 'on'}});
          toast('Organization settings updated.'); await loadOrgs(); await loadOrgSelects();
        } catch (err) { error.textContent = err.message; error.hidden = false; }
        finally { submit.disabled = false; }
      }));
    }
    await loadOrgs();
  }

  // ---- users ----
  const userList = document.getElementById('user-list');
  const nuForm = document.getElementById('form-new-user');
  let adminUserPageSize = 10;
  const drawAdminUsers = () => {
    const liveNotice = document.getElementById('admin-users-live-alert');
    if (liveNotice) {
      const openElection = adminElectionRecords.find(e => e.status === 'open');
      if (openElection) {
        liveNotice.innerHTML = `<div class="admin-live-election-alert"><span class="admin-live-indicator"><i aria-hidden="true"></i> LIVE ELECTION</span><span>Voting is active for “<strong>${escapeHtml(openElection.name)}</strong>”. User accounts, password resets, and voter eligibility directly affect live voting.</span></div>`;
      } else {
        liveNotice.innerHTML = '';
      }
    }
    const query = document.getElementById('admin-user-search').value.trim().toLocaleLowerCase();
    const role = document.getElementById('admin-user-role').value;
    const status = document.getElementById('admin-user-status').value;
    const sort = document.getElementById('admin-user-sort').value;
    const filtered = adminUsers.filter(u => (!query || `${u.username} ${u.displayName}`.toLocaleLowerCase().includes(query)) && (role === 'all' || u.role === role) && (status === 'all' || (status === 'disabled') === !!u.disabled));
    filtered.sort((a,b) => String(a[sort] || '').localeCompare(String(b[sort] || '')));
    const shown = filtered.slice(0,adminUserPageSize);
    if (!adminUsers.length) { userList.innerHTML = '<div class="empty-state"><h2>No users available</h2></div>'; return; }
    if (!filtered.length) { userList.innerHTML = '<div class="empty-state"><h2>No matching users</h2><p>Change your search or filters.</p></div>'; return; }
    userList.innerHTML = `<table class="admin-user-table"><thead><tr><th>ID</th><th>Username</th><th>Display name</th><th>Role</th><th>Organization</th><th>Status</th><th>Actions</th></tr></thead><tbody>` +
      shown.map(u => `<tr><td data-label="ID">${u.id}</td><td data-label="Username" title="${escapeHtml(u.username)}"><strong>${escapeHtml(u.username)}</strong></td><td data-label="Display name" title="${escapeHtml(u.displayName)}">${escapeHtml(u.displayName)}</td><td data-label="Role"><span class="user-role-pill">${roleLabel(u.role)}</span></td><td data-label="Organization" title="${escapeHtml(adminOrganizationNames[u.orgId] || (u.orgId || '—'))}">${escapeHtml(adminOrganizationNames[u.orgId] || (u.orgId || '—'))}</td><td data-label="Status">${u.disabled ? '<span class="pill pill-warn">Disabled</span>' : '<span class="pill pill-success">Active</span>'}</td><td data-label="Actions">${u.id !== state.user.id ? `<div class="admin-user-actions"><button class="btn btn-secondary admin-icon-action" type="button" data-reset-user="${u.id}" title="Reset password for ${escapeHtml(u.username)}" aria-label="Reset password for ${escapeHtml(u.username)}">${icon('key')}</button><button class="btn btn-secondary admin-icon-action" type="button" data-disable="${u.id}" data-account-disabled="${u.disabled ? 'true' : 'false'}" data-name="${escapeHtml(u.username)}" title="${u.disabled ? 'Enable account' : 'Disable account'}" aria-label="${u.disabled ? 'Enable' : 'Disable'} account for ${escapeHtml(u.username)}">${icon(u.disabled ? 'userOn' : 'userOff')}</button>${u.role !== 'platform_admin' ? `<button class="btn btn-danger admin-icon-action" type="button" data-delete-user="${u.id}" data-name="${escapeHtml(u.username)}" ${u.disabled ? 'title="Delete account" aria-label="Delete account for ' + escapeHtml(u.username) + '"' : 'disabled title="Disable this account before deleting it" aria-label="Delete account for ' + escapeHtml(u.username) + '. Disable this account first."'}>${icon('trash')}</button>` : ''}</div>` : '<span class="muted small">Current account</span>'}</td></tr>`).join('') + '</tbody></table>';
    if (filtered.length > shown.length) userList.innerHTML += '<button class="btn btn-secondary" id="admin-user-load-more">Load more</button>';
    const more = document.getElementById('admin-user-load-more');
    if (more) more.addEventListener('click',() => { adminUserPageSize += 10; drawAdminUsers(); });
    userList.querySelectorAll('[data-delete-user]').forEach(btn => btn.addEventListener('click', async () => {
      const name = btn.dataset.name;
      if (!await confirmInApp({title:'Delete account?',description:`Remove disabled account “${name}”? The account will disappear from user management and all sessions will be revoked. Election eligibility, participation, ballots, results and audit history will be retained. This cannot be undone.`,confirmLabel:'Delete account',danger:true})) return;
      btn.disabled = true;
      try {
        const result = await api('users/' + btn.dataset.deleteUser, {method:'DELETE'});
        adminUsers = adminUsers.filter(u => String(u.id) !== String(btn.dataset.deleteUser));
        drawAdminUsers();
        toast(result.recordsRetained ? 'Account removed. Linked election records were retained.' : 'Account deleted.');
        await loadUsers();
      }
      catch (err) { toast(err.message, 'error'); btn.disabled = false; }
    }));
    userList.querySelectorAll('[data-disable]').forEach(btn => btn.addEventListener('click',async () => {
      const disable = btn.dataset.accountDisabled !== 'true';
      if (!await confirmInApp({title:(disable ? 'Disable' : 'Enable')+' account?',description:`${disable ? 'Disable' : 'Enable'} account “${btn.getAttribute('data-name')}”?`,confirmLabel:disable?'Disable account':'Enable account',danger:disable})) return;
      try { await api('users/' + btn.getAttribute('data-disable') + '/disable',{method:'POST',body:{disabled:disable}}); await loadUsers(); }
      catch (err) { toast(err.message,'error'); }
    }));
    userList.querySelectorAll('[data-reset-user]').forEach(btn => btn.addEventListener('click', () => openPasswordReset(btn.dataset.resetUser, btn)));
  };

  const resetDialog = document.getElementById('admin-password-dialog');
  const resetInitialView = document.getElementById('admin-reset-initial-view');
  const resetSuccessView = document.getElementById('admin-reset-success-view');
  const resetConfirmCheckbox = document.getElementById('admin-reset-confirm');
  const resetSubmitBtn = document.getElementById('btn-admin-do-reset');
  const resetPassword = document.getElementById('admin-reset-password');
  const resetFeedback = document.getElementById('admin-password-feedback');
  const resetCopyFeedback = document.getElementById('admin-password-copy-feedback');
  let resetTarget = null;
  let resetOpener = null;
  const resetMessage = (element, message) => { element.textContent = message; element.hidden = !message; };

  function openPasswordReset(userId, opener) {
    resetTarget = adminUsers.find(u => String(u.id) === String(userId));
    if (!resetTarget) return;
    resetOpener = opener;
    resetInitialView.hidden = false;
    resetSuccessView.hidden = true;
    resetConfirmCheckbox.checked = false;
    resetSubmitBtn.disabled = false;
    resetSubmitBtn.textContent = 'Reset password';
    resetPassword.value = '';
    resetPassword.type = 'text';
    document.getElementById('admin-reset-username').textContent = resetTarget.username;
    document.getElementById('admin-reset-account-status').textContent = `${roleLabel(resetTarget.role)} · ${resetTarget.disabled ? 'Disabled' : 'Active'}`;
    resetMessage(resetFeedback, ''); resetMessage(resetCopyFeedback, '');
    resetDialog.showModal();
    resetConfirmCheckbox.focus();
  }

  function generateSecureTemporaryPassword(length = 16) {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const all = upper + lower + digits;
    const n = all.length;
    const limit = 256 - (256 % n);
    const randomChar = () => {
      while (true) {
        const buf = new Uint8Array(4);
        window.crypto.getRandomValues(buf);
        for (let i = 0; i < buf.length; i++) {
          if (buf[i] < limit) return all[buf[i] % n];
        }
      }
    };
    while (true) {
      let pwd = '';
      for (let i = 0; i < length; i++) {
        if ((i === 4 || i === 9) && length >= 12) {
          pwd += '-';
        } else {
          pwd += randomChar();
        }
      }
      const hasUpper = /[A-Z]/.test(pwd);
      const hasLower = /[a-z]/.test(pwd);
      const hasDigit = /[0-9]/.test(pwd);
      const hasSymbol = /-/.test(pwd);
      if (hasUpper && hasLower && hasDigit && hasSymbol) {
        return pwd;
      }
    }
  }

  const copyResetText = async value => {
    resetMessage(resetFeedback, ''); resetMessage(resetCopyFeedback, '');
    if (!value) return;
    try {
      if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('Clipboard access is unavailable.');
      await navigator.clipboard.writeText(value);
      resetMessage(resetCopyFeedback, 'Copied to clipboard!');
    } catch (_) {
      resetPassword.focus(); resetPassword.select();
      resetMessage(resetCopyFeedback, 'Password selected — press Ctrl+C to copy.');
    }
  };

  document.getElementById('admin-password-copy').addEventListener('click', () => copyResetText(resetPassword.value));
  document.getElementById('admin-account-copy').addEventListener('click', () => {
    if (!resetTarget) return;
    copyResetText(`Username: ${resetTarget.username}\nTemporary password: ${resetPassword.value}`);
  });

  resetSubmitBtn.addEventListener('click', async () => {
    if (!resetTarget) return;
    if (!resetConfirmCheckbox.checked) {
      resetMessage(resetFeedback, 'Please check the box to confirm session revocation and reset.');
      resetConfirmCheckbox.focus();
      return;
    }
    resetMessage(resetFeedback, '');
    resetSubmitBtn.disabled = true;
    resetSubmitBtn.textContent = 'Resetting…';
    try {
      const generated = generateSecureTemporaryPassword(16);
      await api(`users/${resetTarget.id}/password`, {method:'POST', body:{password: generated}});
      resetPassword.value = generated;
      resetPassword.type = 'text';
      resetInitialView.hidden = true;
      resetSuccessView.hidden = false;
      document.getElementById('admin-password-copy').focus();
    } catch (err) {
      resetMessage(resetFeedback, err.message);
      resetSubmitBtn.disabled = false;
      resetSubmitBtn.textContent = 'Reset password';
    }
  });

  document.getElementById('admin-password-cancel').addEventListener('click', () => resetDialog.close());
  document.getElementById('admin-reset-done').addEventListener('click', () => resetDialog.close());
  resetDialog.addEventListener('close', () => {
    resetInitialView.hidden = false; resetSuccessView.hidden = true;
    resetConfirmCheckbox.checked = false; resetPassword.value = '';
    resetMessage(resetFeedback, ''); resetMessage(resetCopyFeedback, ''); resetTarget = null;
    if (resetOpener && resetOpener.isConnected) resetOpener.focus();
    resetOpener = null;
  });
  ['admin-user-search','admin-user-role','admin-user-status','admin-user-sort'].forEach(id => {
    document.getElementById(id).addEventListener(id === 'admin-user-search' ? 'input' : 'change',drawAdminUsers);
  });
  document.getElementById('btn-new-user').addEventListener('click', ev => { nuForm.hidden = !nuForm.hidden; ev.currentTarget.setAttribute('aria-expanded',String(!nuForm.hidden)); });
  document.getElementById('nu-cancel').addEventListener('click', () => { nuForm.reset(); nuForm.hidden = true; document.getElementById('btn-new-user').setAttribute('aria-expanded','false'); });
  nuForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(nuForm);
    const errBox = document.getElementById('nu-error');
    errBox.hidden = true;
    const body = {
      username: fd.get('username'),
      displayName: fd.get('displayName') || fd.get('username'),
      role: fd.get('role'),
      password: fd.get('password'),
    };
    if (state.user.role === 'platform_admin') body.orgId = Number(fd.get('orgId') || 0);
    try {
      await api('users', { method: 'POST', body });
      toast('User created.');
      nuForm.reset(); nuForm.hidden = true; document.getElementById('btn-new-user').setAttribute('aria-expanded','false');
      await loadUsers();
    } catch (err) {
      errBox.textContent = err.message; errBox.hidden = false;
    }
  });
  async function loadUsers() {
    try {
      const data = await api('users');
      const users = data.users || [];
      adminUsers = users;
      adminUsersLoaded = true;
      await updateAdminStats();
      drawAdminUsers();
    } catch (err) {
      userList.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
    }
  }
  await loadUsers();

  // ---- audit ----
  const auditList = document.getElementById('audit-list');
  let auditEntries = [];
  const drawAudit = () => {
    const term = document.getElementById('admin-audit-search').value.trim().toLocaleLowerCase();
    const entries = auditEntries.filter(e => !term || `${e.ts} ${e.actor} ${e.action} ${e.electionId || ''} ${e.detail || ''}`.toLocaleLowerCase().includes(term));
    auditList.innerHTML = entries.length === 0 ? `<div class="empty-state"><h2>${auditEntries.length ? 'No matching audit events' : 'No audit events yet'}</h2><p>${auditEntries.length ? 'Try another search term.' : 'Administrative and election activity will appear here.'}</p></div>` :
        `<table><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Election</th><th>Detail</th></tr></thead><tbody>` +
        entries.map(e => `<tr><td><time datetime="${escapeHtml(e.ts)}">${escapeHtml(new Date(e.ts).toLocaleString())}</time></td><td>${escapeHtml(e.actor)}</td><td><span class="audit-action">${escapeHtml(e.action.replaceAll('_',' ').toLocaleLowerCase().replace(/\b\w/g,c => c.toLocaleUpperCase()))}</span></td><td>${e.electionId || '—'}</td><td>${escapeHtml(e.detail || '')}</td></tr>`).join('') +
        '</tbody></table>';
  };
  async function loadAudit() {
    try {
      const data = await api('audit');
      auditEntries = data.entries || [];
      drawAudit();
    } catch (err) {
      auditList.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
    }
  }
  document.getElementById('admin-audit-search').addEventListener('input', drawAudit);
  document.getElementById('btn-refresh-audit').addEventListener('click', loadAudit);
  await loadAudit();
  state.adminRefreshTimer = setInterval(() => {
    if (state.view === 'admin') loadElections();
  }, 30000);
}

// ---------------------------------------------------------------------------
// Views: admin election management
// ---------------------------------------------------------------------------

async function renderAdminElection(view) {
  if (!state.user || (state.user.role !== 'platform_admin' && state.user.role !== 'org_admin')) {
    go('#/elections'); return;
  }
  view.innerHTML = '<section class="card"><div class="empty">Loading…</div></section>';
  let e;
  try {
    e = await api('elections/' + state.params.id);
    if (!(state.user.role === 'platform_admin' || e.orgId === state.user.orgId)) {
      throw new Error('You do not administer this election');
    }
  } catch (err) {
    view.innerHTML = `<section class="card"><h2>Election unavailable</h2>
      <p class="muted">${escapeHtml(err.message)}</p><a class="btn btn-secondary" href="#/admin">← Back</a></section>`;
    return;
  }

  let eligibleUsers = [];
  try {
    const eligibilityData = await api('elections/' + e.id + '/eligibility');
    eligibleUsers = eligibilityData.eligible || [];
  } catch (err) {
    // The backend remains authoritative; failure to load this detail must not
    // block other election management actions.
    console.warn('Could not load election eligibility summary:', err.message);
  }
  let candidateCount = (e.candidates || []).length;
  const startNotReached = () => {
    const startAtMs = Date.parse(e.startAt || '');
    return Number.isFinite(startAtMs) && startAtMs > Date.now();
  };
  const canOpenByCurrentRules = () => candidateCount > 0 && !startNotReached();
  const statusGuidance = {
    draft: 'Prepare the details, options, and voter list. Opening locks election configuration.',
    open: 'Voting is accepting ballots from eligible voters. Close the election when voting ends.',
    closed: 'Voting has ended. Publishing runs the tally and makes results available after integrity checks pass.',
    published: 'Results are published. Archive when this election is ready to leave active administration.',
    archived: 'This election is retained as a historical record. No further lifecycle actions are available.'
  }[e.status] || '';
  const lifecycleSteps = ['draft', 'open', 'closed', 'published', 'archived'];
  const lifecycleRank = lifecycleSteps.indexOf(e.status);
  const dateLabel = value => readableElectionDate(value);
  const readinessMarkup = () => `<h4 id="readiness-title">Opening checklist</h4>
    <ul class="readiness-list">
      <li class="is-ready">Election name saved</li>
      <li class="${candidateCount > 0 ? 'is-ready' : 'is-blocked'}">${candidateCount > 0 ? `${candidateCount} candidate or option${candidateCount === 1 ? '' : 's'} added` : 'Add at least one candidate or option before opening'}</li>
      <li class="${eligibleUsers.length > 0 ? 'is-ready' : 'is-note'}">${eligibleUsers.length > 0 ? `${eligibleUsers.length} eligible voter${eligibleUsers.length === 1 ? '' : 's'} assigned` : 'No eligible voters assigned; eligibility is optional, but nobody can vote until added to the voter list'}</li>
      <li class="${startNotReached() ? 'is-blocked' : 'is-ready'}">${e.startAt ? (startNotReached() ? `Scheduled to open ${escapeHtml(dateLabel(e.startAt))}` : `Opening time reached: ${escapeHtml(dateLabel(e.startAt))}`) : 'No start time set; you can open when ready'}</li>
      <li class="${canOpenByCurrentRules() ? 'is-ready' : 'is-blocked'}">${canOpenByCurrentRules() ? 'Ready to open under current election rules' : 'Not ready to open yet; complete the blocking items above'}</li>
    </ul>`;
  const refreshReadiness = () => {
    const panel = document.getElementById('readiness-panel');
    if (panel) panel.innerHTML = readinessMarkup();
    const openAction = document.querySelector('[data-transition="open"]');
    if (openAction) openAction.disabled = !canOpenByCurrentRules();
  };

  const lifecycleButtons = [];
  if (e.status === 'draft') {
    lifecycleButtons.push(['open', 'Open election', 'btn-primary', 'Open this election and begin accepting ballots?']);
    lifecycleButtons.push(['archived', 'Archive draft', 'btn-secondary', 'Archive this draft? It will be removed from public discovery and retained in the records. This cannot be reversed.']);
  }
  if (e.status === 'open') lifecycleButtons.push(['closed', 'Close election', 'btn-danger', 'Close the election? No further ballots will be accepted.']);
  if (e.status === 'closed') lifecycleButtons.push(['published', 'Publish results', 'btn-primary', 'Calculate and publish aggregate results? This makes results publicly visible.']);
  if (e.status === 'published') lifecycleButtons.push(['archived', 'Archive election', 'btn-secondary', 'Archive this election?']);

  view.innerHTML = `
    <section class="card admin-election-detail role-election-management">
      <header class="page-head-inline election-admin-heading">
        <h2>${escapeHtml(e.name)}</h2>
        ${e.status === 'open'
          ? '<span class="admin-live-indicator"><i aria-hidden="true"></i> LIVE</span>'
          : `<span class="pill pill-${{closed:'warn',published:'info',draft:'muted-badge',archived:'muted-badge'}[e.status] || 'muted-badge'}">${fmtStatus(e.status)}</span>`}
        <a class="btn btn-link" href="#/admin">← All elections</a>
      </header>
      <p class="muted">${escapeHtml(e.description || 'No election description has been added.')}</p>

      <nav class="tabs election-admin-tabs" role="tablist" aria-label="Election management sections">
        <button class="tab active" id="tab-button-lifecycle" data-tab="lifecycle" aria-controls="tab-lifecycle" aria-selected="true" role="tab" tabindex="0">Lifecycle</button>
        <button class="tab" id="tab-button-config" data-tab="config" aria-controls="tab-config" aria-selected="false" role="tab" tabindex="-1">Configuration</button>
        <button class="tab" id="tab-button-candidates" data-tab="candidates" aria-controls="tab-candidates" aria-selected="false" role="tab" tabindex="-1">Candidates</button>
        <button class="tab" id="tab-button-eligibility" data-tab="eligibility" aria-controls="tab-eligibility" aria-selected="false" role="tab" tabindex="-1">Voter list</button>
        <button class="tab" id="tab-button-admresults" data-tab="admresults" aria-controls="tab-admresults" aria-selected="false" role="tab" tabindex="-1">Results</button>
      </nav>

      <div id="tab-lifecycle" class="tab-panel active" role="tabpanel" aria-labelledby="tab-button-lifecycle" tabindex="0">
        <div class="lifecycle-intro"><div><h3>Election lifecycle</h3><p>${escapeHtml(statusGuidance)}</p></div><span class="lifecycle-current">Current status: <strong>${fmtStatus(e.status)}</strong></span></div>
        <ol class="lifecycle-track" aria-label="Election progress">
          ${lifecycleSteps.map((step, index) => `<li class="${index < lifecycleRank ? 'is-complete' : ''} ${index === lifecycleRank ? 'is-current' : ''}"><span>${fmtStatus(step)}</span></li>`).join('')}
        </ol>
        ${e.status === 'draft' ? `<section class="readiness-panel" id="readiness-panel" aria-labelledby="readiness-title">${readinessMarkup()}</section>` : ''}
        <div class="btn-row" id="lifecycle-buttons">
          ${lifecycleButtons.map(([s, label, cls, confirmMsg]) =>
            `<button class="btn ${cls}" data-transition="${s}" data-confirm="${escapeHtml(confirmMsg)}" ${s === 'open' && !canOpenByCurrentRules() ? 'disabled' : ''}>${label}</button>`).join('')}
          ${lifecycleButtons.length === 0 ? '<div class="empty">This election has no further lifecycle actions.</div>' : ''}
        </div>
        <div class="error-box" id="lifecycle-error" role="alert" aria-live="polite" hidden></div>
        ${(e.status === 'published' || e.status === 'archived') ? `
        <section class="danger-zone" aria-labelledby="danger-zone-title">
          <div>
            <h3 id="danger-zone-title">Permanent deletion</h3>
            <p>Remove this posted election and its candidates, voter-list entries, participation records, ballots and stored tally results. A sanitized audit snapshot (aggregate counts only) is retained. This cannot be undone.</p>
          </div>
          <button class="btn btn-danger" id="btn-purge-election" type="button">Permanently delete election</button>
        </section>` : ''}
      </div>

      <div id="tab-config" class="tab-panel" role="tabpanel" aria-labelledby="tab-button-config" tabindex="0">
        <h3>Configuration (draft only)</h3>
        ${e.status === 'draft' ? '' : '<div class="banner banner-muted">Configuration is locked after an election is opened. The saved details are shown below.</div>'}
        <form id="form-election-config" class="stack-form">
          <label>Name<input type="text" name="name" value="${escapeHtml(e.name)}" maxlength="200" required></label>
          <label>Description<textarea name="description" rows="2" maxlength="2000">${escapeHtml(e.description || '')}</textarea></label>
          <label class="check-label">
            <input type="checkbox" name="discoverable" ${e.discoverable ? 'checked' : ''}>
            List election publicly for visitors
          </label>
          <label class="check-label">
            <input type="checkbox" name="showLiveResults" ${e.showLiveResults ? 'checked' : ''}>
            Show live vote totals while the election is open
          </label>
          <div class="form-row">
            <label>Start date<input type="datetime-local" name="startAt" value="${escapeHtml(utcToLocalInput(e.startAt))}"></label>
            <label>End date<input type="datetime-local" name="endAt" value="${escapeHtml(utcToLocalInput(e.endAt))}"></label>
          </div>
          <div class="btn-row"><button type="submit" class="btn btn-primary">Save configuration</button></div>
          <div class="error-box" id="cfg-error" hidden></div>
        </form>
      </div>

      <div id="tab-candidates" class="tab-panel" role="tabpanel" aria-labelledby="tab-button-candidates" tabindex="0">
        <h3>Candidates / ballot options</h3>
        <p class="muted small">Add every option and check the spelling and descriptions before opening. Candidate details become fixed after opening.</p>
        ${e.status === 'draft' ? `
        <form id="form-add-candidate" class="stack-form panel">
          <div class="form-row">
            <label>Name<input type="text" name="name" maxlength="200" required></label>
            <label>Party / affiliation<input type="text" name="party" maxlength="200"></label>
          </div>
          <label>Description<input type="text" name="description" maxlength="2000"></label>
          <div class="btn-row"><button type="submit" class="btn btn-primary">Add candidate or option</button></div>
          <div class="error-box" id="cand-error" hidden></div>
        </form>` : '<div class="banner banner-muted">Candidates can only be changed while the election is a draft.</div>'}
        <div id="candidate-list" class="table-wrap"><div class="empty">Loading…</div></div>
      </div>

      <div id="tab-eligibility" class="tab-panel" role="tabpanel" aria-labelledby="tab-button-eligibility" tabindex="0">
        <h3>Voter list</h3>
        <p class="muted small">Only users on this list can cast a ballot.
        Eligibility and ballots are stored separately: the voter list never
        records any choice.</p>
        ${e.status === 'draft' ? `<form id="form-eligibility" class="inline-form panel">
          <label>Voter username<input type="text" name="username" autocomplete="username" required></label>
          <button type="submit" class="btn btn-primary">Add to voter list</button>
        </form>` : '<div class="banner banner-muted">Eligibility can only be changed while this election is a draft.</div>'}
        <div class="error-box" id="elig-error" hidden></div>
        <div id="eligibility-list" class="table-wrap"><div class="empty">Loading…</div></div>
      </div>

      <div id="tab-admresults" class="tab-panel" role="tabpanel" aria-labelledby="tab-button-admresults" tabindex="0">
        <h3>Results</h3>
        <p class="muted">Publishing from the Lifecycle tab runs the tally once and checks its internal consistency. Viewing results only reads the stored tally.</p>
        ${e.status === 'closed' ? '<div class="banner banner-info">Voting has ended. Publish results from the Lifecycle tab when ready.</div>' : ''}
        ${e.resultsPublic && (e.status === 'published' || e.status === 'archived') ? `<div class="btn-row"><a class="btn btn-primary" href="#/results/${e.id}">View published results</a><a class="btn btn-secondary" href="/api/elections/${e.id}/results.csv">Download CSV report</a></div><div id="tally-output" class="table-wrap"><div class="empty">Loading saved tally…</div></div>` : '<div class="empty">Results are not published for this election.</div>'}
      </div>

      <dialog id="purge-election-dialog" class="admin-password-dialog purge-election-dialog" aria-labelledby="purge-dialog-title">
        <form id="purge-election-form" class="admin-password-form">
          <header>
            <p class="section-kicker">Danger zone</p>
            <h2 id="purge-dialog-title">Permanently delete election</h2>
            <p>This permanently removes <strong>${escapeHtml(e.name)}</strong> and its election records. A sanitized audit snapshot is retained. This cannot be undone.</p>
          </header>
          <label for="purge-confirm-name">Type the election name to confirm <code>${escapeHtml(e.name)}</code></label>
          <input id="purge-confirm-name" name="confirmName" type="text" autocomplete="off" spellcheck="false" required>
          <label class="check-label admin-reset-confirm"><input id="purge-acknowledge" type="checkbox" required> I understand this permanently deletes the election records and that only a sanitized audit snapshot is retained.</label>
          <div id="purge-feedback" class="error-box" role="alert" aria-live="polite" hidden></div>
          <div class="btn-row"><button class="btn btn-danger" type="submit" id="purge-submit" disabled>Delete permanently</button><button class="btn btn-link" id="purge-cancel" type="button">Cancel</button></div>
        </form>
      </dialog>
    </section>`;

  bindTabs(view);
  function bindTabs(view) {
    const tabs = [...view.querySelectorAll('.election-admin-tabs .tab')];
    const activate = tab => {
      tabs.forEach(t => {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
        t.tabIndex = active ? 0 : -1;
      });
      view.querySelectorAll('.tab-panel').forEach(p =>
        p.classList.toggle('active', p.id === 'tab-' + tab.getAttribute('data-tab')));
    };
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activate(tab));
      tab.addEventListener('keydown', ev => {
        if (!['ArrowLeft','ArrowRight','Home','End'].includes(ev.key)) return;
        ev.preventDefault();
        const next = ev.key === 'Home' ? 0 : ev.key === 'End' ? tabs.length - 1
          : (index + (ev.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
        tabs[next].focus(); activate(tabs[next]);
      });
    });
  }

  // Permanent deletion of a posted election. The server repeats every check;
  // this dialog exists to make the irreversible action deliberate and clear.
  const purgeDialog = document.getElementById('purge-election-dialog');
  const purgeForm = document.getElementById('purge-election-form');
  const purgeName = document.getElementById('purge-confirm-name');
  const purgeAck = document.getElementById('purge-acknowledge');
  const purgeSubmit = document.getElementById('purge-submit');
  const purgeFeedback = document.getElementById('purge-feedback');
  let purgeOpener = null;
  const updatePurgeSubmit = () => {
    purgeSubmit.disabled = !(purgeName.value === e.name && purgeAck.checked);
  };
  const purgeButton = document.getElementById('btn-purge-election');
  if (purgeButton) {
    purgeButton.addEventListener('click', () => {
      purgeOpener = purgeButton;
      purgeForm.reset();
      purgeFeedback.hidden = true;
      purgeSubmit.disabled = true;
      purgeDialog.showModal();
      purgeName.focus();
    });
  }
  purgeName.addEventListener('input', updatePurgeSubmit);
  purgeAck.addEventListener('change', updatePurgeSubmit);
  document.getElementById('purge-cancel').addEventListener('click', () => purgeDialog.close());
  purgeDialog.addEventListener('close', () => {
    purgeForm.reset();
    purgeFeedback.hidden = true;
    if (purgeOpener && purgeOpener.isConnected) purgeOpener.focus();
    purgeOpener = null;
  });
  purgeForm.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (purgeName.value !== e.name || !purgeAck.checked) {
      purgeFeedback.textContent = 'Type the exact election name and confirm that you understand this cannot be undone.';
      purgeFeedback.hidden = false;
      return;
    }
    purgeSubmit.disabled = true;
    purgeSubmit.setAttribute('aria-busy','true');
    purgeFeedback.hidden = true;
    try {
      await api('elections/' + e.id + '/purge', {
        method: 'POST',
        body: { confirmName: purgeName.value, acknowledgeIrreversible: true }
      });
      purgeDialog.close();
      toast('Election permanently deleted. A sanitized audit snapshot was retained.');
      go('#/admin');
    } catch (err) {
      purgeFeedback.textContent = err.message;
      purgeFeedback.hidden = false;
      purgeSubmit.disabled = false;
      purgeSubmit.removeAttribute('aria-busy');
    }
  });

  // Lifecycle transitions
  view.querySelectorAll('[data-transition]').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!await confirmInApp({title:({closed:'Close voting?',published:'Publish results?',archived:'Archive election?',open:'Open voting?'})[btn.getAttribute('data-transition')] || 'Confirm election update',description:btn.getAttribute('data-confirm'),confirmLabel:({closed:'Close voting',published:'Publish results',archived:'Archive election',open:'Open election'})[btn.getAttribute('data-transition')] || 'Confirm',danger:['closed','archived'].includes(btn.getAttribute('data-transition'))})) return;
      const errBox = document.getElementById('lifecycle-error');
      errBox.hidden = true;
      try {
        const nextStatus = btn.getAttribute('data-transition');
        await api('elections/' + e.id + '/status', {
          method: 'POST', body: { status: nextStatus }
        });
        toast(({open:'Election opened.',closed:'Voting closed.',published:'Results published.',archived:'Election archived.'})[nextStatus] || 'Election updated.');
        renderAdminElection(view);
      } catch (err) {
        const target = btn.getAttribute('data-transition');
        if (target === 'open' && candidateCount === 0) {
          errBox.textContent = 'Add at least one candidate or ballot option before opening this election.';
        } else if (target === 'open' && startNotReached()) {
          errBox.textContent = `The scheduled opening time has not arrived. Voting is scheduled to open ${dateLabel(e.startAt)}.`;
        } else if (target === 'published') {
          errBox.textContent = 'Results could not be published. Confirm the election is still closed. If it is, the tally integrity check may have failed; no results were published.';
        } else {
          errBox.textContent = `This election could not be moved from ${fmtStatus(e.status)} to the requested status. Refresh the page and check the current status.`;
        }
        errBox.hidden = false;
      }
    });
  });

  // Config
  const cfgForm = document.getElementById('form-election-config');
  if (e.status !== 'draft') cfgForm.querySelectorAll('input,textarea,button').forEach(control => { control.disabled = true; });
  cfgForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(cfgForm);
    const errBox = document.getElementById('cfg-error');
    errBox.hidden = true;
    try {
      const schedule = readSchedule(cfgForm);
      const submitButton = cfgForm.querySelector('button[type="submit"]');
      submitButton.disabled = true;
      submitButton.setAttribute('aria-busy','true');
      submitButton.textContent = 'Saving…';
      const saved = await api('elections/' + e.id, {
        method: 'POST',
        body: {
          name: fd.get('name'),
          description: fd.get('description') || '',
          discoverable: fd.get('discoverable') === 'on',
          showLiveResults: fd.get('showLiveResults') === 'on',
          ...schedule,
        }
      });
      e = saved.election;
      refreshReadiness();
      toast('Configuration saved.');
      submitButton.disabled = false;
      submitButton.removeAttribute('aria-busy');
      submitButton.textContent = 'Save configuration';
    } catch (err) {
      errBox.textContent = err.message; errBox.hidden = false;
      const submitButton = cfgForm.querySelector('button[type="submit"]');
      submitButton.disabled = false;
      submitButton.removeAttribute('aria-busy');
      submitButton.textContent = 'Save configuration';
    }
  });

  // Candidates
  const candList = document.getElementById('candidate-list');
  async function loadCandidates() {
    const data = await api('elections/' + e.id + '/candidates');
    const cands = data.candidates || [];
    candidateCount = cands.length;
    refreshReadiness();
    candList.innerHTML = cands.length === 0 ? '<div class="empty">No ballot options yet.</div>' :
      `<table><thead><tr><th>#</th><th>Name</th><th>Party</th><th>Description</th>${e.status === 'draft' ? '<th>Actions</th>' : ''}</tr></thead><tbody>` +
      cands.map(c => `<tr><td>${c.position}</td><td>${escapeHtml(c.name)}</td><td>${escapeHtml(c.party || '—')}</td><td>${escapeHtml(c.description || '—')}</td>` +
      (e.status === 'draft' ? `<td><div class="candidate-admin-actions"><button class="btn btn-secondary" type="button" data-edit="${c.id}" aria-expanded="false">${icon('pencil')}<span>Edit</span></button><button class="btn btn-link btn-danger" data-remove="${c.id}" data-name="${escapeHtml(c.name)}">${icon('trash')}<span>Remove</span></button></div><form class="candidate-edit-form" data-edit-form="${c.id}" hidden><label>Name<input name="name" maxlength="200" value="${escapeHtml(c.name)}" required></label><label>Party / affiliation<input name="party" maxlength="200" value="${escapeHtml(c.party)}"></label><label>Description<textarea name="description" maxlength="2000" rows="3">${escapeHtml(c.description)}</textarea></label><div class="btn-row"><button class="btn btn-primary" type="submit">${icon('save')}<span>Save changes</span></button></div></form></td>` : '') + '</tr>').join('') +
      '</tbody></table>';
    candList.querySelectorAll('[data-edit]').forEach(btn => {
      btn.addEventListener('click', () => {
        const form = candList.querySelector(`[data-edit-form="${btn.getAttribute('data-edit')}"]`);
        if (!form) return;
        form.hidden = !form.hidden;
        btn.setAttribute('aria-expanded', String(!form.hidden));
        if (!form.hidden) form.querySelector('input[name="name"]').focus();
      });
    });
    candList.querySelectorAll('[data-edit-form]').forEach(form => {
      form.addEventListener('submit', async ev => {
        ev.preventDefault();
        const fd = new FormData(form);
        const button = form.querySelector('button[type="submit"]');
        if (button.disabled) return;
        button.disabled = true;
        try {
          await api(`elections/${e.id}/candidates/${form.getAttribute('data-edit-form')}`, {
            method: 'POST', body: { name: fd.get('name'), party: fd.get('party') || '', description: fd.get('description') || '' }
          });
          toast('Candidate updated.');
          await loadCandidates();
        } catch (err) {
          toast(err.message, 'error');
          button.disabled = false;
        }
      });
    });
    candList.querySelectorAll('[data-remove]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!await confirmInApp({title:'Remove candidate or option?',description:`Remove “${btn.getAttribute('data-name')}” from this draft election?`,confirmLabel:'Remove',danger:true})) return;
        try {
          await api('elections/' + e.id + '/candidates/remove', {
            method: 'POST', body: { candidateId: Number(btn.getAttribute('data-remove')) }
          });
          toast('Candidate removed.');
          await loadCandidates();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
  }
  const candForm = document.getElementById('form-add-candidate');
  if (candForm) {
    candForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(candForm);
      const errBox = document.getElementById('cand-error');
      errBox.hidden = true;
      try {
        await api('elections/' + e.id + '/candidates', {
          method: 'POST',
          body: { name: fd.get('name'), party: fd.get('party') || '',
                  description: fd.get('description') || '' }
        });
        candForm.reset();
        toast('Candidate added.');
        await loadCandidates();
      } catch (err) {
        errBox.textContent = err.message; errBox.hidden = false;
      }
    });
  }
  await loadCandidates();

  // Eligibility
  const eligList = document.getElementById('eligibility-list');
  async function loadEligibility() {
    const data = await api('elections/' + e.id + '/eligibility');
    const users = data.eligible || [];
    eligibleUsers = users;
    refreshReadiness();
    eligList.innerHTML = users.length === 0 ? '<div class="empty">No voters on the list yet. Add users who should be allowed to vote in this election.</div>' :
      `<table><thead><tr><th>ID</th><th>Username</th><th>Display name</th>${e.status === 'draft' ? '<th>Actions</th>' : ''}</tr></thead><tbody>` +
      users.map(u => `<tr><td>${u.id}</td><td>${escapeHtml(u.username)}</td><td>${escapeHtml(u.displayName)}</td>
        ${e.status === 'draft' ? `<td><button class="btn btn-link btn-danger" data-revoke="${u.id}">${icon('trash')}<span>Remove</span></button></td>` : ''}</tr>`).join('') +
      '</tbody></table>';
    eligList.querySelectorAll('[data-revoke]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!await confirmInApp({title:'Remove voter from this election?',description:'This voter will no longer be eligible to participate in this draft election.',confirmLabel:'Remove voter',danger:true})) return;
        try {
          await api('elections/' + e.id + '/eligibility', {
            method: 'POST', body: { userId: Number(btn.getAttribute('data-revoke')), action: 'revoke' }
          });
          toast('Voter removed from this election.');
          await loadEligibility();
        } catch (err) { toast(err.message, 'error'); }
      });
    });
  }
  const eligForm = document.getElementById('form-eligibility');
  if (eligForm) eligForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(eligForm);
    const errBox = document.getElementById('elig-error');
    errBox.hidden = true;
    try {
      await api('elections/' + e.id + '/eligibility', {
        method: 'POST', body: { username: fd.get('username'), action: 'grant' }
      });
      eligForm.reset();
      toast('Voter added to this election.');
      await loadEligibility();
    } catch (err) {
      errBox.textContent = err.message; errBox.hidden = false;
    }
  });
  await loadEligibility();

  // Results tab is read-only; the lifecycle publication action owns tallying.
  const tallyOutput = document.getElementById('tally-output');
  if (tallyOutput) {
    try {
      const data = await api('elections/' + e.id + '/results');
      tallyOutput.innerHTML = `
        <table><thead><tr><th>Candidate or option</th><th>Votes</th><th>Share</th></tr></thead><tbody>
        ${data.results.map(c => `<tr><td>${escapeHtml(c.name)}</td><td>${c.votes}</td><td>${Number(c.percentage || 0).toFixed(1)}%</td></tr>`).join('')}</tbody></table>
        <p class="muted small">Valid ballots: ${data.totalBallots} · Participation records: ${data.totalParticipations} ·
        Tally integrity: ${data.integrityOk ? 'Passed' : 'Check failed'}</p>`;
    } catch (err) {
      tallyOutput.innerHTML = `<div class="error-box" role="alert">Published results could not be loaded. ${escapeHtml(err.message)}</div>`;
    }
  }
}

// ---------------------------------------------------------------------------
// Views: observer
// ---------------------------------------------------------------------------

async function renderObserver(view) {
  if (!state.user || state.user.role !== 'observer') { go('#/elections'); return; }
  view.innerHTML = `
    <section class="card role-dashboard observer-dashboard">
      <header class="dashboard-welcome observer-welcome"><div><p class="section-kicker">Observer workspace</p><h1>Election oversight</h1><p>Review election status and your organization’s audit trail. This view is read-only.</p></div><a class="btn btn-secondary" href="#/results">Published results</a></header>
      <div class="observer-dashboard-content">
        <section class="role-dashboard-section"><header class="role-section-heading"><div><h2>Elections</h2><p>Current and past elections in your organization.</p></div></header><div id="observer-elections" class="election-list"><div class="empty">Loading…</div></div></section>
        <section class="role-dashboard-section"><header class="role-section-heading"><div><h2>Audit trail</h2><p>Recorded administrative and election events.</p></div></header><div id="observer-audit" class="table-wrap"><div class="empty">Loading…</div></div></section>
      </div>
    </section>`;
  try {
    const data = await api('elections');
    const box = document.getElementById('observer-elections');
    const list = data.elections || [];
    box.innerHTML = list.length === 0 ? '<div class="empty">No elections in your organization yet.</div>' :
      list.map(e => `
        <div class="election-row">
          <div class="election-row-main">
            <a href="#/results/${e.id}" class="election-title">${escapeHtml(e.name)}</a>
            <div class="muted small">${escapeHtml(e.description || '')}</div>
          </div>
          <div class="election-row-side">
            ${e.status === 'open'
          ? '<span class="admin-live-indicator"><i aria-hidden="true"></i> LIVE</span>'
          : `<span class="pill pill-${{closed:'warn',published:'info',draft:'muted-badge',archived:'muted-badge'}[e.status] || 'muted-badge'}">${fmtStatus(e.status)}</span>`}
            <a class="btn btn-link" href="#/results/${e.id}">Results</a>
          </div>
        </div>`).join('');
    const audit = await api('audit');
    const aBox = document.getElementById('observer-audit');
    const entries = audit.entries || [];
    aBox.innerHTML = entries.length === 0 ? '<div class="empty">No audit events yet.</div>' :
      `<table><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Election</th><th>Detail</th></tr></thead><tbody>` +
      entries.map(ev => `<tr><td data-label="Time" class="mono">${escapeHtml(ev.ts)}</td><td data-label="Actor">${escapeHtml(ev.actor)}</td><td data-label="Action"><span class="audit-action">${escapeHtml(ev.action)}</span></td><td data-label="Election">${ev.electionId || '—'}</td><td data-label="Detail">${escapeHtml(ev.detail || '')}</td></tr>`).join('') +
      '</tbody></table>';
  } catch (err) {
    const electionBox = document.getElementById('observer-elections');
    const auditBox = document.getElementById('observer-audit');
    if (electionBox && electionBox.querySelector('.empty')) electionBox.innerHTML = `<div class="error-state" role="alert">Could not load elections. ${escapeHtml(err.message)}</div>`;
    if (auditBox && auditBox.querySelector('.empty')) auditBox.innerHTML = `<div class="error-state" role="alert">Could not load the audit trail. ${escapeHtml(err.message)}</div>`;
  }
}

// ---------------------------------------------------------------------------
// Views: settings
// ---------------------------------------------------------------------------

function renderSettings(view) {
  if (!state.user) { go('#/login'); return; }
  view.innerHTML = `
    <section class="card settings-card settings-page">
      <header class="settings-hero">
        <div class="settings-identity">
          <img class="settings-brand-image" src="/assets/electravote-logo.png" alt="ElectraVote">
          <div><span class="settings-eyebrow">YOUR ACCOUNT</span><h2>Account settings</h2><p>Manage your profile and account security.</p></div>
        </div>
        <a class="btn settings-action settings-back" href="#/elections"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.5 10H4.5M9 5l-5 5 5 5"/></svg><span>Back to elections</span></a>
      </header>
      <section class="settings-section" aria-labelledby="profile-details-title">
        <div class="settings-section-heading"><div><h3 id="profile-details-title">Profile details</h3><p>Your account information and sign-in credentials.</p></div><span class="profile-initial" aria-hidden="true">${escapeHtml((state.user.displayName || state.user.username || 'V').trim().charAt(0).toUpperCase())}</span></div>
        <div class="profile-details-grid">
          <div><span class="meta-label">Display name</span><strong>${escapeHtml(state.user.displayName || 'Not set')}</strong></div>
          <div><span class="meta-label">Username (used to sign in)</span><strong>${escapeHtml(state.user.username)}</strong></div>
          <div><span class="meta-label">Account type</span><strong>${escapeHtml(roleLabel(state.user.role))}</strong></div>
        </div>
        <form id="form-profile-name" class="stack-form profile-name-form">
          <div class="form-row">
            <label for="profile-username">Username (sign-in identifier)
              <input id="profile-username" type="text" name="username" minlength="3" maxlength="32" autocomplete="username" value="${escapeHtml(state.user.username)}" required>
            </label>
            <label for="profile-display-name">Display name (how your name appears)
              <input id="profile-display-name" type="text" name="displayName" maxlength="100" autocomplete="name" value="${escapeHtml(state.user.displayName || '')}" required>
            </label>
          </div>
          <p class="muted small">You can sign in using either your username or your display name.</p>
          <div class="error-box" id="profile-name-error" hidden></div>
          <button type="submit" class="btn btn-primary settings-action">${icon('save')}<span>Save profile</span></button>
          <button type="button" id="cancel-profile-name" class="btn btn-link">Cancel changes</button>
        </form>
      </section>
      <section class="settings-section security-section" aria-labelledby="security-title">
        <div class="settings-section-heading"><div><h3 id="security-title">Password and security</h3><p>Update your password to protect your account.</p></div><span class="security-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></svg></span></div>
        ${state.user && state.user.mustChangePassword ? `
        <div class="alert-box alert-warn password-must-change-callout" role="alert">
          <strong>Password update required:</strong> A temporary reset password is in use for this account. Enter that temporary password in Current password and choose a new permanent password below.
        </div>` : ''}
        <p class="settings-notice">Changing your password signs you out everywhere.</p>
      <form id="form-password" class="stack-form">
        <label>Current password<span class="password-input-wrap"><input id="settings-current-password" type="password" name="currentPassword" autocomplete="current-password" required><button class="password-toggle" type="button" data-password-toggle aria-controls="settings-current-password" aria-pressed="false">Show</button></span></label>
        <label>New password (min 8 chars)<span class="password-input-wrap"><input id="settings-new-password" type="password" name="newPassword" minlength="8" autocomplete="new-password" required><button class="password-toggle" type="button" data-password-toggle aria-controls="settings-new-password" aria-pressed="false">Show</button></span></label>
        <label>Confirm new password<span class="password-input-wrap"><input id="settings-confirm-password" type="password" name="confirmPassword" minlength="8" autocomplete="new-password" required><button class="password-toggle" type="button" data-password-toggle aria-controls="settings-confirm-password" aria-pressed="false">Show</button></span></label>
        <div class="error-box" id="pwd-error" hidden></div>
        <button type="submit" class="btn btn-primary settings-action">${icon('save')}<span>Update password</span></button>
      </form>
      </section>
    </section>`;
  const form = document.getElementById('form-password');
  const nameForm = document.getElementById('form-profile-name');
  bindPasswordToggles(form);
  const curPwdInput = document.getElementById('settings-current-password');
  if (curPwdInput && state.temporaryPassword && !curPwdInput.value) {
    curPwdInput.value = state.temporaryPassword;
  }
  document.getElementById('cancel-profile-name').addEventListener('click', () => {
    nameForm.reset();
    document.getElementById('profile-name-error').hidden = true;
  });
  nameForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(nameForm);
    const username = String(fd.get('username') || '').trim();
    const displayName = String(fd.get('displayName') || '').trim();
    const errBox = document.getElementById('profile-name-error');
    errBox.hidden = true;
    const submitButton = nameForm.querySelector('button[type="submit"]');
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy','true');
    submitButton.querySelector('span').textContent = 'Saving…';
    try {
      const result = await api('me/profile', { method: 'POST', body: { username, displayName } });
      state.user = result.user;
      render();
      toast('Profile updated successfully.');
    } catch (err) {
      errBox.textContent = err.message;
      errBox.hidden = false;
      submitButton.disabled = false;
      submitButton.removeAttribute('aria-busy');
      submitButton.querySelector('span').textContent = 'Save profile';
    }
  });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const errBox = document.getElementById('pwd-error');
    errBox.hidden = true;
    const newPwd = fd.get('newPassword') || '';
    const confirmPwd = fd.get('confirmPassword') || '';
    if (newPwd !== confirmPwd) {
      errBox.textContent = 'New passwords do not match. Please verify both fields.';
      errBox.hidden = false;
      return;
    }
    const submitButton = form.querySelector('button[type="submit"]');
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy','true');
    submitButton.querySelector('span').textContent = 'Updating…';
    try {
      await api('auth/password', {
        method: 'POST',
        body: { currentPassword: fd.get('currentPassword'), newPassword: newPwd }
      });
      state.user = null;
      state.temporaryPassword = null;
      toast('Password updated. Please log in again.');
      go('#/login');
    } catch (err) {
      errBox.textContent = err.message; errBox.hidden = false;
      submitButton.disabled = false;
      submitButton.removeAttribute('aria-busy');
      submitButton.querySelector('span').textContent = 'Update password';
    }
  });
}

function renderChangePassword(view) {
  if (!state.user) { go('#/login'); return; }
  view.innerHTML = `
    <section class="card settings-card change-password-page">
      <header class="settings-hero">
        <div class="settings-identity">
          <img class="settings-brand-image" src="/assets/electravote-logo.png" alt="ElectraVote">
          <div><span class="settings-eyebrow">SECURITY NOTICE</span><h2>Change your password</h2><p>A temporary password was assigned to your account and must be replaced.</p></div>
        </div>
      </header>
      <section class="settings-section security-section" aria-labelledby="forced-security-title">
        <div class="alert-box alert-warn password-must-change-callout" role="alert">
          <strong>Action required:</strong> You signed in using a temporary reset password. Enter your temporary password below and choose a new permanent password to secure your account.
        </div>
        ${state.temporaryPassword ? '<p class="muted small admin-reset-time-notice">Your temporary password from sign-in has been automatically filled in above.</p>' : ''}
        <form id="form-forced-password" class="stack-form">
          <label>Current temporary password<span class="password-input-wrap"><input id="forced-current-password" type="password" name="currentPassword" autocomplete="current-password" required><button class="password-toggle" type="button" data-password-toggle aria-controls="forced-current-password" aria-pressed="false">Show</button></span></label>
          <label>New password (min 8 chars)<span class="password-input-wrap"><input id="forced-new-password" type="password" name="newPassword" minlength="8" autocomplete="new-password" required><button class="password-toggle" type="button" data-password-toggle aria-controls="forced-new-password" aria-pressed="false">Show</button></span></label>
          <label>Confirm new password<span class="password-input-wrap"><input id="forced-confirm-password" type="password" name="confirmPassword" minlength="8" autocomplete="new-password" required><button class="password-toggle" type="button" data-password-toggle aria-controls="forced-confirm-password" aria-pressed="false">Show</button></span></label>
          <div class="error-box" id="forced-pwd-error" hidden></div>
          <button type="submit" class="btn btn-primary settings-action">${icon('save')}<span>Set new password</span></button>
        </form>
      </section>
    </section>`;
  const form = document.getElementById('form-forced-password');
  bindPasswordToggles(form);
  const currentInput = document.getElementById('forced-current-password');
  const newPwdInput = document.getElementById('forced-new-password');
  if (currentInput) {
    if (state.temporaryPassword) {
      currentInput.value = state.temporaryPassword;
      if (newPwdInput) setTimeout(() => newPwdInput.focus(), 60);
    } else {
      setTimeout(() => currentInput.focus(), 60);
    }
  }
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const errBox = document.getElementById('forced-pwd-error');
    errBox.hidden = true;
    const submitButton = form.querySelector('button[type="submit"]');
    if (submitButton.disabled) return;
    const newPwd = fd.get('newPassword') || '';
    const confirmPwd = fd.get('confirmPassword') || '';
    if (newPwd !== confirmPwd) {
      errBox.textContent = 'New passwords do not match.';
      errBox.hidden = false;
      return;
    }
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy','true');
    submitButton.querySelector('span').textContent = 'Updating…';
    try {
      await api('auth/password', {
        method: 'POST',
        body: { currentPassword: fd.get('currentPassword'), newPassword: newPwd }
      });
      state.user = null;
      state.temporaryPassword = null;
      toast('Password updated successfully! Please log in with your new permanent password.');
      go('#/login');
    } catch (err) {
      errBox.textContent = err.message; errBox.hidden = false;
      submitButton.disabled = false;
      submitButton.removeAttribute('aria-busy');
      submitButton.querySelector('span').textContent = 'Set new password';
    }
  });
}

document.addEventListener('click', (ev) => {
  const target = ev.target.closest('#btn-banner-change-password, .password-reset-alert-btn');
  if (target) {
    ev.preventDefault();
    go('#/change-password');
    setTimeout(() => {
      const inp = document.getElementById('forced-current-password') || document.getElementById('settings-current-password');
      if (inp) {
        inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
        inp.focus();
      }
    }, 60);
  }
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

(async function boot() {
  // Rehydrate the session from the HttpOnly cookie.
  try {
    const r = await api('me');
    state.user = r.user;
  } catch (e) {
    state.user = null;
  }
  try {
    const elData = await api(state.user ? 'elections' : 'public/elections?limit=100');
    const items = elData.elections || [];
    const openItems = items.filter(e => electionPhase(e, Date.now()) === 'active' || e.status === 'open');
    if (openItems.length > 0) {
      state.hasLiveElection = true;
      state.liveCount = openItems.length;
      state.liveElection = openItems[0];
    }
  } catch (e) {
    // Non-blocking
  }
  navigate();
})();

})();
