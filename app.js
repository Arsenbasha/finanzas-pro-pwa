import {
  MONTHS,
  CATEGORY_COLORS,
  CURRENCIES,
  loadState,
  saveState as localSaveState,
  getDefaultState,
  getMonthFromDate,
  getYearFromDate,
  getMonthlyEquivalent,
  getAnnualEquivalent,
  getFrequencyInfo,
  advanceDateByFrequency,
  generateRecurringDates
} from './data.js';
import {
  renderCashflowBarChart,
  renderSavingsAreaChart,
  renderCategoryDonutChart
} from './charts.js';
import {
  LAN_URL,
  SUPABASE_SETUP_SQL,
  idbSaveState,
  idbLoadState,
  enqueueSyncOp,
  getPendingSyncCount,
  getPendingSyncCountSync,
  clearPendingSyncOps,
  loadCloudConfig,
  saveCloudConfig,
  pushToCloud,
  pullFromCloud
} from './db.js';
import {
  isEnvConfigured,
  getEnvConfig,
  getStoredSession,
  signInWithPassword,
  getValidAccessToken,
  signOut,
  getUserWorkspaces,
  joinFamilyWorkspace,
  isBiometricAvailable,
  getBiometricConfig,
  enableBiometricLock,
  disableBiometricLock,
  verifyBiometricUnlock
} from './auth.js';

// Global App State
const VALID_TABS = ['dashboard', 'movements', 'budget', 'heatmap', 'settings'];
const UI_STATE_KEY = 'finanzas_pro_ui_state_v1';

function loadUiState() {
  const def = {
    activeTab: 'dashboard',
    filters: { month: 'Todo el año', method: 'Todos', status: 'Todos' },
    movFilters: { search: '', type: 'Todos', category: 'Todas' }
  };
  try {
    const raw = localStorage.getItem(UI_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (VALID_TABS.includes(parsed.activeTab)) def.activeTab = parsed.activeTab;
      if (parsed.filters) def.filters = { ...def.filters, ...parsed.filters };
      if (parsed.movFilters) def.movFilters = { ...def.movFilters, ...parsed.movFilters };
    }
  } catch {}
  const fromHash = (window.location.hash || '').replace('#', '').trim();
  if (VALID_TABS.includes(fromHash)) def.activeTab = fromHash;
  return def;
}

function saveUiState() {
  try {
    localStorage.setItem(
      UI_STATE_KEY,
      JSON.stringify({ activeTab, filters, movFilters })
    );
  } catch {}
}

let state = loadState();
let cloudCfg = loadCloudConfig();
let cloudSyncTimer = null;
let pendingSyncCount = getPendingSyncCountSync();
let isSyncingNow = false;
const initialUi = loadUiState();
let activeTab = initialUi.activeTab;
let filters = initialUi.filters;
let movFilters = initialUi.movFilters;
let deferredInstallPrompt = null;

// Formatting helpers
function cur() {
  return state.settings.currency || 'CHF';
}

function fmtMoney(n, decimals = 0) {
  return `${new Intl.NumberFormat('es-ES', {
    useGrouping: 'always',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  }).format(n || 0)} ${cur()}`;
}

function fmtNum(n, decimals = 0) {
  return new Intl.NumberFormat('es-ES', {
    useGrouping: 'always',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  }).format(n || 0);
}

function fmtPct(ratio, decimals = 1) {
  return `${((ratio || 0) * 100).toFixed(decimals)}%`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getCurrentActor() {
  const email = getStoredSession()?.user?.email || '';
  if (!email) return { email: '', label: 'Local' };
  const short = email.split('@')[0];
  return { email, label: short || email };
}

function formatTimestamp(isoStr) {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function showToast(msg) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

function updateSyncBadge() {
  const badge = document.getElementById('sync-queue-badge');
  if (!badge) return;
  if (!navigator.onLine) {
    badge.style.display = 'inline-flex';
    badge.className = 'sync-badge offline';
    badge.textContent =
      pendingSyncCount > 0
        ? `📡 Sin red · ${pendingSyncCount} pendiente${pendingSyncCount === 1 ? '' : 's'}`
        : '📡 Sin conexión (offline)';
    return;
  }
  if (pendingSyncCount > 0) {
    badge.style.display = 'inline-flex';
    badge.className = 'sync-badge';
    badge.textContent = `⏳ ${pendingSyncCount} pendiente${pendingSyncCount === 1 ? '' : 's'} de subir`;
    return;
  }
  badge.style.display = 'none';
}

function updateUserChrome() {
  const session = getStoredSession();
  const bar = document.getElementById('side-user-bar');
  const emailEl = document.getElementById('side-user-email');
  const lockBtn = document.getElementById('btn-lock-bio');
  if (!bar || !emailEl) return;
  if (session?.user?.email) {
    bar.style.display = 'flex';
    emailEl.textContent = session.user.email;
    if (lockBtn) lockBtn.style.display = getBiometricConfig() ? 'inline-block' : 'none';
  } else {
    bar.style.display = 'none';
  }
}

function updateDbStatusLabel(text) {
  const el = document.getElementById('db-status-label');
  if (!el) return;
  if (text) {
    el.textContent = text;
    return;
  }
  if (!navigator.onLine) {
    el.textContent = pendingSyncCount > 0 ? `📡 Offline (${pendingSyncCount} pend.)` : '📡 Modo Offline (IDB)';
    return;
  }
  el.textContent = cloudCfg.enabled && getStoredSession() ? '☁️ Nube Familiar + IDB' : '💾 IndexedDB Local';
}

function recordDeletedIds(ids) {
  if (!Array.isArray(state.deletedIds)) state.deletedIds = [];
  ids.forEach((id) => {
    if (id && !state.deletedIds.includes(id)) state.deletedIds.push(id);
  });
  // Keep last 500 tombstones to stay lightweight
  if (state.deletedIds.length > 500) {
    state.deletedIds = state.deletedIds.slice(-500);
  }
}

function mergeArrayById(localArr = [], cloudArr = [], deletedSet = new Set()) {
  const map = new Map();
  const put = (item) => {
    if (!item?.id || deletedSet.has(item.id)) return;
    const prev = map.get(item.id);
    if (!prev) {
      map.set(item.id, item);
      return;
    }
    const prevTs = Date.parse(prev.updatedAt || prev.createdAt || 0) || 0;
    const nextTs = Date.parse(item.updatedAt || item.createdAt || 0) || 0;
    if (nextTs >= prevTs) map.set(item.id, item);
  };
  cloudArr.forEach(put);
  localArr.forEach(put);
  return Array.from(map.values());
}

function mergeFamilyStates(localState, cloudState) {
  if (!cloudState) return localState;
  const localTs = Date.parse(localState?.updatedAt || 0) || 0;
  const cloudTs = Date.parse(cloudState?.updatedAt || 0) || 0;
  const cloudHasData = (cloudState.movements?.length || 0) > 0;
  const localHasData = (localState.movements?.length || 0) > 0;

  // Guard: never let a fresh/empty device wipe an existing family workspace unless explicitly reset
  if (!localHasData && cloudHasData && !localState._explicitReset) {
    return {
      ...cloudState,
      recurringBills: Array.isArray(cloudState.recurringBills) ? cloudState.recurringBills : [],
      deletedIds: Array.isArray(cloudState.deletedIds) ? cloudState.deletedIds : []
    };
  }

  const deletedSet = new Set([
    ...(Array.isArray(cloudState.deletedIds) ? cloudState.deletedIds : []),
    ...(Array.isArray(localState.deletedIds) ? localState.deletedIds : [])
  ]);

  const newer = localTs >= cloudTs ? localState : cloudState;
  return {
    ...newer,
    movements: mergeArrayById(localState.movements, cloudState.movements, deletedSet),
    recurringBills: mergeArrayById(localState.recurringBills, cloudState.recurringBills, deletedSet),
    goals: mergeArrayById(localState.goals, cloudState.goals, deletedSet),
    deletedIds: Array.from(deletedSet).slice(-500),
    _explicitReset: false,
    updatedAt: new Date(Math.max(localTs, cloudTs, Date.now())).toISOString()
  };
}

async function flushSyncQueue(showSuccessToast = false) {
  if (isSyncingNow || !cloudCfg.enabled || !navigator.onLine) return false;
  const token = await getValidAccessToken();
  if (!token) return false;
  isSyncingNow = true;
  try {
    updateDbStatusLabel('☁️ Sincronizando familia...');
    // Pull latest cloud state first and merge by ID so two family phones never overwrite each other
    const cloudRow = await pullFromCloud(cloudCfg, token).catch(() => null);
    if (cloudRow?.payload) {
      const merged = mergeFamilyStates(state, cloudRow.payload);
      // If local was empty and cloud had data, adopt cloud without overwriting it
      if ((state.movements?.length || 0) === 0 && (cloudRow.payload.movements?.length || 0) > 0 && !state._explicitReset) {
        state = merged;
        await clearPendingSyncOps();
        pendingSyncCount = 0;
        cloudCfg.lastSync = cloudRow.updated_at;
        saveCloudConfig(cloudCfg);
        saveState(state, true);
        syncFilterSelects();
        applyTheme();
        updateSyncBadge();
        updateDbStatusLabel('☁️ Nube Sincronizada');
        render();
        return true;
      }
      state = merged;
      saveState(state, true);
    }

    const res = await pushToCloud(cloudCfg, state, token);
    if (res.ok) {
      await clearPendingSyncOps();
      pendingSyncCount = 0;
      state._explicitReset = false;
      cloudCfg.lastSync = res.updatedAt;
      saveCloudConfig(cloudCfg);
      saveState(state, true);
      updateSyncBadge();
      updateDbStatusLabel('☁️ Nube Sincronizada');
      render();
      if (showSuccessToast) showToast('☁️ Cambios familiares sincronizados');
      return true;
    }
    return false;
  } catch (err) {
    console.warn('Sync queue flush deferred:', err);
    updateDbStatusLabel('⏳ Pendiente de sincronizar');
    updateSyncBadge();
    return false;
  } finally {
    isSyncingNow = false;
  }
}

function saveState(nextState = state, skipCloud = false, opLabel = 'Cambio local') {
  if (!skipCloud) {
    nextState.updatedAt = new Date().toISOString();
  }
  localSaveState(nextState);
  idbSaveState(nextState);
  if (skipCloud) return;

  if (!cloudCfg.enabled || !getStoredSession()) {
    updateDbStatusLabel('💾 IndexedDB Local');
    return;
  }

  // Always enqueue locally first so zero changes are ever lost if signal drops mid-request
  enqueueSyncOp(opLabel, nextState).then((count) => {
    pendingSyncCount = count;
    updateSyncBadge();
    if (!navigator.onLine) {
      updateDbStatusLabel(`📡 Offline (${pendingSyncCount} pend.)`);
      return;
    }
    clearTimeout(cloudSyncTimer);
    updateDbStatusLabel('☁️ Guardando...');
    cloudSyncTimer = setTimeout(() => {
      flushSyncQueue(false);
    }, 250);
  });
}

async function syncWithCloud(isBackground = false) {
  if (!cloudCfg.enabled || !navigator.onLine) return;
  const token = await getValidAccessToken();
  if (!token) return;
  try {
    // If there are queued offline changes, flush them first!
    pendingSyncCount = await getPendingSyncCount();
    updateSyncBadge();
    if (pendingSyncCount > 0) {
      await flushSyncQueue(!isBackground);
      return;
    }

    const row = await pullFromCloud(cloudCfg, token);
    const localTs = Date.parse(state.updatedAt || 0) || 0;
    const cloudTs = row?.updated_at ? Date.parse(row.updated_at) || 0 : 0;

    if (row?.payload && cloudTs > localTs + 500) {
      const activeEl = document.activeElement;
      const isEditingInput =
        isBackground &&
        activeEl &&
        ['INPUT', 'SELECT', 'TEXTAREA'].includes(activeEl.tagName);
      if (isEditingInput) return;

      // Always MERGE instead of blind overwrite so offline/local items are NEVER lost
      state = mergeFamilyStates(state, row.payload);
      cloudCfg.lastSync = row.updated_at;
      saveCloudConfig(cloudCfg);
      saveState(state, true);
      syncFilterSelects();
      applyTheme();
      updateDbStatusLabel('☁️ Nube Sincronizada');
      render();
      projectExistingRecurringMovements(true);
    } else if (localTs > cloudTs + 500 && row) {
      await flushSyncQueue(false);
    } else {
      updateDbStatusLabel('☁️ Nube Sincronizada');
    }
  } catch (err) {
    console.warn('Cloud sync notice:', err);
  }
}

function getCategoryBlock(type, categoryName) {
  if (type === 'Ingreso') return 'Ingreso';
  const found = state.expenseCategories.find((c) => c.name === categoryName);
  return found ? found.block : 'Deseos';
}

// ============================================================================
// MOTOR DE CÁLCULOS DINÁMICOS (mirrors Motor_Datos + Dashboard formulas)
// ============================================================================
function computeAnalytics() {
  const isAllYear = filters.month === 'Todo el año';

  const matchesGlobal = (m) => {
    const mMonth = getMonthFromDate(m.date);
    if (!isAllYear && mMonth !== filters.month) return false;
    if (filters.method !== 'Todos' && m.method !== filters.method) return false;
    if (filters.status !== 'Todos' && m.status !== filters.status) return false;
    return true;
  };

  const filtered = state.movements.filter(matchesGlobal);

  let totalIncome = 0;
  let incomeCount = 0;
  let totalExpense = 0;
  let needsTotal = 0;
  let wantsTotal = 0;

  filtered.forEach((m) => {
    const amt = Number(m.amount) || 0;
    if (m.type === 'Ingreso') {
      totalIncome += amt;
      incomeCount++;
    } else {
      totalExpense += amt;
      const block = getCategoryBlock('Gasto', m.category);
      if (block === 'Necesidades') needsTotal += amt;
      else wantsTotal += amt;
    }
  });

  const netBalance = totalIncome - totalExpense;
  const savingsRate = totalIncome > 0 ? netBalance / totalIncome : 0;

  // Monthly series (filtered by method & status, across all 12 months)
  let runningSavings = 0;
  const monthlySeries = MONTHS.map((mo) => {
    let income = 0;
    let expense = 0;
    state.movements.forEach((m) => {
      if (getMonthFromDate(m.date) !== mo.name) return;
      if (filters.method !== 'Todos' && m.method !== filters.method) return;
      if (filters.status !== 'Todos' && m.status !== filters.status) return;
      const amt = Number(m.amount) || 0;
      if (m.type === 'Ingreso') income += amt;
      else expense += amt;
    });
    const balance = income - expense;
    runningSavings += balance;
    return {
      month: mo.name,
      short: mo.short,
      income,
      expense,
      balance,
      cumulativeSavings: runningSavings
    };
  });

  // Category budget & actuals (adapts to selected month & category frequency!)
  const categoryStats = state.expenseCategories.map((cat, idx) => {
    const freq = cat.frequency || 'Mensual';
    const rawAmt = cat.budgetAmount !== undefined ? Number(cat.budgetAmount) : Number(cat.monthlyBudget) || 0;
    const monthlyEq = getMonthlyEquivalent(rawAmt, freq);
    const annualEq = getAnnualEquivalent(rawAmt, freq);
    const actual = filtered
      .filter((m) => m.type === 'Gasto' && m.category === cat.name)
      .reduce((s, m) => s + (Number(m.amount) || 0), 0);

    // For non-monthly bills (Anual/Trimestral/etc.):
    // - In "Todo el año", budget = full annual amount (e.g. 165 CHF)
    // - In a specific month where the bill was actually paid, compare against the bill amount (165 CHF), not 13.75 CHF!
    // - In a month with 0 spend, show the monthly sinking-fund equivalent (13.75 CHF)
    let budget;
    if (isAllYear) {
      budget = annualEq;
    } else if (freq !== 'Mensual' && actual > 0) {
      budget = rawAmt;
    } else {
      budget = monthlyEq;
    }

    const usage = budget > 0 ? actual / budget : 0;
    let status = 'ok';
    let statusLabel = '● OK';
    if (usage > 1) {
      status = 'danger';
      statusLabel = '✖ Excedido';
    } else if (usage >= 0.85) {
      status = 'warn';
      statusLabel = '▲ Alerta';
    }
    return {
      name: cat.name,
      block: cat.block,
      frequency: freq,
      budgetAmount: rawAmt,
      color: cat.color || CATEGORY_COLORS[idx % CATEGORY_COLORS.length],
      monthlyBudget: monthlyEq,
      budget,
      actual,
      available: budget - actual,
      usage,
      status,
      statusLabel
    };
  });

  const totalBudget = categoryStats.reduce((s, c) => s + c.budget, 0);
  const totalBudgetUsage = totalBudget > 0 ? totalExpense / totalBudget : 0;
  const okCount = categoryStats.filter((c) => c.status === 'ok').length;
  const exceededCount = categoryStats.filter((c) => c.status === 'danger').length;

  // Pending payments (filtered by month only, like Dashboard B32)
  const pendingMovs = state.movements.filter((m) => {
    if (m.type !== 'Gasto' || m.status !== 'Pendiente') return false;
    if (!isAllYear && getMonthFromDate(m.date) !== filters.month) return false;
    return true;
  });
  const pendingTotal = pendingMovs.reduce((s, m) => s + (Number(m.amount) || 0), 0);
  const pendingCount = pendingMovs.length;

  // Top expense category
  const topCat = [...categoryStats].sort((a, b) => b.actual - a.actual)[0] || null;
  const topCatShare = topCat && totalExpense > 0 ? topCat.actual / totalExpense : 0;

  // Avg monthly savings across months with income
  const activeMonths = monthlySeries.filter((m) => m.income > 0).length || 1;
  const totalYearBalance = monthlySeries.reduce((s, m) => s + m.balance, 0);
  const avgMonthlySavings = totalYearBalance / activeMonths;

  // 50/30/20 percentages
  const needsPct = totalIncome > 0 ? needsTotal / totalIncome : 0;
  const wantsPct = totalIncome > 0 ? wantsTotal / totalIncome : 0;
  const savingsPct = totalIncome > 0 ? Math.max(0, netBalance) / totalIncome : 0;

  // Income breakdown by category
  const incomeStats = state.incomeCategories.map((name) => {
    const matching = filtered.filter((m) => m.type === 'Ingreso' && m.category === name);
    const total = matching.reduce((s, m) => s + (Number(m.amount) || 0), 0);
    return {
      name,
      total,
      count: matching.length,
      share: totalIncome > 0 ? total / totalIncome : 0
    };
  });

  // Health status
  const targetRate = (Number(state.settings.savingsRateTarget) || 25) / 100;
  let health = { cls: 'alerta', text: '✖ SALUD FINANCIERA: ALERTA' };
  if (totalIncome === 0 && totalExpense === 0) {
    health = { cls: 'neutral', text: '○ LISTO PARA EMPEZAR (EN 0)' };
  } else if (savingsRate >= targetRate) {
    health = { cls: 'optima', text: '● SALUD FINANCIERA: ÓPTIMA' };
  } else if (savingsRate >= 0.1) {
    health = { cls: 'regular', text: '▲ SALUD FINANCIERA: REGULAR' };
  }

  return {
    filtered,
    totalIncome,
    incomeCount,
    incomeStats,
    totalExpense,
    netBalance,
    savingsRate,
    monthlySeries,
    categoryStats,
    totalBudget,
    totalBudgetUsage,
    okCount,
    exceededCount,
    pendingTotal,
    pendingCount,
    topCat,
    topCatShare,
    avgMonthlySavings,
    needsPct,
    wantsPct,
    savingsPct,
    targetRate,
    health
  };
}

// ============================================================================
// SIDEBAR & TOPBAR RENDER
// ============================================================================
function syncFilterSelects() {
  const monthSel = document.getElementById('filter-month');
  const methodSel = document.getElementById('filter-method');
  const statusSel = document.getElementById('filter-status');

  monthSel.innerHTML =
    `<option value="Todo el año">Todo el año</option>` +
    MONTHS.map((m) => `<option value="${m.name}">${m.name}</option>`).join('');
  monthSel.value = filters.month;

  methodSel.innerHTML =
    `<option value="Todos">Todos</option>` +
    state.paymentMethods.map((pm) => `<option value="${escapeHtml(pm)}">${escapeHtml(pm)}</option>`).join('');
  methodSel.value = state.paymentMethods.includes(filters.method) ? filters.method : 'Todos';
  filters.method = methodSel.value;

  statusSel.value = filters.status;
}

function updateChrome(data) {
  document.getElementById('brand-sub').textContent = `Executive Dashboard ${state.settings.year}`;
  document.getElementById('active-filter-summary').textContent =
    `Filtro activo: ${filters.month}  |  Método: ${filters.method}  |  Estado: ${filters.status}`;

  const healthEl = document.getElementById('health-badge');
  healthEl.className = `health-badge ${data.health.cls}`;
  healthEl.textContent = data.health.text;

  // 50/30/20
  document.getElementById('rule-needs-pct').textContent = fmtPct(data.needsPct);
  document.getElementById('rule-needs-bar').style.width = `${Math.min(100, data.needsPct * 100)}%`;

  document.getElementById('rule-wants-pct').textContent = fmtPct(data.wantsPct);
  document.getElementById('rule-wants-bar').style.width = `${Math.min(100, data.wantsPct * 100)}%`;

  document.getElementById('rule-savings-pct').textContent = fmtPct(data.savingsPct);
  document.getElementById('rule-savings-bar').style.width = `${Math.min(100, data.savingsPct * 100)}%`;

  // Radar Financiero
  document.getElementById('radar-pending-val').textContent = fmtMoney(data.pendingTotal);
  document.getElementById('radar-pending-sub').textContent =
    `${data.pendingCount} ${data.pendingCount === 1 ? 'pago' : 'pagos'} por liquidar`;

  if (data.topCat && data.topCat.actual > 0) {
    document.getElementById('radar-top-cat').textContent = data.topCat.name;
    document.getElementById('radar-top-sub').textContent =
      `${fmtMoney(data.topCat.actual)} (${Math.round(data.topCatShare * 100)}%)`;
  } else {
    document.getElementById('radar-top-cat').textContent = 'Sin gastos';
    document.getElementById('radar-top-sub').textContent = `0 ${cur()} (0%)`;
  }

  document.getElementById('radar-avg-save').textContent = fmtMoney(data.avgMonthlySavings);
  document.getElementById('radar-avg-sub').textContent = `Meta ahorro: ${state.settings.savingsRateTarget}%`;

  const bills = Array.isArray(state.recurringBills) ? state.recurringBills : [];
  const monthlyBillsProvision = bills.reduce((s, b) => s + getMonthlyEquivalent(b.amount, b.frequency), 0);
  const billsValEl = document.getElementById('radar-bills-val');
  const billsSubEl = document.getElementById('radar-bills-sub');
  if (billsValEl && billsSubEl) {
    billsValEl.textContent = `${fmtMoney(monthlyBillsProvision, 2)} / mes`;
    billsSubEl.textContent = `${bills.length} ${bills.length === 1 ? 'factura periódica' : 'facturas periódicas'}`;
  }

  // Active nav highlight
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === activeTab);
  });

  const titles = {
    dashboard: 'Panel de Control Financiero — Visión Ejecutiva',
    movements: 'Registro de Movimientos — Ingresos y Gastos',
    budget: 'Presupuesto Mensual y Metas de Ahorro',
    heatmap: `Mapa de Calor Mensual — Gastos por Categoría (${state.settings.year})`,
    settings: 'Configuración, Listas Maestras y Respaldo'
  };
  document.getElementById('page-title').textContent = titles[activeTab] || 'Finanzas Pro';
}

// ============================================================================
// VIEW 1: DASHBOARD
// ============================================================================
function renderDashboard(root, data) {
  const totalBudgetStatus =
    data.totalBudgetUsage > 1
      ? '<span class="badge badge-danger">✖ Excedido</span>'
      : data.totalBudgetUsage >= 0.85
      ? '<span class="badge badge-warn">▲ Alerta</span>'
      : '<span class="badge badge-ok">● OK</span>';

  const avail = data.totalBudget - data.totalExpense;
  const availText =
    avail >= 0
      ? `Disponible restante: <span class="pos">${fmtMoney(avail)}</span>`
      : `Excedido en: <span class="neg">${fmtMoney(Math.abs(avail))}</span>`;

  const totalGoalTarget = state.goals.reduce((s, g) => s + (Number(g.target) || 0), 0);
  const totalGoalSaved = state.goals.reduce((s, g) => s + (Number(g.saved) || 0), 0);
  const globalGoalPct = totalGoalTarget > 0 ? totalGoalSaved / totalGoalTarget : 0;

  const welcomeBanner =
    state.movements.length === 0
      ? `
      <div class="welcome-banner">
        <div>
          <h3>Todo está en 0 — listo para tus finanzas reales</h3>
          <p>Registra tu primer ingreso o gasto. Todos tus datos se guardan automáticamente de forma persistente en este navegador.</p>
        </div>
        <div class="toolbar">
          <button class="btn btn-emerald" id="welcome-add-income">+ Registrar Ingreso</button>
          <button class="btn btn-primary" id="welcome-add-expense">− Registrar Gasto</button>
        </div>
      </div>
    `
      : '';

  root.innerHTML = `
    ${welcomeBanner}
    <!-- KPI Row -->
    <section class="kpi-grid">
      <div class="kpi-card" style="--kpi-accent:#10B981">
        <span class="kpi-label">Ingresos Totales</span>
        <div class="kpi-value">${fmtMoney(data.totalIncome)}</div>
        <div class="kpi-sub">${data.incomeCount} ingresos en el período</div>
      </div>
      <div class="kpi-card" style="--kpi-accent:#6366F1">
        <span class="kpi-label">Gastos Totales</span>
        <div class="kpi-value">${fmtMoney(data.totalExpense)}</div>
        <div class="kpi-sub">${fmtPct(data.totalBudgetUsage)} del presupuesto ejecutado</div>
      </div>
      <div class="kpi-card" style="--kpi-accent:${data.netBalance >= 0 ? '#0EA5E9' : '#EF4444'}">
        <span class="kpi-label">Balance Neto</span>
        <div class="kpi-value ${data.netBalance >= 0 ? '' : 'neg'}">${fmtMoney(data.netBalance)}</div>
        <div class="kpi-sub">${data.netBalance >= 0 ? '▲ Superávit disponible' : '▼ Déficit — revisar gastos'}</div>
      </div>
      <div class="kpi-card" style="--kpi-accent:#8B5CF6">
        <span class="kpi-label">Tasa de Ahorro</span>
        <div class="kpi-value">${fmtPct(data.savingsRate)}</div>
        <div class="kpi-sub">
          <div class="progress-track light" style="flex:1">
            <div class="progress-fill" style="width:${Math.min(100, Math.max(0, data.savingsRate * 100))}%;background:#10B981"></div>
          </div>
          <span>Meta ${state.settings.savingsRateTarget}%</span>
        </div>
      </div>
    </section>

    <!-- Charts Row -->
    <section class="grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">Flujo de Caja Mensual — Ingresos vs. Gastos (${state.settings.year})</div>
            <div class="card-sub">Pasa el cursor sobre cada mes para ver el balance exacto</div>
          </div>
        </div>
        <div id="chart-cashflow"></div>
      </div>
      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">Ahorro Acumulado — Evolución del Patrimonio (${cur()})</div>
            <div class="card-sub">Crecimiento acumulado mes a mes</div>
          </div>
        </div>
        <div id="chart-savings"></div>
      </div>
    </section>

    <!-- Budget Table + Donut & Goals -->
    <section class="grid-2-asym">
      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">Control de Presupuesto por Categoría</div>
            <div class="card-sub">${filters.month === 'Todo el año' ? 'Mostrando presupuesto anual (×12)' : `Adaptado al mes: ${filters.month}`}</div>
          </div>
          <button class="btn btn-sm" id="dash-edit-budget">Editar presupuestos →</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Categoría</th>
                <th class="num">Presupuesto</th>
                <th class="num">Gasto Real</th>
                <th class="num">% Uso</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              ${data.categoryStats
                .map(
                  (c) => `
                <tr>
                  <td>
                    <span class="donut-dot" style="display:inline-block;background:${c.color};margin-right:7px"></span>${escapeHtml(c.name)}
                    ${c.frequency && c.frequency !== 'Mensual' ? `<span class="badge badge-indigo" style="margin-left:5px;font-size:10px">🔄 ${escapeHtml(c.frequency)}</span>` : ''}
                  </td>
                  <td class="num">${fmtMoney(c.budget)}</td>
                  <td class="num"><strong>${fmtMoney(c.actual)}</strong></td>
                  <td class="num">${Math.round(c.usage * 100)}%</td>
                  <td><span class="badge badge-${c.status}">${c.statusLabel}</span></td>
                </tr>
              `
                )
                .join('')}
              <tr class="total-row">
                <td>TOTAL PRESUPUESTO</td>
                <td class="num">${fmtMoney(data.totalBudget)}</td>
                <td class="num">${fmtMoney(data.totalExpense)}</td>
                <td class="num">${Math.round(data.totalBudgetUsage * 100)}%</td>
                <td>${totalBudgetStatus}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="summary-strip">
          <span>${availText}</span>
          <span>${data.okCount}/${data.categoryStats.length} en rango &nbsp;•&nbsp; ${data.exceededCount} excedidas</span>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:18px">
        <div class="card">
          <div class="card-header">
            <div class="card-title">Ingresos por Categoría</div>
            <button class="btn btn-sm btn-emerald" id="dash-add-income">+ Ingreso</button>
          </div>
          <div class="goal-list">
            ${
              data.totalIncome === 0
                ? '<div class="card-sub">Aún no hay ingresos en este período. Pulsa <strong>+ Ingreso</strong> para añadir tu salario o entradas.</div>'
                : data.incomeStats
                    .filter((i) => i.total > 0)
                    .sort((a, b) => b.total - a.total)
                    .map(
                      (i) => `
                  <div class="goal-row">
                    <div class="goal-row-head">
                      <strong>${escapeHtml(i.name)}</strong>
                      <span><strong class="pos">+${fmtMoney(i.total)}</strong> &nbsp;·&nbsp; ${Math.round(i.share * 100)}% (${i.count})</span>
                    </div>
                    <div class="progress-track light">
                      <div class="progress-fill" style="width:${i.share * 100}%;background:#10B981"></div>
                    </div>
                  </div>
                `
                    )
                    .join('')
            }
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title">Distribución de Gastos por Categoría (%)</div>
          </div>
          <div id="chart-donut"></div>
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title">Metas de Ahorro — Progreso en Vivo</div>
            <button class="btn btn-sm" id="dash-manage-goals">Gestionar →</button>
          </div>
          <div class="goal-list">
            ${
              state.goals.length === 0
                ? '<div class="card-sub">No hay metas configuradas aún.</div>'
                : state.goals
                    .map((g) => {
                      const pct = g.target > 0 ? Math.min(1, g.saved / g.target) : 0;
                      return `
                        <div class="goal-row">
                          <div class="goal-row-head">
                            <strong>${escapeHtml(g.name)}</strong>
                            <span><strong>${Math.round(pct * 100)}%</strong> &nbsp;·&nbsp; ${fmtMoney(g.saved)} / ${fmtMoney(g.target)}</span>
                          </div>
                          <div class="progress-track light">
                            <div class="progress-fill" style="width:${pct * 100}%;background:linear-gradient(90deg,#6366F1,#10B981)"></div>
                          </div>
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>
          <div class="summary-strip">
            <span>Acumulado: ${fmtMoney(totalGoalSaved)} / ${fmtMoney(totalGoalTarget)}</span>
            <span>${fmtPct(globalGoalPct)} global</span>
          </div>
        </div>
      </div>
    </section>
  `;

  renderCashflowBarChart(document.getElementById('chart-cashflow'), data.monthlySeries, cur());
  renderSavingsAreaChart(document.getElementById('chart-savings'), data.monthlySeries, cur());
  renderCategoryDonutChart(document.getElementById('chart-donut'), data.categoryStats, cur());

  document.getElementById('dash-edit-budget')?.addEventListener('click', () => switchTab('budget'));
  document.getElementById('dash-manage-goals')?.addEventListener('click', () => switchTab('budget'));
  document.getElementById('dash-add-income')?.addEventListener('click', () => openMovementModal(null, 'Ingreso'));
  document.getElementById('welcome-add-income')?.addEventListener('click', () => openMovementModal(null, 'Ingreso'));
  document.getElementById('welcome-add-expense')?.addEventListener('click', () => openMovementModal(null, 'Gasto'));
}

// ============================================================================
// VIEW 2: MOVIMIENTOS (CRUD)
// ============================================================================
function renderMovements(root, data) {
  const allCats = [
    ...state.incomeCategories,
    ...state.expenseCategories.map((c) => c.name)
  ];

  const list = data.filtered
    .filter((m) => {
      if (movFilters.type !== 'Todos' && m.type !== movFilters.type) return false;
      if (movFilters.category !== 'Todas' && m.category !== movFilters.category) return false;
      if (movFilters.search) {
        const q = movFilters.search.toLowerCase();
        const hay = `${m.description} ${m.category} ${m.method} ${m.date} ${m.createdBy || ''} ${m.createdByEmail || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const subInc = list.filter((m) => m.type === 'Ingreso').reduce((s, m) => s + Number(m.amount), 0);
  const subExp = list.filter((m) => m.type === 'Gasto').reduce((s, m) => s + Number(m.amount), 0);

  root.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">Movimientos Registrados</div>
          <div class="card-sub">Haz clic en el estado (Pagado / Pendiente) para cambiarlo al instante</div>
        </div>
        <div class="toolbar">
          <button class="btn btn-sm" id="btn-project-existing" title="Genera los meses posteriores del año para tus movimientos mensuales/trimestrales ya creados">🔄 Proyectar recurrentes</button>
          <button class="btn btn-sm" id="btn-export-csv">⬇ Exportar CSV</button>
          <button class="btn btn-emerald btn-sm" id="btn-add-inc-inline">+ Ingreso</button>
          <button class="btn btn-primary btn-sm" id="btn-add-exp-inline">− Gasto</button>
        </div>
      </div>

      <div class="toolbar">
        <input type="search" id="mov-search" class="input" placeholder="Buscar descripción, categoría..." value="${escapeHtml(movFilters.search)}" style="flex:1;min-width:190px" />
        <select id="mov-filter-type" class="select">
          <option value="Todos" ${movFilters.type === 'Todos' ? 'selected' : ''}>Todos los tipos</option>
          <option value="Ingreso" ${movFilters.type === 'Ingreso' ? 'selected' : ''}>Solo Ingresos</option>
          <option value="Gasto" ${movFilters.type === 'Gasto' ? 'selected' : ''}>Solo Gastos</option>
        </select>
        <select id="mov-filter-cat" class="select">
          <option value="Todas">Todas las categorías</option>
          ${allCats
            .map((c) => `<option value="${escapeHtml(c)}" ${movFilters.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`)
            .join('')}
        </select>
        ${
          movFilters.search || movFilters.type !== 'Todos' || movFilters.category !== 'Todas'
            ? `<button class="btn btn-sm" id="btn-clear-mov-filters">Limpiar búsqueda</button>`
            : ''
        }
      </div>

      <div class="summary-strip">
        <span>Registros visibles: ${list.length}</span>
        <span>Ingresos: <span class="pos">${fmtMoney(subInc, 2)}</span> &nbsp;|&nbsp; Gastos: <span class="neg">${fmtMoney(subExp, 2)}</span> &nbsp;|&nbsp; Neto: <strong>${fmtMoney(subInc - subExp, 2)}</strong></span>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Mes</th>
              <th>Tipo</th>
              <th>Categoría</th>
              <th>50/30/20</th>
              <th class="num">Monto</th>
              <th>Método</th>
              <th>Descripción</th>
              <th>Registrado por</th>
              <th>Estado</th>
              <th class="num">Acciones</th>
            </tr>
          </thead>
          <tbody>
            ${
              list.length === 0
                ? `<tr><td colspan="11" style="text-align:center;padding:30px;color:var(--text-muted)">No hay movimientos que coincidan con los filtros actuales.</td></tr>`
                : list
                    .map((m) => {
                      const monthName = getMonthFromDate(m.date) || '—';
                      const block = getCategoryBlock(m.type, m.category);
                      const isInc = m.type === 'Ingreso';
                      const byLabel = m.createdBy || '—';
                      const atLabel = formatTimestamp(m.createdAt);
                      const auditTip = m.updatedBy
                        ? `Creado por ${m.createdByEmail || byLabel} (${atLabel}) · Editado por ${m.updatedBy} (${formatTimestamp(m.updatedAt)})`
                        : `Registrado por ${m.createdByEmail || byLabel} (${atLabel})`;
                      return `
                        <tr>
                          <td style="white-space:nowrap">${escapeHtml(m.date)}</td>
                          <td>${monthName}</td>
                          <td><span class="badge ${isInc ? 'badge-ok' : 'badge-indigo'}">${m.type}</span></td>
                          <td><strong>${escapeHtml(m.category)}</strong></td>
                          <td><span class="badge badge-neutral">${block}</span></td>
                          <td class="num"><strong class="${isInc ? 'pos' : ''}">${isInc ? '+' : '-'}${fmtMoney(m.amount, 2)}</strong></td>
                          <td>${escapeHtml(m.method)}</td>
                          <td>
                            ${escapeHtml(m.description)}
                            ${m.frequency && m.frequency !== 'Puntual' ? `<span class="badge badge-indigo" style="margin-left:6px">🔄 ${escapeHtml(m.frequency)}</span>` : ''}
                          </td>
                          <td style="white-space:nowrap" title="${escapeHtml(auditTip)}">
                            <div style="font-size:12px;font-weight:700">${m.createdBy ? `👤 ${escapeHtml(byLabel)}` : '<span style="color:var(--text-muted)">—</span>'}</div>
                            ${m.createdAt ? `<div style="font-size:10.5px;color:var(--text-muted)">${atLabel}</div>` : ''}
                          </td>
                          <td>
                            <button class="badge status-toggle ${m.status === 'Pagado' ? 'badge-ok' : 'badge-warn'}" data-toggle-status="${m.id}" title="Clic para alternar estado">
                              ${m.status === 'Pagado' ? (isInc ? '● Cobrado' : '● Pagado') : '▲ Pendiente'}
                            </button>
                          </td>
                          <td class="num" style="white-space:nowrap">
                            <button class="btn btn-sm" data-edit-mov="${m.id}" title="Editar">✏️</button>
                            <button class="btn btn-sm btn-danger" data-del-mov="${m.id}" title="Eliminar">🗑</button>
                          </td>
                        </tr>
                      `;
                    })
                    .join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('btn-project-existing').addEventListener('click', projectExistingRecurringMovements);
  document.getElementById('btn-add-inc-inline').addEventListener('click', () => openMovementModal(null, 'Ingreso'));
  document.getElementById('btn-add-exp-inline').addEventListener('click', () => openMovementModal(null, 'Gasto'));
  document.getElementById('btn-export-csv').addEventListener('click', exportCSV);

  document.getElementById('mov-search').addEventListener('input', (e) => {
    movFilters.search = e.target.value;
    saveUiState();
    render();
  });
  document.getElementById('mov-filter-type').addEventListener('change', (e) => {
    movFilters.type = e.target.value;
    saveUiState();
    render();
  });
  document.getElementById('mov-filter-cat').addEventListener('change', (e) => {
    movFilters.category = e.target.value;
    saveUiState();
    render();
  });
  document.getElementById('btn-clear-mov-filters')?.addEventListener('click', () => {
    movFilters = { search: '', type: 'Todos', category: 'Todas' };
    saveUiState();
    render();
  });

  root.querySelectorAll('[data-toggle-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = state.movements.find((x) => x.id === btn.dataset.toggleStatus);
      if (!m) return;
      m.status = m.status === 'Pagado' ? 'Pendiente' : 'Pagado';
      saveState(state);
      showToast(`Movimiento marcado como ${m.status}`);
      render();
    });
  });

  root.querySelectorAll('[data-edit-mov]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = state.movements.find((x) => x.id === btn.dataset.editMov);
      if (m) openMovementModal(m);
    });
  });

  root.querySelectorAll('[data-del-mov]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = state.movements.find((x) => x.id === btn.dataset.delMov);
      if (!m) return;
      const related = getSeriesMovements(m);
      if (related.length > 1) {
        openDeleteRecurringModal(m, related);
        return;
      }
      if (!confirm('¿Eliminar este movimiento permanentemente?')) return;
      recordDeletedIds([m.id]);
      state.movements = state.movements.filter((x) => x.id !== m.id);
      saveState(state);
      showToast('Movimiento eliminado');
      render();
    });
  });
}

// ============================================================================
// VIEW 3: PRESUPUESTO Y METAS
// ============================================================================
function renderBudgetAndGoals(root) {
  // Always compute full-year actuals per category like Presupuesto_y_Metas sheet
  const rows = state.expenseCategories.map((cat, idx) => {
    const freq = cat.frequency || 'Mensual';
    const rawAmt = cat.budgetAmount !== undefined ? Number(cat.budgetAmount) : Number(cat.monthlyBudget) || 0;
    const monthly = Number(getMonthlyEquivalent(rawAmt, freq).toFixed(2));
    const annual = Number(getAnnualEquivalent(rawAmt, freq).toFixed(2));
    const real = state.movements
      .filter((m) => m.type === 'Gasto' && m.category === cat.name)
      .reduce((s, m) => s + (Number(m.amount) || 0), 0);
    const avail = annual - real;
    const pct = annual > 0 ? real / annual : 0;
    let badge = '<span class="badge badge-ok">● OK</span>';
    if (pct > 1) badge = '<span class="badge badge-danger">✖ Excedido</span>';
    else if (pct >= 0.85) badge = '<span class="badge badge-warn">▲ Atención</span>';
    return { idx, cat, freq, rawAmt, monthly, annual, real, avail, pct, badge };
  });

  const totM = rows.reduce((s, r) => s + r.monthly, 0);
  const totA = rows.reduce((s, r) => s + r.annual, 0);
  const totR = rows.reduce((s, r) => s + r.real, 0);
  const totAv = totA - totR;
  const totPct = totA > 0 ? totR / totA : 0;

  const bills = Array.isArray(state.recurringBills) ? state.recurringBills : [];
  const totBillsMonthly = bills.reduce((s, b) => s + getMonthlyEquivalent(b.amount, b.frequency), 0);
  const totBillsAnnual = bills.reduce((s, b) => s + getAnnualEquivalent(b.amount, b.frequency), 0);

  const totGoalTarget = state.goals.reduce((s, g) => s + (Number(g.target) || 0), 0);
  const totGoalSaved = state.goals.reduce((s, g) => s + (Number(g.saved) || 0), 0);

  root.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">1. Presupuesto de Gastos por Categoría</div>
          <div class="card-sub">Edita el presupuesto mensual de cualquier categoría y todo el Dashboard se recalcula al instante</div>
        </div>
        <div class="toolbar">
          <label for="input-savings-target" style="font-size:13px;font-weight:700">Meta Tasa de Ahorro (%):</label>
          <input type="number" id="input-savings-target" class="input-inline" style="width:76px" min="1" max="90" value="${state.settings.savingsRateTarget}" />
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Categoría</th>
              <th>Bloque 50/30/20</th>
              <th>Frecuencia</th>
              <th class="num">Importe</th>
              <th class="num">Prorrateo Mes</th>
              <th class="num">Presupuesto Anual</th>
              <th class="num">Gasto Real Anual</th>
              <th class="num">Disponible Anual</th>
              <th class="num">% Consumido</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr>
                <td>
                  <span class="donut-dot" style="display:inline-block;background:${r.cat.color};margin-right:7px"></span>
                  <strong>${escapeHtml(r.cat.name)}</strong>
                </td>
                <td><span class="badge badge-neutral">${r.cat.block}</span></td>
                <td><span class="badge ${r.freq === 'Mensual' ? 'badge-neutral' : 'badge-indigo'}">${r.freq === 'Mensual' ? 'Mensual' : `🔄 ${escapeHtml(r.freq)}`}</span></td>
                <td class="num">
                  <input type="number" class="input-inline" data-budget-idx="${r.idx}" value="${r.rawAmt}" min="0" step="1" style="width:94px" title="Importe según frecuencia (${r.freq})" />
                </td>
                <td class="num">${fmtMoney(r.monthly, 2)}</td>
                <td class="num">${fmtMoney(r.annual, 2)}</td>
                <td class="num">${fmtMoney(r.real, 2)}</td>
                <td class="num ${r.avail < 0 ? 'neg' : 'pos'}">${fmtMoney(r.avail, 2)}</td>
                <td class="num">${fmtPct(r.pct)}</td>
                <td>${r.badge}</td>
              </tr>
            `
              )
              .join('')}
            <tr class="total-row">
              <td colspan="4">TOTAL PRESUPUESTO</td>
              <td class="num">${fmtMoney(totM, 2)}</td>
              <td class="num">${fmtMoney(totA, 2)}</td>
              <td class="num">${fmtMoney(totR, 2)}</td>
              <td class="num">${fmtMoney(totAv, 2)}</td>
              <td class="num">${fmtPct(totPct)}</td>
              <td>${totPct > 1 ? '<span class="badge badge-danger">✖ Excedido</span>' : totPct >= 0.85 ? '<span class="badge badge-warn">▲ Atención</span>' : '<span class="badge badge-ok">● OK</span>'}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">2. 📅 Facturas Fijas y Periódicas (Anuales, Trimestrales, Semestrales...)</div>
          <div class="card-sub">Registra facturas como Radio/TV, seguros o luz: calculamos automáticamente cuánto apartar cada mes (hucha) para pagarlas sin sustos</div>
        </div>
        <button class="btn btn-primary btn-sm" id="btn-new-bill">+ Nueva Factura Periódica</button>
      </div>

      <div class="summary-strip">
        <span>💡 Provisión mensual recomendada (hucha): <strong style="color:var(--indigo)">${fmtMoney(totBillsMonthly, 2)} / mes</strong></span>
        <span>Coste anual total en facturas fijas: <strong>${fmtMoney(totBillsAnnual, 2)} / año</strong></span>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Factura</th>
              <th>Categoría</th>
              <th>Frecuencia</th>
              <th class="num">Importe Factura</th>
              <th class="num">Equiv. Mensual</th>
              <th class="num">Total Anual</th>
              <th>Próx. Vencimiento</th>
              <th class="num">Acciones</th>
            </tr>
          </thead>
          <tbody>
            ${
              bills.length === 0
                ? `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--text-muted)">Aún no tienes facturas periódicas. Pulsa <strong>+ Nueva Factura Periódica</strong> para añadir Radio/TV, seguros anuales, luz trimestral, etc.</td></tr>`
                : [...bills]
                    .sort((a, b) => (a.nextDueDate || '').localeCompare(b.nextDueDate || ''))
                    .map((b) => {
                      const mEq = getMonthlyEquivalent(b.amount, b.frequency);
                      const aEq = getAnnualEquivalent(b.amount, b.frequency);
                      return `
                        <tr>
                          <td>
                            <strong>${escapeHtml(b.name)}</strong>
                            ${b.createdBy ? `<div style="font-size:10.5px;color:var(--text-muted)">👤 ${escapeHtml(b.createdBy)} · ${formatTimestamp(b.createdAt)}</div>` : ''}
                          </td>
                          <td>${escapeHtml(b.category)}</td>
                          <td><span class="badge badge-indigo">🔄 ${escapeHtml(b.frequency)}</span></td>
                          <td class="num">${fmtMoney(b.amount, 2)}</td>
                          <td class="num"><strong style="color:var(--indigo)">${fmtMoney(mEq, 2)} / mes</strong></td>
                          <td class="num">${fmtMoney(aEq, 2)}</td>
                          <td style="white-space:nowrap">${escapeHtml(b.nextDueDate || '—')}</td>
                          <td class="num" style="white-space:nowrap">
                            <button class="btn btn-sm btn-emerald" data-pay-bill="${b.id}" title="Registrar este pago ahora en Movimientos y avanzar al siguiente vencimiento">✓ Registrar pago</button>
                            <button class="btn btn-sm" data-edit-bill="${b.id}" title="Editar">✏️</button>
                            <button class="btn btn-sm btn-danger" data-del-bill="${b.id}" title="Eliminar">🗑</button>
                          </td>
                        </tr>
                      `;
                    })
                    .join('')
            }
            ${
              bills.length > 0
                ? `
              <tr class="total-row">
                <td colspan="4">TOTAL FACTURAS PERIÓDICAS (${bills.length})</td>
                <td class="num">${fmtMoney(totBillsMonthly, 2)} / mes</td>
                <td class="num">${fmtMoney(totBillsAnnual, 2)}</td>
                <td colspan="2"></td>
              </tr>
            `
                : ''
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">3. Metas de Ahorro</div>
          <div class="card-sub">Registra aportes rápidos o edita tus objetivos financieros</div>
        </div>
        <button class="btn btn-primary btn-sm" id="btn-new-goal">+ Nueva Meta</button>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Meta de Ahorro</th>
              <th class="num">Objetivo Total</th>
              <th class="num">Ahorrado Actual</th>
              <th class="num">Faltante</th>
              <th style="min-width:150px">Progreso</th>
              <th>Fecha Obj.</th>
              <th>Prioridad</th>
              <th class="num">Acciones</th>
            </tr>
          </thead>
          <tbody>
            ${state.goals
              .map((g) => {
                const missing = Math.max(0, g.target - g.saved);
                const pct = g.target > 0 ? Math.min(1, g.saved / g.target) : 0;
                const pCls = g.priority === 'Alta' ? 'badge-danger' : g.priority === 'Media' ? 'badge-warn' : 'badge-neutral';
                return `
                  <tr>
                    <td>
                      <strong>${escapeHtml(g.name)}</strong>
                      ${g.createdBy ? `<div style="font-size:10.5px;color:var(--text-muted)">👤 ${escapeHtml(g.createdBy)} · ${formatTimestamp(g.createdAt)}</div>` : ''}
                    </td>
                    <td class="num">${fmtMoney(g.target, 2)}</td>
                    <td class="num"><strong class="pos">${fmtMoney(g.saved, 2)}</strong></td>
                    <td class="num">${fmtMoney(missing, 2)}</td>
                    <td>
                      <div style="display:flex;align-items:center;gap:8px">
                        <div class="progress-track light" style="flex:1">
                          <div class="progress-fill" style="width:${pct * 100}%;background:linear-gradient(90deg,#6366F1,#10B981)"></div>
                        </div>
                        <span style="font-size:12px;font-weight:700">${fmtPct(pct)}</span>
                      </div>
                    </td>
                    <td>${escapeHtml(g.dueDate || '—')}</td>
                    <td><span class="badge ${pCls}">${escapeHtml(g.priority)}</span></td>
                    <td class="num" style="white-space:nowrap">
                      <button class="btn btn-sm btn-emerald" data-contrib-goal="${g.id}" title="Aportar a meta">+ Aportar</button>
                      <button class="btn btn-sm" data-edit-goal="${g.id}" title="Editar">✏️</button>
                      <button class="btn btn-sm btn-danger" data-del-goal="${g.id}" title="Eliminar">🗑</button>
                    </td>
                  </tr>
                `;
              })
              .join('')}
            <tr class="total-row">
              <td>TOTAL METAS</td>
              <td class="num">${fmtMoney(totGoalTarget, 2)}</td>
              <td class="num">${fmtMoney(totGoalSaved, 2)}</td>
              <td class="num">${fmtMoney(Math.max(0, totGoalTarget - totGoalSaved), 2)}</td>
              <td>${fmtPct(totGoalTarget > 0 ? totGoalSaved / totGoalTarget : 0)} global</td>
              <td colspan="3"></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('input-savings-target').addEventListener('change', (e) => {
    const val = Math.max(1, Math.min(90, Number(e.target.value) || 25));
    state.settings.savingsRateTarget = val;
    saveState(state);
    showToast(`Meta de ahorro actualizada a ${val}%`);
    render();
  });

  root.querySelectorAll('[data-budget-idx]').forEach((inp) => {
    inp.addEventListener('change', (e) => {
      const idx = Number(e.target.dataset.budgetIdx);
      const cat = state.expenseCategories[idx];
      const rawAmt = Math.max(0, Number(e.target.value) || 0);
      const freq = cat.frequency || 'Mensual';
      cat.budgetAmount = rawAmt;
      cat.monthlyBudget = Number(getMonthlyEquivalent(rawAmt, freq).toFixed(2));
      saveState(state);
      showToast(`Presupuesto (${freq}) de ${cat.name} actualizado`);
      render();
    });
  });

  document.getElementById('btn-new-bill').addEventListener('click', () => openBillModal());

  root.querySelectorAll('[data-pay-bill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const b = state.recurringBills.find((x) => x.id === btn.dataset.payBill);
      if (!b) return;
      const payDate = new Date().toISOString().slice(0, 10);
      const actor = getCurrentActor();
      const nowIso = new Date().toISOString();
      state.movements.unshift({
        id: `mov-${Date.now()}`,
        type: 'Gasto',
        date: payDate,
        category: b.category,
        amount: Number(b.amount),
        method: b.method || state.paymentMethods[0] || 'Transferencia',
        status: 'Pagado',
        frequency: b.frequency,
        description: `${b.name} (${b.frequency})`,
        createdBy: actor.label,
        createdByEmail: actor.email,
        createdAt: nowIso
      });
      b.nextDueDate = advanceDateByFrequency(b.nextDueDate || payDate, b.frequency);
      saveState(state);
      showToast(`Pago de ${fmtMoney(b.amount, 2)} registrado • Próximo: ${b.nextDueDate}`);
      render();
    });
  });

  root.querySelectorAll('[data-edit-bill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const b = state.recurringBills.find((x) => x.id === btn.dataset.editBill);
      if (b) openBillModal(b);
    });
  });

  root.querySelectorAll('[data-del-bill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!confirm('¿Eliminar esta factura periódica?')) return;
      recordDeletedIds([btn.dataset.delBill]);
      state.recurringBills = state.recurringBills.filter((x) => x.id !== btn.dataset.delBill);
      saveState(state);
      showToast('Factura periódica eliminada');
      render();
    });
  });

  document.getElementById('btn-new-goal').addEventListener('click', () => openGoalModal());

  root.querySelectorAll('[data-contrib-goal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const g = state.goals.find((x) => x.id === btn.dataset.contribGoal);
      if (!g) return;
      const ans = prompt(`¿Cuánto deseas aportar a "${g.name}" (${cur()})?`, '250');
      if (ans === null) return;
      const amt = Number(ans);
      if (isNaN(amt) || amt <= 0) return;
      g.saved = (Number(g.saved) || 0) + amt;
      const actor = getCurrentActor();
      g.updatedBy = actor.label;
      g.updatedAt = new Date().toISOString();
      saveState(state);
      showToast(`+${fmtMoney(amt)} añadidos a ${g.name}`);
      render();
    });
  });

  root.querySelectorAll('[data-edit-goal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const g = state.goals.find((x) => x.id === btn.dataset.editGoal);
      if (g) openGoalModal(g);
    });
  });

  root.querySelectorAll('[data-del-goal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!confirm('¿Eliminar esta meta de ahorro?')) return;
      recordDeletedIds([btn.dataset.delGoal]);
      state.goals = state.goals.filter((x) => x.id !== btn.dataset.delGoal);
      saveState(state);
      showToast('Meta eliminada');
      render();
    });
  });
}

// ============================================================================
// VIEW 4: MAPA DE CALOR MENSUAL
// ============================================================================
function renderHeatmap(root) {
  const matrix = state.expenseCategories.map((cat) => {
    const vals = MONTHS.map((mo) =>
      state.movements
        .filter((m) => m.type === 'Gasto' && m.category === cat.name && getMonthFromDate(m.date) === mo.name)
        .reduce((s, m) => s + (Number(m.amount) || 0), 0)
    );
    const total = vals.reduce((a, b) => a + b, 0);
    const rowMax = Math.max(...vals, 1);
    const rowMin = Math.min(...vals);
    return { cat, vals, total, avg: total / 12, rowMax, rowMin };
  });

  const colTotals = MONTHS.map((_, i) => matrix.reduce((s, r) => s + r.vals[i], 0));
  const grandTotal = colTotals.reduce((a, b) => a + b, 0);

  const heatBg = (val, rowMin, rowMax) => {
    if (val <= 0) return 'transparent';
    const ratio = rowMax === rowMin ? 0.5 : (val - rowMin) / (rowMax - rowMin);
    const alpha = (0.1 + ratio * 0.45).toFixed(2);
    return `rgba(99, 102, 241, ${alpha})`;
  };

  root.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">Mapa de Calor Mensual — Gastos por Categoría (${state.settings.year})</div>
          <div class="card-sub">Los tonos más intensos indican mayor gasto dentro de cada categoría. Haz clic en cualquier celda para ver sus movimientos.</div>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Categoría</th>
              ${MONTHS.map((m) => `<th class="num">${m.short}</th>`).join('')}
              <th class="num">Total Anual</th>
              <th class="num">Prom./Mes</th>
            </tr>
          </thead>
          <tbody>
            ${matrix
              .map(
                (r) => `
              <tr>
                <td style="white-space:nowrap"><strong>${escapeHtml(r.cat.name)}</strong></td>
                ${r.vals
                  .map(
                    (v, i) => `
                  <td class="heat-cell" data-heat-cat="${escapeHtml(r.cat.name)}" data-heat-month="${MONTHS[i].name}" style="background:${heatBg(v, r.rowMin, r.rowMax)}" title="${r.cat.name} — ${MONTHS[i].name}: ${fmtMoney(v)}">
                    ${fmtNum(v)}
                  </td>
                `
                  )
                  .join('')}
                <td class="num"><strong>${fmtMoney(r.total)}</strong></td>
                <td class="num">${fmtMoney(r.avg)}</td>
              </tr>
            `
              )
              .join('')}
            <tr class="total-row">
              <td>TOTAL GASTOS MES</td>
              ${colTotals.map((t) => `<td class="num">${fmtNum(t)}</td>`).join('')}
              <td class="num">${fmtMoney(grandTotal)}</td>
              <td class="num">${fmtMoney(grandTotal / 12)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  root.querySelectorAll('.heat-cell').forEach((cell) => {
    cell.addEventListener('click', () => {
      filters.month = cell.dataset.heatMonth;
      movFilters.category = cell.dataset.heatCat;
      movFilters.type = 'Gasto';
      syncFilterSelects();
      switchTab('movements');
    });
  });
}

// ============================================================================
// VIEW 5: CONFIGURACIÓN Y DATOS
// ============================================================================
function renderSettings(root) {
  const lastSyncStr = cloudCfg.lastSync
    ? new Date(cloudCfg.lastSync).toLocaleString('es-ES')
    : 'Nunca';
  const session = getStoredSession();
  const envConfigured = isEnvConfigured();

  root.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">Seguridad Familiar, Nube y Modo Offline-First</div>
          <div class="card-sub">
            Credenciales leídas únicamente desde <strong>variables de entorno</strong> (nunca hardcodeadas).
            &nbsp;|&nbsp;
            <strong>Cola Offline:</strong> ${pendingSyncCount} operación(es) pendiente(s) en IndexedDB.
          </div>
        </div>
        <span class="badge ${session && envConfigured ? 'badge-ok' : 'badge-warn'}">
          ${session && envConfigured ? '🔒 Sesión Familiar Activa' : '💾 Solo Local'}
        </span>
      </div>

      <div class="summary-strip">
        <span>👤 Cuenta: <strong>${escapeHtml(session?.user?.email || 'Sin sesión')}</strong> &nbsp;·&nbsp; Espacio familiar: <strong>${escapeHtml(cloudCfg.workspaceId)}</strong></span>
        <span>Última sync: ${lastSyncStr}</span>
      </div>

      <div class="toolbar">
        <button type="button" class="btn btn-emerald btn-sm" id="btn-cloud-sync-now">☁️ Sincronizar ahora</button>
        <button type="button" class="btn btn-sm" id="btn-cloud-pull">⬇ Actualizar desde la nube</button>
        ${
          session
            ? getBiometricConfig()
              ? '<button type="button" class="btn btn-sm" id="btn-toggle-bio">🔓 Desactivar Face ID / Touch ID</button>'
              : '<button type="button" class="btn btn-primary btn-sm" id="btn-toggle-bio">🔐 Activar Face ID / Touch ID</button>'
            : ''
        }
        ${session ? '<button type="button" class="btn btn-sm btn-danger" id="btn-settings-logout">🚪 Cerrar sesión</button>' : ''}
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div class="card-title">Preferencias Generales</div>
        </div>
        <div class="form-grid">
          <div class="form-field">
            <label for="cfg-currency">Moneda Principal</label>
            <select id="cfg-currency" class="select">
              ${CURRENCIES.map(
                (c) => `<option value="${c.code}" ${state.settings.currency === c.code ? 'selected' : ''}>${c.label}</option>`
              ).join('')}
            </select>
          </div>
          <div class="form-field">
            <label for="cfg-year">Año Fiscal / Etiqueta</label>
            <input type="number" id="cfg-year" class="input" value="${state.settings.year}" min="2020" max="2040" />
          </div>
        </div>

        <div style="border-top:1px solid var(--border);padding-top:14px;display:flex;flex-direction:column;gap:10px">
          <div class="card-title">Respaldo y Control de Datos</div>
          <div class="toolbar">
            <button class="btn btn-sm" id="cfg-export-json">⬇ Respaldo JSON</button>
            <label class="btn btn-sm" style="cursor:pointer">
              ⬆ Importar JSON
              <input type="file" id="cfg-import-json" accept="application/json" style="display:none" />
            </label>
            <button class="btn btn-sm" id="cfg-export-csv">📄 Exportar CSV</button>
          </div>
          <div class="toolbar">
            <button class="btn btn-sm" id="cfg-load-seed">↺ Cargar Ejemplo 2026</button>
            <button class="btn btn-sm btn-danger" id="cfg-clear-movs">🧹 Empezar en Cero</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title">Métodos de Pago y Categorías de Ingresos</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:12px">
          <div>
            <div class="card-sub" style="margin-bottom:6px"><strong>Métodos de Pago</strong></div>
            <div class="toolbar" style="margin-bottom:8px">
              ${state.paymentMethods
                .map(
                  (pm, i) => `
                <span class="badge badge-neutral" style="gap:6px">
                  ${escapeHtml(pm)}
                  <button type="button" style="border:none;background:none;color:var(--indigo);cursor:pointer;font-size:11px" data-edit-method="${i}" title="Renombrar">✏️</button>
                  <button type="button" style="border:none;background:none;color:var(--red);cursor:pointer;font-weight:800" data-del-method="${i}" title="Eliminar">×</button>
                </span>
              `
                )
                .join('')}
            </div>
            <div class="toolbar">
              <input type="text" id="new-method-input" class="input" placeholder="Nuevo método (ej. PayPal)" style="flex:1" />
              <button type="button" class="btn btn-sm btn-primary" id="btn-add-method">Añadir</button>
            </div>
          </div>

          <div style="border-top:1px solid var(--border);padding-top:12px">
            <div class="card-sub" style="margin-bottom:6px"><strong>Categorías de Ingresos</strong></div>
            <div class="toolbar" style="margin-bottom:8px">
              ${state.incomeCategories
                .map(
                  (ic, i) => `
                <span class="badge badge-ok" style="gap:6px">
                  ${escapeHtml(ic)}
                  <button type="button" style="border:none;background:none;color:var(--indigo);cursor:pointer;font-size:11px" data-edit-inc-cat="${i}" title="Renombrar">✏️</button>
                  <button type="button" style="border:none;background:none;color:var(--red);cursor:pointer;font-weight:800" data-del-inc-cat="${i}" title="Eliminar">×</button>
                </span>
              `
                )
                .join('')}
            </div>
            <div class="toolbar">
              <input type="text" id="new-inc-cat-input" class="input" placeholder="Nueva categoría de ingreso" style="flex:1" />
              <button type="button" class="btn btn-sm btn-emerald" id="btn-add-inc-cat">+ Añadir</button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">Categorías de Gastos y Clasificación 50 / 30 / 20</div>
          <div class="card-sub">Personaliza tus categorías y decide si pertenecen a Necesidades (50%) o Deseos (30%)</div>
        </div>
      </div>
      <div class="toolbar">
        <input type="text" id="new-exp-cat-name" class="input" placeholder="Nombre nueva categoría (ej. Radio y TV, Luz...)" style="flex:1;min-width:180px" />
        <select id="new-exp-cat-block" class="select">
          <option value="Necesidades">Necesidades (50%)</option>
          <option value="Deseos">Deseos (30%)</option>
        </select>
        <select id="new-exp-cat-freq" class="select">
          <option value="Mensual">Mensual</option>
          <option value="Bimestral">Bimestral</option>
          <option value="Trimestral">Trimestral</option>
          <option value="Semestral">Semestral</option>
          <option value="Anual">Anual</option>
        </select>
        <input type="number" id="new-exp-cat-budget" class="input" placeholder="Importe" style="width:120px" min="0" step="1" />
        <button type="button" class="btn btn-primary btn-sm" id="btn-add-exp-cat">+ Añadir Categoría</button>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Color y Nombre (editable)</th>
              <th>Bloque 50/30/20</th>
              <th>Frecuencia</th>
              <th class="num">Importe Factura</th>
              <th class="num">Equiv. Mensual</th>
              <th class="num">Total Anual</th>
              <th class="num">Acción</th>
            </tr>
          </thead>
          <tbody>
            ${state.expenseCategories
              .map((c, i) => {
                const freq = c.frequency || 'Mensual';
                const rawAmt = c.budgetAmount !== undefined ? Number(c.budgetAmount) : Number(c.monthlyBudget) || 0;
                const mEq = getMonthlyEquivalent(rawAmt, freq);
                const aEq = getAnnualEquivalent(rawAmt, freq);
                return `
              <tr>
                <td>
                  <div style="display:flex;align-items:center;gap:8px">
                    <input type="color" value="${escapeHtml(c.color || '#6366F1')}" data-exp-color-idx="${i}" title="Cambiar color" style="width:26px;height:26px;border:none;background:none;cursor:pointer;padding:0" />
                    <input type="text" class="input" value="${escapeHtml(c.name)}" data-exp-name-idx="${i}" style="padding:5px 9px;font-weight:600;min-width:155px;flex:1" />
                  </div>
                </td>
                <td>
                  <select class="select" data-exp-block-idx="${i}" style="padding:5px 8px;font-size:12px">
                    <option value="Necesidades" ${c.block === 'Necesidades' ? 'selected' : ''}>Necesidades</option>
                    <option value="Deseos" ${c.block === 'Deseos' ? 'selected' : ''}>Deseos</option>
                  </select>
                </td>
                <td>
                  <select class="select" data-exp-freq-idx="${i}" style="padding:5px 8px;font-size:12px">
                    <option value="Mensual" ${freq === 'Mensual' ? 'selected' : ''}>Mensual</option>
                    <option value="Bimestral" ${freq === 'Bimestral' ? 'selected' : ''}>Bimestral</option>
                    <option value="Trimestral" ${freq === 'Trimestral' ? 'selected' : ''}>Trimestral</option>
                    <option value="Semestral" ${freq === 'Semestral' ? 'selected' : ''}>Semestral</option>
                    <option value="Anual" ${freq === 'Anual' ? 'selected' : ''}>Anual</option>
                  </select>
                </td>
                <td class="num">
                  <input type="number" class="input-inline" data-exp-budget-idx="${i}" value="${rawAmt}" min="0" step="1" style="width:96px" />
                </td>
                <td class="num" id="exp-meq-${i}"><strong style="color:var(--indigo)">${fmtMoney(mEq, 2)}</strong></td>
                <td class="num" id="exp-aeq-${i}">${fmtMoney(aEq, 2)}</td>
                <td class="num">
                  <button type="button" class="btn btn-sm btn-danger" data-del-exp-cat="${i}">Eliminar</button>
                </td>
              </tr>
            `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('btn-cloud-sync-now')?.addEventListener('click', async () => {
    if (!navigator.onLine) {
      showToast('Sin conexión: tus cambios siguen seguros en la cola local');
      return;
    }
    const ok = await flushSyncQueue(true);
    if (!ok) showToast('No se pudo sincronizar (verifica tu sesión)');
    render();
  });

  document.getElementById('btn-cloud-pull')?.addEventListener('click', async () => {
    if (!navigator.onLine) {
      showToast('Sin conexión a internet');
      return;
    }
    const token = await getValidAccessToken();
    if (!token) {
      showAuthScreen('login');
      return;
    }
    try {
      const row = await pullFromCloud(cloudCfg, token);
      if (!row || !row.payload) {
        showToast('No hay datos guardados aún en este espacio familiar');
        return;
      }
      state = {
        ...row.payload,
        recurringBills: Array.isArray(row.payload.recurringBills) ? row.payload.recurringBills : [],
        updatedAt: row.updated_at
      };
      cloudCfg.lastSync = row.updated_at;
      saveCloudConfig(cloudCfg);
      saveState(state, true);
      syncFilterSelects();
      applyTheme();
      updateDbStatusLabel('☁️ Nube Sincronizada');
      showToast('Datos familiares actualizados desde Supabase');
      render();
    } catch (err) {
      alert(`Error al descargar de Supabase:\n${err.message}`);
    }
  });

  document.getElementById('btn-toggle-bio')?.addEventListener('click', async () => {
    const session = getStoredSession();
    if (!session) return;
    if (getBiometricConfig()) {
      disableBiometricLock();
      updateUserChrome();
      showToast('Face ID / Touch ID desactivado en este dispositivo');
      render();
      return;
    }
    try {
      await enableBiometricLock(session.user?.email || '');
      updateUserChrome();
      showToast('🔐 Face ID / Touch ID activado para acceso rápido');
      render();
    } catch (err) {
      alert(err.message || 'No se pudo activar Face ID / Touch ID.');
    }
  });

  document.getElementById('btn-settings-logout')?.addEventListener('click', handleLogout);

  document.getElementById('cfg-currency').addEventListener('change', (e) => {
    state.settings.currency = e.target.value;
    saveState(state);
    showToast(`Moneda cambiada a ${e.target.value}`);
    render();
  });

  document.getElementById('cfg-year').addEventListener('change', (e) => {
    state.settings.year = Number(e.target.value) || 2026;
    saveState(state);
    render();
  });

  document.getElementById('cfg-export-json').addEventListener('click', exportJSON);
  document.getElementById('cfg-export-csv').addEventListener('click', exportCSV);
  document.getElementById('cfg-import-json').addEventListener('change', importJSON);

  document.getElementById('cfg-load-seed').addEventListener('click', () => {
    if (!confirm('¿Restaurar los datos de ejemplo 2026? Esto reemplazará tus movimientos actuales.')) return;
    state = getDefaultState(true);
    saveState(state);
    syncFilterSelects();
    showToast('Datos de ejemplo 2026 restaurados');
    render();
  });

  document.getElementById('cfg-clear-movs').addEventListener('click', () => {
    if (!confirm('¿Poner todos los movimientos y metas ahorradas en 0? Tus categorías y presupuestos se mantendrán.')) return;
    recordDeletedIds(state.movements.map((m) => m.id));
    state.movements = [];
    state.goals = state.goals.map((g) => ({ ...g, saved: 0 }));
    state._explicitReset = true;
    saveState(state);
    showToast('Todo puesto en 0 — listo para empezar');
    render();
  });

  const addMethod = () => {
    const inp = document.getElementById('new-method-input');
    const v = inp.value.trim();
    if (!v) {
      showToast('Escribe el nombre del nuevo método de pago');
      inp.focus();
      return;
    }
    if (state.paymentMethods.some((m) => m.toLowerCase() === v.toLowerCase())) {
      showToast('Ese método de pago ya existe');
      return;
    }
    state.paymentMethods.push(v);
    saveState(state);
    syncFilterSelects();
    showToast(`Método "${v}" añadido`);
    render();
  };
  document.getElementById('btn-add-method').addEventListener('click', addMethod);
  document.getElementById('new-method-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addMethod(); }
  });

  root.querySelectorAll('[data-edit-method]').forEach((b) => {
    b.addEventListener('click', () => {
      const idx = Number(b.dataset.editMethod);
      const oldName = state.paymentMethods[idx];
      const next = prompt('Nuevo nombre para el método de pago:', oldName);
      if (!next) return;
      const trimmed = next.trim();
      if (!trimmed || trimmed === oldName) return;
      state.paymentMethods[idx] = trimmed;
      state.movements.forEach((m) => { if (m.method === oldName) m.method = trimmed; });
      saveState(state);
      syncFilterSelects();
      showToast(`Método renombrado a "${trimmed}"`);
      render();
    });
  });

  root.querySelectorAll('[data-del-method]').forEach((b) => {
    b.addEventListener('click', () => {
      if (state.paymentMethods.length <= 1) {
        showToast('Debe existir al menos 1 método de pago');
        return;
      }
      state.paymentMethods.splice(Number(b.dataset.delMethod), 1);
      saveState(state);
      syncFilterSelects();
      showToast('Método de pago eliminado');
      render();
    });
  });

  const addIncCat = () => {
    const inp = document.getElementById('new-inc-cat-input');
    const v = inp.value.trim();
    if (!v) {
      showToast('Escribe un nombre para la categoría de ingreso');
      inp.focus();
      return;
    }
    if (state.incomeCategories.some((c) => c.toLowerCase() === v.toLowerCase())) {
      showToast('Esa categoría de ingreso ya existe');
      return;
    }
    state.incomeCategories.push(v);
    saveState(state);
    showToast(`Categoría de ingreso "${v}" añadida`);
    render();
  };
  document.getElementById('btn-add-inc-cat').addEventListener('click', addIncCat);
  document.getElementById('new-inc-cat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addIncCat(); }
  });

  root.querySelectorAll('[data-edit-inc-cat]').forEach((b) => {
    b.addEventListener('click', () => {
      const idx = Number(b.dataset.editIncCat);
      const oldName = state.incomeCategories[idx];
      const next = prompt('Nuevo nombre para la categoría de ingreso:', oldName);
      if (!next) return;
      const trimmed = next.trim();
      if (!trimmed || trimmed === oldName) return;
      state.incomeCategories[idx] = trimmed;
      state.movements.forEach((m) => {
        if (m.type === 'Ingreso' && m.category === oldName) m.category = trimmed;
      });
      saveState(state);
      showToast(`Categoría renombrada a "${trimmed}"`);
      render();
    });
  });

  root.querySelectorAll('[data-del-inc-cat]').forEach((b) => {
    b.addEventListener('click', () => {
      if (state.incomeCategories.length <= 1) {
        showToast('Debe existir al menos 1 categoría de ingreso');
        return;
      }
      state.incomeCategories.splice(Number(b.dataset.delIncCat), 1);
      saveState(state);
      showToast('Categoría de ingreso eliminada');
      render();
    });
  });

  const addExpCat = () => {
    const nameInp = document.getElementById('new-exp-cat-name');
    const name = nameInp.value.trim();
    const block = document.getElementById('new-exp-cat-block').value;
    const frequency = document.getElementById('new-exp-cat-freq').value || 'Mensual';
    const budgetAmount = Math.max(0, Number(document.getElementById('new-exp-cat-budget').value) || 0);
    const monthlyBudget = Number(getMonthlyEquivalent(budgetAmount, frequency).toFixed(2));
    if (!name) {
      showToast('Escribe un nombre para la nueva categoría de gasto');
      nameInp.focus();
      return;
    }
    if (state.expenseCategories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      showToast('Esa categoría de gasto ya existe');
      return;
    }
    state.expenseCategories.push({
      name,
      block,
      frequency,
      budgetAmount,
      monthlyBudget,
      color: CATEGORY_COLORS[state.expenseCategories.length % CATEGORY_COLORS.length]
    });
    saveState(state);
    showToast(`Categoría "${name}" (${frequency}) añadida`);
    render();
  };
  document.getElementById('btn-add-exp-cat').addEventListener('click', addExpCat);
  document.getElementById('new-exp-cat-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addExpCat(); }
  });
  document.getElementById('new-exp-cat-budget').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addExpCat(); }
  });

  root.querySelectorAll('[data-exp-name-idx]').forEach((inp) => {
    const applyRename = (e, showFeedback) => {
      const idx = Number(e.target.dataset.expNameIdx);
      const oldName = state.expenseCategories[idx].name;
      const next = e.target.value.trim();
      if (!next) {
        if (showFeedback) {
          e.target.value = oldName;
          showToast('El nombre no puede quedar vacío');
        }
        return;
      }
      if (next !== oldName && state.expenseCategories.some((c, i) => i !== idx && c.name.toLowerCase() === next.toLowerCase())) {
        if (showFeedback) {
          e.target.value = oldName;
          showToast('Ya existe otra categoría con ese nombre');
        }
        return;
      }
      if (next === oldName) return;
      state.expenseCategories[idx].name = next;
      state.movements.forEach((m) => {
        if (m.type === 'Gasto' && m.category === oldName) m.category = next;
      });
      saveState(state);
      updateChrome(computeAnalytics());
      if (showFeedback) showToast(`Categoría guardada: "${next}"`);
    };
    inp.addEventListener('input', (e) => applyRename(e, false));
    inp.addEventListener('change', (e) => applyRename(e, true));
  });

  root.querySelectorAll('[data-exp-color-idx]').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      const idx = Number(e.target.dataset.expColorIdx);
      state.expenseCategories[idx].color = e.target.value;
      saveState(state);
    });
    inp.addEventListener('change', () => showToast('Color de categoría guardado'));
  });

  root.querySelectorAll('[data-exp-block-idx]').forEach((sel) => {
    sel.addEventListener('change', (e) => {
      const idx = Number(e.target.dataset.expBlockIdx);
      state.expenseCategories[idx].block = e.target.value;
      saveState(state);
      updateChrome(computeAnalytics());
      showToast(`Bloque actualizado a ${e.target.value}`);
    });
  });

  const updateExpCatAmounts = (idx) => {
    const cat = state.expenseCategories[idx];
    const freq = cat.frequency || 'Mensual';
    const amt = cat.budgetAmount !== undefined ? Number(cat.budgetAmount) : Number(cat.monthlyBudget) || 0;
    const mEq = Number(getMonthlyEquivalent(amt, freq).toFixed(2));
    const aEq = Number(getAnnualEquivalent(amt, freq).toFixed(2));
    cat.monthlyBudget = mEq;
    const meqEl = document.getElementById(`exp-meq-${idx}`);
    const aeqEl = document.getElementById(`exp-aeq-${idx}`);
    if (meqEl) meqEl.innerHTML = `<strong style="color:var(--indigo)">${fmtMoney(mEq, 2)}</strong>`;
    if (aeqEl) aeqEl.textContent = fmtMoney(aEq, 2);
  };

  root.querySelectorAll('[data-exp-freq-idx]').forEach((sel) => {
    sel.addEventListener('change', (e) => {
      const idx = Number(e.target.dataset.expFreqIdx);
      const cat = state.expenseCategories[idx];
      if (cat.budgetAmount === undefined) cat.budgetAmount = Number(cat.monthlyBudget) || 0;
      cat.frequency = e.target.value;
      updateExpCatAmounts(idx);
      saveState(state);
      updateChrome(computeAnalytics());
      showToast(`Frecuencia de "${cat.name}" cambiada a ${e.target.value}`);
    });
  });

  root.querySelectorAll('[data-exp-budget-idx]').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      const idx = Number(e.target.dataset.expBudgetIdx);
      const cat = state.expenseCategories[idx];
      cat.budgetAmount = Math.max(0, Number(e.target.value) || 0);
      if (!cat.frequency) cat.frequency = 'Mensual';
      updateExpCatAmounts(idx);
      saveState(state);
      updateChrome(computeAnalytics());
    });
    inp.addEventListener('change', (e) => {
      const idx = Number(e.target.dataset.expBudgetIdx);
      showToast(`Importe de "${state.expenseCategories[idx].name}" guardado`);
    });
  });

  root.querySelectorAll('[data-del-exp-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.expenseCategories.length <= 1) {
        showToast('Debe existir al menos 1 categoría de gasto');
        return;
      }
      const removed = state.expenseCategories[Number(btn.dataset.delExpCat)].name;
      state.expenseCategories.splice(Number(btn.dataset.delExpCat), 1);
      saveState(state);
      showToast(`Categoría "${removed}" eliminada`);
      render();
    });
  });
}

// ============================================================================
// MODALS (MOVIMIENTOS & METAS)
// ============================================================================
function populateMovementCategoryOptions(type, selectedCat = '') {
  const catSel = document.getElementById('mov-category');
  const list = type === 'Ingreso' ? state.incomeCategories : state.expenseCategories.map((c) => c.name);
  catSel.innerHTML = list.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  if (selectedCat && list.includes(selectedCat)) catSel.value = selectedCat;
}

function setModalType(type, selectedCat = '') {
  const isInc = type === 'Ingreso';
  document.getElementById('mov-type').value = type;
  document.querySelectorAll('[data-set-type]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.setType === type);
  });
  document.getElementById('mov-amount-label').textContent = isInc ? `Monto del Ingreso (${cur()})` : `Monto del Gasto (${cur()})`;
  document.getElementById('mov-category-label').textContent = isInc ? 'Fuente / Categoría de Ingreso' : 'Categoría de Gasto';
  document.getElementById('mov-method-label').textContent = isInc ? 'Cuenta / Método de Cobro' : 'Método de Pago';
  document.getElementById('mov-status-paid-opt').textContent = isInc ? 'Cobrado / Recibido' : 'Pagado';
  document.getElementById('mov-desc').placeholder = isInc
    ? 'Ej. Nómina mensual, Proyecto freelance, Dividendo...'
    : 'Ej. Compra supermercado, Alquiler, Cena...';

  const submitBtn = document.getElementById('mov-submit-btn');
  const isEditing = Boolean(document.getElementById('mov-id').value);
  submitBtn.textContent = isEditing ? 'Guardar Cambios' : isInc ? 'Guardar Ingreso' : 'Guardar Gasto';
  submitBtn.className = `btn ${isInc ? 'btn-emerald' : 'btn-primary'}`;

  populateMovementCategoryOptions(type, selectedCat);
  if (document.getElementById('mov-frequency')) updateMovFrequencyHint();
}

function updateMovFrequencyHint() {
  const freq = document.getElementById('mov-frequency').value;
  const amount = Number(document.getElementById('mov-amount').value) || 0;
  const type = document.getElementById('mov-type').value;
  const dateStr = document.getElementById('mov-date').value;
  const isEditing = Boolean(document.getElementById('mov-id').value);
  const hint = document.getElementById('mov-freq-hint');
  const projectWrap = document.getElementById('mov-project-wrap');
  const projectLabel = document.getElementById('mov-project-label');

  if (freq === 'Puntual') {
    hint.style.display = 'none';
    if (projectWrap) projectWrap.style.display = 'none';
    return;
  }

  const dates = generateRecurringDates(dateStr, freq);
  const mEq = getMonthlyEquivalent(amount, freq);
  const aEq = getAnnualEquivalent(amount, freq);

  hint.style.display = 'flex';
  if (type === 'Gasto') {
    hint.innerHTML = `<span>💡 Equivale a <strong>${fmtMoney(mEq, 2)}/mes</strong> · Se añadirá a Facturas Periódicas</span><span>${fmtMoney(aEq, 2)}/año</span>`;
  } else {
    hint.innerHTML = `<span>💡 Ingreso recurrente (${freq}): <strong>${fmtMoney(mEq, 2)}/mes</strong></span><span>${fmtMoney(aEq, 2)}/año</span>`;
  }

  if (projectWrap && projectLabel) {
    if (!isEditing && dates.length > 1) {
      projectWrap.style.display = 'flex';
      projectLabel.textContent = `Generar automáticamente en los meses posteriores (${dates.length} movimientos hasta Dic ${dateStr.slice(0, 4)})`;
    } else {
      projectWrap.style.display = 'none';
    }
  }
}

function projectExistingRecurringMovements(silent = false) {
  const recurring = state.movements.filter(
    (m) =>
      m.frequency &&
      m.frequency !== 'Puntual' &&
      m.frequency !== 'Anual' &&
      (!silent || !m.projected)
  );
  if (recurring.length === 0) {
    if (!silent) showToast('No hay movimientos mensuales/trimestrales pendientes de proyectar');
    return 0;
  }
  const existingKeys = new Set(
    state.movements.map((m) => `${m.type}|${m.category}|${(m.description || '').toLowerCase()}|${m.date}`)
  );
  const today = new Date().toISOString().slice(0, 10);
  let added = 0;

  recurring.forEach((m) => {
    const dates = generateRecurringDates(m.date, m.frequency);
    const seriesId = m.seriesId || `ser-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    m.seriesId = seriesId;
    m.projected = true;
    dates.slice(1).forEach((d) => {
      const key = `${m.type}|${m.category}|${(m.description || '').toLowerCase()}|${d}`;
      if (existingKeys.has(key)) return;
      existingKeys.add(key);
      state.movements.push({
        ...m,
        id: `mov-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        seriesId,
        projected: true,
        date: d,
        status: d > today ? 'Pendiente' : m.status
      });
      added++;
    });
  });

  if (added > 0) {
    saveState(state);
    showToast(`+${added} movimientos recurrentes añadidos a los meses posteriores`);
    render();
  } else if (!silent) {
    showToast('Todos los meses posteriores ya estaban generados');
  }
  return added;
}

function openMovementModal(existing = null, defaultType = 'Ingreso') {
  const modal = document.getElementById('movement-modal');
  const methodSel = document.getElementById('mov-method');
  methodSel.innerHTML = state.paymentMethods.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');

  if (existing) {
    document.getElementById('mov-modal-title').textContent = `Editar ${existing.type}`;
    document.getElementById('mov-id').value = existing.id;
    document.getElementById('mov-date').value = existing.date;
    setModalType(existing.type, existing.category);
    document.getElementById('mov-amount').value = existing.amount;
    methodSel.value = existing.method;
    document.getElementById('mov-frequency').value = existing.frequency || 'Puntual';
    document.getElementById('mov-status').value = existing.status;
    document.getElementById('mov-desc').value = existing.description;
  } else {
    document.getElementById('mov-modal-title').textContent = defaultType === 'Ingreso' ? 'Registrar Nuevo Ingreso' : 'Registrar Nuevo Gasto';
    document.getElementById('mov-id').value = '';
    document.getElementById('mov-date').value = new Date().toISOString().slice(0, 10);
    setModalType(defaultType);
    document.getElementById('mov-amount').value = '';
    document.getElementById('mov-frequency').value = 'Puntual';
    document.getElementById('mov-status').value = 'Pagado';
    document.getElementById('mov-desc').value = '';
  }

  updateMovFrequencyHint();
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  setTimeout(() => document.getElementById('mov-amount').focus(), 50);
}

function updateBillPreview() {
  const amount = Number(document.getElementById('bill-amount').value) || 0;
  const freq = document.getElementById('bill-frequency').value;
  const mEq = getMonthlyEquivalent(amount, freq);
  const aEq = getAnnualEquivalent(amount, freq);
  document.getElementById('bill-calc-preview').innerHTML = `
    <span>Provisión mensual (hucha): <strong style="color:var(--indigo)">${fmtMoney(mEq, 2)} / mes</strong></span>
    <span>Total año: <strong>${fmtMoney(aEq, 2)}</strong></span>
  `;
}

function openBillModal(existing = null) {
  const modal = document.getElementById('bill-modal');
  const catSel = document.getElementById('bill-category');
  const methodSel = document.getElementById('bill-method');
  catSel.innerHTML = state.expenseCategories.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');
  methodSel.innerHTML = state.paymentMethods.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
  document.getElementById('bill-amount-label').textContent = `Importe Total de la Factura (${cur()})`;

  if (existing) {
    document.getElementById('bill-modal-title').textContent = 'Editar Factura Periódica';
    document.getElementById('bill-id').value = existing.id;
    document.getElementById('bill-name').value = existing.name;
    document.getElementById('bill-amount').value = existing.amount;
    document.getElementById('bill-frequency').value = existing.frequency || 'Anual';
    catSel.value = existing.category;
    methodSel.value = existing.method || state.paymentMethods[0];
    document.getElementById('bill-due').value = existing.nextDueDate || new Date().toISOString().slice(0, 10);
  } else {
    document.getElementById('bill-modal-title').textContent = 'Nueva Factura Periódica';
    document.getElementById('bill-id').value = '';
    document.getElementById('bill-name').value = '';
    document.getElementById('bill-amount').value = '';
    document.getElementById('bill-frequency').value = 'Anual';
    document.getElementById('bill-due').value = new Date().toISOString().slice(0, 10);
  }

  updateBillPreview();
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  setTimeout(() => document.getElementById('bill-name').focus(), 50);
}

function openGoalModal(existing = null) {
  const modal = document.getElementById('goal-modal');
  if (existing) {
    document.getElementById('goal-modal-title').textContent = 'Editar Meta de Ahorro';
    document.getElementById('goal-id').value = existing.id;
    document.getElementById('goal-name').value = existing.name;
    document.getElementById('goal-target').value = existing.target;
    document.getElementById('goal-saved').value = existing.saved;
    document.getElementById('goal-due').value = existing.dueDate || '';
    document.getElementById('goal-priority').value = existing.priority || 'Media';
  } else {
    document.getElementById('goal-modal-title').textContent = 'Nueva Meta de Ahorro';
    document.getElementById('goal-id').value = '';
    document.getElementById('goal-name').value = '';
    document.getElementById('goal-target').value = '';
    document.getElementById('goal-saved').value = '0';
    document.getElementById('goal-due').value = '2027-12';
    document.getElementById('goal-priority').value = 'Media';
  }
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
}

let pendingDeleteMovement = null;

function isSameSeries(a, b) {
  if (!a || !b) return false;
  if (a.seriesId && b.seriesId) return a.seriesId === b.seriesId;
  return (
    a.frequency &&
    a.frequency !== 'Puntual' &&
    a.frequency === b.frequency &&
    a.type === b.type &&
    a.category === b.category &&
    (a.description || '').trim().toLowerCase() === (b.description || '').trim().toLowerCase()
  );
}

function getSeriesMovements(target) {
  if (!target || (!target.seriesId && (!target.frequency || target.frequency === 'Puntual'))) {
    return [target].filter(Boolean);
  }
  return state.movements.filter((x) => isSameSeries(x, target));
}

function openDeleteRecurringModal(target, related) {
  pendingDeleteMovement = target;
  const targetDate = target.date || '';
  const monthLabel = `${getMonthFromDate(targetDate) || targetDate} ${getYearFromDate(targetDate) || ''}`.trim();
  const prevCount = related.filter((x) => (x.date || '') < targetDate).length;
  const futureCount = related.filter((x) => (x.date || '') >= targetDate).length;

  document.getElementById('del-rec-desc').innerHTML =
    `<strong>${escapeHtml(target.description)}</strong> (${fmtMoney(target.amount, 2)} · ${escapeHtml(target.frequency)}) — <strong>${monthLabel}</strong>`;
  document.getElementById('del-rec-single-sub').textContent =
    `Borra solo ${monthLabel} (1 movimiento). Los anteriores y posteriores siguen igual.`;
  document.getElementById('del-rec-future-sub').textContent =
    `Borra desde ${monthLabel} en adelante (${futureCount} movs). Conserva intactos los ${prevCount} anteriores.`;
  document.getElementById('del-rec-all-sub').textContent =
    `Borra los ${related.length} movimientos de esta serie (anteriores y posteriores).`;

  const modal = document.getElementById('delete-recurring-modal');
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}

// ============================================================================
// EXPORT / IMPORT
// ============================================================================
function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function exportCSV() {
  const headers = ['Fecha', 'Mes', 'Año', 'Tipo', 'Categoría', 'Bloque 50/30/20', 'Monto', 'Método de Pago', 'Descripción', 'Estado', 'Registrado por', 'Fecha/Hora Registro'];
  const rows = state.movements.map((m) => [
    m.date,
    getMonthFromDate(m.date) || '',
    getYearFromDate(m.date) || '',
    m.type,
    m.category,
    getCategoryBlock(m.type, m.category),
    m.amount,
    m.method,
    `"${String(m.description || '').replace(/"/g, '""')}"`,
    m.status,
    m.createdByEmail || m.createdBy || '',
    m.createdAt || ''
  ]);
  const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  downloadFile(`finanzas-pro-movimientos-${state.settings.year}.csv`, '\uFEFF' + csv, 'text/csv;charset=utf-8;');
  showToast('CSV exportado correctamente');
}

function exportJSON() {
  downloadFile(
    `finanzas-pro-backup-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify(state, null, 2),
    'application/json'
  );
  showToast('Respaldo JSON descargado');
}

function importJSON(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (!parsed || !Array.isArray(parsed.movements) || !parsed.settings) {
        throw new Error('Formato inválido');
      }
      state = parsed;
      saveState(state);
      syncFilterSelects();
      applyTheme();
      showToast('Respaldo importado correctamente');
      render();
    } catch {
      alert('El archivo JSON no tiene un formato válido de Finanzas Pro.');
    }
  };
  reader.readAsText(file);
}

// ============================================================================
// MAIN RENDER & EVENT WIRING
// ============================================================================
function switchTab(tab, updateUrl = true) {
  if (!VALID_TABS.includes(tab)) tab = 'dashboard';
  activeTab = tab;
  saveUiState();
  if (updateUrl && window.location.hash !== `#${tab}`) {
    history.replaceState(null, '', `#${tab}`);
  }
  closeSidebarMobile();
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function applyTheme() {
  const theme = state.settings.theme || 'light';
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('btn-theme').textContent = theme === 'dark' ? '☀️' : '🌙';
}

function closeSidebarMobile() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebar-overlay').classList.remove('open');
}

function render() {
  const data = computeAnalytics();
  updateChrome(data);
  const root = document.getElementById('view-root');

  if (activeTab === 'dashboard') renderDashboard(root, data);
  else if (activeTab === 'movements') renderMovements(root, data);
  else if (activeTab === 'budget') renderBudgetAndGoals(root);
  else if (activeTab === 'heatmap') renderHeatmap(root);
  else if (activeTab === 'settings') renderSettings(root);
}

function init() {
  applyTheme();
  syncFilterSelects();

  // Sidebar filters
  document.getElementById('filter-month').addEventListener('change', (e) => {
    filters.month = e.target.value;
    saveUiState();
    render();
  });
  document.getElementById('filter-method').addEventListener('change', (e) => {
    filters.method = e.target.value;
    saveUiState();
    render();
  });
  document.getElementById('filter-status').addEventListener('change', (e) => {
    filters.status = e.target.value;
    saveUiState();
    render();
  });

  // Radar pending & recurring bills shortcuts
  document.getElementById('radar-pending-card').addEventListener('click', () => {
    filters.status = 'Pendiente';
    document.getElementById('filter-status').value = 'Pendiente';
    switchTab('movements');
  });
  document.getElementById('radar-bills-card')?.addEventListener('click', () => {
    switchTab('budget');
  });

  // Tabs (desktop + mobile)
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Mobile drawer
  document.getElementById('menu-btn').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('open');
    document.getElementById('sidebar-overlay').classList.toggle('open');
  });
  document.getElementById('sidebar-overlay').addEventListener('click', closeSidebarMobile);

  // QR Modal
  document.getElementById('qr-url-text').textContent = LAN_URL;
  document.getElementById('btn-open-qr').addEventListener('click', () => {
    const modal = document.getElementById('qr-modal');
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  });
  document.getElementById('btn-copy-qr-url').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(LAN_URL);
      showToast(`Enlace copiado: ${LAN_URL}`);
    } catch {
      showToast(LAN_URL);
    }
  });

  // Theme toggle
  document.getElementById('btn-theme').addEventListener('click', () => {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    saveState(state);
    applyTheme();
  });

  // Movement modal events
  document.getElementById('btn-new-income').addEventListener('click', () => openMovementModal(null, 'Ingreso'));
  document.getElementById('btn-new-expense').addEventListener('click', () => openMovementModal(null, 'Gasto'));
  document.querySelectorAll('[data-set-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.setType;
      if (!document.getElementById('mov-id').value) {
        document.getElementById('mov-modal-title').textContent =
          t === 'Ingreso' ? 'Registrar Nuevo Ingreso' : 'Registrar Nuevo Gasto';
      }
      setModalType(t);
    });
  });

  document.getElementById('mov-frequency').addEventListener('change', updateMovFrequencyHint);
  document.getElementById('mov-amount').addEventListener('input', updateMovFrequencyHint);
  document.getElementById('mov-date').addEventListener('change', updateMovFrequencyHint);
  document.getElementById('mov-category').addEventListener('change', () => {
    if (document.getElementById('mov-id').value) return;
    if (document.getElementById('mov-type').value !== 'Gasto') return;
    const catName = document.getElementById('mov-category').value;
    const cat = state.expenseCategories.find((c) => c.name === catName);
    if (cat?.frequency && cat.frequency !== 'Mensual') {
      document.getElementById('mov-frequency').value = cat.frequency;
      updateMovFrequencyHint();
    }
  });

  document.getElementById('movement-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = document.getElementById('mov-id').value;
    const frequency = document.getElementById('mov-frequency').value || 'Puntual';
    const projectYear = document.getElementById('mov-project-year')?.checked !== false;
    const actor = getCurrentActor();
    const nowIso = new Date().toISOString();
    const payload = {
      id: id || `mov-${Date.now()}`,
      type: document.getElementById('mov-type').value,
      date: document.getElementById('mov-date').value,
      category: document.getElementById('mov-category').value,
      amount: Number(document.getElementById('mov-amount').value),
      method: document.getElementById('mov-method').value,
      frequency,
      status: document.getElementById('mov-status').value,
      description: document.getElementById('mov-desc').value.trim()
    };

    if (id) {
      const idx = state.movements.findIndex((m) => m.id === id);
      if (idx >= 0) {
        const prevFreq = state.movements[idx].frequency || 'Puntual';
        state.movements[idx] = {
          ...state.movements[idx],
          ...payload,
          updatedBy: actor.label,
          updatedAt: nowIso,
          projected: prevFreq === frequency ? state.movements[idx].projected : false
        };
      }
      showToast('Movimiento actualizado');
      if (frequency !== 'Puntual' && frequency !== 'Anual') {
        projectExistingRecurringMovements(true);
      }
    } else {
      const dates =
        frequency !== 'Puntual' && projectYear
          ? generateRecurringDates(payload.date, frequency)
          : [payload.date];
      const today = new Date().toISOString().slice(0, 10);
      const seriesId = dates.length > 1 ? `ser-${Date.now()}` : undefined;

      dates.forEach((d, idx) => {
        state.movements.unshift({
          ...payload,
          id: idx === 0 ? payload.id : `mov-${Date.now()}-${idx}`,
          seriesId,
          projected: true,
          date: d,
          status: idx === 0 ? payload.status : d > today ? 'Pendiente' : payload.status,
          createdBy: actor.label,
          createdByEmail: actor.email,
          createdAt: nowIso
        });
      });

      // If it's a recurring expense, also add it to Facturas Periódicas automatically
      if (payload.type === 'Gasto' && frequency !== 'Puntual') {
        if (!Array.isArray(state.recurringBills)) state.recurringBills = [];
        const exists = state.recurringBills.some(
          (b) => b.name.toLowerCase() === payload.description.toLowerCase() && b.frequency === frequency
        );
        if (!exists) {
          const lastDate = dates[dates.length - 1] || payload.date;
          state.recurringBills.push({
            id: `bill-${Date.now()}`,
            name: payload.description,
            category: payload.category,
            amount: payload.amount,
            frequency,
            method: payload.method,
            nextDueDate: advanceDateByFrequency(lastDate, frequency),
            createdBy: actor.label,
            createdByEmail: actor.email,
            createdAt: nowIso
          });
        }
      }

      if (dates.length > 1) {
        showToast(`${dates.length} movimientos (${frequency}) creados hasta Diciembre`);
      } else {
        showToast(`${payload.type} de ${fmtMoney(payload.amount, 2)} registrado`);
      }
    }

    saveState(state);
    closeModal('movement-modal');
    render();
  });

  // Recurring Bill modal events
  document.getElementById('bill-amount').addEventListener('input', updateBillPreview);
  document.getElementById('bill-frequency').addEventListener('change', updateBillPreview);
  document.getElementById('bill-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!Array.isArray(state.recurringBills)) state.recurringBills = [];
    const id = document.getElementById('bill-id').value;
    const actor = getCurrentActor();
    const nowIso = new Date().toISOString();
    const payload = {
      id: id || `bill-${Date.now()}`,
      name: document.getElementById('bill-name').value.trim(),
      amount: Number(document.getElementById('bill-amount').value),
      frequency: document.getElementById('bill-frequency').value,
      category: document.getElementById('bill-category').value,
      method: document.getElementById('bill-method').value,
      nextDueDate: document.getElementById('bill-due').value
    };

    if (id) {
      const idx = state.recurringBills.findIndex((b) => b.id === id);
      if (idx >= 0) {
        state.recurringBills[idx] = {
          ...state.recurringBills[idx],
          ...payload,
          updatedBy: actor.label,
          updatedAt: nowIso
        };
      }
      showToast(`Factura "${payload.name}" actualizada`);
    } else {
      state.recurringBills.push({
        ...payload,
        createdBy: actor.label,
        createdByEmail: actor.email,
        createdAt: nowIso
      });
      showToast(`Factura "${payload.name}" (${payload.frequency}) añadida`);
    }

    saveState(state);
    closeModal('bill-modal');
    render();
  });

  // Goal modal events
  document.getElementById('goal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = document.getElementById('goal-id').value;
    const actor = getCurrentActor();
    const nowIso = new Date().toISOString();
    const payload = {
      id: id || `goal-${Date.now()}`,
      name: document.getElementById('goal-name').value.trim(),
      target: Number(document.getElementById('goal-target').value),
      saved: Number(document.getElementById('goal-saved').value),
      dueDate: document.getElementById('goal-due').value,
      priority: document.getElementById('goal-priority').value
    };

    if (id) {
      const idx = state.goals.findIndex((g) => g.id === id);
      if (idx >= 0) {
        state.goals[idx] = {
          ...state.goals[idx],
          ...payload,
          updatedBy: actor.label,
          updatedAt: nowIso
        };
      }
      showToast('Meta actualizada');
    } else {
      state.goals.push({
        ...payload,
        createdBy: actor.label,
        createdByEmail: actor.email,
        createdAt: nowIso
      });
      showToast(`Meta "${payload.name}" creada`);
    }

    saveState(state);
    closeModal('goal-modal');
    render();
  });

  // Delete recurring modal actions
  document.getElementById('btn-del-rec-single').addEventListener('click', () => {
    if (!pendingDeleteMovement) return;
    const id = pendingDeleteMovement.id;
    recordDeletedIds([id]);
    state.movements = state.movements.filter((x) => x.id !== id);
    pendingDeleteMovement = null;
    saveState(state);
    closeModal('delete-recurring-modal');
    showToast('Solo se eliminó este mes');
    render();
  });

  document.getElementById('btn-del-rec-future').addEventListener('click', () => {
    if (!pendingDeleteMovement) return;
    const target = pendingDeleteMovement;
    const targetDate = target.date || '';
    const toRemove = state.movements.filter(
      (x) => isSameSeries(x, target) && (x.date || '') >= targetDate
    );
    recordDeletedIds(toRemove.map((x) => x.id));
    state.movements = state.movements.filter(
      (x) => !(isSameSeries(x, target) && (x.date || '') >= targetDate)
    );
    const removed = toRemove.length;
    pendingDeleteMovement = null;
    saveState(state);
    closeModal('delete-recurring-modal');
    showToast(`${removed} movimientos eliminados (anteriores conservados)`);
    render();
  });

  document.getElementById('btn-del-rec-all').addEventListener('click', () => {
    if (!pendingDeleteMovement) return;
    const target = pendingDeleteMovement;
    const toRemove = state.movements.filter((x) => isSameSeries(x, target));
    recordDeletedIds(toRemove.map((x) => x.id));
    state.movements = state.movements.filter((x) => !isSameSeries(x, target));
    const removed = toRemove.length;
    pendingDeleteMovement = null;
    saveState(state);
    closeModal('delete-recurring-modal');
    showToast(`Serie completa eliminada (${removed} movimientos)`);
    render();
  });

  // Close modal buttons & backdrop click
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (e) => {
      if (e.target === bd) closeModal(bd.id);
    });
  });

  // PWA Service Worker & Install Prompt
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('SW registration skipped:', err);
      });
    });
  }

  const installBtn = document.getElementById('btn-install-pwa');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installBtn.style.display = 'inline-flex';
  });

  installBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installBtn.style.display = 'none';
  });

  // Online/Offline indicator + Auto-flush Offline Sync Queue on reconnect
  const updateOnline = () => {
    const dot = document.getElementById('offline-dot');
    dot.style.color = navigator.onLine ? '#10B981' : '#F59E0B';
    dot.title = navigator.onLine ? 'En línea (sincronización activa)' : 'Sin cobertura (cola offline en IndexedDB)';
    updateSyncBadge();
    updateDbStatusLabel();
  };
  window.addEventListener('online', async () => {
    updateOnline();
    if (getStoredSession()) {
      const count = await getPendingSyncCount();
      pendingSyncCount = count;
      if (count > 0) {
        await flushSyncQueue(true);
      } else {
        await syncWithCloud(false);
      }
    }
  });
  window.addEventListener('offline', () => {
    updateOnline();
    showToast('Sin cobertura — tus cambios se guardarán localmente y se subirán al volver la red');
  });
  updateOnline();

  document.getElementById('sync-queue-badge')?.addEventListener('click', async () => {
    if (!navigator.onLine) {
      showToast('Aún sin cobertura. Se subirá automáticamente al recuperar red.');
      return;
    }
    await flushSyncQueue(true);
  });

  document.getElementById('btn-lock-bio')?.addEventListener('click', () => {
    if (getBiometricConfig()) showAuthScreen('bio');
  });
  document.getElementById('btn-logout')?.addEventListener('click', handleLogout);
  wireAuthForms();

  updateUserChrome();
  updateDbStatusLabel();
  if (window.location.hash !== `#${activeTab}`) {
    history.replaceState(null, '', `#${activeTab}`);
  }
  window.addEventListener('hashchange', () => {
    const h = (window.location.hash || '').replace('#', '').trim();
    if (VALID_TABS.includes(h) && h !== activeTab) {
      switchTab(h, false);
    }
  });
  render();

  // Boot Auth Gate + IndexedDB & Cloud Hydration
  bootAppWithAuth();

  // Real-time background sync across family devices
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && getStoredSession()) syncWithCloud(true);
  });
  window.addEventListener('focus', () => {
    if (getStoredSession()) syncWithCloud(true);
  });
  setInterval(() => {
    if (document.visibilityState === 'visible' && getStoredSession()) syncWithCloud(true);
  }, 8000);
}

function showAuthScreen(step = 'login') {
  const screen = document.getElementById('auth-screen');
  const loginForm = document.getElementById('auth-login-form');
  const familyForm = document.getElementById('auth-family-form');
  const bioPanel = document.getElementById('auth-bio-panel');
  const session = getStoredSession();
  screen.style.display = 'flex';
  loginForm.style.display = step === 'login' ? 'flex' : 'none';
  familyForm.style.display = step === 'family' ? 'flex' : 'none';
  if (bioPanel) bioPanel.style.display = step === 'bio' ? 'flex' : 'none';

  if (step === 'family') {
    document.getElementById('auth-user-email').textContent = session?.user?.email || '';
  } else if (step === 'bio') {
    const bioCfg = getBiometricConfig();
    document.getElementById('auth-bio-email').textContent = session?.user?.email || bioCfg?.email || '';
    const errEl = document.getElementById('auth-bio-error');
    if (errEl) errEl.style.display = 'none';
  }
}

async function completeAuthenticatedBoot() {
  const session = getStoredSession();
  if (!session) {
    showAuthScreen('login');
    return;
  }
  // Open immediately from local IndexedDB (0ms offline-first boot — never block on slow 4G!)
  updateUserChrome();
  hideAuthScreen();
  updateSyncBadge();
  updateDbStatusLabel();

  if (!navigator.onLine) return;

  try {
    const token = await getValidAccessToken();
    if (!token) {
      // Only force login screen if session was explicitly revoked/expired while online
      if (!getStoredSession()) showAuthScreen('login');
      return;
    }
    const memberships = await getUserWorkspaces(token);
    if (memberships.length === 0) {
      showAuthScreen('family');
      return;
    }
    cloudCfg.workspaceId = memberships[0].workspace_id;
    saveCloudConfig(cloudCfg);
    await syncWithCloud(false);
  } catch (err) {
    // Network unreachable or flaky 4G -> stay seamlessly in offline mode
    console.warn('Offline/flaky network during background sync:', err);
    updateDbStatusLabel('📡 Sin conexión (local)');
    updateSyncBadge();
  }
}

async function triggerBiometricUnlock() {
  const errEl = document.getElementById('auth-bio-error');
  const btn = document.getElementById('btn-bio-unlock');
  if (errEl) errEl.style.display = 'none';
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Verificando Face ID...';
  }
  try {
    await verifyBiometricUnlock();
    await completeAuthenticatedBoot();
    showToast('🔓 Desbloqueado con Face ID');
  } catch (err) {
    if (errEl) {
      errEl.textContent = 'Pulsa el botón para verificar con Face ID / Touch ID o usa tu contraseña.';
      errEl.style.display = 'block';
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🔐 Desbloquear con Face ID / Touch ID';
    }
  }
}

function hideAuthScreen() {
  const screen = document.getElementById('auth-screen');
  if (screen) screen.style.display = 'none';
}

async function handleLogout() {
  if (!confirm('¿Cerrar sesión en este dispositivo?')) return;
  await signOut();
  updateUserChrome();
  if (isEnvConfigured()) showAuthScreen('login');
  showToast('Sesión cerrada');
}

function wireAuthForms() {
  const loginForm = document.getElementById('auth-login-form');
  const familyForm = document.getElementById('auth-family-form');

  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('auth-error');
    const btn = document.getElementById('auth-submit-btn');
    errEl.style.display = 'none';
    btn.disabled = true;
    btn.textContent = 'Entrando...';
    try {
      const email = document.getElementById('auth-email').value;
      const password = document.getElementById('auth-password').value;
      const session = await signInWithPassword(email, password);
      updateUserChrome();
      const memberships = await getUserWorkspaces(session.access_token);
      if (memberships.length > 0) {
        cloudCfg.workspaceId = memberships[0].workspace_id;
        saveCloudConfig(cloudCfg);
        hideAuthScreen();
        await syncWithCloud(false);
        showToast(`¡Bienvenido, ${session.user.email}!`);
      } else {
        showAuthScreen('family');
      }
    } catch (err) {
      errEl.textContent = err.message || 'No se pudo iniciar sesión';
      errEl.style.display = 'block';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Iniciar sesión';
    }
  });

  familyForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('auth-family-error');
    const btn = document.getElementById('auth-family-btn');
    errEl.style.display = 'none';
    btn.disabled = true;
    btn.textContent = 'Verificando código...';
    try {
      const code = document.getElementById('auth-family-code').value;
      const token = await getValidAccessToken();
      const wsId = await joinFamilyWorkspace(token, code);
      cloudCfg.workspaceId = wsId;
      saveCloudConfig(cloudCfg);
      hideAuthScreen();
      await syncWithCloud(false);
      showToast(`Vinculado al espacio familiar: ${wsId}`);
    } catch (err) {
      errEl.textContent = err.message || 'Código familiar incorrecto';
      errEl.style.display = 'block';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Vincularme a mi familia';
    }
  });

  document.getElementById('auth-family-logout')?.addEventListener('click', async () => {
    await signOut();
    updateUserChrome();
    showAuthScreen('login');
  });

  document.getElementById('btn-bio-unlock')?.addEventListener('click', () => {
    triggerBiometricUnlock();
  });

  document.getElementById('btn-bio-use-password')?.addEventListener('click', () => {
    showAuthScreen('login');
  });
}

async function bootAppWithAuth() {
  try {
    // 1) Hydrate from IndexedDB first for instant offline boot
    const idbRecord = await idbLoadState();
    const localTs = Date.parse(state.updatedAt || 0) || 0;
    const idbTs = idbRecord?.updatedAt ? Date.parse(idbRecord.updatedAt) || 0 : 0;
    if (idbRecord?.state && idbTs > localTs + 500) {
      state = {
        ...idbRecord.state,
        recurringBills: Array.isArray(idbRecord.state.recurringBills) ? idbRecord.state.recurringBills : [],
        updatedAt: idbRecord.updatedAt
      };
      saveState(state, true);
      syncFilterSelects();
      applyTheme();
      render();
    } else {
      idbSaveState(state);
    }

    pendingSyncCount = await getPendingSyncCount();
    updateSyncBadge();

    // 2) Auth Gate (only when Supabase env vars are configured)
    if (!isEnvConfigured()) {
      hideAuthScreen();
      return;
    }

    const session = getStoredSession();
    if (!session) {
      showAuthScreen('login');
      return;
    }

    // If Face ID / Touch ID quick-lock is enabled on this device, prompt biometric unlock!
    if (getBiometricConfig() && (await isBiometricAvailable())) {
      showAuthScreen('bio');
      // Try auto-prompting immediately (if OS requires tap, the button is already visible)
      triggerBiometricUnlock();
      return;
    }

    await completeAuthenticatedBoot();
  } catch (err) {
    console.warn('Boot auth/hydration notice:', err);
  }
}

init();
