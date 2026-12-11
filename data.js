// Finanzas Pro PWA — Base Data, Exact 2026 Seed & LocalStorage Persistence

export const STORAGE_KEY = 'finanzas_pro_pwa_state_v2';

export const MONTHS = [
  { index: 0, name: 'Enero', short: 'Ene' },
  { index: 1, name: 'Febrero', short: 'Feb' },
  { index: 2, name: 'Marzo', short: 'Mar' },
  { index: 3, name: 'Abril', short: 'Abr' },
  { index: 4, name: 'Mayo', short: 'May' },
  { index: 5, name: 'Junio', short: 'Jun' },
  { index: 6, name: 'Julio', short: 'Jul' },
  { index: 7, name: 'Agosto', short: 'Ago' },
  { index: 8, name: 'Septiembre', short: 'Sep' },
  { index: 9, name: 'Octubre', short: 'Oct' },
  { index: 10, name: 'Noviembre', short: 'Nov' },
  { index: 11, name: 'Diciembre', short: 'Dic' }
];

export const CATEGORY_COLORS = [
  '#6366F1', // Indigo
  '#10B981', // Emerald
  '#F59E0B', // Amber
  '#0EA5E9', // Sky
  '#8B5CF6', // Violet
  '#EC4899', // Pink
  '#F97316', // Orange
  '#14B8A6', // Teal
  '#EF4444', // Rose/Red
  '#64748B', // Slate
  '#84CC16', // Lime
  '#06B6D4'  // Cyan
];

export const CURRENCIES = [
  { code: 'CHF', label: 'CHF (Franco suizo)' },
  { code: 'EUR', label: 'EUR (€ Euro)' },
  { code: 'USD', label: 'USD ($ Dólar)' },
  { code: 'MXN', label: 'MXN ($ Peso mexicano)' },
  { code: 'COP', label: 'COP ($ Peso colombiano)' },
  { code: 'GBP', label: 'GBP (£ Libra)' }
];

export const FREQUENCIES = [
  { value: 'Puntual', label: 'Puntual (una vez)', months: 0, perYear: 0 },
  { value: 'Mensual', label: 'Mensual (cada mes)', months: 1, perYear: 12 },
  { value: 'Bimestral', label: 'Bimestral (cada 2 meses)', months: 2, perYear: 6 },
  { value: 'Trimestral', label: 'Trimestral (cada 3 meses)', months: 3, perYear: 4 },
  { value: 'Semestral', label: 'Semestral (cada 6 meses)', months: 6, perYear: 2 },
  { value: 'Anual', label: 'Anual (1 vez al año)', months: 12, perYear: 1 }
];

export function getFrequencyInfo(freq) {
  return FREQUENCIES.find((f) => f.value === freq) || FREQUENCIES[0];
}

export function getMonthlyEquivalent(amount, freq) {
  const info = getFrequencyInfo(freq);
  if (!info.months) return Number(amount) || 0;
  return (Number(amount) || 0) / info.months;
}

export function getAnnualEquivalent(amount, freq) {
  const info = getFrequencyInfo(freq);
  if (!info.perYear) return Number(amount) || 0;
  return (Number(amount) || 0) * info.perYear;
}

export function advanceDateByFrequency(dateStr, freq) {
  const info = getFrequencyInfo(freq);
  if (!info.months) return dateStr;
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return new Date().toISOString().slice(0, 10);
  const [y, m, d] = parts;
  const targetMonthIndex = m - 1 + info.months;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDay = new Date(targetYear, targetMonth + 1, 0).getDate();
  const clampedDay = Math.min(d, lastDay);
  const mm = String(targetMonth + 1).padStart(2, '0');
  const dd = String(clampedDay).padStart(2, '0');
  return `${targetYear}-${mm}-${dd}`;
}

export function generateRecurringDates(startDateStr, freq) {
  const info = getFrequencyInfo(freq);
  if (!info.months || !startDateStr) return [startDateStr];
  const parts = String(startDateStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return [startDateStr];
  const [startYear, startMonth, startDay] = parts;
  const dates = [];
  for (let mIdx = startMonth - 1; mIdx < 12; mIdx += info.months) {
    const lastDay = new Date(startYear, mIdx + 1, 0).getDate();
    const clampedDay = Math.min(startDay, lastDay);
    const mm = String(mIdx + 1).padStart(2, '0');
    const dd = String(clampedDay).padStart(2, '0');
    dates.push(`${startYear}-${mm}-${dd}`);
  }
  return dates.length > 0 ? dates : [startDateStr];
}

const DEFAULT_EXPENSE_CATEGORIES = [
  { name: 'Vivienda / Alquiler', block: 'Necesidades', monthlyBudget: 1650, color: '#6366F1' },
  { name: 'Supermercado', block: 'Necesidades', monthlyBudget: 550, color: '#10B981' },
  { name: 'Salud y Seguros', block: 'Necesidades', monthlyBudget: 450, color: '#0EA5E9' },
  { name: 'Transporte', block: 'Necesidades', monthlyBudget: 200, color: '#F59E0B' },
  { name: 'Servicios y Suscripciones', block: 'Necesidades', monthlyBudget: 130, color: '#8B5CF6' },
  { name: 'Mascotas', block: 'Necesidades', monthlyBudget: 110, color: '#14B8A6' },
  { name: 'Restaurantes y Ocio', block: 'Deseos', monthlyBudget: 280, color: '#EC4899' },
  { name: 'Compras / Hogar', block: 'Deseos', monthlyBudget: 220, color: '#F97316' },
  { name: 'Viajes', block: 'Deseos', monthlyBudget: 250, color: '#06B6D4' },
  { name: 'Otros Gastos', block: 'Deseos', monthlyBudget: 140, color: '#64748B' }
];

const DEFAULT_INCOME_CATEGORIES = [
  'Salario',
  'Freelance / Extra',
  'Inversiones / Dividendos',
  'Reembolsos',
  'Otros Ingresos'
];

const DEFAULT_PAYMENT_METHODS = [
  'Tarjeta Débito',
  'Tarjeta Crédito',
  'Transferencia',
  'TWINT / Móvil',
  'Efectivo'
];

const DEFAULT_GOALS_SEED = [
  { id: 'goal-1', name: 'Fondo de Emergencia', target: 15000, saved: 11250, dueDate: '2027-06', priority: 'Alta' },
  { id: 'goal-2', name: 'Viajes y Vacaciones', target: 4000, saved: 2600, dueDate: '2027-03', priority: 'Media' },
  { id: 'goal-3', name: 'Entrada Vivienda', target: 45000, saved: 18500, dueDate: '2028-12', priority: 'Alta' },
  { id: 'goal-4', name: 'Tecnología / Upgrade', target: 3500, saved: 2100, dueDate: '2027-09', priority: 'Baja' }
];

const DEFAULT_GOALS_EMPTY = DEFAULT_GOALS_SEED.map((g) => ({ ...g, saved: 0 }));

// Exact 2026 sample movements matching the workbook (66,050 Ingresos / 45,226 Gastos / 20,824 Balance)
function buildSeedMovements() {
  const raw = [
    // Enero
    ['2026-01-25', 'Ingreso', 'Salario', 5200, 'Transferencia', 'Nómina Enero', 'Pagado'],
    ['2026-01-01', 'Gasto', 'Vivienda / Alquiler', 1650, 'Transferencia', 'Alquiler apartamento', 'Pagado'],
    ['2026-01-03', 'Gasto', 'Salud y Seguros', 420, 'Transferencia', 'Seguro médico mensual', 'Pagado'],
    ['2026-01-05', 'Gasto', 'Servicios y Suscripciones', 118, 'Tarjeta Crédito', 'Fibra, móvil y suscripciones', 'Pagado'],
    ['2026-01-08', 'Gasto', 'Supermercado', 490, 'Tarjeta Débito', 'Compra mensual supermercado', 'Pagado'],
    ['2026-01-11', 'Gasto', 'Transporte', 140, 'Tarjeta Débito', 'Combustible y peajes', 'Pagado'],
    ['2026-01-14', 'Gasto', 'Mascotas', 85, 'TWINT / Móvil', 'Comida y cuidado mascotas', 'Pagado'],
    ['2026-01-18', 'Gasto', 'Restaurantes y Ocio', 180, 'TWINT / Móvil', 'Cenas y salidas', 'Pagado'],
    ['2026-01-21', 'Gasto', 'Compras / Hogar', 120, 'Tarjeta Crédito', 'Hogar y equipamiento', 'Pagado'],
    ['2026-01-27', 'Gasto', 'Otros Gastos', 60, 'Efectivo', 'Gastos varios del mes', 'Pagado'],
    // Febrero
    ['2026-02-25', 'Ingreso', 'Salario', 5200, 'Transferencia', 'Nómina Febrero', 'Pagado'],
    ['2026-02-12', 'Ingreso', 'Freelance / Extra', 550, 'Transferencia', 'Ingreso extra / proyecto', 'Pagado'],
    ['2026-02-01', 'Gasto', 'Vivienda / Alquiler', 1650, 'Transferencia', 'Alquiler apartamento', 'Pagado'],
    ['2026-02-03', 'Gasto', 'Salud y Seguros', 420, 'Transferencia', 'Seguro médico mensual', 'Pagado'],
    ['2026-02-05', 'Gasto', 'Servicios y Suscripciones', 118, 'Tarjeta Crédito', 'Fibra, móvil y suscripciones', 'Pagado'],
    ['2026-02-08', 'Gasto', 'Supermercado', 520, 'Tarjeta Débito', 'Compra mensual supermercado', 'Pagado'],
    ['2026-02-11', 'Gasto', 'Transporte', 130, 'Tarjeta Débito', 'Combustible y peajes', 'Pagado'],
    ['2026-02-14', 'Gasto', 'Mascotas', 95, 'TWINT / Móvil', 'Comida y cuidado mascotas', 'Pagado'],
    ['2026-02-18', 'Gasto', 'Restaurantes y Ocio', 240, 'TWINT / Móvil', 'Cenas y salidas', 'Pagado'],
    ['2026-02-21', 'Gasto', 'Compras / Hogar', 190, 'Tarjeta Crédito', 'Hogar y equipamiento', 'Pagado'],
    ['2026-02-27', 'Gasto', 'Otros Gastos', 45, 'Efectivo', 'Gastos varios del mes', 'Pagado'],
    // Marzo
    ['2026-03-25', 'Ingreso', 'Salario', 5200, 'Transferencia', 'Nómina Marzo', 'Pagado'],
    ['2026-03-01', 'Gasto', 'Vivienda / Alquiler', 1650, 'Transferencia', 'Alquiler apartamento', 'Pagado'],
    ['2026-03-03', 'Gasto', 'Salud y Seguros', 420, 'Transferencia', 'Seguro médico mensual', 'Pagado'],
    ['2026-03-05', 'Gasto', 'Servicios y Suscripciones', 118, 'Tarjeta Crédito', 'Fibra, móvil y suscripciones', 'Pagado'],
    ['2026-03-08', 'Gasto', 'Supermercado', 510, 'Tarjeta Débito', 'Compra mensual supermercado', 'Pagado'],
    ['2026-03-11', 'Gasto', 'Transporte', 165, 'Tarjeta Débito', 'Combustible y peajes', 'Pagado'],
    ['2026-03-14', 'Gasto', 'Mascotas', 80, 'TWINT / Móvil', 'Comida y cuidado mascotas', 'Pagado'],
    ['2026-03-18', 'Gasto', 'Restaurantes y Ocio', 210, 'TWINT / Móvil', 'Cenas y salidas', 'Pagado'],
    ['2026-03-21', 'Gasto', 'Compras / Hogar', 110, 'Tarjeta Crédito', 'Hogar y equipamiento', 'Pagado'],
    ['2026-03-23', 'Gasto', 'Viajes', 340, 'Tarjeta Crédito', 'Viaje / escapada', 'Pagado'],
    ['2026-03-27', 'Gasto', 'Otros Gastos', 70, 'Efectivo', 'Gastos varios del mes', 'Pagado'],
    // Abril
    ['2026-04-25', 'Ingreso', 'Salario', 5200, 'Transferencia', 'Nómina Abril', 'Pagado'],
    ['2026-04-12', 'Ingreso', 'Freelance / Extra', 300, 'Transferencia', 'Ingreso extra / proyecto', 'Pagado'],
    ['2026-04-01', 'Gasto', 'Vivienda / Alquiler', 1650, 'Transferencia', 'Alquiler apartamento', 'Pagado'],
    ['2026-04-03', 'Gasto', 'Salud y Seguros', 420, 'Transferencia', 'Seguro médico mensual', 'Pagado'],
    ['2026-04-05', 'Gasto', 'Servicios y Suscripciones', 118, 'Tarjeta Crédito', 'Fibra, móvil y suscripciones', 'Pagado'],
    ['2026-04-08', 'Gasto', 'Supermercado', 480, 'Tarjeta Débito', 'Compra mensual supermercado', 'Pagado'],
    ['2026-04-11', 'Gasto', 'Transporte', 150, 'Tarjeta Débito', 'Combustible y peajes', 'Pagado'],
    ['2026-04-14', 'Gasto', 'Mascotas', 105, 'TWINT / Móvil', 'Comida y cuidado mascotas', 'Pagado'],
    ['2026-04-18', 'Gasto', 'Restaurantes y Ocio', 260, 'TWINT / Móvil', 'Cenas y salidas', 'Pagado'],
    ['2026-04-21', 'Gasto', 'Compras / Hogar', 150, 'Tarjeta Crédito', 'Hogar y equipamiento', 'Pagado'],
    ['2026-04-23', 'Gasto', 'Viajes', 420, 'Tarjeta Crédito', 'Viaje / escapada', 'Pagado'],
    ['2026-04-27', 'Gasto', 'Otros Gastos', 55, 'Efectivo', 'Gastos varios del mes', 'Pagado'],
    // Mayo
    ['2026-05-25', 'Ingreso', 'Salario', 5200, 'Transferencia', 'Nómina Mayo', 'Pagado'],
    ['2026-05-01', 'Gasto', 'Vivienda / Alquiler', 1650, 'Transferencia', 'Alquiler apartamento', 'Pagado'],
    ['2026-05-03', 'Gasto', 'Salud y Seguros', 420, 'Transferencia', 'Seguro médico mensual', 'Pagado'],
    ['2026-05-05', 'Gasto', 'Servicios y Suscripciones', 118, 'Tarjeta Crédito', 'Fibra, móvil y suscripciones', 'Pagado'],
    ['2026-05-08', 'Gasto', 'Supermercado', 530, 'Tarjeta Débito', 'Compra mensual supermercado', 'Pagado'],
    ['2026-05-11', 'Gasto', 'Transporte', 175, 'Tarjeta Débito', 'Combustible y peajes', 'Pagado'],
    ['2026-05-14', 'Gasto', 'Mascotas', 90, 'TWINT / Móvil', 'Comida y cuidado mascotas', 'Pagado'],
    ['2026-05-18', 'Gasto', 'Restaurantes y Ocio', 290, 'TWINT / Móvil', 'Cenas y salidas', 'Pagado'],
    ['2026-05-21', 'Gasto', 'Compras / Hogar', 230, 'Tarjeta Crédito', 'Hogar y equipamiento', 'Pagado'],
    ['2026-05-27', 'Gasto', 'Otros Gastos', 80, 'Efectivo', 'Gastos varios del mes', 'Pagado'],
    // Junio
    ['2026-06-25', 'Ingreso', 'Salario', 5200, 'Transferencia', 'Nómina Junio', 'Pagado'],
    ['2026-06-12', 'Ingreso', 'Freelance / Extra', 800, 'Transferencia', 'Ingreso extra / proyecto', 'Pagado'],
    ['2026-06-01', 'Gasto', 'Vivienda / Alquiler', 1650, 'Transferencia', 'Alquiler apartamento', 'Pagado'],
    ['2026-06-03', 'Gasto', 'Salud y Seguros', 420, 'Transferencia', 'Seguro médico mensual', 'Pagado'],
    ['2026-06-05', 'Gasto', 'Servicios y Suscripciones', 118, 'Tarjeta Crédito', 'Fibra, móvil y suscripciones', 'Pagado'],
    ['2026-06-08', 'Gasto', 'Supermercado', 560, 'Tarjeta Débito', 'Compra mensual supermercado', 'Pagado'],
    ['2026-06-11', 'Gasto', 'Transporte', 190, 'Tarjeta Débito', 'Combustible y peajes', 'Pagado'],
    ['2026-06-14', 'Gasto', 'Mascotas', 110, 'TWINT / Móvil', 'Comida y cuidado mascotas', 'Pagado'],
    ['2026-06-18', 'Gasto', 'Restaurantes y Ocio', 310, 'TWINT / Móvil', 'Cenas y salidas', 'Pagado'],
    ['2026-06-21', 'Gasto', 'Compras / Hogar', 160, 'Tarjeta Crédito', 'Hogar y equipamiento', 'Pagado'],
    ['2026-06-23', 'Gasto', 'Viajes', 580, 'Tarjeta Crédito', 'Viaje / escapada', 'Pagado'],
    ['2026-06-27', 'Gasto', 'Otros Gastos', 65, 'Efectivo', 'Gastos varios del mes', 'Pagado'],
    // Julio
    ['2026-07-25', 'Ingreso', 'Salario', 5200, 'Transferencia', 'Nómina Julio', 'Pagado'],
    ['2026-07-01', 'Gasto', 'Vivienda / Alquiler', 1650, 'Transferencia', 'Alquiler apartamento', 'Pagado'],
    ['2026-07-03', 'Gasto', 'Salud y Seguros', 420, 'Transferencia', 'Seguro médico mensual', 'Pagado'],
    ['2026-07-05', 'Gasto', 'Servicios y Suscripciones', 118, 'Tarjeta Crédito', 'Fibra, móvil y suscripciones', 'Pagado'],
    ['2026-07-08', 'Gasto', 'Supermercado', 505, 'Tarjeta Débito', 'Compra mensual supermercado', 'Pagado'],
    ['2026-07-11', 'Gasto', 'Transporte', 210, 'Tarjeta Débito', 'Combustible y peajes', 'Pagado'],
    ['2026-07-14', 'Gasto', 'Mascotas', 85, 'TWINT / Móvil', 'Comida y cuidado mascotas', 'Pagado'],
    ['2026-07-18', 'Gasto', 'Restaurantes y Ocio', 270, 'TWINT / Móvil', 'Cenas y salidas', 'Pagado'],
    ['2026-07-21', 'Gasto', 'Compras / Hogar', 140, 'Tarjeta Crédito', 'Hogar y equipamiento', 'Pagado'],
    ['2026-07-23', 'Gasto', 'Viajes', 620, 'Tarjeta Crédito', 'Viaje / escapada', 'Pagado'],
    ['2026-07-27', 'Gasto', 'Otros Gastos', 90, 'Efectivo', 'Gastos varios del mes', 'Pagado'],
    // Agosto
    ['2026-08-25', 'Ingreso', 'Salario', 5200, 'Transferencia', 'Nómina Agosto', 'Pagado'],
    ['2026-08-12', 'Ingreso', 'Freelance / Extra', 400, 'Transferencia', 'Ingreso extra / proyecto', 'Pagado'],
    ['2026-08-01', 'Gasto', 'Vivienda / Alquiler', 1650, 'Transferencia', 'Alquiler apartamento', 'Pagado'],
    ['2026-08-03', 'Gasto', 'Salud y Seguros', 420, 'Transferencia', 'Seguro médico mensual', 'Pagado'],
    ['2026-08-05', 'Gasto', 'Servicios y Suscripciones', 118, 'Tarjeta Crédito', 'Fibra, móvil y suscripciones', 'Pagado'],
    ['2026-08-08', 'Gasto', 'Supermercado', 540, 'Tarjeta Débito', 'Compra mensual supermercado', 'Pagado'],
    ['2026-08-11', 'Gasto', 'Transporte', 180, 'Tarjeta Débito', 'Combustible y peajes', 'Pagado'],
    ['2026-08-14', 'Gasto', 'Mascotas', 95, 'TWINT / Móvil', 'Comida y cuidado mascotas', 'Pagado'],
    ['2026-08-18', 'Gasto', 'Restaurantes y Ocio', 250, 'TWINT / Móvil', 'Cenas y salidas', 'Pagado'],
    ['2026-08-21', 'Gasto', 'Compras / Hogar', 260, 'Tarjeta Crédito', 'Hogar y equipamiento', 'Pagado'],
    ['2026-08-23', 'Gasto', 'Viajes', 290, 'Tarjeta Crédito', 'Viaje / escapada', 'Pagado'],
    ['2026-08-27', 'Gasto', 'Otros Gastos', 75, 'Efectivo', 'Gastos varios del mes', 'Pagado'],
    // Septiembre
    ['2026-09-25', 'Ingreso', 'Salario', 5200, 'Transferencia', 'Nómina Septiembre', 'Pagado'],
    ['2026-09-01', 'Gasto', 'Vivienda / Alquiler', 1650, 'Transferencia', 'Alquiler apartamento', 'Pagado'],
    ['2026-09-03', 'Gasto', 'Salud y Seguros', 420, 'Transferencia', 'Seguro médico mensual', 'Pagado'],
    ['2026-09-05', 'Gasto', 'Servicios y Suscripciones', 118, 'Tarjeta Crédito', 'Fibra, móvil y suscripciones', 'Pagado'],
    ['2026-09-08', 'Gasto', 'Supermercado', 515, 'Tarjeta Débito', 'Compra mensual supermercado', 'Pagado'],
    ['2026-09-11', 'Gasto', 'Transporte', 155, 'Tarjeta Débito', 'Combustible y peajes', 'Pagado'],
    ['2026-09-14', 'Gasto', 'Mascotas', 100, 'TWINT / Móvil', 'Comida y cuidado mascotas', 'Pagado'],
    ['2026-09-18', 'Gasto', 'Restaurantes y Ocio', 220, 'TWINT / Móvil', 'Cenas y salidas', 'Pagado'],
    ['2026-09-21', 'Gasto', 'Compras / Hogar', 175, 'Tarjeta Crédito', 'Hogar y equipamiento', 'Pagado'],
    ['2026-09-27', 'Gasto', 'Otros Gastos', 50, 'Efectivo', 'Gastos varios del mes', 'Pagado'],
    // Octubre
    ['2026-10-25', 'Ingreso', 'Salario', 5200, 'Transferencia', 'Nómina Octubre', 'Pagado'],
    ['2026-10-12', 'Ingreso', 'Freelance / Extra', 650, 'Transferencia', 'Ingreso extra / proyecto', 'Pagado'],
    ['2026-10-01', 'Gasto', 'Vivienda / Alquiler', 1650, 'Transferencia', 'Alquiler apartamento', 'Pagado'],
    ['2026-10-03', 'Gasto', 'Salud y Seguros', 420, 'Transferencia', 'Seguro médico mensual', 'Pagado'],
    ['2026-10-05', 'Gasto', 'Servicios y Suscripciones', 118, 'Tarjeta Crédito', 'Fibra, móvil y suscripciones', 'Pagado'],
    ['2026-10-08', 'Gasto', 'Supermercado', 535, 'Tarjeta Débito', 'Compra mensual supermercado', 'Pagado'],
    ['2026-10-11', 'Gasto', 'Transporte', 160, 'Tarjeta Débito', 'Combustible y peajes', 'Pagado'],
    ['2026-10-14', 'Gasto', 'Mascotas', 90, 'TWINT / Móvil', 'Comida y cuidado mascotas', 'Pagado'],
    ['2026-10-18', 'Gasto', 'Restaurantes y Ocio', 235, 'TWINT / Móvil', 'Cenas y salidas', 'Pagado'],
    ['2026-10-21', 'Gasto', 'Compras / Hogar', 210, 'Tarjeta Crédito', 'Hogar y equipamiento', 'Pagado'],
    ['2026-10-23', 'Gasto', 'Viajes', 220, 'Tarjeta Crédito', 'Viaje / escapada', 'Pagado'],
    ['2026-10-27', 'Gasto', 'Otros Gastos', 85, 'Efectivo', 'Gastos varios del mes', 'Pagado'],
    // Noviembre
    ['2026-11-25', 'Ingreso', 'Salario', 5200, 'Transferencia', 'Nómina Noviembre', 'Pagado'],
    ['2026-11-01', 'Gasto', 'Vivienda / Alquiler', 1650, 'Transferencia', 'Alquiler apartamento', 'Pagado'],
    ['2026-11-03', 'Gasto', 'Salud y Seguros', 420, 'Transferencia', 'Seguro médico mensual', 'Pagado'],
    ['2026-11-05', 'Gasto', 'Servicios y Suscripciones', 118, 'Tarjeta Crédito', 'Fibra, móvil y suscripciones', 'Pagado'],
    ['2026-11-08', 'Gasto', 'Supermercado', 550, 'Tarjeta Débito', 'Compra mensual supermercado', 'Pagado'],
    ['2026-11-11', 'Gasto', 'Transporte', 170, 'Tarjeta Débito', 'Combustible y peajes', 'Pagado'],
    ['2026-11-14', 'Gasto', 'Mascotas', 115, 'TWINT / Móvil', 'Comida y cuidado mascotas', 'Pagado'],
    ['2026-11-18', 'Gasto', 'Restaurantes y Ocio', 275, 'TWINT / Móvil', 'Cenas y salidas', 'Pagado'],
    ['2026-11-21', 'Gasto', 'Compras / Hogar', 340, 'Tarjeta Crédito', 'Hogar y equipamiento', 'Pagado'],
    ['2026-11-27', 'Gasto', 'Otros Gastos', 110, 'Efectivo', 'Gastos varios del mes', 'Pagado'],
    // Diciembre
    ['2026-12-25', 'Ingreso', 'Salario', 5200, 'Transferencia', 'Nómina Diciembre', 'Pagado'],
    ['2026-12-12', 'Ingreso', 'Freelance / Extra', 950, 'Transferencia', 'Ingreso extra / proyecto', 'Pagado'],
    ['2026-12-01', 'Gasto', 'Vivienda / Alquiler', 1650, 'Transferencia', 'Alquiler apartamento', 'Pagado'],
    ['2026-12-03', 'Gasto', 'Salud y Seguros', 420, 'Transferencia', 'Seguro médico mensual', 'Pendiente'],
    ['2026-12-05', 'Gasto', 'Servicios y Suscripciones', 118, 'Tarjeta Crédito', 'Fibra, móvil y suscripciones', 'Pagado'],
    ['2026-12-08', 'Gasto', 'Supermercado', 610, 'Tarjeta Débito', 'Compra mensual supermercado', 'Pagado'],
    ['2026-12-11', 'Gasto', 'Transporte', 195, 'Tarjeta Débito', 'Combustible y peajes', 'Pagado'],
    ['2026-12-14', 'Gasto', 'Mascotas', 105, 'TWINT / Móvil', 'Comida y cuidado mascotas', 'Pagado'],
    ['2026-12-18', 'Gasto', 'Restaurantes y Ocio', 380, 'TWINT / Móvil', 'Cenas y salidas', 'Pagado'],
    ['2026-12-21', 'Gasto', 'Compras / Hogar', 410, 'Tarjeta Crédito', 'Hogar y equipamiento', 'Pendiente'],
    ['2026-12-23', 'Gasto', 'Viajes', 450, 'Tarjeta Crédito', 'Viaje / escapada', 'Pagado'],
    ['2026-12-27', 'Gasto', 'Otros Gastos', 130, 'Efectivo', 'Gastos varios del mes', 'Pagado']
  ];

  return raw.map((item, idx) => ({
    id: `mov-${idx + 1}`,
    date: item[0],
    type: item[1],
    category: item[2],
    amount: item[3],
    method: item[4],
    description: item[5],
    status: item[6]
  }));
}

export function getDefaultState(withSeed = false) {
  return {
    settings: {
      currency: 'CHF',
      year: 2026,
      savingsRateTarget: 25,
      theme: 'light'
    },
    expenseCategories: DEFAULT_EXPENSE_CATEGORIES.map((c) => ({ ...c })),
    incomeCategories: [...DEFAULT_INCOME_CATEGORIES],
    paymentMethods: [...DEFAULT_PAYMENT_METHODS],
    goals: (withSeed ? DEFAULT_GOALS_SEED : DEFAULT_GOALS_EMPTY).map((g) => ({ ...g })),
    recurringBills: [],
    movements: withSeed ? buildSeedMovements() : []
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getDefaultState(false);
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.settings || !Array.isArray(parsed.movements)) {
      return getDefaultState(false);
    }
    if (!Array.isArray(parsed.recurringBills)) {
      parsed.recurringBills = [];
    }
    return parsed;
  } catch {
    return getDefaultState(false);
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.error('Error guardando en localStorage:', err);
  }
}

export function getMonthFromDate(dateStr) {
  if (!dateStr) return null;
  const parts = dateStr.split('-');
  if (parts.length < 2) return null;
  const m = parseInt(parts[1], 10) - 1;
  return MONTHS[m] ? MONTHS[m].name : null;
}

export function getYearFromDate(dateStr) {
  if (!dateStr) return null;
  const parts = dateStr.split('-');
  return parts[0] ? parseInt(parts[0], 10) : null;
}
