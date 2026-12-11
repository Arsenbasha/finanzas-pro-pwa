// Finanzas Pro PWA — Interactive Zero-Dependency SVG Charts

function fmtNum(n) {
  return new Intl.NumberFormat('es-ES', { useGrouping: 'always', maximumFractionDigits: 0 }).format(Math.round(n || 0));
}

function fmtCompact(n) {
  const abs = Math.abs(n);
  if (abs >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (abs >= 1000) return (n / 1000).toFixed(abs >= 10000 ? 0 : 1) + 'k';
  return String(Math.round(n));
}

function ensureTooltip() {
  let tip = document.getElementById('chart-tooltip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'chart-tooltip';
    tip.className = 'chart-tooltip';
    document.body.appendChild(tip);
  }
  return tip;
}

function showTooltip(e, html) {
  const tip = ensureTooltip();
  tip.innerHTML = html;
  tip.classList.add('visible');
  const pad = 14;
  const rect = tip.getBoundingClientRect();
  let x = e.clientX + pad;
  let y = e.clientY - rect.height - 10;
  if (x + rect.width > window.innerWidth - 10) x = e.clientX - rect.width - pad;
  if (y < 10) y = e.clientY + pad;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}

function hideTooltip() {
  const tip = document.getElementById('chart-tooltip');
  if (tip) tip.classList.remove('visible');
}

export function renderCashflowBarChart(container, monthlyData, currency) {
  if (!container) return;
  const W = 560;
  const H = 240;
  const pad = { top: 20, right: 14, bottom: 32, left: 46 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const maxVal = Math.max(
    100,
    ...monthlyData.map((d) => Math.max(d.income, d.expense))
  );
  const niceMax = Math.ceil(maxVal / 1000) * 1000 || 1000;
  const ticks = 4;

  let gridHtml = '';
  for (let i = 0; i <= ticks; i++) {
    const val = (niceMax / ticks) * i;
    const y = pad.top + plotH - (val / niceMax) * plotH;
    gridHtml += `
      <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" class="chart-grid-line"/>
      <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" class="chart-axis-text">${fmtCompact(val)}</text>
    `;
  }

  const groupW = plotW / monthlyData.length;
  const barW = Math.min(14, groupW * 0.34);
  const gap = 3;

  let barsHtml = '';
  monthlyData.forEach((d, idx) => {
    const cx = pad.left + idx * groupW + groupW / 2;
    const incH = (d.income / niceMax) * plotH;
    const expH = (d.expense / niceMax) * plotH;
    const incY = pad.top + plotH - incH;
    const expY = pad.top + plotH - expH;

    barsHtml += `
      <g class="bar-group" data-idx="${idx}">
        <rect x="${cx - groupW / 2}" y="${pad.top}" width="${groupW}" height="${plotH}" fill="transparent" class="bar-hit"/>
        <rect x="${cx - barW - gap / 2}" y="${incY}" width="${barW}" height="${Math.max(0, incH)}" rx="3" fill="#10B981" class="chart-bar"/>
        <rect x="${cx + gap / 2}" y="${expY}" width="${barW}" height="${Math.max(0, expH)}" rx="3" fill="#6366F1" class="chart-bar"/>
        <text x="${cx}" y="${H - 10}" text-anchor="middle" class="chart-axis-text">${d.short}</text>
      </g>
    `;
  });

  container.innerHTML = `
    <div class="chart-legend-inline">
      <span><i style="background:#10B981"></i>Ingresos</span>
      <span><i style="background:#6366F1"></i>Gastos</span>
    </div>
    <svg viewBox="0 0 ${W} ${H}" class="svg-chart" role="img" aria-label="Flujo de caja mensual">
      ${gridHtml}
      ${barsHtml}
    </svg>
  `;

  container.querySelectorAll('.bar-group').forEach((g) => {
    const idx = Number(g.dataset.idx);
    const d = monthlyData[idx];
    const bal = d.income - d.expense;
    const balClass = bal >= 0 ? 'pos' : 'neg';
    const html = `
      <div class="tip-title">${d.month}</div>
      <div class="tip-row"><span>Ingresos:</span><strong>${fmtNum(d.income)} ${currency}</strong></div>
      <div class="tip-row"><span>Gastos:</span><strong>${fmtNum(d.expense)} ${currency}</strong></div>
      <div class="tip-row tip-sep"><span>Balance:</span><strong class="${balClass}">${bal >= 0 ? '+' : ''}${fmtNum(bal)} ${currency}</strong></div>
    `;
    g.addEventListener('mousemove', (e) => showTooltip(e, html));
    g.addEventListener('mouseleave', hideTooltip);
  });
}

export function renderSavingsAreaChart(container, monthlyData, currency) {
  if (!container) return;
  const W = 560;
  const H = 240;
  const pad = { top: 20, right: 18, bottom: 32, left: 50 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const vals = monthlyData.map((d) => d.cumulativeSavings);
  const minVal = Math.min(0, ...vals);
  const maxVal = Math.max(100, ...vals);
  const range = Math.max(1, maxVal - minVal);
  const ticks = 4;

  let gridHtml = '';
  for (let i = 0; i <= ticks; i++) {
    const val = minVal + (range / ticks) * i;
    const y = pad.top + plotH - ((val - minVal) / range) * plotH;
    gridHtml += `
      <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" class="chart-grid-line"/>
      <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" class="chart-axis-text">${fmtCompact(val)}</text>
    `;
  }

  const stepX = plotW / Math.max(1, monthlyData.length - 1);
  const pts = monthlyData.map((d, idx) => ({
    x: pad.left + idx * stepX,
    y: pad.top + plotH - ((d.cumulativeSavings - minVal) / range) * plotH,
    d
  }));

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const baseY = pad.top + plotH;
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${baseY} L ${pts[0].x.toFixed(1)} ${baseY} Z`;

  const dotsHtml = pts
    .map(
      (p, idx) => `
      <g class="area-pt" data-idx="${idx}">
        <circle cx="${p.x}" cy="${p.y}" r="12" fill="transparent"/>
        <circle cx="${p.x}" cy="${p.y}" r="4" fill="#6366F1" stroke="#FFFFFF" stroke-width="2" class="chart-dot"/>
        <text x="${p.x}" y="${H - 10}" text-anchor="middle" class="chart-axis-text">${p.d.short}</text>
      </g>
    `
    )
    .join('');

  container.innerHTML = `
    <div class="chart-legend-inline">
      <span><i style="background:#6366F1"></i>Ahorro Acumulado (${currency})</span>
    </div>
    <svg viewBox="0 0 ${W} ${H}" class="svg-chart" role="img" aria-label="Evolución del ahorro acumulado">
      <defs>
        <linearGradient id="savingsAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#6366F1" stop-opacity="0.34"/>
          <stop offset="100%" stop-color="#6366F1" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      ${gridHtml}
      <path d="${areaPath}" fill="url(#savingsAreaGrad)"/>
      <path d="${linePath}" fill="none" stroke="#6366F1" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
      ${dotsHtml}
    </svg>
  `;

  container.querySelectorAll('.area-pt').forEach((g) => {
    const idx = Number(g.dataset.idx);
    const d = monthlyData[idx];
    const html = `
      <div class="tip-title">${d.month}</div>
      <div class="tip-row"><span>Ahorro del mes:</span><strong>${d.balance >= 0 ? '+' : ''}${fmtNum(d.balance)} ${currency}</strong></div>
      <div class="tip-row tip-sep"><span>Acumulado:</span><strong class="pos">${fmtNum(d.cumulativeSavings)} ${currency}</strong></div>
    `;
    g.addEventListener('mousemove', (e) => showTooltip(e, html));
    g.addEventListener('mouseleave', hideTooltip);
  });
}

export function renderCategoryDonutChart(container, categoryData, currency) {
  if (!container) return;
  const nonZero = categoryData.filter((c) => c.actual > 0).sort((a, b) => b.actual - a.actual);
  const total = nonZero.reduce((sum, c) => sum + c.actual, 0);

  if (total <= 0) {
    container.innerHTML = `<div class="empty-chart">Sin gastos registrados en el período seleccionado.</div>`;
    return;
  }

  const size = 210;
  const cx = size / 2;
  const cy = size / 2;
  const r = 74;
  const strokeW = 28;
  const circumference = 2 * Math.PI * r;

  let offset = 0;
  const slicesHtml = nonZero
    .map((c, idx) => {
      const pct = c.actual / total;
      const dash = pct * circumference;
      const slice = `
        <circle
          cx="${cx}"
          cy="${cy}"
          r="${r}"
          fill="none"
          stroke="${c.color}"
          stroke-width="${strokeW}"
          stroke-dasharray="${dash.toFixed(2)} ${(circumference - dash).toFixed(2)}"
          stroke-dashoffset="${(-offset).toFixed(2)}"
          transform="rotate(-90 ${cx} ${cy})"
          class="donut-slice"
          data-idx="${idx}"
        />
      `;
      offset += dash;
      return slice;
    })
    .join('');

  const legendHtml = nonZero
    .slice(0, 8)
    .map((c, idx) => {
      const pct = ((c.actual / total) * 100).toFixed(1);
      return `
        <div class="donut-legend-item" data-idx="${idx}">
          <span class="donut-dot" style="background:${c.color}"></span>
          <span class="donut-name">${c.name}</span>
          <span class="donut-pct">${pct}%</span>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="donut-layout">
      <div class="donut-svg-wrap">
        <svg viewBox="0 0 ${size} ${size}" class="donut-svg" role="img" aria-label="Distribución de gastos">
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--border)" stroke-width="${strokeW}"/>
          ${slicesHtml}
        </svg>
        <div class="donut-center">
          <span class="donut-center-label">Total Gastos</span>
          <strong class="donut-center-val">${fmtNum(total)}</strong>
          <span class="donut-center-cur">${currency}</span>
        </div>
      </div>
      <div class="donut-legend">${legendHtml}</div>
    </div>
  `;

  container.querySelectorAll('.donut-slice, .donut-legend-item').forEach((el) => {
    const idx = Number(el.dataset.idx);
    const c = nonZero[idx];
    const pct = ((c.actual / total) * 100).toFixed(1);
    const html = `
      <div class="tip-title">${c.name}</div>
      <div class="tip-row"><span>Gasto Real:</span><strong>${fmtNum(c.actual)} ${currency}</strong></div>
      <div class="tip-row"><span>Participación:</span><strong>${pct}%</strong></div>
    `;
    el.addEventListener('mousemove', (e) => showTooltip(e, html));
    el.addEventListener('mouseleave', hideTooltip);
  });
}
