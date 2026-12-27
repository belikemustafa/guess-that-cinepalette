/* ==========================================================================
   Unified Header, Swipeable Sidebar Controller, Context Strip, Stats & Help
   ========================================================================== */

import { applyThemePreference, sanitizeDisplayText, saveAppState } from './state.js';
import { escapeHtml } from './api.js';
import { initSwipeDrawer, openDialog, showToast } from './ui.js';

let drawerCtrl = null;
let activeStatsTab = 'deduction';

export function initShell({ appState, config, poolsConfig, callbacks }) {
  const drawerEl = document.getElementById('nav-drawer');
  const openBtn = document.getElementById('open-drawer-btn');
  const closeBtn = document.getElementById('close-drawer-btn');
  drawerCtrl = initSwipeDrawer(drawerEl, openBtn, closeBtn);

  // Header brand returns to active game (exits Challenge Builder if open)
  document.getElementById('brand-home-btn')?.addEventListener('click', () => {
    callbacks.onBrandClick();
  });

  // Top 3-mode switcher
  document.querySelectorAll('[data-mode-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-mode-tab');
      if (mode) callbacks.onSwitchMode(mode);
    });
  });

  // Populate static selects from config/pools JSON
  populateSelect(
    document.getElementById('sidebar-format-select'),
    config.formats.map((f) => ({ value: f.id, label: f.label }))
  );
  populateSelect(
    document.getElementById('sidebar-industry-select'),
    config.industries.map((i) => ({ value: i.id, label: i.label }))
  );
  populateSelect(
    document.getElementById('sidebar-pool-select'),
    poolsConfig.pools.map((p) => ({ value: p.id, label: p.label }))
  );

  // Build Palette column presets & style grid inside sidebar
  const presetWrap = document.getElementById('sidebar-col-presets');
  if (presetWrap) {
    presetWrap.innerHTML = config.columnPresets
      .map(
        (n) =>
          `<button type="button" class="preset-chip" data-col-preset="${n}">${n}</button>`
      )
      .join('');
    presetWrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-col-preset]');
      if (!b) return;
      const val = parseInt(b.getAttribute('data-col-preset'), 10);
      if (Number.isFinite(val)) {
        appState.prefs.columnCount = val;
        saveAppState(appState);
        syncSidebarValues(appState);
        callbacks.onPaletteVisualsChange();
      }
    });
  }

  const styleGrid = document.getElementById('sidebar-style-grid');
  if (styleGrid) {
    styleGrid.innerHTML = config.illustrationStyles
      .map(
        (s) =>
          `<button type="button" class="style-chip" data-style-id="${escapeHtml(s.id)}">${escapeHtml(s.label)}</button>`
      )
      .join('');
    styleGrid.addEventListener('click', (e) => {
      const b = e.target.closest('[data-style-id]');
      if (!b) return;
      appState.prefs.illustrationStyle = b.getAttribute('data-style-id');
      saveAppState(appState);
      syncSidebarValues(appState);
      callbacks.onPaletteVisualsChange();
    });
  }

  // AI Theme quick prompts inside sidebar
  const aiPoolDef = poolsConfig.pools.find((p) => p.id === 'aitheme');
  const aiQuickWrap = document.getElementById('sidebar-ai-quick-prompts');
  if (aiQuickWrap && aiPoolDef?.quickPrompts) {
    aiQuickWrap.innerHTML = aiPoolDef.quickPrompts
      .map(
        (q) =>
          `<button type="button" class="preset-chip" data-ai-prompt="${escapeHtml(q.prompt)}">${escapeHtml(q.label)}</button>`
      )
      .join('');
    aiQuickWrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ai-prompt]');
      if (!b) return;
      const input = document.getElementById('sidebar-ai-theme-input');
      if (input) input.value = b.getAttribute('data-ai-prompt') || '';
      callbacks.onGenerateAITheme();
    });
  }

  // Sidebar PLAY actions
  document.getElementById('sidebar-new-round-btn')?.addEventListener('click', () => {
    drawerCtrl.close();
    callbacks.onNewRound();
  });

  document.getElementById('sidebar-daily-btn')?.addEventListener('click', () => {
    drawerCtrl.close();
    callbacks.onToggleDaily();
  });

  document.getElementById('sidebar-rewatch-btn')?.addEventListener('click', () => {
    drawerCtrl.close();
    callbacks.onOpenRewatch();
  });

  document.getElementById('sidebar-challenge-btn')?.addEventListener('click', () => {
    drawerCtrl.close();
    callbacks.onOpenChallengeBuilder();
  });

  // Deduction options
  document.getElementById('sidebar-format-select')?.addEventListener('change', (e) => {
    appState.prefs.formatFilter = e.target.value;
    saveAppState(appState);
    callbacks.onDeductionFilterChange();
  });

  document.getElementById('sidebar-industry-select')?.addEventListener('change', (e) => {
    appState.prefs.industryFilter = e.target.value;
    saveAppState(appState);
    callbacks.onDeductionFilterChange();
  });

  document.getElementById('sidebar-tiles-btn')?.addEventListener('click', () => {
    drawerCtrl.close();
    callbacks.onOpenTileStudio();
  });

  // Palette & 3 Stills shared options
  document.querySelectorAll('[data-guess-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.prefs.guessMode = btn.getAttribute('data-guess-mode') === 'search' ? 'search' : 'choice';
      saveAppState(appState);
      syncSidebarValues(appState);
      callbacks.onScreeningOptionChange('guessMode');
    });
  });

  document.getElementById('sidebar-pool-select')?.addEventListener('change', (e) => {
    appState.prefs.poolKey = e.target.value;
    saveAppState(appState);
    syncSidebarValues(appState);
    callbacks.onPoolChange(e.target.value);
  });

  document.getElementById('sidebar-ai-theme-btn')?.addEventListener('click', () => {
    callbacks.onGenerateAITheme();
  });
  document.getElementById('sidebar-ai-theme-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      callbacks.onGenerateAITheme();
    }
  });

  document.getElementById('sidebar-cols-slider')?.addEventListener('input', (e) => {
    appState.prefs.columnCount = Math.max(12, Math.min(900, parseInt(e.target.value, 10) || 600));
    saveAppState(appState);
    syncSidebarValues(appState);
    callbacks.onPaletteVisualsChange();
  });

  // 3 Stills options
  document.querySelectorAll('[data-stills-diff]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.prefs.stillsDifficulty = btn.getAttribute('data-stills-diff') === 'medium' ? 'medium' : 'hard';
      saveAppState(appState);
      syncSidebarValues(appState);
      callbacks.onScreeningOptionChange('stillsDifficulty');
    });
  });

  document.querySelectorAll('[data-stills-reveal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.prefs.stillsRevealMode = btn.getAttribute('data-stills-reveal') === 'all' ? 'all' : 'progressive';
      saveAppState(appState);
      syncSidebarValues(appState);
      callbacks.onScreeningOptionChange('stillsRevealMode');
    });
  });

  // Settings: Theme segmented (Dark / Light / System)
  document.querySelectorAll('[data-theme-pick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('data-theme-pick') || 'dark';
      appState.prefs.theme = applyThemePreference(next);
      saveAppState(appState);
      syncSidebarValues(appState);
    });
  });

  // Settings: Timer & Sound switches
  document.getElementById('sidebar-timer-switch')?.addEventListener('click', () => {
    appState.prefs.timerEnabled = !appState.prefs.timerEnabled;
    saveAppState(appState);
    syncSidebarValues(appState);
    callbacks.onTimerToggle();
  });

  document.getElementById('sidebar-sound-switch')?.addEventListener('click', () => {
    appState.prefs.soundEnabled = !appState.prefs.soundEnabled;
    saveAppState(appState);
    syncSidebarValues(appState);
  });

  // Settings: Advanced & API
  document.getElementById('sidebar-ai-enhance-switch')?.addEventListener('click', () => {
    if (!appState.prefs.geminiApiKey) {
      showToast('Add a Gemini API key below first');
      return;
    }
    appState.prefs.enhanceWithAI = !appState.prefs.enhanceWithAI;
    saveAppState(appState);
    syncSidebarValues(appState);
  });

  document.getElementById('sidebar-refresh-cache-btn')?.addEventListener('click', () => {
    callbacks.onRefreshPoolCache();
  });

  document.getElementById('sidebar-save-keys-btn')?.addEventListener('click', () => {
    const tmdbIn = document.getElementById('sidebar-tmdb-key');
    const gemIn = document.getElementById('sidebar-gemini-key');
    appState.prefs.tmdbApiKey = sanitizeDisplayText(tmdbIn?.value || '', 128).replace(/\s+/g, '');
    appState.prefs.geminiApiKey = sanitizeDisplayText(gemIn?.value || '', 128).replace(/\s+/g, '');
    if (!appState.prefs.geminiApiKey) appState.prefs.enhanceWithAI = false;
    saveAppState(appState);
    syncSidebarValues(appState);
    showToast('API settings saved locally');
    callbacks.onApiKeysSaved();
  });

  document.getElementById('sidebar-clear-keys-btn')?.addEventListener('click', () => {
    appState.prefs.tmdbApiKey = '';
    appState.prefs.geminiApiKey = '';
    appState.prefs.enhanceWithAI = false;
    const tmdbIn = document.getElementById('sidebar-tmdb-key');
    const gemIn = document.getElementById('sidebar-gemini-key');
    if (tmdbIn) tmdbIn.value = '';
    if (gemIn) gemIn.value = '';
    saveAppState(appState);
    syncSidebarValues(appState);
    showToast('Custom API keys cleared');
  });

  // Stats & Help
  document.getElementById('sidebar-stats-btn')?.addEventListener('click', () => {
    drawerCtrl.close();
    openStatsModal(appState);
  });

  document.getElementById('sidebar-help-btn')?.addEventListener('click', () => {
    drawerCtrl.close();
    openDialog('modal-help');
  });

  // Stats modal tab buttons
  document.querySelectorAll('[data-stats-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeStatsTab = btn.getAttribute('data-stats-tab') || 'deduction';
      renderStatsModalBody(appState);
    });
  });

  syncSidebarValues(appState);
  return {
    openDrawer: () => drawerCtrl.open(),
    closeDrawer: () => drawerCtrl.close(),
  };
}

function populateSelect(selectEl, items) {
  if (!selectEl) return;
  selectEl.innerHTML = items
    .map((it) => `<option value="${escapeHtml(it.value)}">${escapeHtml(it.label)}</option>`)
    .join('');
}

export function setActiveTabUI(mode) {
  document.querySelectorAll('[data-mode-tab]').forEach((btn) => {
    const isActive = btn.getAttribute('data-mode-tab') === mode;
    btn.classList.toggle('is-active', isActive);
    if (isActive) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  // Show only mode-relevant Game Options inside the sidebar
  document.getElementById('sidebar-opts-deduction')?.classList.toggle('hidden', mode !== 'deduction');
  document.getElementById('sidebar-opts-screening-shared')?.classList.toggle('hidden', mode === 'deduction');
  document.getElementById('sidebar-opts-palette')?.classList.toggle('hidden', mode !== 'palette');
  document.getElementById('sidebar-opts-stills')?.classList.toggle('hidden', mode !== 'stills');
  document.getElementById('sidebar-rewatch-btn')?.classList.toggle('hidden', mode !== 'deduction');

  const heading = document.getElementById('sidebar-mode-options-heading');
  if (heading) {
    heading.textContent =
      mode === 'deduction'
        ? 'Deduction Options'
        : mode === 'palette'
          ? 'Color Palette Options'
          : '3 Stills Options';
  }
}

export function syncSidebarValues(appState) {
  const p = appState.prefs;
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el && el.value !== String(v)) el.value = String(v);
  };
  setVal('sidebar-format-select', p.formatFilter);
  setVal('sidebar-industry-select', p.industryFilter);
  setVal('sidebar-pool-select', p.poolKey);
  setVal('sidebar-cols-slider', p.columnCount);
  setVal('sidebar-tmdb-key', p.tmdbApiKey);
  setVal('sidebar-gemini-key', p.geminiApiKey);

  const colsReadout = document.getElementById('sidebar-cols-val');
  if (colsReadout) colsReadout.textContent = String(p.columnCount);

  document.querySelectorAll('[data-col-preset]').forEach((b) => {
    b.classList.toggle('is-active', parseInt(b.getAttribute('data-col-preset'), 10) === p.columnCount);
  });
  document.querySelectorAll('[data-style-id]').forEach((b) => {
    b.classList.toggle('is-active', b.getAttribute('data-style-id') === p.illustrationStyle);
  });
  document.querySelectorAll('[data-guess-mode]').forEach((b) => {
    const active = b.getAttribute('data-guess-mode') === p.guessMode;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-stills-diff]').forEach((b) => {
    const active = b.getAttribute('data-stills-diff') === p.stillsDifficulty;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-stills-reveal]').forEach((b) => {
    const active = b.getAttribute('data-stills-reveal') === p.stillsRevealMode;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-theme-pick]').forEach((b) => {
    const active = b.getAttribute('data-theme-pick') === p.theme;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-pressed', String(active));
  });

  document.getElementById('sidebar-timer-switch')?.setAttribute('aria-checked', String(p.timerEnabled));
  document.getElementById('sidebar-sound-switch')?.setAttribute('aria-checked', String(p.soundEnabled));
  document.getElementById('sidebar-ai-enhance-switch')?.setAttribute('aria-checked', String(p.enhanceWithAI && Boolean(p.geminiApiKey)));

  const aiBox = document.getElementById('sidebar-ai-theme-box');
  if (aiBox) aiBox.classList.toggle('hidden', p.poolKey !== 'aitheme');

  const aiKeyWarn = document.getElementById('sidebar-ai-key-note');
  if (aiKeyWarn) aiKeyWarn.classList.toggle('hidden', Boolean(p.geminiApiKey));
}

const ALLOWED_DAILY_DOT_CLASSES = new Set(['is-clean', 'is-hint', 'is-miss', 'is-current']);

export function updateSidebarDailyMeta({ label, active, dots = null }) {
  const lbl = document.getElementById('sidebar-daily-label');
  const meta = document.getElementById('sidebar-daily-meta');
  if (lbl) lbl.textContent = String(label || '');
  if (meta) {
    if (Array.isArray(dots) && dots.length) {
      meta.innerHTML = `<span class="daily-dots">${dots
        .slice(0, 10)
        .map((cls) => `<span class="daily-dot ${ALLOWED_DAILY_DOT_CLASSES.has(cls) ? cls : ''}"></span>`)
        .join('')}</span>`;
    } else {
      meta.innerHTML = `<span class="mono">${active ? 'ON' : 'OFF'}</span>`;
    }
  }
}

export function updateSidebarPoolStatus(text) {
  const el = document.getElementById('sidebar-cache-status');
  if (el) el.textContent = text;
}

export function renderContextStrip(cfg) {
  const strip = document.getElementById('context-strip');
  const textEl = document.getElementById('context-strip-text');
  const actionBtn = document.getElementById('context-strip-action');
  if (!strip || !textEl || !actionBtn) return;

  if (!cfg || !cfg.text) {
    strip.classList.add('hidden');
    actionBtn.onclick = null;
    return;
  }

  strip.classList.remove('hidden');
  textEl.textContent = String(cfg.text);
  if (cfg.actionLabel && typeof cfg.onAction === 'function') {
    actionBtn.textContent = cfg.actionLabel;
    actionBtn.classList.remove('hidden');
    actionBtn.onclick = cfg.onAction;
  } else {
    actionBtn.classList.add('hidden');
    actionBtn.onclick = null;
  }
}

export function openStatsModal(appState, tab = null) {
  if (tab) activeStatsTab = tab;
  renderStatsModalBody(appState);
  openDialog('modal-stats');
}

function renderStatsModalBody(appState) {
  document.querySelectorAll('[data-stats-tab]').forEach((b) => {
    const active = b.getAttribute('data-stats-tab') === activeStatsTab;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-pressed', String(active));
  });

  const container = document.getElementById('stats-modal-content');
  if (!container) return;

  if (activeStatsTab === 'deduction') {
    const s = appState.stats.deduction;
    const winPct = s.played > 0 ? Math.round((s.won / s.played) * 100) : 0;
    const maxDist = Math.max(1, ...s.distribution);
    container.innerHTML = `
      <div class="stats-row" style="max-width:none">
        <div class="stat-box"><span class="stat-box-label">Played</span><span class="stat-box-val">${s.played}</span></div>
        <div class="stat-box"><span class="stat-box-label">Win %</span><span class="stat-box-val">${winPct}%</span></div>
        <div class="stat-box"><span class="stat-box-label">Streak / Best</span><span class="stat-box-val">${s.streak}/${s.maxStreak}</span></div>
      </div>
      <div>
        <div class="field-label" style="margin-bottom:8px">Guess Distribution</div>
        <div style="display:flex;flex-direction:column;gap:5px">
          ${s.distribution
            .map((count, i) => {
              const pct = Math.round((count / maxDist) * 100);
              return `
                <div class="dist-bar-row">
                  <span style="width:18px;text-align:right;color:var(--text-muted)">${i + 1}</span>
                  <div class="dist-bar-track"><div class="dist-bar-fill" style="width:${count ? Math.max(8, pct) : 0}%"></div></div>
                  <span style="width:24px;text-align:right;color:var(--text-secondary)">${count}</span>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
    return;
  }

  const s = appState.stats[activeStatsTab === 'stills' ? 'stills' : 'palette'];
  const winPct = s.played > 0 ? Math.round((s.won / s.played) * 100) : 0;
  container.innerHTML = `
    <div class="stats-row" style="max-width:none">
      <div class="stat-box"><span class="stat-box-label">Played</span><span class="stat-box-val">${s.played}</span></div>
      <div class="stat-box"><span class="stat-box-label">Accuracy</span><span class="stat-box-val">${winPct}%</span></div>
      <div class="stat-box"><span class="stat-box-label">Streak / Best</span><span class="stat-box-val">${s.streak}/${s.maxStreak}</span></div>
    </div>
    <div class="stats-row" style="max-width:none;grid-template-columns:repeat(2,minmax(0,1fr))">
      <div class="stat-box"><span class="stat-box-label">Best Round</span><span class="stat-box-val">${s.bestRoundScore}</span></div>
      <div class="stat-box"><span class="stat-box-label">Best Daily 5</span><span class="stat-box-val">${s.bestDailyScore}</span></div>
    </div>
  `;
}
