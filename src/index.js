#!/usr/bin/env node
/**
 * index.js — Bootstrap del CLI (aún no scrapea).
 *
 * Qué hace:
 * 1) Parsear flags de CLI (--input, --out, --concurrency).
 * 2) Validar que el archivo --input existe y se puede leer.
 * 3) Crear la carpeta --out si no existe.
 * 4) Cargar y limpiar las URLs (una por línea, sin espacios).
 * 5) Preparar el "pool" de concurrencia (p-limit) para pasos posteriores.
 *
 * Nota: Aquí solo dejamos el proyecto listo. El scraping real vendrá después.
 */

import { program } from "commander";
import fs from "fs";
import path from "path";
import pLimit from "p-limit";
import { scrapeVideo } from "./scrapeVideo.js";


// 1) Definición de CLI y parseo de opciones
program
  .requiredOption("--input <file>", "Archivo con URLs de los vídeos")
  .requiredOption("--out <dir>", "Carpeta donde guardar los resultados")
  .option("--concurrency <n>", "Número de vídeos a procesar en paralelo", "2")
  .parse();

const opts = program.opts();

// 2) Asegurar que la carpeta de salida existe (idempotente)
const outDir = path.resolve(process.cwd(), opts.out);
if (!fs.existsSync(outDir)) {
  fs.mkdirSync(outDir, { recursive: true });
}

// 3) Validar que el archivo --input existe y es legible
const inputPath = path.resolve(process.cwd(), opts.input);
if (!fs.existsSync(inputPath)) {
  console.error(`❌ No se encontró el archivo de entrada: ${inputPath}`);
  process.exit(1);
}

let raw;
try {
  raw = fs.readFileSync(inputPath, "utf8");
} catch (err) {
  console.error(`❌ No se pudo leer ${inputPath}: ${err.message}`);
  process.exit(1);
}

// 4) Limpiar líneas: trim, quitar vacías (compatible Windows/Unix)
const urls = raw
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l.length > 0);

// 5) Preparar limitador de concurrencia (lo usaremos cuando lancemos tareas)
//    Ojo: por ahora NO lo usamos, solo queda listo.
/*const concurrency = Number(opts.concurrency || 2);
const limit = pLimit(concurrency);*/
const rawConcurrency = Number(opts.concurrency ?? 2);
if (Number.isNaN(rawConcurrency)) {
  console.error("❌ --concurrency debe ser un número (ej.: 1, 2, 3).");
  process.exit(1);
}
const concurrency = Math.max(1, rawConcurrency);
const limit = pLimit(concurrency);


// 6) Resumen claro (todavía no scrapea)
if (urls.length > 0) {
    console.log("→ Verificando acceso y panel de comentarios en 1 vídeo…");

    const res = await scrapeVideo(urls[0], { headless: false, outDir });

    if (res.ok) {
        console.log("✅ Vídeo abierto.");
        console.log(`   Título: ${res.title}`);
        console.log(`   Panel comentarios abierto: ${res.commentsPanelOpened}`);
        console.log(`   Selector detectado:       ${res.detectedSelector || "N/D"}`);
        console.log(`   Comentarios visibles:     ${res.visibleComments}`);
        console.log(`   Extraídos:                ${res.extracted ?? 0}`);
        if (res.savedFile) console.log(`   Guardado en:             ${res.savedFile}`);
        if (res.screenshotPath) console.log(`   Screenshot diagnóstico:   ${res.screenshotPath}`);
        if (res.htmlPath)       console.log(`   HTML diagnóstico:         ${res.htmlPath}`);
    } else {
        console.error("❌ Falló la verificación:", res.error);
    } 
    }else {
      console.warn("⚠️ No hay URLs en el archivo de entrada.");
}

  



