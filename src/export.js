#!/usr/bin/env node
import fs from "fs";
import path from "path";
import { program } from "commander";

/**
 * Convierte NDJSON (una línea = objeto JSON) a CSV legible por Excel.
 * Soporta: carpeta de entrada (por defecto "out") y carpeta de salida ("csv").
 */

program
  .option("--in <dir>", "Carpeta con NDJSON", "out")
  .option("--out <dir>", "Carpeta destino CSV", "csv")
  .option("--merge", "Generar también un CSV global con todo", false)
  .option("--sep <char>", "Separador CSV (usa ';' para Excel ES)", ",")   // <—
  .parse();

const opts = program.opts();
fs.mkdirSync(opts.out, { recursive: true });

const SEP = opts.sep || ",";

const files = fs.readdirSync(opts.in).filter(f => f.endsWith(".ndjson"));
if (!files.length) {
  console.error(`No se encontraron .ndjson en ${opts.in}`);
  process.exit(1);
}

// columnas fijas (si añades campos luego, méte aquí la cabecera)
const headers = [
    "video_url","video_id","scraped_at",
    "comment_id","parent_id","author_username","text","likes","created_at"
];

// CSV escape
const esc = (v) => {
    if (v == null) return "";
    const s = String(v).replace(/"/g, '""');
    return `"${s}"`;
};

let mergedLines = [headers.join(",")];

for (const f of files) {
  const inFile = path.join(opts.in, f);
  const outFile = path.join(opts.out, f.replace(/\.ndjson$/, ".csv"));

  const lines = fs.readFileSync(inFile, "utf8")
  .split(/\r?\n/).filter(Boolean)
  .map(l => {
    const o = JSON.parse(l);
    return [
      o.video_url, o.video_id, o.scraped_at,
      o.comment_id, o.parent_id, o.author_username, o.text, o.likes, o.created_at
    ].map(esc).join(SEP);                 // <—
  });

  const csv = [headers.join(SEP), ...lines].join("\n");
  // BOM UTF-8 para que Excel respete tildes/ñ
  fs.writeFileSync(outFile, "\uFEFF" + csv, "utf8");  // <—
  console.log(`✅ CSV: ${outFile}`);

  if (opts.merge) mergedLines.push(...lines);
}

if (opts.merge) {
    const merged = [headers.join(SEP), ...mergedLines.slice(1)].join("\n");
    const mergedFile = path.join(opts.out, "all_videos.csv");
    fs.writeFileSync(mergedFile, "\uFEFF" + merged, "utf8"); // <—
    console.log(`✅ CSV global: ${mergedFile}`);
}
