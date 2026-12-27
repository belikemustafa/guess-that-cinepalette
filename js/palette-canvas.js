/* ==========================================================================
   Color Palette Extraction, 6 Illustration Renderers, Swatches & Scrubber
   ========================================================================== */

import { sanitizeHexColor, tmdbImageUrl } from './api.js';

export const HIGH_RES_SLICE_COUNT = 900;

export function rgbToHex(r, g, b) {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function blendHex(rgb1, rgb2) {
  return rgbToHex(
    Math.round((rgb1[0] + rgb2[0]) / 2),
    Math.round((rgb1[1] + rgb2[1]) / 2),
    Math.round((rgb1[2] + rgb2[2]) / 2)
  );
}

function gradeFilmColor(r, g, b) {
  const avg = (r + g + b) / 3;
  const shadowCurve = avg < 48 ? 0.64 : avg < 105 ? 0.87 : 1.03;
  const satBoost = 1.2;
  const nr = avg + (r - avg) * satBoost;
  const ng = avg + (g - avg) * satBoost;
  const nb = avg + (b - avg) * satBoost;
  return [
    Math.max(3, Math.min(252, Math.round(nr * shadowCurve))),
    Math.max(3, Math.min(252, Math.round(ng * shadowCurve))),
    Math.max(3, Math.min(252, Math.round(nb * shadowCurve))),
  ];
}

function hslToRgb(h, s, l) {
  s /= 100;
  l /= 100;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1)));
  };
  return [f(0), f(8), f(4)];
}

export function loadImageCORS(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

/**
 * Extracts high-res chronological scene color slices from TMDB backdrops.
 */
export async function extractHighResSceneSlices(backdropPaths, posterPath, targetSlices = HIGH_RES_SLICE_COUNT) {
  const paths = [...(backdropPaths || [])];
  if (!paths.length && posterPath) paths.push(posterPath);
  const urls = paths.slice(0, 12).map((p) => tmdbImageUrl('w300', p)).filter(Boolean);

  const loaded = [];
  await Promise.allSettled(
    urls.map((u) =>
      loadImageCORS(u).then((img) => {
        loaded.push(img);
      })
    )
  );

  if (!loaded.length) {
    return buildSyntheticSlices(targetSlices);
  }

  const slices = [];
  const slicesPerImg = Math.max(10, Math.ceil(targetSlices / loaded.length));
  const off = document.createElement('canvas');
  const ctx = off.getContext('2d', { willReadFrequently: true });

  for (const img of loaded) {
    const w = Math.min(180, Math.max(48, slicesPerImg));
    const h = 36;
    off.width = w;
    off.height = h;
    ctx.drawImage(img, 0, 0, w, h);
    let data;
    try {
      data = ctx.getImageData(0, 0, w, h).data;
    } catch (_e) {
      continue;
    }

    for (let x = 0; x < w; x++) {
      let tR = 0, tG = 0, tB = 0, tN = 0;
      let mR = 0, mG = 0, mB = 0, mN = 0;
      let bR = 0, bG = 0, bB = 0, bN = 0;
      for (let y = 0; y < h; y++) {
        const i = (y * w + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        if (y < h / 3) {
          tR += r; tG += g; tB += b; tN++;
        } else if (y < (2 * h) / 3) {
          mR += r; mG += g; mB += b; mN++;
        } else {
          bR += r; bG += g; bB += b; bN++;
        }
      }
      const top = gradeFilmColor(tR / tN, tG / tN, tB / tN);
      const mid = gradeFilmColor(mR / mN, mG / mN, mB / mN);
      const bot = gradeFilmColor(bR / bN, bG / bN, bB / bN);
      const avg = [
        Math.round((top[0] + mid[0] + bot[0]) / 3),
        Math.round((top[1] + mid[1] + bot[1]) / 3),
        Math.round((top[2] + mid[2] + bot[2]) / 3),
      ];
      const lum = (0.299 * avg[0] + 0.587 * avg[1] + 0.114 * avg[2]) / 255;
      const sat = (Math.max(...avg) - Math.min(...avg)) / 255;
      slices.push({
        top,
        mid,
        bot,
        avg,
        topHex: rgbToHex(top[0], top[1], top[2]),
        midHex: rgbToHex(mid[0], mid[1], mid[2]),
        botHex: rgbToHex(bot[0], bot[1], bot[2]),
        avgHex: rgbToHex(avg[0], avg[1], avg[2]),
        lum,
        sat,
      });
    }
  }

  return slices.length ? resampleSlicesToColumns(slices, targetSlices) : buildSyntheticSlices(targetSlices);
}

function buildSyntheticSlices(count) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const t = i / Math.max(1, count - 1);
    const rgb = hslToRgb((28 + t * 180) % 360, 42, 30 + Math.sin(t * Math.PI) * 20);
    const hex = rgbToHex(rgb[0], rgb[1], rgb[2]);
    out.push({ top: rgb, mid: rgb, bot: rgb, avg: rgb, topHex: hex, midHex: hex, botHex: hex, avgHex: hex, lum: 0.4, sat: 0.35 });
  }
  return out;
}

export function resampleSlicesToColumns(rawSlices, targetCols) {
  if (!rawSlices || rawSlices.length === 0) return [];
  const count = Math.max(12, Math.min(900, Math.round(targetCols)));
  if (count === rawSlices.length) return rawSlices;

  const out = [];
  const ratio = rawSlices.length / count;

  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.min(rawSlices.length, Math.floor((i + 1) * ratio)));
    let tR = 0, tG = 0, tB = 0;
    let mR = 0, mG = 0, mB = 0;
    let bR = 0, bG = 0, bB = 0;
    let aR = 0, aG = 0, aB = 0;
    let n = 0;

    for (let j = start; j < end; j++) {
      const s = rawSlices[j];
      tR += s.top[0]; tG += s.top[1]; tB += s.top[2];
      mR += s.mid[0]; mG += s.mid[1]; mB += s.mid[2];
      bR += s.bot[0]; bG += s.bot[1]; bB += s.bot[2];
      aR += s.avg[0]; aG += s.avg[1]; aB += s.avg[2];
      n++;
    }

    const top = [Math.round(tR / n), Math.round(tG / n), Math.round(tB / n)];
    const mid = [Math.round(mR / n), Math.round(mG / n), Math.round(mB / n)];
    const bot = [Math.round(bR / n), Math.round(bG / n), Math.round(bB / n)];
    const avg = [Math.round(aR / n), Math.round(aG / n), Math.round(aB / n)];
    const lum = (0.299 * avg[0] + 0.587 * avg[1] + 0.114 * avg[2]) / 255;
    const sat = (Math.max(...avg) - Math.min(...avg)) / 255;

    out.push({
      top,
      mid,
      bot,
      avg,
      topHex: rgbToHex(top[0], top[1], top[2]),
      midHex: rgbToHex(mid[0], mid[1], mid[2]),
      botHex: rgbToHex(bot[0], bot[1], bot[2]),
      avgHex: rgbToHex(avg[0], avg[1], avg[2]),
      lum,
      sat,
    });
  }
  return out;
}

export function extractDominantTones(slices) {
  if (!Array.isArray(slices) || !slices.length) return [];
  const picks = [];
  const step = Math.max(1, Math.floor(slices.length / 18));
  for (let i = step; i < slices.length && picks.length < 5; i += step) {
    const s = slices[i];
    const lum = s.avg[0] + s.avg[1] + s.avg[2];
    const sat = Math.max(...s.avg) - Math.min(...s.avg);
    if (lum > 58 && lum < 680 && sat > 14 && !picks.includes(s.avgHex)) {
      picks.push(s.avgHex);
    }
  }
  while (picks.length < 5 && slices.length > 0) {
    picks.push(slices[Math.floor((picks.length / 5) * slices.length)].avgHex);
  }
  return picks.slice(0, 5);
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function roundRectFill(ctx, x, y, w, h, r) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fill();
}

export function renderPaletteIllustration(canvas, rawSlices, columnCount, styleId) {
  if (!canvas || !rawSlices || rawSlices.length === 0) return [];
  const cols = resampleSlicesToColumns(rawSlices, columnCount);
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.max(320, Math.floor((rect.width || 680) * dpr));
  const H = Math.max(48, Math.floor((rect.height || 220) * dpr));

  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#08080a';
  ctx.fillRect(0, 0, W, H);

  const n = cols.length;

  if (styleId === 'barcode') {
    const sw = W / n;
    for (let i = 0; i < n; i++) {
      const c = cols[i];
      const x = i * sw;
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, c.topHex);
      grad.addColorStop(0.5, c.midHex);
      grad.addColorStop(1, c.botHex);
      ctx.fillStyle = grad;
      ctx.fillRect(Math.floor(x), 0, Math.ceil(sw) + 0.6, H);
    }
  } else if (styleId === 'wave') {
    const stopCount = Math.min(n, 80);
    const bgGrad = ctx.createLinearGradient(0, 0, W, 0);
    const topGrad = ctx.createLinearGradient(0, 0, W, 0);
    const botGrad = ctx.createLinearGradient(0, 0, W, 0);
    for (let i = 0; i < stopCount; i++) {
      const t = i / Math.max(1, stopCount - 1);
      const c = cols[Math.floor(t * (n - 1))];
      bgGrad.addColorStop(t, c.midHex);
      topGrad.addColorStop(t, c.topHex);
      botGrad.addColorStop(t, c.botHex);
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    for (let layer = 0; layer < 3; layer++) {
      ctx.beginPath();
      const baseY = H * (0.28 + layer * 0.22);
      ctx.moveTo(0, H);
      for (let i = 0; i <= 120; i++) {
        const t = i / 120;
        const c = cols[Math.min(n - 1, Math.floor(t * n))];
        const amp = (0.14 + c.lum * 0.28 + c.sat * 0.16) * H * 0.45;
        const wave = Math.sin(t * Math.PI * (3 + layer * 1.7) + layer * 1.4) * amp;
        ctx.lineTo(t * W, baseY + wave);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.save();
      ctx.globalAlpha = 0.28 + layer * 0.14;
      ctx.fillStyle = layer === 0 ? topGrad : layer === 1 ? bgGrad : botGrad;
      ctx.fill();
      ctx.restore();
    }
  } else if (styleId === 'vinyl') {
    const cx = W / 2;
    const cy = H / 2;
    const maxR = Math.min(W, H) * 0.45;
    const innerR = maxR * 0.22;
    const ringStep = (maxR - innerR) / n;

    ctx.beginPath();
    ctx.arc(cx, cy, maxR + 3, 0, Math.PI * 2);
    ctx.fillStyle = '#111114';
    ctx.fill();

    for (let i = 0; i < n; i++) {
      const r = innerR + (i + 0.5) * ringStep;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = cols[i].midHex;
      ctx.lineWidth = Math.max(1.25, ringStep + 0.7);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.fillStyle = '#141418';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = Math.max(1, dpr);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, innerR * 0.24, 0, Math.PI * 2);
    ctx.fillStyle = '#08080a';
    ctx.fill();
  } else if (styleId === 'filmstrip') {
    const trackH = Math.max(14, Math.floor(H * 0.14));
    const frameTop = trackH;
    const frameH = H - trackH * 2;
    ctx.fillStyle = '#111114';
    ctx.fillRect(0, 0, W, H);

    const holeW = Math.max(8, Math.floor(trackH * 0.7));
    const holeH = Math.max(5, Math.floor(trackH * 0.46));
    const holeGap = Math.floor(holeW * 1.9);
    ctx.fillStyle = '#050507';
    for (let x = Math.floor(holeGap * 0.4); x < W; x += holeGap) {
      roundRectFill(ctx, x, Math.floor((trackH - holeH) / 2), holeW, holeH, 2.5);
      roundRectFill(ctx, x, H - trackH + Math.floor((trackH - holeH) / 2), holeW, holeH, 2.5);
    }

    const visualFrames = Math.max(6, Math.min(26, Math.round(n / 6)));
    const frameGap = Math.max(3, Math.floor(W * 0.006));
    const frameW = (W - frameGap * (visualFrames + 1)) / visualFrames;
    for (let f = 0; f < visualFrames; f++) {
      const fx = frameGap + f * (frameW + frameGap);
      ctx.save();
      roundRectPath(ctx, fx, frameTop + 2, frameW, frameH - 4, 3);
      ctx.clip();
      const startC = Math.floor((f / visualFrames) * n);
      const endC = Math.max(startC + 1, Math.floor(((f + 1) / visualFrames) * n));
      const sliceW = frameW / (endC - startC);
      for (let ci = startC; ci < endC; ci++) {
        const c = cols[ci];
        const sx = fx + (ci - startC) * sliceW;
        const g = ctx.createLinearGradient(0, frameTop, 0, frameTop + frameH);
        g.addColorStop(0, c.topHex);
        g.addColorStop(0.5, c.midHex);
        g.addColorStop(1, c.botHex);
        ctx.fillStyle = g;
        ctx.fillRect(Math.floor(sx), frameTop, Math.ceil(sliceW) + 1, frameH);
      }
      ctx.restore();
    }
  } else if (styleId === 'equalizer') {
    const maxBars = Math.min(n, Math.floor(W / Math.max(3, 3.2 * dpr)));
    const eqCols = resampleSlicesToColumns(rawSlices, maxBars);
    const padX = Math.floor(W * 0.025);
    const usableW = W - padX * 2;
    const slotW = usableW / eqCols.length;
    const barW = Math.max(2, slotW * 0.68);
    const cy = H / 2;

    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(padX, cy - 0.5, usableW, 1);

    for (let i = 0; i < eqCols.length; i++) {
      const c = eqCols[i];
      const energy = Math.min(1, 0.22 + c.lum * 0.62 + c.sat * 0.42);
      const barH = Math.max(barW * 1.4, H * 0.84 * energy);
      const x = padX + i * slotW + (slotW - barW) / 2;
      const y = cy - barH / 2;
      const grad = ctx.createLinearGradient(0, y, 0, y + barH);
      grad.addColorStop(0, c.topHex);
      grad.addColorStop(0.5, c.midHex);
      grad.addColorStop(1, c.botHex);
      ctx.fillStyle = grad;
      roundRectFill(ctx, x, y, barW, barH, barW / 2);
    }
  } else if (styleId === 'mosaic') {
    const tileCols = Math.min(n, Math.max(12, Math.floor(W / (14 * dpr))));
    const mCols = resampleSlicesToColumns(rawSlices, tileCols);
    const rows = 5;
    const cellW = W / mCols.length;
    const cellH = H / rows;
    for (let r = 0; r < rows; r++) {
      const offset = r % 2 === 1 ? -cellW * 0.5 : 0;
      for (let i = 0; i <= mCols.length; i++) {
        const c = mCols[Math.min(mCols.length - 1, i)];
        const x = i * cellW + offset;
        const y = r * cellH;
        const fillHex =
          r === 0 ? c.topHex : r === 1 ? blendHex(c.top, c.mid) : r === 2 ? c.midHex : r === 3 ? blendHex(c.mid, c.bot) : c.botHex;
        ctx.fillStyle = fillHex;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + cellW, y);
        ctx.lineTo(x + cellW * 0.5, y + cellH);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = r % 2 === 0 ? c.avgHex : c.midHex;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + cellW * 0.5, y + cellH);
        ctx.lineTo(x - cellW * 0.5, y + cellH);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  return cols;
}

export function renderDominantSwatches(container, swatches) {
  if (!container) return;
  container.innerHTML = (swatches || [])
    .slice(0, 5)
    .map((raw, idx) => {
      const hex = sanitizeHexColor(raw);
      return `
        <button type="button" class="swatch-chip" style="--swatch-i:${idx}" aria-label="Dominant color ${hex}">
          <span class="swatch-dot" style="background:${hex}"></span>
          <span class="swatch-hex">${hex}</span>
        </button>
      `;
    })
    .join('');
  container.querySelectorAll('.swatch-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const wasOpen = chip.classList.contains('is-open');
      container.querySelectorAll('.swatch-chip').forEach((c) => c.classList.remove('is-open'));
      if (!wasOpen) chip.classList.add('is-open');
    });
  });
}

export function setupPaletteScrubber(frameEl, playheadEl, tooltipEl, getColumns) {
  if (!frameEl || !playheadEl || !tooltipEl) return;
  const dotEl = tooltipEl.querySelector('.scrub-dot');
  const hexEl = tooltipEl.querySelector('[data-scrub-hex]');
  const pctEl = tooltipEl.querySelector('[data-scrub-pct]');

  const update = (clientX) => {
    const cols = getColumns();
    if (!cols || !cols.length) return;
    const rect = frameEl.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const ratio = x / Math.max(1, rect.width);
    const idx = Math.min(cols.length - 1, Math.floor(ratio * cols.length));
    const col = cols[idx];
    if (!col) return;

    playheadEl.style.left = `${x}px`;
    playheadEl.classList.remove('hidden');
    if (dotEl) dotEl.style.background = sanitizeHexColor(col.midHex);
    if (hexEl) hexEl.textContent = sanitizeHexColor(col.midHex);
    if (pctEl) pctEl.textContent = `${Math.round(ratio * 100)}%`;
    tooltipEl.classList.remove('hidden');
  };

  const hide = () => {
    playheadEl.classList.add('hidden');
    tooltipEl.classList.add('hidden');
  };

  frameEl.addEventListener('pointerdown', (e) => {
    frameEl.setPointerCapture?.(e.pointerId);
    update(e.clientX);
  });
  frameEl.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' || e.buttons > 0) update(e.clientX);
  });
  frameEl.addEventListener('pointerup', hide);
  frameEl.addEventListener('pointerleave', hide);
  frameEl.addEventListener('pointercancel', hide);
}
