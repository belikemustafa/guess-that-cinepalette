/* ==========================================================================
   Accessible UI Primitives: Native Swipe Drawer, Modals, Toast, Sound, Icons
   Follows Modern Web Guidance for <dialog> navigation-drawer & modal dialog
   ========================================================================== */

let audioCtx = null;
let toastTimer = null;
let soundEnabledGetter = () => true;

export function setSoundEnabledGetter(fn) {
  soundEnabledGetter = typeof fn === 'function' ? fn : () => true;
}

export function showToast(msg, duration = 2600) {
  const el = document.getElementById('app-toast');
  if (!el) return;
  el.textContent = String(msg || '');
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('is-visible');
  }, duration);
}

export function playSound(type) {
  if (!soundEnabledGetter()) return;
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (type === 'correct') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.14);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.start(now);
      osc.stop(now + 0.29);
    } else if (type === 'wrong') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(150, now + 0.16);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.23);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, now);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.start(now);
      osc.stop(now + 0.13);
    }
  } catch (_e) {}
}

export async function copyText(text, successMsg = 'Copied to clipboard') {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast(successMsg);
    return true;
  } catch (_e) {
    showToast('Could not copy automatically');
    return false;
  }
}

/**
 * Native <dialog> swipe-to-close navigation drawer:
 * - Touch drag left on the sheet smoothly tracks the finger and dismisses past threshold
 * - Click outside, Close button, or Escape dismiss cleanly
 * - Immune to scrollIntoView / <select> focus snapping the drawer closed
 */
export function initSwipeDrawer(drawer, openBtn, closeBtn) {
  if (!drawer || !openBtn) return { open() {}, close() {}, isOpen: () => false };
  const sheet = drawer.querySelector('.drawer-sheet');
  let closeTimer = null;

  function resetSheetInlineStyle() {
    if (!sheet) return;
    sheet.classList.remove('is-dragging');
    sheet.style.transform = '';
    drawer.style.setProperty('--drawer-backdrop', '1');
  }

  function finishClose() {
    clearTimeout(closeTimer);
    closeTimer = null;
    drawer.classList.remove('is-closing');
    resetSheetInlineStyle();
    if (!drawer.open) return;
    drawer.close();
    openBtn.setAttribute('aria-expanded', 'false');
  }

  function open() {
    if (drawer.open) return;
    clearTimeout(closeTimer);
    drawer.classList.remove('is-closing');
    resetSheetInlineStyle();
    drawer.showModal();
    openBtn.setAttribute('aria-expanded', 'true');
  }

  function close() {
    if (!drawer.open) return;
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !sheet) {
      finishClose();
      return;
    }
    resetSheetInlineStyle();
    drawer.classList.add('is-closing');
    clearTimeout(closeTimer);
    closeTimer = setTimeout(finishClose, 210);
  }

  // Touch swipe-to-close on mobile without horizontal overflow scroll container
  if (sheet) {
    let startX = 0;
    let startY = 0;
    let currentDx = 0;
    let dragging = false;
    let lockedAxis = null; // 'x' | 'y'

    sheet.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1 || drawer.classList.contains('is-closing')) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        currentDx = 0;
        dragging = false;
        lockedAxis = null;
      },
      { passive: true }
    );

    sheet.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length !== 1 || lockedAxis === 'y') return;
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;
        if (!lockedAxis) {
          if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
          lockedAxis = Math.abs(dx) > Math.abs(dy) && dx < 0 ? 'x' : 'y';
          if (lockedAxis !== 'x') return;
          dragging = true;
          sheet.classList.add('is-dragging');
        }
        if (dragging) {
          currentDx = Math.min(0, dx);
          const w = sheet.offsetWidth || 300;
          sheet.style.transform = `translateX(${currentDx}px)`;
          drawer.style.setProperty('--drawer-backdrop', String(Math.max(0, 1 + currentDx / w)));
        }
      },
      { passive: true }
    );

    const endTouch = () => {
      if (!dragging) return;
      dragging = false;
      sheet.classList.remove('is-dragging');
      const w = sheet.offsetWidth || 300;
      if (Math.abs(currentDx) > w * 0.28) {
        close();
      } else {
        resetSheetInlineStyle();
      }
      currentDx = 0;
      lockedAxis = null;
    };

    sheet.addEventListener('touchend', endTouch, { passive: true });
    sheet.addEventListener('touchcancel', endTouch, { passive: true });
  }

  openBtn.addEventListener('click', open);
  if (closeBtn) closeBtn.addEventListener('click', close);

  drawer.addEventListener('click', (event) => {
    if (sheet && !sheet.contains(event.target)) {
      close();
    }
  });

  drawer.addEventListener('cancel', (event) => {
    if (event.cancelable) {
      event.preventDefault();
      close();
    }
  });

  return { open, close, isOpen: () => drawer.open && !drawer.classList.contains('is-closing') };
}

/**
 * Safari fallback for <dialog closedby="any"> light-dismiss
 */
export function setupDialogLightDismiss() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    });
  });
}

export function openDialog(id) {
  const el = document.getElementById(id);
  if (el && typeof el.showModal === 'function' && !el.open) {
    el.showModal();
  }
}

export function closeDialog(id) {
  const el = document.getElementById(id);
  if (el && el.open) {
    el.close();
  }
}
