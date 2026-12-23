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
// A page of the script list asks for dozens of pictures at once (vercel.json has their headers).
fs.cpSync(path.join(frontend, "assets/scripts"), path.join(output, "assets/scripts"), { recursive: true });
for (const file of manifest.files) {
  // The server renders HTML with versioned links and the Supabase CSP.
  if (!/\.(js|css)$/.test(file)) continue;
  const target = path.join(output, "v", manifest.version, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(frontend, file), target);
}
