// Finanzas Pro PWA — Supabase Auth (Email/Password + Family Code, Zero Hardcoded Secrets)

const SESSION_KEY = 'finanzas_pro_auth_session_v1';

export function getEnvConfig() {
  const env = (typeof window !== 'undefined' && window.__FINANZAS_ENV__) || {};
  return {
    url: String(env.SUPABASE_URL || '').trim().replace(/\/+$/, ''),
    key: String(env.SUPABASE_PUBLISHABLE_KEY || '').trim(),
    defaultWorkspaceId: String(env.WORKSPACE_ID || 'finanzas-2026').trim()
  };
}

export function isEnvConfigured() {
  const { url, key } = getEnvConfig();
  return Boolean(url && key);
}

export function getStoredSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.access_token && parsed.user ? parsed : null;
  } catch {
    return null;
  }
}

function saveSession(session) {
  try {
    if (!session) {
      localStorage.removeItem(SESSION_KEY);
      return;
    }
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch (err) {
    console.warn('Error guardando sesión:', err);
  }
}

function normalizeAuthResponse(data) {
  const expiresIn = Number(data.expires_in) || 3600;
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + expiresIn * 1000,
    user: data.user
  };
}

export async function signInWithPassword(email, password) {
  const { url, key } = getEnvConfig();
  if (!url || !key) {
    throw new Error('Variables de entorno de Supabase no configuradas.');
  }
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: key
    },
    body: JSON.stringify({
      email: String(email || '').trim().toLowerCase(),
      password: String(password || '')
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error_description || data.msg || data.message || 'Credenciales incorrectas';
    throw new Error(msg);
  }
  const session = normalizeAuthResponse(data);
  saveSession(session);
  return session;
}

export async function refreshSession() {
  const current = getStoredSession();
  const { url, key } = getEnvConfig();
  if (!current?.refresh_token || !url || !key) return null;

  const res = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: key
    },
    body: JSON.stringify({ refresh_token: current.refresh_token })
  });

  if (!res.ok) {
    // Only clear session on explicit invalid/revoked refresh token (400/401)
    if (res.status === 400 || res.status === 401) {
      saveSession(null);
    }
    return null;
  }

  const data = await res.json().catch(() => null);
  if (!data?.access_token) return null;
  const next = normalizeAuthResponse(data);
  saveSession(next);
  return next;
}

export async function getValidAccessToken() {
  const session = getStoredSession();
  if (!session) return null;
  // Refresh proactively if expiring within 60 seconds and we are online
  if (Date.now() > (session.expires_at || 0) - 60000) {
    if (!navigator.onLine) return session.access_token;
    const refreshed = await refreshSession();
    return refreshed ? refreshed.access_token : null;
  }
  return session.access_token;
}

export async function signOut() {
  const session = getStoredSession();
  const { url, key } = getEnvConfig();
  saveSession(null);
  if (session?.access_token && url && key && navigator.onLine) {
    try {
      await fetch(`${url}/auth/v1/logout`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${session.access_token}`
        }
      });
    } catch {
      // Best-effort logout when offline
    }
  }
}

export async function getUserWorkspaces(accessToken) {
  const { url, key } = getEnvConfig();
  if (!url || !key || !accessToken) return [];
  const res = await fetch(`${url}/rest/v1/workspace_members?select=workspace_id,role`, {
    method: 'GET',
    headers: {
      apikey: key,
      Authorization: `Bearer ${accessToken}`
    }
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => res.statusText);
    throw new Error(`Error verificando familia (${res.status}): ${txt}`);
  }
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

export async function joinFamilyWorkspace(accessToken, familyCode) {
  const { url, key } = getEnvConfig();
  if (!url || !key || !accessToken) {
    throw new Error('Debes iniciar sesión primero.');
  }
  const res = await fetch(`${url}/rest/v1/rpc/join_family_workspace`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: key,
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify({ p_code: String(familyCode || '').trim() })
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = 'Código familiar incorrecto';
    try {
      const parsed = JSON.parse(text);
      msg = parsed.message || parsed.hint || msg;
    } catch {}
    throw new Error(msg);
  }
  try {
    return JSON.parse(text);
  } catch {
    return text.replace(/^"|"$/g, '');
  }
}
