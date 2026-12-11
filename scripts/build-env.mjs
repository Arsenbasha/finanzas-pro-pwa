// Zero-dependency build script: reads .env (local) or process.env (Cloudflare Pages / Vercel)
// Generates env.js (gitignored) and dist/ ready for static deployment.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function parseDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  const result = {};
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

const fileEnv = {
  ...parseDotEnv(path.join(rootDir, '.env')),
  ...parseDotEnv(path.join(rootDir, '.env.local'))
};

const getEnv = (...names) => {
  for (const n of names) {
    if (process.env[n] && process.env[n].trim()) return process.env[n].trim();
    if (fileEnv[n] && fileEnv[n].trim()) return fileEnv[n].trim();
  }
  return '';
};

const config = {
  SUPABASE_URL: getEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL'),
  SUPABASE_PUBLISHABLE_KEY: getEnv(
    'SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_ANON_KEY',
    'VITE_SUPABASE_PUBLISHABLE_KEY',
    'VITE_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY'
  ),
  WORKSPACE_ID: getEnv('WORKSPACE_ID', 'VITE_WORKSPACE_ID') || 'finanzas-2026'
};

const envJsContent = `// Generated at build time by scripts/build-env.mjs — DO NOT COMMIT
window.__FINANZAS_ENV__ = Object.freeze(${JSON.stringify(config, null, 2)});
`;

// Write env.js to project root (for local static dev)
fs.writeFileSync(path.join(rootDir, 'env.js'), envJsContent, 'utf8');

// Copy static deployable assets into dist/ for Cloudflare Pages / Vercel
const distDir = path.join(rootDir, 'dist');
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

const filesToCopy = [
  'index.html',
  'styles.css',
  'app.js',
  'auth.js',
  'data.js',
  'db.js',
  'charts.js',
  'env.js',
  'sw.js',
  'manifest.json',
  'manifest.webmanifest',
  '_redirects',
  '_headers'
];

for (const file of filesToCopy) {
  const src = path.join(rootDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(distDir, file));
  }
}

const iconsSrc = path.join(rootDir, 'icons');
const iconsDist = path.join(distDir, 'icons');
if (fs.existsSync(iconsSrc)) {
  fs.mkdirSync(iconsDist, { recursive: true });
  for (const icon of fs.readdirSync(iconsSrc)) {
    fs.copyFileSync(path.join(iconsSrc, icon), path.join(iconsDist, icon));
  }
}

console.log(
  `[build-env] env.js & dist/ ready. SUPABASE_URL=${config.SUPABASE_URL ? 'configured' : 'MISSING'}, KEY=${config.SUPABASE_PUBLISHABLE_KEY ? 'configured' : 'MISSING'}`
);
