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
 * Native <dialog> swipe-to-close drawer with Baseline fallbacks:
 * - scroll-snap horizontal swipe dismissal on phones
 * - @supports (animation-timeline: scroll()) backdrop fade + JS scroll listener fallback
 * - scroll-initial-target fallback via jump-scroll + double rAF
 */
export function initSwipeDrawer(drawer, openBtn, closeBtn) {
  if (!drawer || !openBtn) return { open() {}, close() {} };
  const scroller = drawer.querySelector('.drawer-scroller');
  const sheet = drawer.querySelector('.drawer-sheet');
  let isOpen = false;
  let isOpening = false;

  const supportsAnimTimeline =
    typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('animation-timeline: scroll()');
  const supportsInitialTarget =
    typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('scroll-initial-target', 'nearest');

  if (!supportsAnimTimeline && scroller && sheet) {
    scroller.addEventListener(
      'scroll',
      () => {
        const w = sheet.offsetWidth || 1;
        const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / w));
        drawer.style.setProperty('--drawer-backdrop', String(ratio));
      },
      { passive: true }
    );
  }

  function finishClose() {
    if (!drawer.open) return;
    isOpen = false;
    isOpening = false;
    drawer.close();
    openBtn.setAttribute('aria-expanded', 'false');
  }

  async function open() {
    if (drawer.open) return;
    isOpening = true;
    drawer.showModal();
    openBtn.setAttribute('aria-expanded', 'true');

    if (scroller) {
      if (!supportsInitialTarget) {
        scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'instant' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      if (!supportsAnimTimeline) {
        drawer.style.setProperty('--drawer-backdrop', '1');
      }
      scroller.scrollTo({ left: 0, behavior: 'auto' });
    }
    isOpen = true;
    setTimeout(() => {
      isOpening = false;
    }, 280);
  }

  function close() {
    if (!drawer.open) return;
    if (!scroller) {
      finishClose();
      return;
    }
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      finishClose();
      return;
    }
    scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'auto' });
    // Safety fallback if scroll snap doesn't trigger intersection immediately
    setTimeout(() => {
      if (drawer.open && scroller.scrollLeft >= (sheet?.offsetWidth || 200) - 4) {
        finishClose();
      }
    }, 360);
  }

  if (sheet && 'IntersectionObserver' in window) {
    const visibleThreshold = Math.min(0.05, 1 / Math.max(320, window.innerWidth));
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry || !drawer.open) return;
        if (entry.intersectionRatio < visibleThreshold && !isOpening) {
          finishClose();
        } else if (entry.intersectionRatio >= 0.98) {
          isOpen = true;
          isOpening = false;
        }
      },
      { root: drawer, threshold: [visibleThreshold, 0.99] }
    );
    observer.observe(sheet);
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

  return { open, close, isOpen: () => isOpen && drawer.open };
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
