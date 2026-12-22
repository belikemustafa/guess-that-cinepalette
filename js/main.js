/* ==========================================================================
   Main Application Entrypoint, Mode Router & Global Keyboard Handler
   ========================================================================== */

import { applyThemePreference, loadAppState, saveAppState } from './state.js';
import { setSoundEnabledGetter, setupDialogLightDismiss } from './ui.js';
import {
  initShell,
  renderContextStrip,
  setActiveTabUI,
  syncSidebarValues,
  updateSidebarDailyMeta,
  updateSidebarPoolStatus,
} from './shell.js';
import {
  initDeduction,
  onDeductionActivated,
  onDeductionFilterChanged,
  openRewatchModal,
  openTileStudioModal,
  startDeductionRound,
  toggleDeductionDaily,
} from './deduction.js';
import {
  activateScreeningMode,
  deactivateScreening,
  generateAIThemePool,
  handleScreeningKeydown,
  initScreening,
  loadMoviePool,
  onScreeningOptionChange,
  onScreeningTimerToggle,
  rerenderPaletteCanvas,
  startChallengeScreening,
  startScreeningRound,
  toggleDailyFive,
} from './screening.js';
import {
  decodeDeductionChallenge,
  decodeScreeningChallenge,
  initChallengeBuilder,
  openChallengeBuilder,
} from './challenge.js';

let appState = null;
let activeMode = 'deduction'; // 'deduction' | 'palette' | 'stills'
let builderOpen = false;
let shellCtrl = null;

async function fetchJson(relPath) {
  const res = await fetch(relPath);
  if (!res.ok) throw new Error(`Failed to load ${relPath}`);
  return res.json();
}

function showView(viewId) {
  document.getElementById('view-deduction')?.classList.toggle('hidden', viewId !== 'deduction');
  document.getElementById('view-screening')?.classList.toggle('hidden', viewId !== 'screening');
  document.getElementById('view-builder')?.classList.toggle('hidden', viewId !== 'builder');
}

async function switchMode(mode, { updateHash = true, keepChallenge = false } = {}) {
  const target = mode === 'palette' || mode === 'stills' ? mode : 'deduction';
  builderOpen = false;

  if (activeMode !== 'deduction' && target === 'deduction') {
    deactivateScreening();
  }

  activeMode = target;
  setActiveTabUI(target);

  if (updateHash && window.history?.replaceState) {
    const cleanHash = `#${target}`;
    if (window.location.hash !== cleanHash && !window.location.hash.startsWith('#challenge=')) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${cleanHash}`);
    }
  }

  if (target === 'deduction') {
    showView('deduction');
    onDeductionActivated();
  } else {
    showView('screening');
    await activateScreeningMode(target, { keepChallenge });
  }
}

function showChallengeBuilderView(defaultGame = activeMode) {
  deactivateScreening();
  builderOpen = true;
  renderContextStrip(null);
  showView('builder');
  openChallengeBuilder(defaultGame);
}

function exitBuilderView() {
  builderOpen = false;
  switchMode(activeMode, { updateHash: false });
}

function clearChallengeUrlParams() {
  try {
    if (window.history?.replaceState) {
      window.history.replaceState(null, '', `${window.location.pathname}#${activeMode}`);
    }
  } catch (_e) {}
}

async function boot() {
  setupDialogLightDismiss();

  const [config, tilesConfig, poolsConfig] = await Promise.all([
    fetchJson('./data/config.json'),
    fetchJson('./data/tiles.json'),
    fetchJson('./data/pools.json'),
  ]);

  const allowedFields = new Set([
    ...tilesConfig.defaultTiles.map((t) => t.field),
    ...tilesConfig.galleryPresets.map((t) => t.field),
  ]);

  appState = loadAppState({
    defaultTiles: tilesConfig.defaultTiles,
    allowedTileFields: allowedFields,
  });
  applyThemePreference(appState.prefs.theme);
  setSoundEnabledGetter(() => appState.prefs.soundEnabled);

  const sharedHooks = {
    openDrawer: () => shellCtrl?.openDrawer(),
    renderContextStrip,
    updateSidebarDailyMeta,
    updateSidebarPoolStatus,
    openChallengeBuilder: (g) => showChallengeBuilderView(g),
  };

  shellCtrl = initShell({
    appState,
    config,
    poolsConfig,
    callbacks: {
      onBrandClick: () => {
        if (builderOpen) exitBuilderView();
      },
      onSwitchMode: (m) => switchMode(m),
      onNewRound: () => {
        if (builderOpen) exitBuilderView();
        if (activeMode === 'deduction') startDeductionRound({ mode: 'practice' });
        else startScreeningRound();
      },
      onToggleDaily: () => {
        if (builderOpen) exitBuilderView();
        if (activeMode === 'deduction') toggleDeductionDaily();
        else toggleDailyFive();
      },
      onOpenRewatch: () => {
        if (activeMode !== 'deduction') switchMode('deduction');
        openRewatchModal();
      },
      onOpenChallengeBuilder: () => showChallengeBuilderView(activeMode),
      onDeductionFilterChange: () => {
        if (activeMode === 'deduction') onDeductionFilterChanged();
      },
      onOpenTileStudio: () => openTileStudioModal(),
      onScreeningOptionChange: (kind) => onScreeningOptionChange(kind),
      onPoolChange: async (poolKey) => {
        if (poolKey !== 'aitheme') {
          await loadMoviePool(poolKey);
          if (activeMode !== 'deduction' && !builderOpen) startScreeningRound();
        }
      },
      onGenerateAITheme: () => generateAIThemePool(),
      onPaletteVisualsChange: () => {
        if (activeMode === 'palette') rerenderPaletteCanvas();
      },
      onTimerToggle: () => onScreeningTimerToggle(),
      onRefreshPoolCache: async () => {
        await loadMoviePool(appState.prefs.poolKey, true);
        if (activeMode !== 'deduction' && !builderOpen) startScreeningRound();
      },
      onApiKeysSaved: () => {
        if (activeMode === 'deduction') startDeductionRound({ mode: 'daily' });
        else activateScreeningMode(activeMode);
      },
    },
  });

  initDeduction({ appState, tilesConfig, hooks: sharedHooks });
  initScreening({ appState, poolsConfig, hooks: sharedHooks });
  initChallengeBuilder({
    appState,
    config,
    hooks: {
      onExitBuilder: () => exitBuilderView(),
      onLaunchDeductionChallenge: ({ candidate, note }) => {
        builderOpen = false;
        activeMode = 'deduction';
        setActiveTabUI('deduction');
        showView('deduction');
        startDeductionRound({ mode: 'challenge', explicitCandidate: candidate, note });
      },
      onLaunchScreeningChallenge: (cfg) => {
        builderOpen = false;
        activeMode = cfg.gameType === 'stills' ? 'stills' : 'palette';
        setActiveTabUI(activeMode);
        showView('screening');
        startChallengeScreening(cfg);
      },
    },
  });

  // Global keyboard shortcuts for Palette & 3 Stills
  document.addEventListener('keydown', (e) => {
    if (builderOpen || activeMode === 'deduction') return;
    if (document.querySelector('dialog[open]')) return;
    handleScreeningKeydown(e);
  });

  // Cross-tab theme sync
  window.addEventListener('storage', (e) => {
    if (e.key === 'cinepalette_v1_state') {
      const fresh = loadAppState({ defaultTiles: tilesConfig.defaultTiles, allowedTileFields: allowedFields });
      appState.prefs.theme = applyThemePreference(fresh.prefs.theme);
      syncSidebarValues(appState);
    }
  });

  // Route incoming URL: ?c=<screening challenge>, #challenge=<deduction challenge>, or #palette/#stills/#builder
  const params = new URLSearchParams(window.location.search);
  const screeningToken = params.get('c');
  const hash = (window.location.hash || '').trim();

  if (screeningToken) {
    const cfg = decodeScreeningChallenge(screeningToken);
    if (cfg) {
      activeMode = cfg.gameType === 'stills' ? 'stills' : 'palette';
      setActiveTabUI(activeMode);
      showView('screening');
      clearChallengeUrlParams();
      await startChallengeScreening(cfg);
      return;
    }
  }

  if (hash.startsWith('#challenge=')) {
    const decoded = decodeDeductionChallenge(hash.slice('#challenge='.length));
    if (decoded) {
      activeMode = 'deduction';
      setActiveTabUI('deduction');
      showView('deduction');
      await startDeductionRound({
        mode: 'challenge',
        explicitCandidate: decoded.candidate,
        note: decoded.note,
      });
      return;
    }
  }

  const hashMode = hash.replace(/^#/, '').toLowerCase();
  if (hashMode === 'palette' || hashMode === 'stills') {
    await switchMode(hashMode, { updateHash: false });
  } else if (hashMode === 'builder' || hashMode === 'challenge') {
    setActiveTabUI('palette');
    activeMode = 'palette';
    showChallengeBuilderView('palette');
  } else {
    await switchMode('deduction', { updateHash: false });
  }

  // Persist migrated state once cleanly
  saveAppState(appState);
}

boot().catch((err) => {
  console.error('Cinepalette boot failed:', err);
});
