import { chromium } from "playwright";

/**
 * Abre un vídeo de TikTok, acepta cookies y verifica el panel de comentarios.
 * No extrae datos aún. Devuelve diagnóstico para asegurarnos de que vemos comentarios.
 */
export async function scrapeVideo(
  url,
  { headless = false, timeoutMs = 60000 } = {}
) {
  const browser = await chromium.launch({ headless });
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome Safari",
    locale: "es-ES",
    viewport: { width: 1280, height: 900 }, // ayuda a que aparezca la columna de comentarios
  });
  const page = await context.newPage();

  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });

    // 1) Cookies (ES/EN)
    const cookieSelectors = [
      'button:has-text("Aceptar")',
      'button:has-text("Accept")',
      '[data-e2e="cookie-banner-accept-button"]',
      'button:has-text("I agree")',
    ];
    for (const sel of cookieSelectors) {
      const btn = page.locator(sel);
      if ((await btn.count()) > 0) {
        await btn.first().click({ timeout: 3000 }).catch(() => {});
        break;
      }
    }

    // 2) Abrir panel de comentarios si hace falta
    const opened = await openCommentsPanel(page);

    
    // 3) Detectar nodos de comentario (nivel 1) y hacer un scroll corto adicional
    const commentSelectors = [
        '[data-e2e="comment-level-1"]',
        '[data-e2e="comment-item"]',
        'div:has([data-e2e="comment-text"])',
        '[data-e2e="pc-comment-item"]'
    ];
    
    let usedSelector = null;
    let count = 0;
    for (const sel of commentSelectors) {
        for (let i = 0; i < 4; i++) {
        await page.waitForTimeout(500);
        const loc = page.locator(sel);
        count = await loc.count();
        if (count > 0) { usedSelector = sel; break; }
        await page.mouse.wheel(0, 1600); // empuja lazy-load
        }
        if (count > 0) break;
    }
    
  // Si sigue en 0, guardamos captura para diagnóstico
  let screenshotPath = null;
  if (count === 0) {
    screenshotPath = `out/diagnostic_${Date.now()}.png`;
    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => { screenshotPath = null; });
  }
  
  const title = await page.title();

  return {
    ok: true,
    url,
    title,
    commentsPanelOpened: opened,
    detectedSelector: usedSelector,
    visibleComments: count,
    screenshotPath,
  };
} catch (err) {
  return { ok: false, url, error: String(err) };
} finally {
  await context.close();
  await browser.close();
}
} // <-- cierra correctamente scrapeVideo aquí

// --- Helpers ---

/**
 * Intenta abrir el panel de comentarios según distintos layouts.
 * Devuelve true si cree haberlo abierto o ya estaba abierto.
 */
async function openCommentsPanel(page) {
  // Botones/áreas típicos para abrir comentarios según layout
  const triggers = [
    '[data-e2e="browse-comment-icon"]',
    '[data-e2e="comment-icon"]',
    'button:has-text("Comentarios")',
    'button:has-text("comments")',
    '[aria-label*="comment"]',
    '[data-e2e="pc-comment-open"]' // en algunos layouts desktop
  ];

  for (const sel of triggers) {
    const btn = page.locator(sel);
    if ((await btn.count()) > 0) {
      await btn.first().click().catch(() => {});
      await page.waitForTimeout(800);
      break;
    }
  }

  // Contenedores usuales de la columna de comentarios
  const containers = [
    '[data-e2e="comment-group"]',
    '[data-e2e="browse-comment-container"]',
    'aside:has([data-e2e*="comment"])',
    '[data-e2e="comment-list"]'
  ];

  // Pequeño scroll por si el panel está lazy
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, 1200);
    await page.waitForTimeout(400);
  }

  for (const c of containers) {
    if ((await page.locator(c).count()) > 0) return true;
  }
  // fallback: si ya vemos nodos de comentario de nivel 1, también vale
  const lvl1 = await page.locator('[data-e2e="comment-level-1"]').count();
  return lvl1 > 0;
}
