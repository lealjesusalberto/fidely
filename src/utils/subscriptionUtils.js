// Utilidades para Gestión de Cobro por Resultados (% por Tarjeta Llena / Canje)
// Regla: Sin membresía mensual fija. Las tiendas aprobadas operan gratis desde el día 1.
// Fidely cobra un % configurable sobre el total de compras acumuladas en cada tarjeta llena / canje.
// Al alcanzar el tope de corte acumulado (ej. $15 USD), la tienda liquida su saldo por Pago Móvil a tasa BCV.

export const SUBSCRIPTION_PRICE_USD = 5.0; // Fallback legacy
export const DEFAULT_REDEMPTION_COMMISSION_PERCENT = 5.0; // 5% sobre compras acumuladas por tarjeta llena
export const DEFAULT_CREDIT_LIMIT_USD = 15.0; // Tope acumulado antes de corte
export const TRIAL_MONTHS = 0;
export const TRIAL_DAYS = 0;

/**
 * Calcula la comisión que corresponde a Fidely cuando se completa una tarjeta / canje.
 */
export function calculateRedemptionCommission({
  store = {},
  stampsCount = 6,
  config = {},
  clientPurchases = []
}) {
  const safeStamps = Math.max(1, parseInt(stampsCount, 10) || parseInt(store?.stampsTarget, 10) || 6);
  const commissionPercent = parseFloat(
    store?.commissionPercent ?? config?.redemptionCommissionPercent ?? DEFAULT_REDEMPTION_COMMISSION_PERCENT
  ) || DEFAULT_REDEMPTION_COMMISSION_PERCENT;

  const minPerStamp = parseFloat(store?.minPurchaseUsd ?? store?.minPurchaseForStamp ?? 10) || 10;

  // Si hay compras reales recientes registradas en caja para ese cliente, sumar hasta `safeStamps` compras;
  // si solo sellaron por QR sin monto, usar el consumo mínimo garantizado por cada sello.
  let accumulatedSpendUsd = 0;
  if (Array.isArray(clientPurchases) && clientPurchases.length > 0) {
    const recent = clientPurchases.slice(0, safeStamps);
    const realSum = recent.reduce((sum, p) => sum + (parseFloat(p.netAmountUsd ?? p.amountUsd ?? 0) || 0), 0);
    const missingStamps = Math.max(0, safeStamps - recent.length);
    accumulatedSpendUsd = realSum + (missingStamps * minPerStamp);
  } else {
    accumulatedSpendUsd = safeStamps * minPerStamp;
  }

  accumulatedSpendUsd = parseFloat(Math.max(minPerStamp, accumulatedSpendUsd).toFixed(2));
  const commissionUsd = parseFloat((accumulatedSpendUsd * (commissionPercent / 100)).toFixed(2));

  return {
    stampsCount: safeStamps,
    accumulatedSpendUsd,
    commissionPercent,
    commissionUsd
  };
}

/**
 * Normaliza cualquier formato de fecha (Firestore Timestamp, ISO string, epoch) a Date.
 */
export function parseDateSafe(val) {
  if (!val) return null;
  if (typeof val?.toDate === 'function') {
    return val.toDate();
  }
  if (val?.seconds) {
    return new Date(val.seconds * 1000);
  }
  if (val?._seconds) {
    return new Date(val._seconds * 1000);
  }
  if (typeof val === 'number') {
    return new Date(val);
  }
  const d = new Date(val);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Calcula el estado de suscripción y acceso al dashboard para una tienda.
 * 
 * @param {Object} store - Objeto de la tienda
 * @param {Object} config - Configuración global de la plataforma
 * @param {Object} dolarRateInfo - Información de tasa de cambio oficial
 * @returns {Object} Detalles de suscripción, estado y bloqueo
 */
export function getStoreSubscriptionDetails(store, config = {}, dolarRateInfo = null) {
  const configuredTrialMonths = config?.storeTrialMonths !== undefined
    ? Math.max(0, parseInt(config.storeTrialMonths, 10) || 0)
    : TRIAL_MONTHS;
  const configuredTrialDays = Math.max(0, configuredTrialMonths * 30);
  const priceUsd = parseFloat(config?.subscriptionPriceUsd ?? SUBSCRIPTION_PRICE_USD) || 5.0;

  if (!store) {
    return {
      isBlocked: false,
      hasAccess: true,
      statusLabel: 'UNKNOWN',
      isInTrial: configuredTrialDays > 0,
      trialDaysRemaining: configuredTrialDays,
      trialMonths: configuredTrialMonths,
      isExempt: false,
      isPaidActive: false,
      priceUsd: priceUsd,
      rate: 1,
      priceVes: priceUsd,
      formattedVes: 'Bs. 0,00'
    };
  }

  const now = new Date();

  // 1. Fecha de Registro
  const createdAtDate = parseDateSafe(store.createdAt || store.registeredAt) || now;

  // 2. Fecha Límite de Prueba Gratuita:
  let trialEndsAtDate = parseDateSafe(store.trialEndsAt);

  // ¿Tiene extensión manual otorgada por el admin?
  const hasCustomAdminTrial = Boolean(store.customTrialEndsAt);

  // ¿Es una tienda antigua legítima de la promoción inicial de 90 días (3 meses)?
  // Estas tiendas tienen más de 30 días restantes o trialMonths >= 3 y no están en UNPAID
  const remainingMsRaw = trialEndsAtDate ? trialEndsAtDate.getTime() - now.getTime() : 0;
  const isLegacyLongTrial = !hasCustomAdminTrial && 
    store.subscriptionStatus !== 'UNPAID' && 
    !store.pendingSubscriptionPayment &&
    (
      (store.trialMonths !== undefined && parseInt(store.trialMonths, 10) >= 3) ||
      (remainingMsRaw > 35 * 24 * 60 * 60 * 1000)
    );

  // ¿La tienda no tiene derecho a prueba (requiere pago inmediato)?
  // Casos donde una tienda TIENE 0 DÍAS DE PRUEBA:
  // 1. Fue registrada explícitamente con trialMonths = 0
  // 2. O su subscriptionStatus es 'UNPAID'
  // 3. O tiene un pago reportado pendiente de aprobación (el comercio ya sabe que debe pagar)
  // 4. O la política global es 0 meses de prueba y la tienda NO tiene extensión manual ni es una tienda legacy de 90 días
  const isExplicitZeroTrial = 
    (store.trialMonths !== undefined && store.trialMonths !== null && parseInt(store.trialMonths, 10) === 0) ||
    store.subscriptionStatus === 'UNPAID' ||
    Boolean(store.pendingSubscriptionPayment) ||
    (configuredTrialMonths === 0 && !hasCustomAdminTrial && !isLegacyLongTrial);

  // ¿La tienda cuenta con una fecha de prueba futura previamente asignada válida?
  const hasValidFutureTrial = !isExplicitZeroTrial && trialEndsAtDate && trialEndsAtDate.getTime() > now.getTime();

  // Determinar meses de prueba a mostrar:
  const hasStoreTrialMonths = store.trialMonths !== undefined && store.trialMonths !== null && store.trialMonths !== '';
  const storeTrialMonths = isExplicitZeroTrial
    ? 0
    : (hasStoreTrialMonths ? Math.max(0, parseInt(store.trialMonths, 10) || 0) : configuredTrialMonths);

  if (isExplicitZeroTrial) {
    // Si la tienda no tiene prueba, su fecha límite vence de inmediato
    trialEndsAtDate = createdAtDate;
  } else if (hasValidFutureTrial) {
    // Tienda existente con prueba válida otorgada previamente: se preserva intacta su fecha de fin de prueba
  } else if (!hasCustomAdminTrial) {
    // Si la tienda debería tener prueba según la configuración global (> 0 meses) pero no la tiene o estaba corrupta:
    if (storeTrialMonths > 0) {
      const storeTrialDays = storeTrialMonths * 30;
      trialEndsAtDate = new Date(createdAtDate.getTime() + (storeTrialDays * 24 * 60 * 60 * 1000));
    } else {
      trialEndsAtDate = createdAtDate;
    }
  }

  // 3. Exención de Pago (Concedida manualmente por el Super Administrador)
  const isExempt = Boolean(store.subscriptionExempt);

  // 4. Modelo por Resultados (% por Tarjeta Llena / Canje)
  const commissionPercent = parseFloat(
    store.commissionPercent ?? config?.redemptionCommissionPercent ?? DEFAULT_REDEMPTION_COMMISSION_PERCENT
  ) || DEFAULT_REDEMPTION_COMMISSION_PERCENT;
  const creditLimitUsd = config?.commissionCreditLimitUsd !== undefined
    ? Math.max(0, parseFloat(config.commissionCreditLimitUsd) || 0)
    : DEFAULT_CREDIT_LIMIT_USD;

  const commissionOwedUsd = parseFloat(Math.max(0, parseFloat(store.commissionOwedUsd || 0) || 0).toFixed(2));
  const totalCommissionsPaidUsd = parseFloat(Math.max(0, parseFloat(store.totalCommissionsPaidUsd || 0) || 0).toFixed(2));
  const totalSalesGeneratedUsd = parseFloat(Math.max(0, parseFloat(store.totalSalesGeneratedUsd || 0) || 0).toFixed(2));
  const completedCardsCount = Math.max(0, parseInt(store.completedCardsCount || 0, 10) || 0);
  const commissionHistory = Array.isArray(store.commissionHistory) ? store.commissionHistory : [];

  const paidUntilDate = parseDateSafe(store.subscriptionPaidUntil);
  const isPaidActive = Boolean(!isExempt && commissionOwedUsd === 0);
  const msRemainingTrial = (trialEndsAtDate ? trialEndsAtDate.getTime() : createdAtDate.getTime()) - now.getTime();
  const isInTrial = false;
  const trialDaysRemaining = 0;

  // Bloqueo ÚNICAMENTE si excedió el tope de crédito acumulado sin liquidar (y no está exenta)
  const isBlocked = !isExempt && creditLimitUsd > 0 && commissionOwedUsd >= creditLimitUsd;
  const hasAccess = !isBlocked;

  let statusLabel = 'ACTIVE';
  if (isExempt) statusLabel = 'EXEMPT';
  else if (isBlocked) statusLabel = 'CUTOFF_DUE';
  else if (commissionOwedUsd > 0) statusLabel = 'OWED_OPEN';

  // 8. Cálculo de Monto a Liquidar en Bolívares (VES) a Tasa Oficial BCV
  const rate = parseFloat(
    dolarRateInfo?.rate ||
    config?.vesExchangeRate ||
    884.75
  ) || 1;

  const effectivePriceUsd = commissionOwedUsd;
  const priceVes = effectivePriceUsd * rate;
  const formattedVes = new Intl.NumberFormat('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(priceVes);

  // 9. Comprobante de pago pendiente de revisión
  const pendingPayment = store.pendingSubscriptionPayment || null;

  return {
    createdAt: createdAtDate,
    trialEndsAt: trialEndsAtDate,
    paidUntil: paidUntilDate,
    isExempt,
    isPaidActive,
    isInTrial,
    trialDaysRemaining,
    trialMonths: storeTrialMonths,
    isBlocked,
    hasAccess,
    statusLabel,
    priceUsd: effectivePriceUsd,
    rate,
    priceVes,
    formattedVes,
    pendingPayment,
    // Campos del nuevo modelo por resultados
    commissionPercent,
    creditLimitUsd,
    commissionOwedUsd,
    totalCommissionsPaidUsd,
    totalSalesGeneratedUsd,
    completedCardsCount,
    commissionHistory
  };
}

/**
 * Determina si el terminal POS / Dashboard de la tienda debe ser bloqueado por falta de pago.
 */
export function isStoreSubscriptionBlocked(store, config = {}) {
  if (!store) return false;
  // Las tiendas con exención o sin ID válido nunca se bloquean
  if (store.subscriptionExempt) return false;

  const details = getStoreSubscriptionDetails(store, config);
  return details.isBlocked;
}
