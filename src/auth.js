#!/usr/bin/env node
/**
 * auth.js — Script para iniciar sesión en TikTok y guardar las cookies.
 *
 * 🔹 Objetivo:
 *   Abrir TikTok en modo navegador completo (Chrome real), iniciar sesión
 *   manualmente (con QR o usuario), y guardar las cookies de sesión en:
 *   → auth/state.json
 *
 * 🔹 Funcionamiento:
 *   - Usa un contexto PERSISTENTE: simula un usuario real.
 *   - Guarda la sesión automáticamente cuando cierres la ventana.
 */

import { chromium, devices } from "playwright";
import fs from "fs";

/*Vamos a comentar esta parte que intenta entrar con iphone y va a la app tiktok
// --- 1️⃣ Configuración del dispositivo simulado (iPhone 12 / Safari móvil) ---
const iphone = devices["iPhone 12"];

// --- 2️⃣ Creamos el contexto persistente ---
// Esto abre un perfil "real" (auth/profile) que conserva cookies y sesiones.
const ctx = await chromium.launchPersistentContext("auth/profile", {
  ...iphone,                        // UA, viewport y touch de iPhone 12
  headless: false,                  // queremos ver la ventana para iniciar sesión
  channel: "chrome",                // usa tu Chrome real
  args: [
    "--ignore-certificate-errors",  // evita errores HTTPS
    "--disable-blink-features=AutomationControlled", // reduce huella de automatización
  ],
  locale: "es-ES",                  // idioma español
  timezoneId: "Europe/Madrid",      // zona horaria local
  ignoreHTTPSErrors: true,
});*/
// Contexto PERSISTENTE en modo ESCRITORIO (evita abrir la app móvil)
const ctx = await chromium.launchPersistentContext("auth/profile", {
    headless: false,                 // queremos ver la ventana
    channel: "chrome",               // usa Chrome real
    args: [
      "--ignore-certificate-errors", // evita errores SSL
      "--disable-blink-features=AutomationControlled", // menos huella bot
    ],
    // UA de Chrome escritorio (evita deep-link a app)
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
    viewport: { width: 1366, height: 900 }, // tamaño típico desktop
    locale: "es-ES",
    timezoneId: "Europe/Madrid",
    ignoreHTTPSErrors: true,
});

// --- 3️⃣ Abrimos una nueva pestaña ---
const page = ctx.pages()[0] ?? (await ctx.newPage());

// --- 3.5️⃣ Bloqueo de redirecciones a la app móvil ---
// TikTok intenta redirigir a "download-link" o "snssdk" cuando detecta móvil.
// Aquí interceptamos esas peticiones y las cancelamos para mantenernos en web.
await ctx.route("**/*", (route) => {
    const url = route.request().url();
    if (url.includes("/download-link/") || url.startsWith("snssdk")) {
      console.log("⛔ Bloqueada redirección a app:", url);
      return route.abort();
    }
    return route.continue();
  });

// --- 4️⃣ Navegamos al login de TikTok (versión desktop estable) ---
console.log("➡️  Abriendo TikTok login (desktop) para iniciar sesión…");

async function gotoWithRetry(page, url, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      await page.goto(url, { waitUntil: "networkidle", timeout: 90000 });
      return;
    } catch (e) {
      lastErr = e;
      await page.waitForTimeout(1500);
    }
  }
  throw lastErr;
}

//await gotoWithRetry(page, "https://www.tiktok.com/login");
await gotoWithRetry(page, "https://www.tiktok.com/login/phone-or-email/email");

/*Prueba de guardar cookies automatico --> failed
console.log("🧑‍💻 Inicia sesión (QR/usuario). Cuando veas tu feed, cierra la ventana.");

// --- 5️⃣ Evento automático de guardado ---
// Cuando cierres manualmente la ventana de Chrome, guardaremos las cookies.
ctx.on("close", async () => {
  try {
    const state = await ctx.storageState();
    fs.mkdirSync("auth", { recursive: true });
    fs.writeFileSync("auth/state.json", JSON.stringify(state, null, 2));
    console.log("✅ Estado guardado en auth/state.json (y el perfil queda en auth/profile)");
  } catch (e) {
    console.error("❌ Error al guardar estado:", e);
  } finally {
    process.exit(0);
  }
});*/

console.log("🧑‍💻 Inicia sesión (QR/usuario).");
console.log("⏳ Me quedo esperando a que termines (máx 3 min). No cierres la ventana todavía.");

// --- 5️⃣ Espera activa hasta detectar login y guarda el estado ---
await autoWaitAndSave(ctx, page);

/**
 * Espera hasta 3 minutos a que aparezcan señales de sesión iniciada (feed/avatar),
 * y en cuanto las detecta, guarda storageState en auth/state.json y sale.
 */
async function autoWaitAndSave(ctx, page) {
  const deadline = Date.now() + 3 * 60 * 1000; // 3 minutos
  // Selectores "señal" de que ya estás dentro con sesión
  const loggedInSelectors = [
    '[data-e2e="nav-profile"]',                 // barra nav con perfil (desktop)
    '[data-e2e="profile-icon"]',                // icono de perfil
    'a[href*="/profile"]',                      // enlace a tu perfil
    'img[alt*="profile"], img[alt*="avatar"]',  // avatar
    '[data-e2e="feed"]',                        // feed visible
  ];

  while (Date.now() < deadline) {
    // 1) ¿Alguna señal de que ya estás logueado?
    for (const sel of loggedInSelectors) {
      const n = await page.locator(sel).count().catch(() => 0);
      if (n > 0) {
        // 2) Guardamos el estado inmediatamente (¡antes de que cierres nada!)
        try {
          const state = await ctx.storageState();
          fs.mkdirSync("auth", { recursive: true });
          fs.writeFileSync("auth/state.json", JSON.stringify(state, null, 2));
          console.log("✅ Estado guardado en auth/state.json (y el perfil queda en auth/profile)");
          console.log("ℹ️ Ya puedes cerrar la ventana del navegador.");
          return;
        } catch (e) {
          console.error("❌ Error al guardar estado:", e);
          return;
        }
      }
    }

    // 3) Si no vemos señales, esperamos un poco (por si estás resolviendo captcha)
    await page.waitForTimeout(1500);
  }

  console.error("⛔ Tiempo agotado: no detecté el login en 3 minutos. Mantén la ventana abierta y vuelve a intentarlo.");
}

