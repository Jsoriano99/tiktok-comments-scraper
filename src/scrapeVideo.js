import { chromium, devices } from "playwright";
import fs from "fs";
import path from "path";


/**
 * Abre un vídeo de TikTok, acepta cookies y verifica el panel de comentarios.
 * No extrae datos aún. Devuelve diagnóstico para asegurarnos de que vemos comentarios.
 */
export async function scrapeVideo(
  url,
  { headless = false, timeoutMs = 60000, outDir } = {}) {
    // --- Lanzamos el navegador usando el perfil persistente del login ---
    // Así reutilizamos las cookies y la sesión guardada en "auth/profile"
    const userDataDir = "auth/profile"; // carpeta creada por auth.js

    const ctx = await chromium.launchPersistentContext(userDataDir, {
        headless: false, // abre el navegador visible (útil para debug)
        channel: "chrome", // usa Chrome real para parecer usuario normal
        args: [
            "--ignore-certificate-errors",            // evita errores SSL
            "--disable-blink-features=AutomationControlled", // reduce huella de bot
        ],
        viewport: { width: 1366, height: 900 }, // tamaño típico escritorio
        userAgent:
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
        locale: "es-ES",
        timezoneId: "Europe/Madrid",
        ignoreHTTPSErrors: true,
    });

    // --- Abrimos una pestaña (o reutilizamos la que haya) ---
    const page = ctx.pages()[0] ?? (await ctx.newPage());

    // --- Navegamos directamente al vídeo solicitado ---
    // Cargamos la URL del vídeo que recibe scrapeVideo()
    // y verificamos si TikTok nos ha redirigido al feed o no.
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });

    // --- Diagnóstico de redirección ---
    // Guardamos la URL real en la que estamos tras la carga inicial.
    await page.waitForTimeout(800);
    const current = page.url();
    console.log("   diag: current URL =", current);

    // Si no estamos en una URL de vídeo (a veces redirige al feed principal),
    // reintentamos con una espera mayor para forzar la carga completa.
    if (!/\/video\/\d+/.test(current)) {
    await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs });
    await page.waitForTimeout(800);
    console.log("   diag: after retry URL =", page.url());
    }

    // Diagnóstico rápido para ver si la sesión está cargada
    const loginButtons = await page
        .locator('a:has-text("Iniciar sesión"), a:has-text("Log in")')
        .count();
    console.log("   diag: botones de login visibles =", loginButtons);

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

    // 1.5) Cerrar interstitial de “Ver ahora”
    await dismissAppInterstitial(page);

    //comprueba si existen los botones
    console.log("   diag: comment-icon:", await page.locator('[data-e2e="comment-icon"]').count());
    console.log("   diag: comment-count:", await page.locator('[data-e2e="comment-count"]').count());

    const mobileOpened = await openMobileComments(page);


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

    // Scroll para intentar cargar todos los comentarios
    const totalAfterScroll = await loadAllComments(page);
    count = Math.max(count, totalAfterScroll);

    // 🔎 Dump de 3 comentarios para ajustar selectores
    await dumpSampleComments(page, { max: 3 });

    // Extraer comentarios visibles y guardar
    const rows = await extractVisibleComments(page);

    // videoId desde la URL
    const m = page.url().match(/\/video\/(\d+)/);
    const videoId = m ? m[1] : "unknown";

    // outDir llega por options (lo pasaremos desde index.js)
    let savedFile = null;
    if (rows.length) {
        savedFile = await saveNdjson(outDir || "out", videoId, url, rows);
    }

    // Si sigue en 0, guardamos captura para diagnóstico
    let screenshotPath = null;
    let htmlPath = null;
    if (count === 0) {
        const ts = Date.now();
        screenshotPath = `out/diagnostic_${ts}.png`;
        htmlPath = `out/diagnostic_${ts}.html`;
        await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => { screenshotPath = null; });
        const html = await page.content().catch(() => null);
        if (html) {
            await fs.promises.writeFile(htmlPath, html).catch(() => { htmlPath = null; });
        }
    }
  
    // añadimos flag móvil a lo ya existente
    const title = await page.title();
    return {
        ok: true,
        url,
        title,
        commentsPanelOpened: opened || mobileOpened,
        detectedSelector: usedSelector,
        visibleComments: count,
        extracted: rows.length,
        savedFile,
        screenshotPath,
        htmlPath
    };

} catch (err) {
    return { ok: false, url, error: String(err) };
} finally {
    await ctx.close();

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

async function dismissAppInterstitial(page) {
    // Lista de posibles selectores del botón para cerrar el interstitial.
    // Incluye variaciones en español e inglés según la región del navegador.
    const selectors = [
      'button:has-text("Ahora no")',                 // versión española común
      'button:has-text("Continuar en el navegador")',// a veces aparece este texto
      'button:has-text("Not now")',                  // versión inglesa
      '[data-e2e="login-guide-close"]',              // botón de cierre por atributo
      'div[role="dialog"] button:has-text("Cerrar")' // fallback genérico de modales
    ];
  
    // Recorremos los posibles botones
    for (const sel of selectors) {
      const btn = page.locator(sel);     // localizamos el botón por selector
      if (await btn.count()) {           // si existe al menos uno...
        await btn.first().click().catch(() => {});  // intentamos hacer clic
        await page.waitForTimeout(600);             // breve pausa tras el clic
        break; // una vez cerrado, no seguimos probando más selectores
      }
    }
  
    // Si el banner no desaparece del todo, un pequeño scroll ayuda a refrescar la vista.
    await page.mouse.wheel(0, 800);
    await page.waitForTimeout(400);
  }

  /**
 * Abre el panel de comentarios en layout MÓVIL.
 * En móvil, los comentarios suelen abrirse con una "bottom sheet"
 * al tocar la burbuja a la derecha del vídeo.
 */
async function openMobileComments(page) {
    // 1) Intento directo por selectores típicos del botón de comentarios
    const triggers = [
      '[data-e2e="comment-icon"]',                 // icono burbuja (móvil)
      '[data-e2e="comment-count"]',                // contador al lado del icono
      'button[aria-label*="oment"]',               // "comments" / "comentarios"
      'button:has-text("Comentarios")',            // fallback ES
      'button:has-text("Comments")',               // fallback EN
    ];
  
    for (const sel of triggers) {
      const btn = page.locator(sel);
      if (await btn.count()) {
        await btn.first().click({ trial: false }).catch(() => {});
        await page.waitForTimeout(800); // deja que abra el bottom-sheet
        // ¿apareció la lista?
        const sheet = page.locator('[data-e2e="comment-list"], [data-e2e="comment-level-1"]');
        if ((await sheet.count()) > 0) return true;
      }
    }
  
    // 2) Si no funciona por selector, hacemos un pequeño "tap" heurístico
    //    en la zona derecha media (donde suele estar la columna de iconos)
    const box = await page.viewportSize();
    if (box) {
      const x = Math.floor(box.width * 0.93);
      const y = Math.floor(box.height * 0.50);
      await page.mouse.click(x, y, { button: 'left' }).catch(() => {}); // en móvil equivale a tap
      await page.waitForTimeout(800);
      const sheet = page.locator('[data-e2e="comment-list"], [data-e2e="comment-level-1"]');
      if ((await sheet.count()) > 0) return true;
    }
  
    // 3) Micro scroll por si el botón está fuera de vista
    for (let i = 0; i < 2; i++) {
      await page.mouse.wheel(0, 1000);
      await page.waitForTimeout(400);
      const btn = page.locator('[data-e2e="comment-icon"], [data-e2e="comment-count"]');
      if ((await btn.count()) > 0) {
        await btn.first().click().catch(() => {});
        await page.waitForTimeout(800);
        const sheet = page.locator('[data-e2e="comment-list"], [data-e2e="comment-level-1"]');
        if ((await sheet.count()) > 0) return true;
      }
    }
  
    return false; // no se pudo abrir
  }

  /**
 * Hace scroll en la lista de comentarios hasta que deje de crecer.
 * Para cuando el conteo no aumenta en 3 iteraciones seguidas.
 */
async function loadAllComments(page, { maxLoops = 50, pauseMs = 900 } = {}) {
    let prev = 0, stagnant = 0;
    const containers = [
      '[data-e2e="comment-list"]',
      '[data-e2e="comment-group"]',
      'aside:has([data-e2e*="comment"])'
    ];
    const itemSel = '[data-e2e="comment-level-1"]';
  
    for (let i = 0; i < maxLoops; i++) {
      let scrolledInside = false;
  
      // Intenta scroll dentro del contenedor de comentarios
      for (const sel of containers) {
        const loc = page.locator(sel);
        if (await loc.count()) {
          await loc.evaluate(el => { el.scrollTop = el.scrollHeight; }).catch(() => {});
          scrolledInside = true;
        }
      }
  
      // Fallback: si no hay contenedor scrolleable claro, rueda la página
      if (!scrolledInside) await page.mouse.wheel(0, 1600);
  
      await page.waitForTimeout(pauseMs + Math.floor(Math.random() * 400));
  
      const count = await page.locator(itemSel).count();
      if (count <= prev) stagnant++; else { stagnant = 0; prev = count; }
      if (stagnant >= 3) break;
    }
        return prev;
    }

    // --- Utilidades de extracción robusta ---
    function parseLikes(str = "0") {
        const s = String(str).trim().toLowerCase().replace(/[,.\s]/g, (m) => (m === "," ? "." : ""));
        // soporta 1.2k / 3m / 7b y números planos
        const m = s.match(/^([\d.]+)\s*([kmb])?$/i);
        if (!m) return parseInt(s.replace(/\D+/g, ""), 10) || 0;
        const n = parseFloat(m[1]);
        const mult = m[2] === "k" ? 1e3 : m[2] === "m" ? 1e6 : m[2] === "b" ? 1e9 : 1;
        return Math.round(n * mult);
    }
    
    async function firstText(el, selectors) {
        for (const sel of selectors) {
        try {
            const h = await el.$(sel);
            if (h) {
            const t = await h.textContent();
            if (t && t.trim()) return t.trim();
            }
        } catch {}
        }
        return "";
    }
    
    async function firstAttr(el, selectors, attr) {
        for (const sel of selectors) {
        try {
            const h = await el.$(sel);
            if (h) {
            const v = await h.getAttribute(attr);
            if (v) return v;
            }
        } catch {}
        }
        return null;
    }
  
    /**
     * Extrae comentarios visibles (nivel 1) con selectores de respaldo
     * para layouts desktop/móvil.
     */
    async function extractVisibleComments(page) {
        const items = await page.$$('[data-e2e="comment-level-1"], [data-e2e="pc-comment-item"]');
        const rows = [];
    
        for (const el of items) {
        const comment_id =
            (await el.getAttribute("data-comment-id")) ||
            (await firstAttr(el, ["[data-e2e*=\"comment\"]"], "data-comment-id")) ||
            null;
    
        const author_username = (await firstText(el, [
            '[data-e2e="comment-username"]',
            'a[href^="/@"]',                    // enlace al perfil
            'a[data-e2e*="user"]',
        ])) || "";
    
        const text = (await firstText(el, [
            '[data-e2e="comment-text"]',
            'span[data-e2e="comment-text"]',
            'p:has(span[data-e2e="comment-text"])',
        ])) || "";
    
        const likesStr = (await firstText(el, [
            '[data-e2e="comment-like-count"]',
            'button[aria-label*="like"] span',
            '[data-e2e*="like"] span',
        ])) || "0";
        const likes = parseLikes(likesStr);
    
        const created_at =
            (await firstAttr(el, ['time', 'time[datetime]', '[datetime]'], "datetime")) || null;
    
        rows.push({
            comment_id,
            parent_id: null,
            author_username,
            text,
            likes,
            created_at,
        });
        }
        return rows;
    }
  
    // --- Guarda NDJSON línea a línea ---
    async function saveNdjson(outDir, videoId, videoUrl, rows) {
        const file = path.join(outDir, `${videoId}.ndjson`);
        const now = new Date().toISOString();
        await fs.promises.mkdir(outDir, { recursive: true });
        const lines = rows.map(r => JSON.stringify({
        video_url: videoUrl,
        video_id: videoId,
        scraped_at: now,
        ...r,
    }) + "\n");
        await fs.promises.appendFile(file, lines.join(""), "utf8");
    return file;
    }

    /**
     * Guarda el outerHTML de los primeros N comentarios visibles para inspección.
     * Crea archivos: out/sample_comment_0.html, _1.html, ...
     */
    async function dumpSampleComments(page, { max = 3 } = {}) {
        const items = await page.$$('[data-e2e="comment-level-1"], [data-e2e="pc-comment-item"]');
        for (let i = 0; i < Math.min(max, items.length); i++) {
        try {
            const html = await items[i].evaluate(el => el.outerHTML);
            const file = `out/sample_comment_${i}.html`;
            await fs.promises.writeFile(file, html, "utf8");
            console.log(`   diag: guardado ${file}`);
        } catch {}
        }
    }
    
  
  
  