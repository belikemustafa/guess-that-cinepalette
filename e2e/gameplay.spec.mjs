import { test, expect } from './fixtures/tmdb-mock.mjs';

async function switchDeductionFormat(page, formatValue) {
  await page.locator('#open-drawer-btn').click();
  const drawer = page.locator('#nav-drawer');
  await expect(drawer).toHaveAttribute('open', '');
  const closeBtn = page.locator('#close-drawer-btn');
  await expect(closeBtn).toBeInViewport();
  await page.locator('#sidebar-format-select').selectOption(formatValue);
  await closeBtn.click();
  await expect(drawer).not.toHaveAttribute('open', '');
}

test.describe('Cinepalette deterministic gameplay E2E', () => {
  test('guesses a Movie round on index.html with feedback card, portraits, studio logo, and win reveal', async ({ mockedPage: page }) => {
    await page.goto('/index.html');

    // Ensure Movie format explicitly so the round target is deterministically Inception
    await switchDeductionFormat(page, 'Movie');
    const searchInput = page.locator('#ded-search-input');
    await expect(searchInput).toBeEnabled();

    // 1. Submit a wrong Movie guess (Interstellar) and verify tile/genre/portrait/studio card layout
    await searchInput.fill('Interstellar');
    const wrongOption = page.getByRole('option', { name: /Interstellar/i });
    await expect(wrongOption).toBeVisible();
    await wrongOption.click();

    const firstCard = page.locator('#ded-guess-card-0');
    await expect(firstCard).toBeVisible();
    await expect(firstCard.locator('.guess-card-title')).toHaveText('Interstellar');
    await expect(firstCard.locator('.genre-row .genre-chip').first()).toContainText('Science Fiction');
    await expect(firstCard.locator('.studio-logo-img')).toBeVisible();
    await expect(firstCard.locator('.credits-strip .portrait-item').first()).toBeVisible();

    // 2. Submit the winning Movie guess (Inception)
    await searchInput.fill('Inception');
    const winOption = page.getByRole('option', { name: /Inception/i });
    await expect(winOption).toBeVisible();
    await winOption.click();

    const reveal = page.locator('#ded-reveal');
    await expect(reveal).toBeVisible();
    await expect(page.locator('#ded-reveal-badge')).toHaveText('Solved in 2');
    await expect(page.locator('#ded-reveal-title')).toHaveText('Inception');
  });

  test('guesses TV Series and Anime rounds on index.html via sidebar format filters', async ({ mockedPage: page }) => {
    await page.goto('/index.html');

    // TV Series round: Breaking Bad
    await switchDeductionFormat(page, 'TV Series');
    const searchInput = page.locator('#ded-search-input');
    await expect(searchInput).toBeEnabled();

    await searchInput.fill('Breaking Bad');
    const tvOption = page.getByRole('option', { name: /Breaking Bad/i });
    await expect(tvOption).toBeVisible();
    await tvOption.click();

    await expect(page.locator('#ded-reveal')).toBeVisible();
    await expect(page.locator('#ded-reveal-badge')).toHaveText('Solved in 1');
    await expect(page.locator('#ded-reveal-title')).toHaveText('Breaking Bad');

    // Anime round: Attack on Titan
    await switchDeductionFormat(page, 'Anime');
    await expect(searchInput).toBeEnabled();

    await searchInput.fill('Attack on Titan');
    const animeOption = page.getByRole('option', { name: /Attack on Titan/i });
    await expect(animeOption).toBeVisible();
    await animeOption.click();

    await expect(page.locator('#ded-reveal')).toBeVisible();
    await expect(page.locator('#ded-reveal-badge')).toHaveText('Solved in 1');
    await expect(page.locator('#ded-reveal-title')).toHaveText('Attack on Titan');
  });

  test('redirects palette.html cleanly and completes Color Palette and 3 Stills rounds', async ({ mockedPage: page }) => {
    // Visit legacy palette.html entry point -> should redirect to index.html#palette
    await page.goto('/palette.html');
    await expect(page).toHaveURL(/\/index\.html#palette$/);

    // Wait for palette stage + 5 swatches + 4 choice cards
    await expect(page.locator('#palette-canvas')).toBeVisible();
    const swatches = page.locator('#palette-swatches .swatch-chip');
    await expect(swatches).toHaveCount(5);

    // Tap swatch to reveal hex label cleanly (works on both desktop and mobile touch)
    await swatches.first().click();
    await expect(swatches.first()).toHaveClass(/is-open/);

    // Verify years are hidden on choice cards before guessing
    const choices = page.locator('#scr-choices-grid .choice-card');
    await expect(choices).toHaveCount(4);
    await expect(choices.first().locator('.choice-year')).toHaveClass(/hidden/);

    // Pick any choice card and verify reveal card + year reveal appear
    await choices.first().click();
    await expect(page.locator('#scr-reveal')).toBeVisible();
    await expect(choices.first().locator('.choice-year')).not.toHaveClass(/hidden/);

    // Switch to 3 Stills tab via header navigation
    await page.locator('[data-mode-tab="stills"]').click();
    await expect(page.locator('#stills-stage-wrap')).toBeVisible();

    const activeStill = page.locator('#active-still-img');
    await expect(activeStill).toBeVisible();
    await expect(activeStill).toHaveClass(/still-crop-hard/);
    await expect(page.locator('#stills-pts-label')).toHaveText('1000 pts');

    // Unlock Still 2 and verify smooth progression
    await page.locator('#still-thumb-btn-1').click();
    await expect(page.locator('#still-badge-label')).toHaveText('Still 2 of 3');
    await expect(page.locator('#stills-pts-label')).toHaveText('750 pts');
    await expect(activeStill).not.toHaveClass(/still-crop-hard/);

    // Answer the 3 Stills round and verify Still 1 uncrops on reveal
    await page.locator('#scr-choices-grid .choice-card').first().click();
    await expect(page.locator('#scr-reveal')).toBeVisible();
    await page.locator('#still-thumb-btn-0').click();
    await expect(activeStill).not.toHaveClass(/still-crop-hard/);
  });

  test('respects prefers-reduced-motion across palette.html without blocking visibility', async ({ mockedPage: page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/palette.html');
    await expect(page).toHaveURL(/\/index\.html#palette$/);

    const firstSwatch = page.locator('#palette-swatches .swatch-chip').first();
    await expect(firstSwatch).toBeVisible();
    const animName = await firstSwatch.evaluate((el) => getComputedStyle(el).animationName);
    expect(animName).toBe('none');
  });
});
