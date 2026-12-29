(function () {
  'use strict';

  const STORAGE_KEY = 'vigilatrack_phd_state_v1';
  const REMINDER_PRESETS = [90, 60, 45, 30, 14, 7, 3, 1];
  const { STATUS_OPTIONS, REQ_CATEGORIES, STANDARD_REQ_TEMPLATE } = window.PV_CONSTANTS;

  let state = loadState();
  let currentView = 'dashboard';
  let programsLayout = 'cards';
  let calCursor = startOfMonth(new Date());
  let selectedCalDate = '';
  let drawerProgramId = null;
  let drawerTab = 'checklist';
  let matrixCollapsed = {};
  let matrixAllExpanded = true;
  let customEmailDirty = false;
  let deferredInstallPrompt = null;
  let worldUnivLastResults = [];
  let isSyncing = false;

  // ---------- Helpers ----------
  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function uid(prefix) {
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    if (!url) return '';
    try {
      const parsed = new URL(url);
      return (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? parsed.href : '';
    } catch {
      return '';
    }
  }

  function todayIso() {
    const d = new Date();
    return toIsoDate(d);
  }

  function toIsoDate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseIsoDate(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function startOfMonth(d) {
    return new Date(d.getFullYear(), d.getMonth(), 1);
  }

  function daysUntil(iso) {
    const target = parseIsoDate(iso);
    if (!target) return null;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((target - today) / 86400000);
  }

  function formatDate(iso) {
    const d = parseIsoDate(iso);
    if (!d) return '—';
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function formatCountdown(days, status) {
    if (status === 'Submitted' || status === 'Accepted' || status === 'Interview') {
      return { text: status, cls: 'pill-done' };
    }
    if (status === 'Rejected' || status === 'Archived') {
      return { text: status, cls: 'pill-muted' };
    }
    if (days === null) return { text: 'No date', cls: 'pill-muted' };
    if (days < 0) return { text: `${Math.abs(days)}d overdue`, cls: 'pill-overdue' };
    if (days === 0) return { text: 'Due today!', cls: 'pill-urgent' };
    if (days === 1) return { text: 'Tomorrow!', cls: 'pill-urgent' };
    if (days <= 14) return { text: `${days}d left`, cls: 'pill-urgent' };
    if (days <= 45) return { text: `${days}d left`, cls: 'pill-soon' };
    return { text: `${days}d left`, cls: 'pill-ok' };
  }

  function programStats(p) {
    const reqs = p.requirements || [];
    const total = reqs.length;
    const done = reqs.filter(r => r.done).length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    return { total, done, missing: total - done, pct };
  }

  function isActiveProgram(p) {
    return !['Submitted', 'Accepted', 'Rejected', 'Archived', 'Interview'].includes(p.status);
  }

  function parseReminderDays(str, fallback = [30, 14, 7, 1]) {
    if (!str) return [...fallback];
    const nums = String(str)
      .split(',')
      .map(s => parseInt(s.trim(), 10))
      .filter(n => Number.isFinite(n) && n >= 0 && n <= 365);
    return nums.length ? Array.from(new Set(nums)).sort((a, b) => b - a) : [...fallback];
  }

  function toast(msg) {
    const stack = document.getElementById('toastStack');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  // ---------- Persistence ----------
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.programs)) {
          const merged = {
            ...deepClone(window.PV_SEED),
            ...parsed,
            profile: { ...deepClone(window.PV_SEED.profile), ...(parsed.profile || {}) },
            settings: { ...deepClone(window.PV_SEED.settings), ...(parsed.settings || {}) },
            dismissedAlerts: parsed.dismissedAlerts || {},
            masterDocs: Array.isArray(parsed.masterDocs) ? parsed.masterDocs : deepClone(window.PV_SEED.masterDocs)
          };

          // Safe additive migration to latest seed version (never erases user progress)
          if ((parsed.version || 1) < window.PV_SEED.version) {
            const seedProgMap = new Map(window.PV_SEED.programs.map(p => [p.id, p]));
            const existingProgIds = new Set(merged.programs.map(p => p.id));
            merged.programs.forEach(p => {
              if (!p.region) p.region = seedProgMap.get(p.id)?.region || 'Europe';
            });
            window.PV_SEED.programs.forEach(sp => {
              if (!existingProgIds.has(sp.id)) merged.programs.push(deepClone(sp));
            });

            const existingDocIds = new Set(merged.masterDocs.map(d => d.id));
            window.PV_SEED.masterDocs.forEach(sd => {
              if (!existingDocIds.has(sd.id)) merged.masterDocs.push(deepClone(sd));
            });

            if (!Array.isArray(merged.livePapers)) merged.livePapers = [];
            merged.version = window.PV_SEED.version;
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(merged)); } catch {}
          }
          if (!Array.isArray(merged.livePapers)) merged.livePapers = [];
          return merged;
        }
      }
    } catch (e) {
      console.warn('Could not read saved state, using curated seed.', e);
    }
    return deepClone(window.PV_SEED);
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      toast('Warning: Browser storage is full — export a JSON backup.');
    }
  }

  function getInitials(name) {
    const parts = (name || 'PV').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  // ---------- Alerts / Reminder Engine ----------
  function computeAlerts() {
    const alerts = [];
    const dismissed = state.dismissedAlerts || {};
    const nowIso = todayIso();

    function isDismissed(key) {
      const until = dismissed[key];
      return until && until > nowIso;
    }

    // 1. Program deadline alerts
    state.programs.forEach(p => {
      if (!isActiveProgram(p)) return;
      const d = daysUntil(p.deadline);
      if (d === null) return;
      const stats = programStats(p);
      const thresholds = (p.reminders && p.reminders.length) ? p.reminders : state.settings.defaultReminders;
      const maxThresh = Math.max(...thresholds, 30);

      if (d < 0) {
        const key = `prog-over-${p.id}`;
        if (!isDismissed(key)) {
          alerts.push({
            key,
            severity: 'urgent',
            programId: p.id,
            title: `${p.university} — Overdue by ${Math.abs(d)}d`,
            detail: `${p.scholarship} (${stats.missing} requirement${stats.missing === 1 ? '' : 's'} remaining)`
          });
        }
      } else if (d <= maxThresh && (d <= 14 || thresholds.some(t => d <= t && d >= t - 2))) {
        const key = `prog-due-${p.id}-${d <= 14 ? '14' : 'soon'}`;
        if (!isDismissed(key)) {
          alerts.push({
            key,
            severity: d <= 14 ? 'urgent' : 'warning',
            programId: p.id,
            title: `${p.university} — ${d === 0 ? 'Due today!' : d + ' day(s) left'}`,
            detail: `${p.scholarship} • ${stats.done}/${stats.total} reqs done`
          });
        }
      }

      // Supervisor follow-up alerts
      if (p.supervisorFollowUp && !['Confirmed Host', 'Declined'].includes(p.supervisorStatus)) {
        const fd = daysUntil(p.supervisorFollowUp);
        if (fd !== null && fd <= 3) {
          const key = `sup-fu-${p.id}`;
          if (!isDismissed(key)) {
            alerts.push({
              key,
              severity: fd < 0 ? 'urgent' : 'warning',
              programId: p.id,
              title: `Supervisor follow-up: ${p.university}`,
              detail: fd < 0 ? `Overdue by ${Math.abs(fd)}d` : `Scheduled for ${formatDate(p.supervisorFollowUp)}`
            });
          }
        }
      }
    });

    // 2. Expiring master documents (e.g., IELTS, Passport)
    state.masterDocs.forEach(doc => {
      if (!doc.expiryDate) return;
      const d = daysUntil(doc.expiryDate);
      if (d !== null && d <= 90) {
        const key = `doc-exp-${doc.id}`;
        if (!isDismissed(key)) {
          alerts.push({
            key,
            severity: d <= 30 ? 'urgent' : 'warning',
            title: d < 0 ? `Document expired: ${doc.title}` : `Expiring soon: ${doc.title}`,
            detail: d < 0 ? `Expired ${formatDate(doc.expiryDate)}` : `Expires in ${d}d (${formatDate(doc.expiryDate)})`
          });
        }
      }
    });

    // 3. IELTS expiry in profile
    if (state.profile.ieltsExpiry) {
      const d = daysUntil(state.profile.ieltsExpiry);
      if (d !== null && d <= 120) {
        const key = 'profile-ielts-exp';
        if (!isDismissed(key)) {
          alerts.push({
            key,
            severity: d <= 30 ? 'urgent' : 'warning',
            title: d < 0 ? 'English test score expired' : 'English test expires soon',
            detail: `Expiry date: ${formatDate(state.profile.ieltsExpiry)} (${d}d)`
          });
        }
      }
    }

    return alerts.sort((a, b) => (a.severity === 'urgent' ? 0 : 1) - (b.severity === 'urgent' ? 0 : 1));
  }

  function snoozeAlert(key, days = 3) {
    const dt = new Date();
    dt.setDate(dt.getDate() + days);
    state.dismissedAlerts[key] = toIsoDate(dt);
    saveState();
    renderAll();
    toast(`Reminder snoozed for ${days} days.`);
  }

  function maybeFireBrowserNotifications() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const today = todayIso();
    const sentKey = 'vigilatrack_last_notif_date';
    if (localStorage.getItem(sentKey) === today) return;

    const urgent = state.programs
      .filter(isActiveProgram)
      .map(p => ({ p, d: daysUntil(p.deadline) }))
      .filter(x => x.d !== null && x.d >= 0 && x.d <= 14)
      .sort((a, b) => a.d - b.d);

    if (urgent.length) {
      const first = urgent[0];
      new Notification('VigilaTrack — PhD Deadline Alert', {
        body: `${first.p.university}: ${first.d === 0 ? 'Due today!' : first.d + ' days left'} (+${urgent.length - 1} more urgent).`
      });
      localStorage.setItem(sentKey, today);
    }
  }

  // ---------- Theme & Chrome ----------
  function applyTheme() {
    const theme = state.settings.theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    document.getElementById('themeIconSun').style.display = theme === 'dark' ? 'none' : '';
    document.getElementById('themeIconMoon').style.display = theme === 'dark' ? '' : 'none';
  }

  function updateNetChip() {
    const chip = document.getElementById('netStatusChip');
    if (!chip) return;
    if (isSyncing) {
      chip.textContent = 'Syncing…';
      chip.className = 'net-chip syncing';
    } else if (navigator.onLine) {
      chip.textContent = 'Online';
      chip.className = 'net-chip online';
    } else {
      chip.textContent = 'Offline';
      chip.className = 'net-chip';
    }
  }

  function updateChrome() {
    updateNetChip();
    const avatar = document.querySelector('.profile-avatar');
    if (avatar) avatar.textContent = getInitials(state.profile.name);
    document.getElementById('sidebarUserName').textContent = state.profile.name || 'MPhil Graduate';
    document.getElementById('sidebarUserThesis').textContent = state.profile.thesis || 'Pharmacovigilance';
    document.getElementById('todayChip').textContent = new Date().toLocaleDateString('en-GB', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
    });

    const activeProgs = state.programs.filter(isActiveProgram);
    document.getElementById('navProgramCount').textContent = state.programs.length;
    const totalMissing = activeProgs.reduce((sum, p) => sum + programStats(p).missing, 0);
    const missBadge = document.getElementById('navMissingCount');
    missBadge.textContent = totalMissing;
    missBadge.style.display = totalMissing > 0 ? '' : 'none';

    const alerts = computeAlerts();
    const bell = document.getElementById('bellCount');
    bell.textContent = alerts.length;
    bell.style.display = alerts.length ? 'grid' : 'none';

    const popList = document.getElementById('reminderPopoverList');
    if (!alerts.length) {
      popList.innerHTML = `<div class="empty-state" style="padding:18px 10px"><p class="muted">All clear — no urgent alerts right now.</p></div>`;
    } else {
      popList.innerHTML = alerts.slice(0, 12).map(a => `
        <div class="popover-item">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
            <strong style="color:${a.severity === 'urgent' ? 'var(--danger)' : 'var(--warning)'}">${escapeHtml(a.title)}</strong>
          </div>
          <div class="muted">${escapeHtml(a.detail)}</div>
          <div class="btn-row">
            ${a.programId ? `<button class="btn-subtle btn-xs" data-open-prog="${escapeHtml(a.programId)}">Open Checklist</button>` : ''}
            <button class="btn-subtle btn-xs" data-snooze="${escapeHtml(a.key)}">Snooze 3d</button>
          </div>
        </div>
      `).join('');
    }
  }

  // ---------- View Switching ----------
  function switchView(view) {
    currentView = view;
    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
    document.querySelectorAll('.mb-item').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
    document.querySelectorAll('.view').forEach(sec => {
      sec.classList.toggle('active', sec.id === 'view-' + view);
    });
    const activeSec = document.getElementById('view-' + view);
    if (activeSec) {
      document.getElementById('pageTitle').textContent = activeSec.dataset.title || '';
      document.getElementById('pageSubtitle').textContent = activeSec.dataset.subtitle || '';
    }
    closeSidebarMobile();
    renderCurrentView();
  }

  function renderCurrentView() {
    if (currentView === 'dashboard') renderDashboard();
    else if (currentView === 'programs') renderPrograms();
    else if (currentView === 'explorer') renderExplorer();
    else if (currentView === 'requirements') renderRequirementsHub();
    else if (currentView === 'calendar') renderCalendar();
    else if (currentView === 'supervisors') renderSupervisors();
    else if (currentView === 'settings') renderSettings();
  }

  function renderAll() {
    applyTheme();
    updateChrome();
    populateFilterOptions();
    renderCurrentView();
    if (drawerProgramId) renderDrawer();
  }

  // ---------- Populate Select Options ----------
  function populateFilterOptions() {
    const countries = Array.from(new Set(state.programs.map(p => p.country).filter(Boolean))).sort();
    const fc = document.getElementById('filterCountry');
    const prevCountry = fc.value;
    fc.innerHTML = `<option value="">All Countries</option>` +
      countries.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    fc.value = prevCountry;

    const fs = document.getElementById('filterStatus');
    const prevStatus = fs.value;
    fs.innerHTML = `<option value="">All Statuses</option>` +
      STATUS_OPTIONS.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    fs.value = prevStatus;

    const pfs = document.getElementById('pfStatus');
    if (pfs && !pfs.options.length) {
      pfs.innerHTML = STATUS_OPTIONS.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    }

    const mdc = document.getElementById('mdCategory');
    if (mdc && !mdc.options.length) {
      mdc.innerHTML = REQ_CATEGORIES.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    }

    const rfc = document.getElementById('reqFilterCategory');
    if (rfc) {
      const prev = rfc.value;
      rfc.innerHTML = `<option value="">All Categories</option>` +
        REQ_CATEGORIES.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
      rfc.value = prev;
    }

    const rfp = document.getElementById('reqFilterProgram');
    if (rfp) {
      const prev = rfp.value;
      rfp.innerHTML = `<option value="">All Universities</option>` +
        state.programs.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.university)}</option>`).join('');
      rfp.value = prev;
    }
  }

  // ---------- View: Dashboard ----------
  function renderDashboard() {
    const active = state.programs.filter(isActiveProgram);
    const urgent30 = active.filter(p => {
      const d = daysUntil(p.deadline);
      return d !== null && d <= 30;
    });
    const overdue = active.filter(p => {
      const d = daysUntil(p.deadline);
      return d !== null && d < 0;
    });
    const submittedCount = state.programs.filter(p => ['Submitted', 'Interview', 'Accepted'].includes(p.status)).length;

    const totals = active.reduce((acc, p) => {
      const s = programStats(p);
      acc.done += s.done;
      acc.total += s.total;
      return acc;
    }, { done: 0, total: 0 });
    const overallPct = totals.total ? Math.round((totals.done / totals.total) * 100) : 0;

    // Alert Banner
    const banner = document.getElementById('urgentBanner');
    if (overdue.length > 0) {
      banner.innerHTML = `
        <div class="alert-banner urgent">
          <div class="alert-banner-text">
            <strong>Action needed:</strong> ${overdue.length} deadline${overdue.length > 1 ? 's are' : ' is'} overdue (${escapeHtml(overdue[0].university)}${overdue.length > 1 ? ', …' : ''}). Update status or prepare for the next annual cycle.
          </div>
          <button class="btn-secondary btn-sm" data-open-prog="${escapeHtml(overdue[0].id)}">Review Now</button>
        </div>`;
    } else if (urgent30.length > 0) {
      const next = [...urgent30].sort((a, b) => (daysUntil(a.deadline) ?? 9999) - (daysUntil(b.deadline) ?? 9999))[0];
      banner.innerHTML = `
        <div class="alert-banner warning">
          <div class="alert-banner-text">
            <strong>Upcoming within 30 days:</strong> ${urgent30.length} deadline${urgent30.length > 1 ? 's' : ''}. Soonest is <strong>${escapeHtml(next.university)}</strong> (${daysUntil(next.deadline)}d left).
          </div>
          <button class="btn-secondary btn-sm" data-open-prog="${escapeHtml(next.id)}">Open Checklist</button>
        </div>`;
    } else {
      banner.innerHTML = `
        <div class="alert-banner calm">
          <div class="alert-banner-text">
            <strong>Good pacing!</strong> No deadlines inside the next 30 days. Focus on contacting supervisors and preparing your Master Document Vault.
          </div>
          <button class="btn-secondary btn-sm" data-jump="requirements">Open Document Vault</button>
        </div>`;
    }

    // KPIs
    const readyDocs = state.masterDocs.filter(d => d.status === 'Ready').length;
    document.getElementById('dashboardKpis').innerHTML = `
      <div class="kpi-card">
        <span class="kpi-label">Target Universities</span>
        <span class="kpi-value">${state.programs.length}</span>
        <span class="kpi-sub">${active.length} active • ${submittedCount} submitted/beyond</span>
      </div>
      <div class="kpi-card ${urgent30.length ? 'accent-danger' : 'accent-primary'}">
        <span class="kpi-label">Due Within 30 Days</span>
        <span class="kpi-value">${urgent30.length}</span>
        <span class="kpi-sub">${overdue.length} overdue to review</span>
      </div>
      <div class="kpi-card accent-primary">
        <span class="kpi-label">Requirements Ready</span>
        <span class="kpi-value">${overallPct}%</span>
        <span class="kpi-sub">${totals.done} of ${totals.total} checklist items done</span>
      </div>
      <div class="kpi-card accent-success">
        <span class="kpi-label">Master Vault Docs</span>
        <span class="kpi-value">${readyDocs}/${state.masterDocs.length}</span>
        <span class="kpi-sub">Reusable across all applications</span>
      </div>
    `;

    // Upcoming Deadlines
    const sorted = [...active].sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
    const upEl = document.getElementById('upcomingDeadlinesList');
    if (!sorted.length) {
      upEl.innerHTML = `<div class="empty-state"><h3>No active deadlines</h3><p>Add a university or switch archived entries back to active.</p></div>`;
    } else {
      upEl.innerHTML = sorted.slice(0, 7).map(p => {
        const d = daysUntil(p.deadline);
        const cd = formatCountdown(d, p.status);
        const s = programStats(p);
        const fillCls = s.pct === 100 ? 'done' : (s.pct < 35 ? 'low' : '');
        return `
          <div class="deadline-row" data-open-prog="${escapeHtml(p.id)}">
            <div style="min-width:0">
              <div class="dr-title">${escapeHtml(p.university)} <span class="soft">• ${escapeHtml(p.country)}</span></div>
              <div class="dr-sub">${escapeHtml(p.scholarship)}</div>
            </div>
            <div class="progress-wrap">
              <div class="progress-label"><span>Reqs</span><span>${s.done}/${s.total} (${s.pct}%)</span></div>
              <div class="progress-bar"><div class="progress-fill ${fillCls}" style="width:${s.pct}%"></div></div>
            </div>
            <div class="dr-date">
              <strong>${formatDate(p.deadline)}</strong>
              <span>${escapeHtml(p.deadlineType)}</span>
            </div>
            <span class="pill ${cd.cls}">${escapeHtml(cd.text)}</span>
          </div>`;
      }).join('');
    }

    // Readiness by Category
    const catMap = {};
    REQ_CATEGORIES.forEach(c => { catMap[c] = { done: 0, total: 0 }; });
    active.forEach(p => {
      (p.requirements || []).forEach(r => {
        if (!catMap[r.category]) catMap[r.category] = { done: 0, total: 0 };
        catMap[r.category].total++;
        if (r.done) catMap[r.category].done++;
      });
    });
    document.getElementById('categoryReadinessList').innerHTML = Object.entries(catMap)
      .filter(([, v]) => v.total > 0)
      .map(([cat, v]) => {
        const pct = Math.round((v.done / v.total) * 100);
        const fillCls = pct === 100 ? 'done' : (pct < 30 ? 'low' : '');
        return `
          <div class="readiness-item">
            <div class="readiness-top"><strong>${escapeHtml(cat)}</strong><span class="muted">${v.done}/${v.total} (${pct}%)</span></div>
            <div class="progress-bar"><div class="progress-fill ${fillCls}" style="width:${pct}%"></div></div>
          </div>`;
      }).join('');

    // Priority Missing Requirements (from soonest 5 active programs)
    const missingItems = [];
    sorted.slice(0, 5).forEach(p => {
      (p.requirements || []).filter(r => !r.done).forEach(r => {
        if (missingItems.length < 8) {
          missingItems.push({ p, r });
        }
      });
    });
    const pmEl = document.getElementById('priorityMissingList');
    if (!missingItems.length) {
      pmEl.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:18px"><h3>All caught up!</h3><p>Every requirement on your nearest deadlines is checked off.</p></div>`;
    } else {
      pmEl.innerHTML = missingItems.map(({ p, r }) => `
        <label class="missing-compact-item">
          <input type="checkbox" data-toggle-req="${escapeHtml(p.id)}|${escapeHtml(r.id)}" ${r.done ? 'checked' : ''} />
          <div style="min-width:0">
            <div class="mc-label">${escapeHtml(r.label)}</div>
            <div class="mc-meta">${escapeHtml(p.university)} • ${escapeHtml(r.category)} • Due ${formatDate(p.deadline)}</div>
          </div>
        </label>
      `).join('');
    }

    // Pipeline Breakdown
    const counts = {};
    STATUS_OPTIONS.forEach(s => { counts[s] = 0; });
    state.programs.forEach(p => { counts[p.status] = (counts[p.status] || 0) + 1; });
    document.getElementById('pipelineBreakdown').innerHTML = STATUS_OPTIONS
      .filter(s => counts[s] > 0 || ['Researching', 'Contacting Supervisor', 'Preparing Docs', 'Submitted'].includes(s))
      .map(s => `
        <div class="pipeline-row">
          <span>${escapeHtml(s)}</span>
          <span class="pipeline-count">${counts[s] || 0}</span>
        </div>
      `).join('');
  }

  // ---------- View: Programs ----------
  function getFilteredPrograms() {
    const q = document.getElementById('programSearch').value.trim().toLowerCase();
    const region = document.getElementById('filterRegion').value;
    const country = document.getElementById('filterCountry').value;
    const funding = document.getElementById('filterFunding').value;
    const status = document.getElementById('filterStatus').value;
    const priority = document.getElementById('filterPriority').value;
    const sort = document.getElementById('sortPrograms').value;

    const prioRank = { High: 0, Medium: 1, Low: 2 };

    return state.programs
      .filter(p => {
        if (region && (p.region || 'Europe') !== region) return false;
        if (country && p.country !== country) return false;
        if (funding && p.fundingType !== funding) return false;
        if (status && p.status !== status) return false;
        if (priority && p.priority !== priority) return false;
        if (q) {
          const hay = [
            p.region, p.university, p.country, p.city, p.program, p.scholarship,
            (p.focusTags || []).join(' '), p.notes, p.supervisorName
          ].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sort === 'deadline') return (a.deadline || '9999').localeCompare(b.deadline || '9999');
        if (sort === 'progress') return programStats(a).pct - programStats(b).pct;
        if (sort === 'priority') return (prioRank[a.priority] ?? 9) - (prioRank[b.priority] ?? 9);
        if (sort === 'country') return (a.country || '').localeCompare(b.country || '');
        return (a.university || '').localeCompare(b.university || '');
      });
  }

  function renderPrograms() {
    const list = getFilteredPrograms();
    document.getElementById('programsResultsMeta').innerHTML = `
      <span>Showing <strong>${list.length}</strong> of ${state.programs.length} universities &amp; scholarships</span>
      <span class="soft">Tip: Click any card's "Checklist" button to track every scholarship requirement</span>
    `;

    const container = document.getElementById('programsContainer');
    if (!list.length) {
      container.className = '';
      container.innerHTML = `<div class="card empty-state"><h3>No matching programs</h3><p>Try clearing your filters or click "+ Add University" to track a new program.</p></div>`;
      return;
    }

    if (programsLayout === 'table') {
      container.className = '';
      container.innerHTML = `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>University &amp; Scholarship</th>
                <th>Country</th>
                <th>Deadline</th>
                <th>Countdown</th>
                <th>Funding</th>
                <th>Requirements</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${list.map(p => {
                const s = programStats(p);
                const cd = formatCountdown(daysUntil(p.deadline), p.status);
                return `
                  <tr>
                    <td>
                      <strong style="cursor:pointer;color:var(--primary)" data-open-prog="${escapeHtml(p.id)}">${escapeHtml(p.university)}</strong>
                      <div class="muted">${escapeHtml(p.scholarship)}</div>
                    </td>
                    <td>${escapeHtml(p.country)}</td>
                    <td><strong>${formatDate(p.deadline)}</strong><div class="soft">${escapeHtml(p.deadlineType)}</div></td>
                    <td><span class="pill ${cd.cls}">${escapeHtml(cd.text)}</span></td>
                    <td><span class="tag">${escapeHtml(p.fundingType)}</span></td>
                    <td style="min-width:120px">
                      <div class="progress-wrap">
                        <div class="progress-label"><span>${s.done}/${s.total}</span><span>${s.pct}%</span></div>
                        <div class="progress-bar"><div class="progress-fill ${s.pct === 100 ? 'done' : ''}" style="width:${s.pct}%"></div></div>
                      </div>
                    </td>
                    <td>
                      <select class="pc-status-select" data-inline-status="${escapeHtml(p.id)}" aria-label="Status">
                        ${STATUS_OPTIONS.map(st => `<option value="${escapeHtml(st)}" ${p.status === st ? 'selected' : ''}>${escapeHtml(st)}</option>`).join('')}
                      </select>
                    </td>
                    <td>
                      <div class="btn-row">
                        <button class="btn-secondary btn-xs" data-open-prog="${escapeHtml(p.id)}">Checklist</button>
                        <button class="btn-subtle btn-xs" data-edit-prog="${escapeHtml(p.id)}">Edit</button>
                      </div>
                    </td>
                  </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>`;
      return;
    }

    container.className = 'program-grid';
    container.innerHTML = list.map(p => {
      const s = programStats(p);
      const cd = formatCountdown(daysUntil(p.deadline), p.status);
      const fillCls = s.pct === 100 ? 'done' : (s.pct < 35 ? 'low' : '');
      const uLink = safeUrl(p.url);
      return `
        <article class="program-card priority-${escapeHtml(p.priority)}">
          <div class="pc-top">
            <div style="min-width:0">
              <div class="pc-country">${escapeHtml(p.region || 'Europe')} • ${escapeHtml(p.country)}${p.city ? ' • ' + escapeHtml(p.city) : ''}</div>
              <div class="pc-univ">${escapeHtml(p.university)}</div>
              <div class="pc-schol">${escapeHtml(p.scholarship)}</div>
              <div class="pc-prog">${escapeHtml(p.program)}</div>
            </div>
            <span class="pill ${cd.cls}">${escapeHtml(cd.text)}</span>
          </div>

          <div class="pc-meta-grid">
            <div>
              <span class="pc-meta-label">Deadline (${escapeHtml(p.deadlineType)})</span>
              <span class="pc-meta-val">${formatDate(p.deadline)}</span>
            </div>
            <div>
              <span class="pc-meta-label">Funding</span>
              <span class="pc-meta-val">${escapeHtml(p.fundingType)}</span>
            </div>
            <div style="grid-column:span 2">
              <span class="pc-meta-label">Stipend / Salary</span>
              <span class="pc-meta-val">${escapeHtml(p.stipend || 'Check official portal')}</span>
            </div>
          </div>

          <div class="progress-wrap">
            <div class="progress-label">
              <span><strong>${s.done}/${s.total}</strong> requirements complete</span>
              <span>${s.pct}%</span>
            </div>
            <div class="progress-bar"><div class="progress-fill ${fillCls}" style="width:${s.pct}%"></div></div>
          </div>

          <div class="pc-tags">
            <span class="tag">Priority: ${escapeHtml(p.priority)}</span>
            <span class="tag">PI: ${escapeHtml(p.supervisorStatus || 'Not Contacted')}</span>
            ${(p.focusTags || []).slice(0, 3).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('')}
          </div>

          <div class="pc-actions">
            <select class="pc-status-select" data-inline-status="${escapeHtml(p.id)}" aria-label="Change status">
              ${STATUS_OPTIONS.map(st => `<option value="${escapeHtml(st)}" ${p.status === st ? 'selected' : ''}>${escapeHtml(st)}</option>`).join('')}
            </select>
            <div class="btn-row">
              ${uLink ? `<a class="btn-subtle btn-xs" href="${escapeHtml(uLink)}" target="_blank" rel="noopener noreferrer">Portal ↗</a>` : ''}
              <button class="btn-subtle btn-xs" data-edit-prog="${escapeHtml(p.id)}">Edit</button>
              <button class="btn-primary btn-xs" data-open-prog="${escapeHtml(p.id)}">Checklist</button>
            </div>
          </div>
        </article>`;
    }).join('');
  }

  // ---------- View: Requirements Hub ----------
  function renderRequirementsHub() {
    renderMasterDocs();
    renderMissingMatrix();
  }

  function docStatusPill(status) {
    if (status === 'Ready') return 'pill-done';
    if (status === 'In Progress') return 'pill-info';
    if (status === 'Needs Update') return 'pill-soon';
    return 'pill-muted';
  }

  function countMatchingRequirements(doc) {
    const kws = (doc.keywords || []).map(k => k.toLowerCase().trim()).filter(Boolean);
    if (!kws.length) return { matches: 0, unchecked: 0 };
    let matches = 0, unchecked = 0;
    state.programs.forEach(p => {
      (p.requirements || []).forEach(r => {
        const text = (r.label || '').toLowerCase();
        if (kws.some(kw => text.includes(kw))) {
          matches++;
          if (!r.done) unchecked++;
        }
      });
    });
    return { matches, unchecked };
  }

  function renderMasterDocs() {
    const container = document.getElementById('masterDocsContainer');
    if (!state.masterDocs.length) {
      container.innerHTML = `<div class="card empty-state" style="grid-column:1/-1"><h3>No master documents yet</h3><p>Add reusable documents like transcripts, IELTS, CV, or thesis abstract.</p></div>`;
      return;
    }

    container.innerHTML = state.masterDocs.map(doc => {
      const m = countMatchingRequirements(doc);
      const expDays = doc.expiryDate ? daysUntil(doc.expiryDate) : null;
      return `
        <div class="doc-card">
          <div class="doc-head">
            <div>
              <div class="soft">${escapeHtml(doc.category)}</div>
              <div class="doc-title">${escapeHtml(doc.title)}</div>
            </div>
            <span class="pill ${docStatusPill(doc.status)}">${escapeHtml(doc.status)}</span>
          </div>
          ${doc.notes ? `<p class="muted">${escapeHtml(doc.notes)}</p>` : ''}
          <div class="pc-tags">
            ${m.matches ? `<span class="tag">Used in ${m.matches} req${m.matches > 1 ? 's' : ''} (${m.unchecked} unchecked)</span>` : ''}
            ${doc.expiryDate ? `<span class="pill ${expDays !== null && expDays <= 60 ? 'pill-soon' : 'pill-muted'}">Exp: ${formatDate(doc.expiryDate)}</span>` : ''}
            ${doc.location ? `<span class="tag">📁 ${escapeHtml(doc.location)}</span>` : ''}
          </div>
          <div class="doc-foot">
            <select data-md-status="${escapeHtml(doc.id)}" aria-label="Document status" style="padding:4px 7px;font-size:12px">
              ${['Not Started', 'In Progress', 'Ready', 'Needs Update'].map(st => `<option value="${st}" ${doc.status === st ? 'selected' : ''}>${st}</option>`).join('')}
            </select>
            <div class="btn-row">
              ${doc.status === 'Ready' && m.unchecked > 0 ? `<button class="btn-primary btn-xs" data-sync-doc="${escapeHtml(doc.id)}">Sync to All (${m.unchecked})</button>` : ''}
              <button class="btn-subtle btn-xs" data-edit-doc="${escapeHtml(doc.id)}">Edit</button>
              <button class="btn-subtle btn-xs" data-del-doc="${escapeHtml(doc.id)}" title="Delete">&times;</button>
            </div>
          </div>
        </div>`;
    }).join('');
  }

  function syncMasterDoc(docId) {
    const doc = state.masterDocs.find(d => d.id === docId);
    if (!doc) return;
    const kws = (doc.keywords || []).map(k => k.toLowerCase().trim()).filter(Boolean);
    if (!kws.length) {
      toast('Add sync keywords to this document first.');
      return;
    }
    let updated = 0;
    state.programs.forEach(p => {
      (p.requirements || []).forEach(r => {
        if (!r.done && kws.some(kw => (r.label || '').toLowerCase().includes(kw))) {
          r.done = true;
          updated++;
        }
      });
    });
    saveState();
    renderAll();
    toast(`Synced "${doc.title}" — checked off ${updated} requirement${updated === 1 ? '' : 's'}!`);
  }

  function renderMissingMatrix() {
    const cat = document.getElementById('reqFilterCategory').value;
    const progId = document.getElementById('reqFilterProgram').value;
    const st = document.getElementById('reqFilterState').value;

    const progs = state.programs
      .filter(p => !progId || p.id === progId)
      .sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));

    const blocks = [];
    progs.forEach(p => {
      const items = (p.requirements || []).filter(r => {
        if (cat && r.category !== cat) return false;
        if (st === 'missing' && r.done) return false;
        if (st === 'done' && !r.done) return false;
        return true;
      });
      if (!items.length) return;
      const stats = programStats(p);
      const cd = formatCountdown(daysUntil(p.deadline), p.status);
      const collapsed = !!matrixCollapsed[p.id];
      blocks.push(`
        <div class="matrix-card ${collapsed ? 'collapsed' : ''}">
          <div class="matrix-head" data-toggle-matrix="${escapeHtml(p.id)}">
            <div>
              <strong>${escapeHtml(p.university)}</strong>
              <span class="muted"> • ${escapeHtml(p.scholarship)} • ${formatDate(p.deadline)}</span>
            </div>
            <div class="btn-row">
              <span class="pill ${cd.cls}">${escapeHtml(cd.text)}</span>
              <span class="tag">${stats.done}/${stats.total} ready</span>
              <button class="btn-subtle btn-xs" data-open-prog="${escapeHtml(p.id)}">Open</button>
            </div>
          </div>
          <div class="matrix-body">
            ${items.map(r => `
              <label class="check-row ${r.done ? 'done' : ''}">
                <input type="checkbox" data-toggle-req="${escapeHtml(p.id)}|${escapeHtml(r.id)}" ${r.done ? 'checked' : ''} />
                <div class="check-main">
                  <div class="check-label">${escapeHtml(r.label)}</div>
                  <div class="check-meta">
                    <span class="tag">${escapeHtml(r.category)}</span>
                    ${r.required ? '<span class="tag">Required</span>' : '<span class="tag">Optional</span>'}
                    ${r.dueDate ? `<span>Personal due: ${formatDate(r.dueDate)}</span>` : ''}
                    ${r.note ? `<span>— ${escapeHtml(r.note)}</span>` : ''}
                  </div>
                </div>
              </label>
            `).join('')}
          </div>
        </div>`);
    });

    const el = document.getElementById('missingMatrixContainer');
    el.innerHTML = blocks.length
      ? blocks.join('')
      : `<div class="card empty-state"><h3>Nothing to show for this filter</h3><p>Switch filter to "All Items" or adjust category/university selection.</p></div>`;
  }

  // ---------- View: Calendar ----------
  function getCalendarEvents() {
    const events = [];
    state.programs.forEach(p => {
      if (p.deadline) {
        const cls = p.deadlineType === 'Fixed' ? 'fixed' : (p.deadlineType === 'Rolling' ? 'rolling' : 'est');
        events.push({
          date: p.deadline,
          type: cls,
          kind: p.deadlineType === 'Rolling' ? 'Check Portals' : `${p.deadlineType} Deadline`,
          program: p
        });
      }
      if (p.portalOpen) {
        events.push({
          date: p.portalOpen,
          type: 'open',
          kind: 'Portal Opens',
          program: p
        });
      }
    });
    return events;
  }

  function renderCalendar() {
    const y = calCursor.getFullYear();
    const m = calCursor.getMonth();
    document.getElementById('calMonthLabel').textContent = calCursor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

    const events = getCalendarEvents();
    const evByDate = {};
    events.forEach(ev => {
      (evByDate[ev.date] = evByDate[ev.date] || []).push(ev);
    });

    const first = new Date(y, m, 1);
    const startOffset = (first.getDay() + 6) % 7; // Monday = 0
    const startDate = new Date(y, m, 1 - startOffset);
    const today = todayIso();

    let html = '';
    for (let i = 0; i < 42; i++) {
      const cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i);
      const iso = toIsoDate(cur);
      const inMonth = cur.getMonth() === m;
      const dayEvs = evByDate[iso] || [];
      const classes = ['cal-day'];
      if (!inMonth) classes.push('other-month');
      if (iso === today) classes.push('today');
      if (iso === selectedCalDate) classes.push('selected');
      html += `
        <div class="${classes.join(' ')}" data-cal-day="${iso}">
          <span class="cal-day-num">${cur.getDate()}</span>
          ${dayEvs.slice(0, 3).map(ev => `<div class="cal-ev ${ev.type}" title="${escapeHtml(ev.program.university + ' — ' + ev.kind)}">${escapeHtml(ev.program.university)}</div>`).join('')}
          ${dayEvs.length > 3 ? `<div class="soft">+${dayEvs.length - 3} more</div>` : ''}
        </div>`;
    }
    document.getElementById('calendarGrid').innerHTML = html;

    // Side Agenda
    const prefix = `${y}-${String(m + 1).padStart(2, '0')}`;
    const agendaEvs = selectedCalDate
      ? (evByDate[selectedCalDate] || [])
      : events.filter(e => e.date.startsWith(prefix)).sort((a, b) => a.date.localeCompare(b.date));

    document.getElementById('calSideTitle').textContent = selectedCalDate
      ? `Events on ${formatDate(selectedCalDate)}`
      : `${calCursor.toLocaleDateString('en-GB', { month: 'long' })} Agenda`;

    const agendaEl = document.getElementById('calAgendaList');
    if (!agendaEvs.length) {
      agendaEl.innerHTML = `<div class="empty-state" style="padding:20px 8px"><p class="muted">No events scheduled ${selectedCalDate ? 'on this date' : 'this month'}.</p>${selectedCalDate ? '<button class="link-btn" id="clearCalSelBtn">Show full month</button>' : ''}</div>`;
    } else {
      agendaEl.innerHTML = (selectedCalDate ? `<button class="link-btn" id="clearCalSelBtn" style="align-self:flex-start;margin-bottom:4px">&larr; Show full month</button>` : '') +
        agendaEvs.map(ev => {
          const s = programStats(ev.program);
          return `
            <div class="agenda-item" data-open-prog="${escapeHtml(ev.program.id)}">
              <div style="display:flex;justify-content:space-between;gap:6px;margin-bottom:3px">
                <span class="pill ${ev.type === 'fixed' ? 'pill-urgent' : ev.type === 'est' ? 'pill-soon' : ev.type === 'open' ? 'pill-done' : 'pill-info'}">${escapeHtml(ev.kind)}</span>
                <span class="soft">${formatDate(ev.date)}</span>
              </div>
              <strong>${escapeHtml(ev.program.university)}</strong>
              <div class="muted">${escapeHtml(ev.program.scholarship)}</div>
              <div class="soft" style="margin-top:3px">Checklist: ${s.done}/${s.total} (${s.pct}%)</div>
            </div>`;
        }).join('');
    }
    const clr = document.getElementById('clearCalSelBtn');
    if (clr) clr.addEventListener('click', () => { selectedCalDate = ''; renderCalendar(); });

    // Yearly Timeline
    const byMonth = {};
    [...state.programs]
      .filter(p => p.deadline)
      .sort((a, b) => a.deadline.localeCompare(b.deadline))
      .forEach(p => {
        const d = parseIsoDate(p.deadline);
        const key = d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
        (byMonth[key] = byMonth[key] || []).push(p);
      });

    document.getElementById('yearlyTimeline').innerHTML = Object.entries(byMonth).map(([label, list]) => `
      <div>
        <div class="tl-month-title">${escapeHtml(label)}</div>
        <div class="tl-items">
          ${list.map(p => {
            const cd = formatCountdown(daysUntil(p.deadline), p.status);
            const s = programStats(p);
            return `
              <div class="agenda-item" data-open-prog="${escapeHtml(p.id)}">
                <div style="display:flex;justify-content:space-between;gap:6px;margin-bottom:3px">
                  <strong>${formatDate(p.deadline)}</strong>
                  <span class="pill ${cd.cls}">${escapeHtml(cd.text)}</span>
                </div>
                <div style="font-weight:600">${escapeHtml(p.university)} (${escapeHtml(p.country)})</div>
                <div class="muted">${escapeHtml(p.scholarship)}</div>
                <div class="soft" style="margin-top:3px">${escapeHtml(p.deadlineType)} • ${s.done}/${s.total} reqs ready</div>
              </div>`;
          }).join('')}
        </div>
      </div>`).join('');
  }

  // ---------- View: Supervisors ----------
  function renderSupervisors() {
    const filter = document.getElementById('supFilterStatus').value;
    const rows = state.programs
      .filter(p => !filter || (p.supervisorStatus || 'Not Contacted') === filter)
      .sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));

    const wrap = document.getElementById('supervisorTableWrap');
    if (!rows.length) {
      wrap.innerHTML = `<div class="empty-state"><p>No universities match this outreach status.</p></div>`;
    } else {
      wrap.innerHTML = `
        <table class="data-table">
          <thead>
            <tr>
              <th>University</th>
              <th>Supervisor (PI)</th>
              <th>Outreach Status</th>
              <th>Follow-up</th>
              <th>Deadline</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map(p => `
              <tr>
                <td>
                  <strong style="cursor:pointer;color:var(--primary)" data-open-prog="${escapeHtml(p.id)}">${escapeHtml(p.university)}</strong>
                  <div class="muted">${escapeHtml(p.country)} • ${escapeHtml(p.fundingType)}</div>
                </td>
                <td>
                  <div>${escapeHtml(p.supervisorName || 'Not identified yet')}</div>
                  ${p.supervisorEmail ? `<a class="soft" href="mailto:${escapeHtml(p.supervisorEmail)}">${escapeHtml(p.supervisorEmail)}</a>` : ''}
                </td>
                <td>
                  <select data-sup-status="${escapeHtml(p.id)}" aria-label="Outreach status" style="padding:4px 7px;font-size:12px">
                    ${['Not Contacted', 'Draft Ready', 'Sent', 'Follow-up Due', 'Meeting Scheduled', 'Confirmed Host', 'Declined']
                      .map(st => `<option value="${st}" ${(p.supervisorStatus || 'Not Contacted') === st ? 'selected' : ''}>${st}</option>`).join('')}
                  </select>
                </td>
                <td>
                  <input type="date" data-sup-fu="${escapeHtml(p.id)}" value="${escapeHtml(p.supervisorFollowUp || '')}" style="padding:4px 6px;font-size:12px" />
                </td>
                <td class="soft">${formatDate(p.deadline)}</td>
                <td>
                  <div class="btn-row">
                    <button class="btn-subtle btn-xs" data-load-email="${escapeHtml(p.id)}">Draft Email</button>
                    <button class="btn-subtle btn-xs" data-edit-prog="${escapeHtml(p.id)}">Edit</button>
                  </div>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>`;
    }

    const sel = document.getElementById('emailTemplateProgram');
    const prev = sel.value;
    sel.innerHTML = state.programs.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.university)} (${escapeHtml(p.country)})</option>`).join('');
    if (prev && state.programs.some(p => p.id === prev)) sel.value = prev;
    if (!customEmailDirty) fillEmailTemplate(sel.value);
  }

  function fillEmailTemplate(progId) {
    const p = state.programs.find(x => x.id === progId) || state.programs[0];
    if (!p) return;
    const prof = state.profile;
    const supGreeting = p.supervisorName && !p.supervisorName.includes('verify')
      ? `Dear ${p.supervisorName.split('(')[0].trim()},`
      : 'Dear Professor,';

    document.getElementById('emailSubjectBox').value =
      `Prospective PhD Inquiry (${prof.targetIntake || '2027'}) — MPhil Pharmacovigilance | ${p.scholarship}`;

    document.getElementById('emailBodyBox').value = `${supGreeting}

I hope this email finds you well. I am writing to express my strong interest in pursuing a PhD under your supervision within ${p.program || 'your research group'} at ${p.university}.

I hold an ${prof.degree || 'MPhil in Pharmacology / Pharmacy'}, where my thesis focused on ${prof.thesis || 'Pharmacovigilance'}. My research and technical background includes ${prof.skills || 'ADR reporting, signal detection, pharmacoepidemiology, and biostatistics'}.

I am planning to apply for ${p.scholarship} (target deadline: ${formatDate(p.deadline)}) and would be deeply grateful for the opportunity to discuss whether my background aligns with your current or upcoming doctoral projects in drug safety / pharmacoepidemiology.

I have attached my academic CV and a brief summary of my MPhil thesis for your review. Would you be available for a brief 15-minute online call in the coming weeks?

Thank you very much for your time and consideration.

Kind regards,
${prof.name || '[Your Full Name]'}
${prof.degree || 'MPhil Graduate'} — Thesis: ${prof.thesis || 'Pharmacovigilance'}
[Your Email] | [LinkedIn / ORCID]`;
    customEmailDirty = false;
  }

  // ---------- View: Settings ----------
  function renderSettings() {
    const pr = state.profile;
    document.getElementById('profName').value = pr.name || '';
    document.getElementById('profDegree').value = pr.degree || '';
    document.getElementById('profThesis').value = pr.thesis || '';
    document.getElementById('profGradDate').value = pr.gradDate || '';
    document.getElementById('profTargetIntake').value = pr.targetIntake || '';
    document.getElementById('profIeltsScore').value = pr.ieltsScore || '';
    document.getElementById('profIeltsExpiry').value = pr.ieltsExpiry || '';
    document.getElementById('profSkills').value = pr.skills || '';

    const box = document.getElementById('notifStatusBox');
    if (!('Notification' in window)) {
      box.innerHTML = `<strong>Browser Notifications:</strong> Not supported in this browser. Use <strong>Export .ICS Calendar</strong> for phone &amp; desktop reminders!`;
    } else if (Notification.permission === 'granted') {
      box.innerHTML = `<strong>Browser Notifications:</strong> <span style="color:var(--success);font-weight:700">Enabled ✓</span> — you'll get a daily deadline alert when VigilaTrack opens.`;
    } else if (Notification.permission === 'denied') {
      box.innerHTML = `<strong>Browser Notifications:</strong> <span style="color:var(--danger);font-weight:700">Blocked</span> in browser site settings. Re-enable there, or use <strong>Export .ICS Calendar</strong>.`;
    } else {
      box.innerHTML = `<strong>Browser Notifications:</strong> Not enabled yet. Click the button below to allow deadline popups, and export <strong>.ICS</strong> for reminders even when your browser is closed.`;
    }

    const activeDays = new Set(state.settings.defaultReminders || [30, 14, 7, 1]);
    document.getElementById('defaultReminderChips').innerHTML = REMINDER_PRESETS.map(d => `
      <label class="chip-check">
        <input type="checkbox" value="${d}" ${activeDays.has(d) ? 'checked' : ''} />
        <span>${d}d before</span>
      </label>
    `).join('');

    document.getElementById('showStartupDigest').checked = !!state.settings.showStartupDigest;
    document.getElementById('icsAlarmDays').value = state.settings.icsAlarmDays || '30, 14, 7, 1';
    document.getElementById('autoDailySync').checked = state.settings.autoDailySync !== false;
    document.getElementById('remoteFeedUrl').value = state.settings.remoteFeedUrl || '';
    const lastTxt = state.settings.lastSyncAt
      ? `Last synced: ${new Date(state.settings.lastSyncAt).toLocaleString()} — ${state.settings.lastSyncStatus || 'OK'}`
      : 'Not synced yet. Click "Sync Now" when connected to the internet.';
    document.getElementById('settingsLastSyncText').textContent = lastTxt;
  }

  // ---------- View: World Explorer (Live OpenAlex + Daily Sync) ----------
  const LIVE_PORTALS = [
    { title: 'EURAXESS Jobs (Europe)', desc: 'Live salaried PhD & MSCA Doctoral Network drug safety openings across Europe.', url: 'https://euraxess.ec.europa.eu/jobs/search?keywords=pharmacovigilance' },
    { title: 'AcademicTransfer (Netherlands)', desc: 'Official Dutch university PhD vacancies (Utrecht, Erasmus MC, Leiden, Groningen).', url: 'https://www.academictransfer.com/en/jobs/?q=pharmacoepidemiology' },
    { title: 'DAAD Scholarship Database', desc: 'Confirm country-specific German doctoral scholarship deadlines & eligibility.', url: 'https://www2.daad.de/deutschland/stipendium/datenbank/en/21148-scholarship-database/' },
    { title: 'Swiss ESKAS Portal', desc: 'Official Swiss Government Excellence Scholarships by home country.', url: 'https://www.sbfi.admin.ch/sbfi/en/home/education/scholarships-and-grants/swiss-government-excellence-scholarships.html' },
    { title: 'CampusChina (CSC)', desc: 'Chinese Government Scholarship Type A & Type B official portal.', url: 'https://www.campuschina.org/' },
    { title: 'Study in Korea (GKS)', desc: 'Global Korea Scholarship guidelines, university list & deadlines.', url: 'https://www.studyinkorea.go.kr/' },
    { title: 'Study in Japan (MEXT)', desc: 'Official MEXT Embassy & scholarship announcements.', url: 'https://www.studyinjapan.go.jp/en/smap-stopj-applications-research.html' },
    { title: 'A*STAR SINGA (Singapore)', desc: 'Singapore International Graduate Award portal (NUS, NTU, Duke-NUS).', url: 'https://www.a-star.edu.sg/Scholarships/for-graduate-studies/singapore-international-graduate-award-singa' },
    { title: 'HKPFS (Hong Kong)', desc: 'Hong Kong PhD Fellowship Scheme (HKU CSMPR, CUHK, PolyU).', url: 'https://cerg1.ugc.edu.hk/hkpfs/index.html' },
    { title: 'FindAPhD (Global)', desc: 'Live worldwide funded PhD listings in pharmacovigilance & pharmacology.', url: 'https://www.findaphd.com/phds/?Keywords=pharmacovigilance' },
    { title: 'PhDPortal (Global)', desc: 'International PhD & scholarship directory filtered for drug safety.', url: 'https://www.phdportal.com/search/phd/pharmacoepidemiology' },
    { title: 'Google Live Search (2027/28)', desc: 'Fresh web search for newly posted pharmacovigilance PhD scholarships.', url: 'https://www.google.com/search?q=pharmacovigilance+OR+pharmacoepidemiology+PhD+scholarship+deadline+2027+2028' }
  ];

  async function fetchJsonWithTimeout(url, timeoutMs = 12000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  function mapCountryCodeToRegion(code) {
    const c = (code || '').toUpperCase();
    if (['GB', 'UK'].includes(c)) return 'UK';
    if (['US', 'CA', 'MX'].includes(c)) return 'North America';
    if (['AU', 'NZ'].includes(c)) return 'Oceania';
    if (['CN', 'JP', 'KR', 'SG', 'HK', 'TW', 'MY', 'TH', 'IN', 'PK', 'BD', 'ID', 'VN', 'PH'].includes(c)) return 'Asia';
    if (['TR', 'SA', 'AE', 'QA', 'EG', 'JO', 'IR', 'OM', 'KW', 'IL'].includes(c)) return 'Middle East & Turkey';
    if (['BR', 'AR', 'CL', 'CO', 'PE'].includes(c)) return 'Latin America';
    if (['ZA', 'NG', 'KE', 'GH', 'ET', 'MA', 'TN'].includes(c)) return 'Africa';
    return 'Europe';
  }

  async function searchWorldUniversities(query, countryCode = '') {
    const meta = document.getElementById('worldUnivMeta');
    const out = document.getElementById('worldUnivResults');
    if (!query.trim()) {
      meta.textContent = 'Type any university name, city, or subject (e.g., "Toronto", "Cairo", "Sao Paulo", "Pharmacy").';
      return;
    }
    meta.textContent = 'Searching 100,000+ universities worldwide via OpenAlex live API…';
    out.innerHTML = '';
    try {
      const qEnc = encodeURIComponent(query.trim());
      const cc = countryCode.trim().toUpperCase();
      const filterParam = cc && /^[A-Z]{2}$/.test(cc) ? `&filter=country_code:${cc},type:education` : '&filter=type:education';
      const url = `https://api.openalex.org/institutions?search=${qEnc}${filterParam}&per_page=18`;
      const data = await fetchJsonWithTimeout(url);
      worldUnivLastResults = data.results || [];
      meta.innerHTML = `Found <strong>${(data.meta?.count || 0).toLocaleString()}</strong> universities matching "${escapeHtml(query)}" (showing top ${worldUnivLastResults.length}).`;
      if (!worldUnivLastResults.length) {
        out.innerHTML = `<div class="card empty-state" style="grid-column:1/-1"><h3>No universities found</h3><p>Try a broader keyword or clear the 2-letter country code.</p></div>`;
        return;
      }
      out.innerHTML = worldUnivLastResults.map((inst, idx) => {
        const name = inst.display_name || 'Unknown University';
        const country = inst.geo?.country || inst.country_code || '—';
        const city = inst.geo?.city || '';
        const hp = safeUrl(inst.homepage_url);
        const already = state.programs.some(p => (p.university || '').toLowerCase() === name.toLowerCase());
        return `
          <article class="program-card">
            <div class="pc-top">
              <div>
                <div class="pc-country">${escapeHtml(mapCountryCodeToRegion(inst.country_code))} • ${escapeHtml(country)}${city ? ' • ' + escapeHtml(city) : ''}</div>
                <div class="pc-univ">${escapeHtml(name)}</div>
                <div class="soft">${(inst.works_count || 0).toLocaleString()} indexed publications • ROR verified</div>
              </div>
              <span class="pill pill-info">Live</span>
            </div>
            <div class="pc-actions" style="border-top:none;padding-top:4px">
              ${hp ? `<a class="btn-subtle btn-xs" href="${escapeHtml(hp)}" target="_blank" rel="noopener noreferrer">Website ↗</a>` : `<span class="soft">No homepage</span>`}
              <div class="btn-row">
                <a class="btn-subtle btn-xs" href="https://www.google.com/search?q=${encodeURIComponent(name + ' PhD scholarship pharmacology pharmacovigilance deadline')}" target="_blank" rel="noopener noreferrer">Search Deadlines ↗</a>
                <button class="btn-primary btn-xs" data-add-world-idx="${idx}" ${already ? 'disabled' : ''}>${already ? 'Added ✓' : '+ Track'}</button>
              </div>
            </div>
          </article>`;
      }).join('');
    } catch (err) {
      meta.innerHTML = `<span style="color:var(--danger)">Could not reach OpenAlex live API (${escapeHtml(err.message || 'offline')}). Check your internet connection.</span>`;
    }
  }

  async function fetchLatestPapers(query = 'pharmacovigilance drug safety', silent = false) {
    const meta = document.getElementById('livePapersMeta');
    if (meta && !silent) meta.textContent = 'Fetching newest global pharmacovigilance research…';
    const qEnc = encodeURIComponent(query.trim() || 'pharmacovigilance drug safety');
    const url = `https://api.openalex.org/works?search=${qEnc}&sort=publication_date:desc&per_page=15`;
    const data = await fetchJsonWithTimeout(url);
    const items = (data.results || []).map(w => {
      const firstAuth = w.authorships?.[0];
      const inst = firstAuth?.institutions?.[0];
      return {
        id: w.id || uid('pap'),
        title: w.display_name || w.title || 'Untitled paper',
        date: w.publication_date || '',
        doi: safeUrl(w.doi || w.id),
        author: firstAuth?.author?.display_name || 'Unknown author',
        institution: inst?.display_name || '',
        countryCode: inst?.country_code || '',
        journal: w.primary_location?.source?.display_name || ''
      };
    });
    state.livePapers = items;
    saveState();
    if (currentView === 'explorer') renderLivePapersList();
    return items.length;
  }

  function renderLivePapersList() {
    const meta = document.getElementById('livePapersMeta');
    const out = document.getElementById('livePapersResults');
    const papers = state.livePapers || [];
    meta.innerHTML = papers.length
      ? `Showing <strong>${papers.length}</strong> newest global pharmacovigilance papers — use these to spot active PhD supervisors worldwide!`
      : `Click <strong>"Fetch Latest"</strong> or <strong>"Sync Now"</strong> when online to pull the newest research labs &amp; authors.`;
    out.innerHTML = papers.map((p, idx) => `
      <div class="paper-card">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <span class="pill pill-ok">${escapeHtml(p.date || 'Recent')}</span>
          ${p.journal ? `<span class="soft">${escapeHtml(p.journal)}</span>` : ''}
        </div>
        <div class="paper-title">${escapeHtml(p.title)}</div>
        <div class="muted"><strong>Lead author:</strong> ${escapeHtml(p.author)}${p.institution ? ' • ' + escapeHtml(p.institution) : ''}${p.countryCode ? ' (' + escapeHtml(p.countryCode) + ')' : ''}</div>
        <div class="btn-row">
          ${p.doi ? `<a class="btn-subtle btn-xs" href="${escapeHtml(p.doi)}" target="_blank" rel="noopener noreferrer">Open Paper ↗</a>` : ''}
          ${p.institution ? `<button class="btn-primary btn-xs" data-add-paper-idx="${idx}">+ Track Univ / PI</button>` : ''}
        </div>
      </div>`).join('');
  }

  function renderExplorer() {
    const summary = document.getElementById('syncStatusSummary');
    if (summary) {
      summary.textContent = state.settings.lastSyncAt
        ? `Last daily sync: ${new Date(state.settings.lastSyncAt).toLocaleString()} (${state.settings.lastSyncStatus || 'OK'}). Checks OpenAlex live feed + any configured remote deadlines JSON.`
        : 'Not synced yet — click "Sync Now" while online to pull the latest global pharmacovigilance research & active labs.';
    }
    const worldOut = document.getElementById('worldUnivResults');
    if (worldOut && !worldOut.innerHTML.trim()) {
      document.getElementById('worldUnivMeta').textContent = 'Search 100,000+ universities worldwide by name, city, or subject (requires internet).';
    }
    renderLivePapersList();
    document.getElementById('livePortalsGrid').innerHTML = LIVE_PORTALS.map(item => `
      <div class="backup-tile">
        <h3>${escapeHtml(item.title)}</h3>
        <p class="muted">${escapeHtml(item.desc)}</p>
        <a class="btn-secondary btn-sm" href="${escapeHtml(safeUrl(item.url))}" target="_blank" rel="noopener noreferrer">Open Live Portal ↗</a>
      </div>`).join('');
  }

  async function runDailySync(manual = false) {
    if (isSyncing) return;
    if (!navigator.onLine) {
      if (manual) toast('You are offline — connect to internet to sync.');
      return;
    }
    isSyncing = true;
    updateNetChip();
    let notes = [];
    try {
      const count = await fetchLatestPapers('pharmacovigilance drug safety', true);
      notes.push(`${count} latest papers`);

      // Optional user-configured remote curated JSON deadline feed
      const feedUrl = safeUrl(state.settings.remoteFeedUrl);
      if (feedUrl) {
        const feed = await fetchJsonWithTimeout(feedUrl);
        if (feed && Array.isArray(feed.programs)) {
          let added = 0, updated = 0;
          feed.programs.forEach(fp => {
            if (!fp || !fp.id || !fp.university) return;
            const existing = state.programs.find(p => p.id === fp.id);
            if (existing) {
              if (fp.deadline) existing.deadline = fp.deadline;
              if (fp.deadlineType) existing.deadlineType = fp.deadlineType;
              if (fp.stipend) existing.stipend = fp.stipend;
              if (fp.notes) existing.notes = fp.notes;
              updated++;
            } else {
              state.programs.push(fp);
              added++;
            }
          });
          notes.push(`feed: +${added} new / ${updated} updated`);
        }
      }

      state.settings.lastSyncAt = new Date().toISOString();
      state.settings.lastSyncStatus = notes.join(', ') || 'OK';
      saveState();
      if (manual) toast(`Synced live: ${state.settings.lastSyncStatus}`);
    } catch (err) {
      state.settings.lastSyncStatus = `Partial/failed (${err.message || 'network'})`;
      saveState();
      if (manual) toast(`Sync error: ${err.message || 'network unavailable'}`);
    } finally {
      isSyncing = false;
      updateChrome();
      if (currentView === 'explorer') renderExplorer();
      if (currentView === 'settings') renderSettings();
    }
  }

  // ---------- Detail Drawer ----------
  function openDrawer(progId, tab = 'checklist') {
    drawerProgramId = progId;
    drawerTab = tab;
    document.getElementById('detailDrawer').hidden = false;
    renderDrawer();
  }

  function closeDrawer() {
    drawerProgramId = null;
    document.getElementById('detailDrawer').hidden = true;
  }

  function renderDrawer() {
    const p = state.programs.find(x => x.id === drawerProgramId);
    if (!p) { closeDrawer(); return; }

    document.querySelectorAll('[data-drawer-tab]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.drawerTab === drawerTab);
    });

    const cd = formatCountdown(daysUntil(p.deadline), p.status);
    document.getElementById('drawerKicker').textContent = `${p.region || 'Europe'} • ${p.country}${p.city ? ' • ' + p.city : ''} — ${p.fundingType}`;
    document.getElementById('drawerTitle').textContent = p.university;
    document.getElementById('drawerSub').innerHTML = `${escapeHtml(p.scholarship)} &nbsp; <span class="pill ${cd.cls}">${escapeHtml(cd.text)}</span>`;

    const body = document.getElementById('drawerBody');
    const s = programStats(p);

    if (drawerTab === 'checklist') {
      const reqs = p.requirements || [];
      body.innerHTML = `
        <div class="progress-wrap">
          <div class="progress-label"><span><strong>${s.done} of ${s.total}</strong> requirements complete</span><span><strong>${s.pct}%</strong></span></div>
          <div class="progress-bar" style="height:9px"><div class="progress-fill ${s.pct === 100 ? 'done' : ''}" style="width:${s.pct}%"></div></div>
        </div>

        <form id="drawerAddReqForm" class="add-req-inline">
          <input type="text" id="newReqLabel" required placeholder="Add a scholarship requirement (e.g., Medical certificate)" />
          <select id="newReqCat">
            ${REQ_CATEGORIES.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}
          </select>
          <button type="submit" class="btn-primary btn-sm">Add</button>
        </form>

        <div style="display:flex;flex-direction:column;gap:7px">
          ${reqs.length ? reqs.map(r => `
            <div class="check-row ${r.done ? 'done' : ''}">
              <input type="checkbox" data-toggle-req="${escapeHtml(p.id)}|${escapeHtml(r.id)}" ${r.done ? 'checked' : ''} />
              <div class="check-main">
                <div class="check-label">${escapeHtml(r.label)}</div>
                <div class="check-meta">
                  <span class="tag">${escapeHtml(r.category)}</span>
                  <label class="soft" style="display:inline-flex;align-items:center;gap:4px">
                    Due:
                    <input type="date" data-req-due="${escapeHtml(p.id)}|${escapeHtml(r.id)}" value="${escapeHtml(r.dueDate || '')}" style="padding:2px 5px;font-size:11px" />
                  </label>
                </div>
              </div>
              <button class="icon-btn" style="width:28px;height:28px;font-size:15px" data-del-req="${escapeHtml(p.id)}|${escapeHtml(r.id)}" title="Remove requirement">&times;</button>
            </div>
          `).join('') : `<div class="empty-state"><p>No requirements added yet. Use the box above to list every scholarship requirement.</p></div>`}
        </div>
      `;

      document.getElementById('drawerAddReqForm').addEventListener('submit', e => {
        e.preventDefault();
        const label = document.getElementById('newReqLabel').value.trim();
        const cat = document.getElementById('newReqCat').value;
        if (!label) return;
        p.requirements.push({ id: uid('req'), label, category: cat, required: true, done: false, note: '', dueDate: '' });
        saveState();
        renderAll();
        toast('Requirement added.');
      });
    } else if (drawerTab === 'overview') {
      const uUrl = safeUrl(p.url);
      const dUrl = safeUrl(p.departmentUrl);
      body.innerHTML = `
        <div class="pc-meta-grid">
          <div><span class="pc-meta-label">Deadline</span><span class="pc-meta-val">${formatDate(p.deadline)} (${escapeHtml(p.deadlineType)})</span></div>
          <div><span class="pc-meta-label">Portal Opens</span><span class="pc-meta-val">${formatDate(p.portalOpen)}</span></div>
          <div><span class="pc-meta-label">Duration</span><span class="pc-meta-val">${escapeHtml(p.duration || '—')}</span></div>
          <div><span class="pc-meta-label">Priority</span><span class="pc-meta-val">${escapeHtml(p.priority)}</span></div>
          <div style="grid-column:span 2"><span class="pc-meta-label">PhD Program</span><span class="pc-meta-val">${escapeHtml(p.program)}</span></div>
          <div style="grid-column:span 2"><span class="pc-meta-label">Stipend / Salary</span><span class="pc-meta-val">${escapeHtml(p.stipend || '—')}</span></div>
          <div style="grid-column:span 2"><span class="pc-meta-label">Supervisor (PI)</span><span class="pc-meta-val">${escapeHtml(p.supervisorName || 'Not identified yet')} (${escapeHtml(p.supervisorStatus || 'Not Contacted')})</span></div>
        </div>
        <div class="btn-row">
          ${uUrl ? `<a class="btn-primary btn-sm" href="${escapeHtml(uUrl)}" target="_blank" rel="noopener noreferrer">Open Scholarship Portal ↗</a>` : ''}
          ${dUrl ? `<a class="btn-secondary btn-sm" href="${escapeHtml(dUrl)}" target="_blank" rel="noopener noreferrer">Department / Jobs ↗</a>` : ''}
        </div>
        <div class="form-group">
          <label for="drawerNotesInput">Eligibility Notes &amp; Strategy (auto-saves)</label>
          <textarea id="drawerNotesInput" rows="7">${escapeHtml(p.notes || '')}</textarea>
        </div>
        <div class="btn-row" style="justify-content:space-between;margin-top:auto">
          <div class="btn-row">
            <button class="btn-secondary btn-sm" data-edit-prog="${escapeHtml(p.id)}">Edit Full Details</button>
            <button class="btn-secondary btn-sm" data-dup-prog="${escapeHtml(p.id)}">Duplicate</button>
          </div>
          <button class="btn-danger btn-sm" data-del-prog="${escapeHtml(p.id)}">Delete University</button>
        </div>
      `;
      document.getElementById('drawerNotesInput').addEventListener('change', e => {
        p.notes = e.target.value;
        saveState();
        toast('Notes saved.');
      });
    } else if (drawerTab === 'reminders') {
      const rem = new Set(p.reminders || state.settings.defaultReminders);
      body.innerHTML = `
        <div class="info-strip card" style="margin:0">
          Choose how many days before <strong>${formatDate(p.deadline)}</strong> VigilaTrack should flag this university in your Reminders bell &amp; startup alerts.
        </div>
        <div class="chip-checkbox-row" id="drawerReminderChips">
          ${REMINDER_PRESETS.map(d => `
            <label class="chip-check">
              <input type="checkbox" value="${d}" ${rem.has(d) ? 'checked' : ''} />
              <span>${d} days before</span>
            </label>
          `).join('')}
        </div>
        <button class="btn-primary btn-sm" id="saveDrawerRemindersBtn" style="align-self:flex-start">Save Reminder Schedule</button>
        <hr class="divider" />
        <div>
          <h3 style="font-size:14px;margin-bottom:8px">Upcoming Reminder Dates</h3>
          <div style="display:flex;flex-direction:column;gap:6px">
            ${Array.from(rem).sort((a, b) => b - a).map(d => {
              const dt = parseIsoDate(p.deadline);
              if (!dt) return '';
              dt.setDate(dt.getDate() - d);
              const iso = toIsoDate(dt);
              const left = daysUntil(iso);
              return `
                <div class="pipeline-row">
                  <span><strong>${d}d before</strong> — ${formatDate(iso)}</span>
                  <span class="pill ${left < 0 ? 'pill-muted' : left <= 7 ? 'pill-soon' : 'pill-ok'}">${left < 0 ? 'Passed' : left === 0 ? 'Today' : `In ${left}d`}</span>
                </div>`;
            }).join('')}
          </div>
        </div>
      `;
      document.getElementById('saveDrawerRemindersBtn').addEventListener('click', () => {
        const chosen = Array.from(document.querySelectorAll('#drawerReminderChips input:checked')).map(i => Number(i.value)).sort((a, b) => b - a);
        p.reminders = chosen.length ? chosen : [30, 14, 7, 1];
        saveState();
        renderAll();
        toast('Reminder schedule updated.');
      });
    }
  }

  // ---------- Modals: Program & Master Doc ----------
  function openProgramModal(progId = null) {
    const pfs = document.getElementById('pfStatus');
    if (!pfs.options.length) {
      pfs.innerHTML = STATUS_OPTIONS.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    }
    const p = progId ? state.programs.find(x => x.id === progId) : null;
    document.getElementById('programModalTitle').textContent = p ? `Edit: ${p.university}` : 'Add University / Scholarship';
    document.getElementById('pfId').value = p ? p.id : '';
    document.getElementById('pfUniversity').value = p ? p.university : '';
    document.getElementById('pfScholarship').value = p ? p.scholarship : '';
    document.getElementById('pfRegion').value = p ? (p.region || 'Europe') : 'Asia';
    document.getElementById('pfCountry').value = p ? p.country : '';
    document.getElementById('pfCity').value = p ? p.city || '' : '';
    document.getElementById('pfFundingType').value = p ? p.fundingType : 'Scholarship';
    document.getElementById('pfProgram').value = p ? p.program || '' : '';
    document.getElementById('pfDeadline').value = p ? p.deadline || '' : '';
    document.getElementById('pfDeadlineType').value = p ? p.deadlineType || 'Fixed' : 'Fixed';
    document.getElementById('pfPortalOpen').value = p ? p.portalOpen || '' : '';
    document.getElementById('pfStatus').value = p ? p.status : 'Researching';
    document.getElementById('pfPriority').value = p ? p.priority : 'High';
    document.getElementById('pfDuration').value = p ? p.duration || '' : '3–4 years';
    document.getElementById('pfStipend').value = p ? p.stipend || '' : '';
    document.getElementById('pfTags').value = p ? (p.focusTags || []).join(', ') : 'Pharmacovigilance';
    document.getElementById('pfUrl').value = p ? p.url || '' : '';
    document.getElementById('pfDeptUrl').value = p ? p.departmentUrl || '' : '';
    document.getElementById('pfSupName').value = p ? p.supervisorName || '' : '';
    document.getElementById('pfSupEmail').value = p ? p.supervisorEmail || '' : '';
    document.getElementById('pfSupStatus').value = p ? p.supervisorStatus || 'Not Contacted' : 'Not Contacted';
    document.getElementById('pfSupFollowUp').value = p ? p.supervisorFollowUp || '' : '';
    document.getElementById('pfReminderDays').value = p ? (p.reminders || []).join(', ') : (state.settings.defaultReminders || [60, 30, 14, 7, 1]).join(', ');
    document.getElementById('pfNotes').value = p ? p.notes || '' : '';
    document.getElementById('pfAutoTemplateWrap').style.display = p ? 'none' : '';
    document.getElementById('programModal').hidden = false;
  }

  function openMasterDocModal(docId = null) {
    const mdc = document.getElementById('mdCategory');
    if (!mdc.options.length) {
      mdc.innerHTML = REQ_CATEGORIES.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    }
    const d = docId ? state.masterDocs.find(x => x.id === docId) : null;
    document.getElementById('masterDocModalTitle').textContent = d ? 'Edit Master Document' : 'Add Master Document';
    document.getElementById('mdId').value = d ? d.id : '';
    document.getElementById('mdTitle').value = d ? d.title : '';
    document.getElementById('mdCategory').value = d ? d.category : 'Academic';
    document.getElementById('mdStatus').value = d ? d.status : 'Not Started';
    document.getElementById('mdExpiry').value = d ? d.expiryDate || '' : '';
    document.getElementById('mdLocation').value = d ? d.location || '' : '';
    document.getElementById('mdKeywords').value = d ? (d.keywords || []).join(', ') : '';
    document.getElementById('mdNotes').value = d ? d.notes || '' : '';
    document.getElementById('masterDocModal').hidden = false;
  }

  // ---------- Exports (.ICS, JSON, CSV) ----------
  function icsEscape(str) {
    return String(str || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportICS() {
    const alarms = parseReminderDays(state.settings.icsAlarmDays, [30, 14, 7, 1]);
    const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//VigilaTrack//PhD Scholarship Tracker//EN',
      'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:PhD & Scholarship Deadlines (Pharmacovigilance)'
    ];

    state.programs.forEach(p => {
      if (!p.deadline || ['Archived', 'Rejected'].includes(p.status)) return;
      const d = p.deadline.replace(/-/g, '');
      const s = programStats(p);
      const next = parseIsoDate(p.deadline);
      next.setDate(next.getDate() + 1);
      const dEnd = toIsoDate(next).replace(/-/g, '');
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${p.id}@vigilatrack.local`);
      lines.push(`DTSTAMP:${nowStamp}`);
      lines.push(`DTSTART;VALUE=DATE:${d}`);
      lines.push(`DTEND;VALUE=DATE:${dEnd}`);
      lines.push(`SUMMARY:${icsEscape(`[PhD ${p.deadlineType}] ${p.university} — ${p.scholarship}`)}`);
      lines.push(`DESCRIPTION:${icsEscape(`Program: ${p.program}\nStatus: ${p.status}\nRequirements ready: ${s.done}/${s.total}\nPortal: ${p.url || ''}\nNotes: ${p.notes || ''}`)}`);
      if (p.city || p.country) lines.push(`LOCATION:${icsEscape([p.city, p.country].filter(Boolean).join(', '))}`);
      alarms.forEach(days => {
        lines.push('BEGIN:VALARM');
        lines.push('ACTION:DISPLAY');
        lines.push(`TRIGGER:-P${days}D`);
        lines.push(`DESCRIPTION:${icsEscape(`Reminder (${days}d): ${p.university} scholarship deadline!`)}`);
        lines.push('END:VALARM');
      });
      lines.push('END:VEVENT');

      if (p.portalOpen) {
        const od = p.portalOpen.replace(/-/g, '');
        const onext = parseIsoDate(p.portalOpen);
        onext.setDate(onext.getDate() + 1);
        const oEnd = toIsoDate(onext).replace(/-/g, '');
        lines.push('BEGIN:VEVENT');
        lines.push(`UID:${p.id}-open@vigilatrack.local`);
        lines.push(`DTSTAMP:${nowStamp}`);
        lines.push(`DTSTART;VALUE=DATE:${od}`);
        lines.push(`DTEND;VALUE=DATE:${oEnd}`);
        lines.push(`SUMMARY:${icsEscape(`[Portal Opens] ${p.university} — ${p.scholarship}`)}`);
        lines.push('BEGIN:VALARM');
        lines.push('ACTION:DISPLAY');
        lines.push('TRIGGER:-P3D');
        lines.push(`DESCRIPTION:${icsEscape(`Portal opens in 3 days: ${p.university}`)}`);
        lines.push('END:VALARM');
        lines.push('END:VEVENT');
      }
    });

    lines.push('END:VCALENDAR');
    downloadFile(`vigilatrack-phd-deadlines-${todayIso()}.ics`, lines.join('\r\n'), 'text/calendar;charset=utf-8');
    toast('Calendar (.ICS) exported with reminder alarms!');
  }

  function exportJSON() {
    downloadFile(`vigilatrack-backup-${todayIso()}.json`, JSON.stringify(state, null, 2), 'application/json');
    toast('JSON backup downloaded.');
  }

  function csvCell(val) {
    const s = String(val ?? '');
    return `"${s.replace(/"/g, '""')}"`;
  }

  function exportCSV() {
    const header = ['Region', 'University', 'Country', 'City', 'Scholarship', 'Program', 'Funding Type', 'Stipend', 'Deadline', 'Deadline Type', 'Days Left', 'Status', 'Priority', 'Reqs Done', 'Reqs Total', 'Readiness %', 'Missing Requirements', 'Supervisor', 'Supervisor Status', 'Portal URL'];
    const rows = state.programs.map(p => {
      const s = programStats(p);
      const miss = (p.requirements || []).filter(r => !r.done).map(r => r.label).join(' | ');
      return [
        p.region || 'Europe', p.university, p.country, p.city, p.scholarship, p.program, p.fundingType, p.stipend,
        p.deadline, p.deadlineType, daysUntil(p.deadline) ?? '', p.status, p.priority,
        s.done, s.total, s.pct, miss, p.supervisorName, p.supervisorStatus, p.url
      ].map(csvCell).join(',');
    });
    downloadFile(`vigilatrack-phd-tracker-${todayIso()}.csv`, [header.map(csvCell).join(','), ...rows].join('\r\n'), 'text/csv;charset=utf-8');
    toast('CSV spreadsheet exported.');
  }

  // ---------- Sidebar Mobile ----------
  function closeSidebarMobile() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebarOverlay').classList.remove('open');
  }

  // ---------- Event Binding ----------
  function bindEvents() {
    // Nav (sidebar + mobile bottom nav)
    document.querySelectorAll('.nav-item, .mb-item').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    window.addEventListener('online', () => { updateNetChip(); if (state.settings.autoDailySync !== false) checkAutoDailySync(); });
    window.addEventListener('offline', updateNetChip);

    // Explorer tabs & forms
    document.querySelectorAll('[data-exp-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.expTab;
        document.querySelectorAll('[data-exp-tab]').forEach(b => b.classList.toggle('active', b === btn));
        document.getElementById('expTabUniversities').classList.toggle('active', target === 'universities');
        document.getElementById('expTabPapers').classList.toggle('active', target === 'papers');
        document.getElementById('expTabPortals').classList.toggle('active', target === 'portals');
      });
    });
    document.getElementById('worldUnivSearchForm').addEventListener('submit', e => {
      e.preventDefault();
      searchWorldUniversities(
        document.getElementById('worldUnivQuery').value,
        document.getElementById('worldUnivCountry').value
      );
    });
    document.getElementById('livePapersForm').addEventListener('submit', async e => {
      e.preventDefault();
      try {
        const n = await fetchLatestPapers(document.getElementById('livePaperQuery').value);
        toast(`Fetched ${n} latest papers!`);
      } catch (err) {
        toast(`Could not fetch feed: ${err.message || 'offline'}`);
      }
    });
    document.getElementById('syncNowBtn').addEventListener('click', () => runDailySync(true));
    document.getElementById('settingsSyncNowBtn').addEventListener('click', () => runDailySync(true));
    document.getElementById('saveSyncSettingsBtn').addEventListener('click', () => {
      state.settings.autoDailySync = document.getElementById('autoDailySync').checked;
      state.settings.remoteFeedUrl = document.getElementById('remoteFeedUrl').value.trim();
      saveState();
      toast('Sync settings saved!');
    });

    // Install PWA prompt (Chrome on Pixel 7 Pro / Android)
    const installBtn = document.getElementById('installPwaBtn');
    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();
      deferredInstallPrompt = e;
      if (installBtn) installBtn.style.display = '';
    });
    if (installBtn) {
      installBtn.addEventListener('click', async () => {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        installBtn.style.display = 'none';
      });
    }
    document.getElementById('sidebarProfileCard').addEventListener('click', () => switchView('settings'));
    document.getElementById('menuToggleBtn').addEventListener('click', () => {
      document.getElementById('sidebar').classList.add('open');
      document.getElementById('sidebarOverlay').classList.add('open');
    });
    document.getElementById('sidebarCloseBtn').addEventListener('click', closeSidebarMobile);
    document.getElementById('sidebarOverlay').addEventListener('click', closeSidebarMobile);

    // Theme
    document.getElementById('themeToggleBtn').addEventListener('click', () => {
      state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
      saveState();
      applyTheme();
    });

    // Bell popover
    const bellBtn = document.getElementById('reminderBellBtn');
    const pop = document.getElementById('reminderPopover');
    bellBtn.addEventListener('click', e => {
      e.stopPropagation();
      pop.hidden = !pop.hidden;
    });
    document.addEventListener('click', e => {
      if (!pop.hidden && !pop.contains(e.target) && !bellBtn.contains(e.target)) {
        pop.hidden = true;
      }
    });
    document.getElementById('enableNotifPopoverBtn').addEventListener('click', requestBrowserNotifications);

    // Quick add & ICS
    document.getElementById('addProgramTopBtn').addEventListener('click', () => openProgramModal());
    document.getElementById('exportIcsQuickBtn').addEventListener('click', exportICS);
    document.getElementById('exportIcsBtn').addEventListener('click', exportICS);
    document.getElementById('settingsExportIcsBtn').addEventListener('click', exportICS);

    // Programs filters
    ['programSearch', 'filterRegion', 'filterCountry', 'filterFunding', 'filterStatus', 'filterPriority', 'sortPrograms'].forEach(id => {
      document.getElementById(id).addEventListener('input', renderPrograms);
      document.getElementById(id).addEventListener('change', renderPrograms);
    });
    document.getElementById('viewCardsBtn').addEventListener('click', () => {
      programsLayout = 'cards';
      document.getElementById('viewCardsBtn').classList.add('active');
      document.getElementById('viewTableBtn').classList.remove('active');
      renderPrograms();
    });
    document.getElementById('viewTableBtn').addEventListener('click', () => {
      programsLayout = 'table';
      document.getElementById('viewTableBtn').classList.add('active');
      document.getElementById('viewCardsBtn').classList.remove('active');
      renderPrograms();
    });

    // Requirements Hub tabs & filters
    document.querySelectorAll('[data-req-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.reqTab;
        document.querySelectorAll('[data-req-tab]').forEach(b => b.classList.toggle('active', b === btn));
        document.getElementById('reqTabMaster').classList.toggle('active', target === 'master');
        document.getElementById('reqTabMissing').classList.toggle('active', target === 'missing');
      });
    });
    document.getElementById('addMasterDocBtn').addEventListener('click', () => openMasterDocModal());
    ['reqFilterCategory', 'reqFilterProgram', 'reqFilterState'].forEach(id => {
      document.getElementById(id).addEventListener('change', renderMissingMatrix);
    });
    document.getElementById('reqExpandAllBtn').addEventListener('click', () => {
      matrixAllExpanded = !matrixAllExpanded;
      state.programs.forEach(p => { matrixCollapsed[p.id] = !matrixAllExpanded; });
      renderMissingMatrix();
    });

    // Calendar nav
    document.getElementById('calPrevBtn').addEventListener('click', () => {
      calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() - 1, 1);
      selectedCalDate = '';
      renderCalendar();
    });
    document.getElementById('calNextBtn').addEventListener('click', () => {
      calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() + 1, 1);
      selectedCalDate = '';
      renderCalendar();
    });
    document.getElementById('calTodayBtn').addEventListener('click', () => {
      calCursor = startOfMonth(new Date());
      selectedCalDate = todayIso();
      renderCalendar();
    });

    // Supervisors
    document.getElementById('supFilterStatus').addEventListener('change', renderSupervisors);
    document.getElementById('emailTemplateProgram').addEventListener('change', e => {
      customEmailDirty = false;
      fillEmailTemplate(e.target.value);
    });
    document.getElementById('emailBodyBox').addEventListener('input', () => { customEmailDirty = true; });
    document.getElementById('resetEmailTemplateBtn').addEventListener('click', () => {
      fillEmailTemplate(document.getElementById('emailTemplateProgram').value);
      toast('Template reset.');
    });
    document.getElementById('copyEmailBtn').addEventListener('click', () => {
      navigator.clipboard?.writeText(document.getElementById('emailBodyBox').value)
        .then(() => toast('Email body copied to clipboard!'))
        .catch(() => toast('Select and copy the text manually.'));
    });
    document.getElementById('copySubjectBtn').addEventListener('click', () => {
      navigator.clipboard?.writeText(document.getElementById('emailSubjectBox').value)
        .then(() => toast('Subject copied!'))
        .catch(() => toast('Select and copy the subject manually.'));
    });

    // Settings
    document.getElementById('profileForm').addEventListener('submit', e => {
      e.preventDefault();
      state.profile = {
        name: document.getElementById('profName').value.trim() || 'MPhil Graduate',
        degree: document.getElementById('profDegree').value.trim(),
        thesis: document.getElementById('profThesis').value.trim() || 'Pharmacovigilance',
        gradDate: document.getElementById('profGradDate').value,
        targetIntake: document.getElementById('profTargetIntake').value.trim(),
        ieltsScore: document.getElementById('profIeltsScore').value.trim(),
        ieltsExpiry: document.getElementById('profIeltsExpiry').value,
        skills: document.getElementById('profSkills').value.trim()
      };
      saveState();
      updateChrome();
      toast('Profile saved!');
    });
    document.getElementById('requestNotifPermBtn').addEventListener('click', requestBrowserNotifications);
    document.getElementById('testNotifBtn').addEventListener('click', () => {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('VigilaTrack Test Alert', { body: 'Your PhD & scholarship deadline reminders are active!' });
      } else {
        toast('In-app alert test: Enable browser notifications for desktop popups.');
      }
    });
    document.getElementById('saveReminderSettingsBtn').addEventListener('click', () => {
      const days = Array.from(document.querySelectorAll('#defaultReminderChips input:checked')).map(i => Number(i.value)).sort((a, b) => b - a);
      state.settings.defaultReminders = days.length ? days : [30, 14, 7, 1];
      state.settings.showStartupDigest = document.getElementById('showStartupDigest').checked;
      state.settings.icsAlarmDays = document.getElementById('icsAlarmDays').value.trim() || '30, 14, 7, 1';
      saveState();
      toast('Reminder preferences saved.');
    });

    document.getElementById('exportJsonBtn').addEventListener('click', exportJSON);
    document.getElementById('exportCsvBtn').addEventListener('click', exportCSV);
    document.getElementById('printReportBtn').addEventListener('click', () => window.print());
    document.getElementById('importJsonInput').addEventListener('change', e => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!parsed || !Array.isArray(parsed.programs)) throw new Error('Invalid backup format');
          if (!confirm(`Import backup with ${parsed.programs.length} universities? This will replace your current local data.`)) return;
          state = {
            ...deepClone(window.PV_SEED),
            ...parsed,
            profile: { ...deepClone(window.PV_SEED.profile), ...(parsed.profile || {}) },
            settings: { ...deepClone(window.PV_SEED.settings), ...(parsed.settings || {}) }
          };
          saveState();
          renderAll();
          toast('Backup imported successfully!');
        } catch {
          toast('Could not import file — invalid JSON backup.');
        } finally {
          e.target.value = '';
        }
      };
      reader.readAsText(file);
    });
    document.getElementById('resetDemoBtn').addEventListener('click', () => {
      if (!confirm('Reset all data back to the curated European Pharmacovigilance PhD defaults?')) return;
      state = deepClone(window.PV_SEED);
      saveState();
      renderAll();
      toast('Reset to curated default list.');
    });

    // Drawer tabs
    document.querySelectorAll('[data-drawer-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        drawerTab = btn.dataset.drawerTab;
        renderDrawer();
      });
    });

    // Close modals/drawer
    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.close;
        if (id === 'detailDrawer') closeDrawer();
        else document.getElementById(id).hidden = true;
      });
    });
    ['programModal', 'masterDocModal', 'detailDrawer'].forEach(id => {
      document.getElementById(id).addEventListener('click', e => {
        if (e.target.id === id) {
          if (id === 'detailDrawer') closeDrawer();
          else e.target.hidden = true;
        }
      });
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        document.getElementById('programModal').hidden = true;
        document.getElementById('masterDocModal').hidden = true;
        closeDrawer();
        pop.hidden = true;
      }
    });

    // Save Program Form
    document.getElementById('programForm').addEventListener('submit', e => {
      e.preventDefault();
      const id = document.getElementById('pfId').value;
      const existing = id ? state.programs.find(x => x.id === id) : null;
      const payload = {
        id: existing ? existing.id : uid('prog'),
        university: document.getElementById('pfUniversity').value.trim(),
        scholarship: document.getElementById('pfScholarship').value.trim(),
        region: document.getElementById('pfRegion').value,
        country: document.getElementById('pfCountry').value.trim(),
        city: document.getElementById('pfCity').value.trim(),
        fundingType: document.getElementById('pfFundingType').value,
        program: document.getElementById('pfProgram').value.trim(),
        deadline: document.getElementById('pfDeadline').value,
        deadlineType: document.getElementById('pfDeadlineType').value,
        portalOpen: document.getElementById('pfPortalOpen').value,
        status: document.getElementById('pfStatus').value,
        priority: document.getElementById('pfPriority').value,
        duration: document.getElementById('pfDuration').value.trim(),
        stipend: document.getElementById('pfStipend').value.trim(),
        focusTags: document.getElementById('pfTags').value.split(',').map(s => s.trim()).filter(Boolean),
        url: document.getElementById('pfUrl').value.trim(),
        departmentUrl: document.getElementById('pfDeptUrl').value.trim(),
        supervisorName: document.getElementById('pfSupName').value.trim(),
        supervisorEmail: document.getElementById('pfSupEmail').value.trim(),
        supervisorStatus: document.getElementById('pfSupStatus').value,
        supervisorFollowUp: document.getElementById('pfSupFollowUp').value,
        reminders: parseReminderDays(document.getElementById('pfReminderDays').value, state.settings.defaultReminders),
        notes: document.getElementById('pfNotes').value.trim(),
        requirements: existing
          ? existing.requirements
          : (document.getElementById('pfAutoTemplate').checked
            ? STANDARD_REQ_TEMPLATE.map(t => ({ id: uid('req'), label: t.label, category: t.category, required: t.required, done: false, note: '', dueDate: '' }))
            : [])
      };

      if (existing) {
        Object.assign(existing, payload);
        toast(`Updated ${payload.university}.`);
      } else {
        state.programs.push(payload);
        toast(`Added ${payload.university}!`);
      }
      saveState();
      document.getElementById('programModal').hidden = true;
      renderAll();
    });

    // Save Master Doc Form
    document.getElementById('masterDocForm').addEventListener('submit', e => {
      e.preventDefault();
      const id = document.getElementById('mdId').value;
      const existing = id ? state.masterDocs.find(x => x.id === id) : null;
      const payload = {
        id: existing ? existing.id : uid('md'),
        title: document.getElementById('mdTitle').value.trim(),
        category: document.getElementById('mdCategory').value,
        status: document.getElementById('mdStatus').value,
        expiryDate: document.getElementById('mdExpiry').value,
        location: document.getElementById('mdLocation').value.trim(),
        keywords: document.getElementById('mdKeywords').value.split(',').map(s => s.trim()).filter(Boolean),
        notes: document.getElementById('mdNotes').value.trim()
      };
      if (existing) Object.assign(existing, payload);
      else state.masterDocs.push(payload);
      saveState();
      document.getElementById('masterDocModal').hidden = true;
      renderAll();
      toast(existing ? 'Document updated.' : 'Master document added.');
    });

    // Global delegated clicks
    document.addEventListener('click', e => {
      const jump = e.target.closest('[data-jump]');
      if (jump) { switchView(jump.dataset.jump); return; }

      const snooze = e.target.closest('[data-snooze]');
      if (snooze) { snoozeAlert(snooze.dataset.snooze, 3); return; }

      const editProg = e.target.closest('[data-edit-prog]');
      if (editProg) { e.stopPropagation(); openProgramModal(editProg.dataset.editProg); return; }

      const delProg = e.target.closest('[data-del-prog]');
      if (delProg) {
        const p = state.programs.find(x => x.id === delProg.dataset.delProg);
        if (p && confirm(`Delete "${p.university}" and all its checklist items?`)) {
          state.programs = state.programs.filter(x => x.id !== p.id);
          saveState();
          closeDrawer();
          renderAll();
          toast('University removed.');
        }
        return;
      }

      const dupProg = e.target.closest('[data-dup-prog]');
      if (dupProg) {
        const p = state.programs.find(x => x.id === dupProg.dataset.dupProg);
        if (p) {
          const copy = deepClone(p);
          copy.id = uid('prog');
          copy.university = p.university + ' (Copy)';
          copy.status = 'Researching';
          copy.requirements.forEach(r => { r.id = uid('req'); r.done = false; });
          state.programs.push(copy);
          saveState();
          renderAll();
          openDrawer(copy.id);
          toast('Duplicated program.');
        }
        return;
      }

      const openProg = e.target.closest('[data-open-prog]');
      if (openProg && !e.target.closest('select, a, input, button[data-edit-prog]')) {
        pop.hidden = true;
        openDrawer(openProg.dataset.openProg);
        return;
      }

      const delReq = e.target.closest('[data-del-req]');
      if (delReq) {
        const [pid, rid] = delReq.dataset.delReq.split('|');
        const p = state.programs.find(x => x.id === pid);
        if (p) {
          p.requirements = p.requirements.filter(r => r.id !== rid);
          saveState();
          renderAll();
        }
        return;
      }

      const syncDoc = e.target.closest('[data-sync-doc]');
      if (syncDoc) { syncMasterDoc(syncDoc.dataset.syncDoc); return; }

      const editDoc = e.target.closest('[data-edit-doc]');
      if (editDoc) { openMasterDocModal(editDoc.dataset.editDoc); return; }

      const delDoc = e.target.closest('[data-del-doc]');
      if (delDoc) {
        const doc = state.masterDocs.find(d => d.id === delDoc.dataset.delDoc);
        if (doc && confirm(`Delete master document "${doc.title}"?`)) {
          state.masterDocs = state.masterDocs.filter(d => d.id !== doc.id);
          saveState();
          renderAll();
        }
        return;
      }

      const matrixHead = e.target.closest('[data-toggle-matrix]');
      if (matrixHead && !e.target.closest('button')) {
        const pid = matrixHead.dataset.toggleMatrix;
        matrixCollapsed[pid] = !matrixCollapsed[pid];
        renderMissingMatrix();
        return;
      }

      const calDay = e.target.closest('[data-cal-day]');
      if (calDay) {
        selectedCalDate = calDay.dataset.calDay;
        renderCalendar();
        return;
      }

      const loadEmail = e.target.closest('[data-load-email]');
      if (loadEmail) {
        document.getElementById('emailTemplateProgram').value = loadEmail.dataset.loadEmail;
        fillEmailTemplate(loadEmail.dataset.loadEmail);
        toast('Email draft updated for selected university.');
        return;
      }

      const addWorld = e.target.closest('[data-add-world-idx]');
      if (addWorld) {
        const inst = worldUnivLastResults[Number(addWorld.dataset.addWorldIdx)];
        if (inst) {
          const newProg = {
            id: uid('prog'),
            region: mapCountryCodeToRegion(inst.country_code),
            university: inst.display_name,
            country: inst.geo?.country || inst.country_code || 'International',
            city: inst.geo?.city || '',
            program: 'PhD in Pharmacovigilance / Pharmacology / Drug Safety',
            scholarship: 'Verify Funding / Doctoral Scholarship',
            fundingType: 'Scholarship',
            stipend: 'Check official university portal',
            duration: '3–4 years',
            deadline: '',
            deadlineType: 'Rolling',
            portalOpen: '',
            url: safeUrl(inst.homepage_url),
            departmentUrl: safeUrl(inst.homepage_url),
            focusTags: ['Pharmacovigilance', 'Added from Live Search'],
            priority: 'Medium',
            status: 'Researching',
            supervisorName: '',
            supervisorEmail: '',
            supervisorStatus: 'Not Contacted',
            supervisorFollowUp: '',
            notes: `Added from OpenAlex global directory (${(inst.works_count || 0).toLocaleString()} indexed publications). Set exact scholarship deadline after checking official portal.`,
            reminders: [...(state.settings.defaultReminders || [30, 14, 7, 1])],
            requirements: STANDARD_REQ_TEMPLATE.map(t => ({ id: uid('req'), label: t.label, category: t.category, required: t.required, done: false, note: '', dueDate: '' }))
          };
          state.programs.push(newProg);
          saveState();
          addWorld.disabled = true;
          addWorld.textContent = 'Added ✓';
          updateChrome();
          populateFilterOptions();
          toast(`Added ${inst.display_name} to your tracker!`);
        }
        return;
      }

      const addPap = e.target.closest('[data-add-paper-idx]');
      if (addPap) {
        const pap = (state.livePapers || [])[Number(addPap.dataset.addPaperIdx)];
        if (pap && pap.institution) {
          const newProg = {
            id: uid('prog'),
            region: mapCountryCodeToRegion(pap.countryCode),
            university: pap.institution,
            country: pap.countryCode || 'International',
            city: '',
            program: `PhD Research — ${pap.title.slice(0, 70)}`,
            scholarship: 'Verify Funding / PI Grant / National Scholarship',
            fundingType: 'Scholarship',
            stipend: 'Check department funding',
            duration: '3–4 years',
            deadline: '',
            deadlineType: 'Rolling',
            portalOpen: '',
            url: pap.doi || '',
            departmentUrl: '',
            focusTags: ['Pharmacovigilance', 'Active Lab 2026/27'],
            priority: 'Medium',
            status: 'Researching',
            supervisorName: pap.author,
            supervisorEmail: '',
            supervisorStatus: 'Not Contacted',
            supervisorFollowUp: '',
            notes: `Discovered via daily live feed (${pap.date}). Paper: "${pap.title}"`,
            reminders: [...(state.settings.defaultReminders || [30, 14, 7, 1])],
            requirements: STANDARD_REQ_TEMPLATE.map(t => ({ id: uid('req'), label: t.label, category: t.category, required: t.required, done: false, note: '', dueDate: '' }))
          };
          state.programs.push(newProg);
          saveState();
          renderAll();
          toast(`Added ${pap.institution} (PI: ${pap.author})!`);
        }
        return;
      }
    });

    // Global delegated changes (checkboxes, inline selects, dates)
    document.addEventListener('change', e => {
      const t = e.target;
      if (t.dataset.toggleReq) {
        const [pid, rid] = t.dataset.toggleReq.split('|');
        const p = state.programs.find(x => x.id === pid);
        const r = p?.requirements.find(x => x.id === rid);
        if (r) {
          r.done = t.checked;
          saveState();
          renderAll();
        }
        return;
      }
      if (t.dataset.reqDue) {
        const [pid, rid] = t.dataset.reqDue.split('|');
        const p = state.programs.find(x => x.id === pid);
        const r = p?.requirements.find(x => x.id === rid);
        if (r) {
          r.dueDate = t.value;
          saveState();
          toast('Requirement due date saved.');
        }
        return;
      }
      if (t.dataset.inlineStatus) {
        const p = state.programs.find(x => x.id === t.dataset.inlineStatus);
        if (p) {
          p.status = t.value;
          saveState();
          renderAll();
          toast(`${p.university} → ${t.value}`);
        }
        return;
      }
      if (t.dataset.mdStatus) {
        const doc = state.masterDocs.find(d => d.id === t.dataset.mdStatus);
        if (doc) {
          doc.status = t.value;
          saveState();
          renderAll();
        }
        return;
      }
      if (t.dataset.supStatus) {
        const p = state.programs.find(x => x.id === t.dataset.supStatus);
        if (p) {
          p.supervisorStatus = t.value;
          saveState();
          renderAll();
        }
        return;
      }
      if (t.dataset.supFu) {
        const p = state.programs.find(x => x.id === t.dataset.supFu);
        if (p) {
          p.supervisorFollowUp = t.value;
          saveState();
          updateChrome();
          toast('Follow-up date saved.');
        }
      }
    });
  }

  function requestBrowserNotifications() {
    if (!('Notification' in window)) {
      toast('Browser notifications are not supported here. Use Export .ICS instead.');
      return;
    }
    Notification.requestPermission().then(perm => {
      if (currentView === 'settings') renderSettings();
      if (perm === 'granted') {
        toast('Browser notifications enabled!');
        maybeFireBrowserNotifications();
      } else {
        toast('Notifications were not allowed. You can still use .ICS Calendar alerts.');
      }
    });
  }

  function checkAutoDailySync() {
    if (state.settings.autoDailySync === false || !navigator.onLine) return;
    const last = state.settings.lastSyncAt ? new Date(state.settings.lastSyncAt).getTime() : 0;
    const dayMs = 24 * 60 * 60 * 1000;
    if (Date.now() - last >= dayMs) {
      runDailySync(false);
    }
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (!location.protocol.startsWith('http')) return;
    navigator.serviceWorker.register('./sw.js').then(async reg => {
      if ('periodicSync' in reg) {
        try {
          await reg.periodicSync.register('vigilatrack-daily-sync', { minInterval: 24 * 60 * 60 * 1000 });
        } catch {}
      }
    }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', e => {
      if (e.data && e.data.type === 'RUN_DAILY_SYNC') runDailySync(false);
    });
  }

  // ---------- Boot ----------
  bindEvents();
  registerServiceWorker();
  renderAll();
  maybeFireBrowserNotifications();
  checkAutoDailySync();

  const initHash = (location.hash || '').replace('#', '');
  if (['dashboard', 'programs', 'explorer', 'requirements', 'calendar', 'supervisors', 'settings'].includes(initHash)) {
    switchView(initHash);
  }

  if (state.settings.showStartupDigest) {
    const alerts = computeAlerts();
    if (alerts.length) {
      setTimeout(() => {
        toast(`🔔 ${alerts.length} deadline/requirement reminder${alerts.length > 1 ? 's' : ''} active — check the bell icon!`);
      }, 650);
    }
  }
})();
