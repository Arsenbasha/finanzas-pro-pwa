// Finanzas Pro PWA — IndexedDB Offline-First Store + Sync Queue + Authenticated Supabase REST
// Credentials are NEVER hardcoded here — they are read strictly from window.__FINANZAS_ENV__.

import { getEnvConfig } from './auth.js';

export const LAN_URL = 'https://arsenbasha.github.io/finanzas-pro-pwa/';
const IDB_NAME = 'FinanzasProDB';
const IDB_VERSION = 2;
const IDB_STORE_STATE = 'app_state';
const IDB_STORE_QUEUE = 'sync_queue';
const CLOUD_CFG_KEY = 'finanzas_pro_cloud_cfg_v3';
const LOCAL_QUEUE_KEY = 'finanzas_pro_sync_queue_v1';

function readLocalQueue() {
  try {
    const raw = localStorage.getItem(LOCAL_QUEUE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeLocalQueue(arr) {
  try {
    localStorage.setItem(LOCAL_QUEUE_KEY, JSON.stringify(arr));
  } catch {}
}

export function getPendingSyncCountSync() {
  return readLocalQueue().length;
}

export const SUPABASE_SETUP_SQL = `-- Ejecuta supabase/rls_family_auth.sql en tu SQL Editor de Supabase
-- Habilita RLS estricto para miembros autenticados de la familia (workspace_members)
-- y la función RPC join_family_workspace(p_code text).`;

// ============================================================================
// INDEXEDDB LOCAL DATABASE (App State + Offline Sync Queue)
// ============================================================================
function openIDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      resolve(null);
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE_STATE)) {
        db.createObjectStore(IDB_STORE_STATE);
      }
      if (!db.objectStoreNames.contains(IDB_STORE_QUEUE)) {
        db.createObjectStore(IDB_STORE_QUEUE, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbSaveState(state) {
  try {
    const db = await openIDB();
    if (!db) return false;
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_STATE, 'readwrite');
      tx.objectStore(IDB_STORE_STATE).put(
        { state, updatedAt: state?.updatedAt || new Date().toISOString() },
        'main'
      );
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('IndexedDB save fallback:', err);
    return false;
  }
}

export async function idbLoadState() {
  try {
    const db = await openIDB();
    if (!db) return null;
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_STATE, 'readonly');
      const req = tx.objectStore(IDB_STORE_STATE).get('main');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function enqueueSyncOp(label, stateSnapshot) {
  const entry = {
    label: label || 'Cambio local',
    createdAt: new Date().toISOString(),
    updatedAt: stateSnapshot?.updatedAt || new Date().toISOString()
  };
  // 1) Synchronous localStorage queue (100% reliable on iOS Safari standalone PWA!)
  const q = readLocalQueue();
  q.push(entry);
  writeLocalQueue(q);

  // 2) Mirror to IndexedDB best-effort
  try {
    const db = await openIDB();
    if (db) {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE_QUEUE, 'readwrite');
        tx.objectStore(IDB_STORE_QUEUE).add(entry);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    }
  } catch (err) {
    console.warn('IndexedDB queue mirror skipped:', err);
  }
  return q.length;
}

export async function getPendingSyncCount() {
  const localCount = readLocalQueue().length;
  if (localCount > 0) return localCount;
  try {
    const db = await openIDB();
    if (!db) return 0;
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_QUEUE, 'readonly');
      const req = tx.objectStore(IDB_STORE_QUEUE).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return 0;
  }
}

export async function clearPendingSyncOps() {
  writeLocalQueue([]);
  try {
    const db = await openIDB();
    if (!db) return true;
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_QUEUE, 'readwrite');
      tx.objectStore(IDB_STORE_QUEUE).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return false;
  }
}

// ============================================================================
// CLOUD WORKSPACE CONFIG (Read strictly from env.js, never hardcoded)
// ============================================================================
export function loadCloudConfig() {
  const env = getEnvConfig();
  const base = {
    enabled: Boolean(env.url && env.key),
    url: env.url,
    anonKey: env.key,
    workspaceId: env.defaultWorkspaceId || 'finanzas-2026',
    lastSync: null
  };
  try {
    const raw = localStorage.getItem(CLOUD_CFG_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    return {
      ...base,
      workspaceId: parsed.workspaceId || base.workspaceId,
      lastSync: parsed.lastSync || null
    };
  } catch {
    return base;
  }
}

export function saveCloudConfig(cfg) {
  try {
    // Only persist non-secret workspace metadata locally; never duplicate API keys
    localStorage.setItem(
      CLOUD_CFG_KEY,
      JSON.stringify({
        workspaceId: cfg.workspaceId,
        lastSync: cfg.lastSync || null
      })
    );
  } catch (err) {
    console.error('Error guardando config nube:', err);
  }
}

function buildAuthHeaders(apiKey, accessToken, extra = {}) {
  const key = String(apiKey || '').trim();
  const headers = { apikey: key, ...extra };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  return headers;
}

export async function pushToCloud(cfg, state, accessToken) {
  const { url, key } = getEnvConfig();
  if (!url || !key || !cfg?.workspaceId || !accessToken) {
    return { ok: false, reason: 'not_authenticated' };
  }
  const endpoint = `${url}/rest/v1/finanzas_workspaces?workspace_id=eq.${encodeURIComponent(cfg.workspaceId.trim())}`;
  const now = state?.updatedAt || new Date().toISOString();
  const res = await fetch(endpoint, {
    method: 'PATCH',
    keepalive: true,
    headers: buildAuthHeaders(key, accessToken, {
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    }),
    body: JSON.stringify({
      payload: state,
      updated_at: now
    })
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => res.statusText);
    throw new Error(`Supabase (${res.status}): ${txt}`);
  }
  return { ok: true, updatedAt: now };
}

export async function pullFromCloud(cfg, accessToken) {
  const { url, key } = getEnvConfig();
  if (!url || !key || !cfg?.workspaceId || !accessToken) return null;
  const endpoint = `${url}/rest/v1/finanzas_workspaces?workspace_id=eq.${encodeURIComponent(cfg.workspaceId.trim())}&select=payload,updated_at`;
  const res = await fetch(endpoint, {
    method: 'GET',
    headers: buildAuthHeaders(key, accessToken)
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => res.statusText);
    throw new Error(`Supabase (${res.status}): ${txt}`);
  }
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return rows[0];
}
