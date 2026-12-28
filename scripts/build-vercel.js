const fs = require("node:fs");
const path = require("node:path");
const { createOfflineManifestSource } = require("../backend/offline-manifest");

const frontend = path.resolve(__dirname, "../frontend");
const output = path.resolve(__dirname, "../dist/vercel");
const manifest = createOfflineManifestSource(frontend).getManifest();

// Keep large JSON responses and the worker's parallel module downloads off Functions.
fs.mkdirSync(output, { recursive: true });
for (const name of ["home", "catalog", "details", "bootstrap", "encyclopedia"]) {
  fs.copyFileSync(path.join(output, "../data", name + ".json"), path.join(output, name + ".json"));
}
// A page of the script list asks for dozens of pictures at once, the page of a role for its icon, every page for the
// heading font, and the home page opens with its picture (vercel.json has their headers).
for (const asset of ["assets/scripts", "assets/roles", "assets/fonts", "assets/clock-tower-night.jpg"]) {
  fs.cpSync(path.join(frontend, asset), path.join(output, asset), { recursive: true });
}
for (const file of manifest.files) {
  // The server renders HTML with versioned links and the Supabase CSP.
  if (!/\.(js|css)$/.test(file)) continue;
  const target = path.join(output, "v", manifest.version, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(frontend, file), target);
}
