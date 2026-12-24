// web/health/health-factor.js
// Health factor and liquidation price visualization for borrowers.
// Computes loan health from on-chain collateral/debt and live price feed data,
// renders a color-coded risk gauge with numeric display, and dispatches an
// `ndi-notice-banner` warning when the health factor nears liquidation.

const DEFAULT_LIQUIDATION_THRESHOLD = 0.8; // 80% LTV triggers liquidation
const DEFAULT_WARNING_BUFFER = 0.25; // warn when HF within 25% of threshold
const DEFAULT_PRECISION = 2;

/**
 * Normalize a numeric-ish value (string, bigint, number) into a Number.
 * @param {*} value
 * @returns {number}
 */
function toNumber(value) {
  if (value === null || value === undefined) return NaN;
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  const n = Number(value);
  return n;
}

/**
 * Compute the health factor for a loan position.
 *
 * Health factor = (collateralValue * liquidationThreshold) / debtValue
 *
 * A health factor >= 1 means the position is healthy; < 1 means it is
 * eligible for liquidation.
 *
 * @param {object} params
 * @param {number|string|bigint} params.collateralAmount - amount of collateral
 * @param {number|string|bigint} params.collateralPrice - price per collateral unit
 * @param {number|string|bigint} params.debtAmount - amount of debt
 * @param {number|string|bigint} [params.debtPrice=1] - price per debt unit
 * @param {number} [params.liquidationThreshold=0.8] - LTV threshold (0..1)
 * @returns {{healthFactor: number, collateralValue: number, debtValue: number, liquidationThreshold: number}}
 */
function computeHealthFactor({
  collateralAmount,
  collateralPrice,
  debtAmount,
  debtPrice = 1,
  liquidationThreshold = DEFAULT_LIQUIDATION_THRESHOLD,
} = {}) {
  const cAmount = toNumber(collateralAmount);
  const cPrice = toNumber(collateralPrice);
  const dAmount = toNumber(debtAmount);
  const dPrice = toNumber(debtPrice);
  const threshold = toNumber(liquidationThreshold);

  const collateralValue = cAmount * cPrice;
  const debtValue = dAmount * dPrice;

  let healthFactor;
  if (!Number.isFinite(collateralValue) || !Number.isFinite(debtValue)) {
    healthFactor = NaN;
  } else if (debtValue <= 0) {
    // No debt => infinitely healthy.
    healthFactor = Infinity;
  } else {
    healthFactor = (collateralValue * threshold) / debtValue;
  }

  return {
    healthFactor,
    collateralValue,
    debtValue,
    liquidationThreshold: threshold,
  };
}

/**
 * Compute the price at which the position would be liquidated.
 *
 * Liquidation occurs when collateralValue * threshold == debtValue, i.e.
 * collateralPrice = debtValue / (collateralAmount * threshold).
 *
 * @param {object} params
 * @param {number|string|bigint} params.collateralAmount
 * @param {number|string|bigint} params.debtAmount
 * @param {number|string|bigint} [params.debtPrice=1]
 * @param {number} [params.liquidationThreshold=0.8]
 * @returns {number} liquidation price per collateral unit (Infinity if no debt)
 */
function computeLiquidationPrice({
  collateralAmount,
  debtAmount,
  debtPrice = 1,
  liquidationThreshold = DEFAULT_LIQUIDATION_THRESHOLD,
} = {}) {
  const cAmount = toNumber(collateralAmount);
  const dAmount = toNumber(debtAmount);
  const dPrice = toNumber(debtPrice);
  const threshold = toNumber(liquidationThreshold);

  const debtValue = dAmount * dPrice;
  if (!Number.isFinite(debtValue) || debtValue <= 0) return Infinity;
  if (!Number.isFinite(cAmount) || cAmount <= 0) return NaN;
  if (!Number.isFinite(threshold) || threshold <= 0) return NaN;

  return debtValue / (cAmount * threshold);
}

/**
 * Classify a health factor into a risk level.
 * @param {number} healthFactor
 * @param {number} [warningBuffer=0.25]
 * @returns {'safe'|'warning'|'danger'|'unknown'}
 */
function classifyRisk(healthFactor, warningBuffer = DEFAULT_WARNING_BUFFER) {
  if (!Number.isFinite(healthFactor)) {
    return healthFactor === Infinity ? 'safe' : 'unknown';
  }
  if (healthFactor < 1) return 'danger';
  if (healthFactor < 1 + warningBuffer) return 'warning';
  return 'safe';
}

/**
 * Map a risk level to a color.
 * @param {string} risk
 * @returns {string}
 */
function riskColor(risk) {
  switch (risk) {
    case 'danger':
      return '#d32f2f';
    case 'warning':
      return '#f9a825';
    case 'safe':
      return '#2e7d32';
    default:
      return '#757575';
  }
}

/**
 * Format a number for display.
 * @param {number} value
 * @param {number} [precision=2]
 * @returns {string}
 */
function formatNumber(value, precision = DEFAULT_PRECISION) {
  if (value === Infinity) return '∞';
  if (!Number.isFinite(value)) return '—';
  return value.toFixed(precision);
}

/**
 * Create a health factor visualization widget.
 *
 * @param {object} options
 * @param {HTMLElement} options.container - element to render into
 * @param {object} [options.position] - initial position data
 * @param {object} [options.priceFeed] - price feed with subscribe(cb) -> unsubscribe
 * @param {number} [options.liquidationThreshold=0.8]
 * @param {number} [options.warningBuffer=0.25]
 * @param {number} [options.precision=2]
 * @param {Function} [options.dispatchEvent] - custom event dispatcher (defaults to window.dispatchEvent)
 * @returns {{update: Function, destroy: Function, getState: Function}}
 */
function createHealthFactorWidget(options = {}) {
  const {
    container,
    position = {},
    priceFeed = null,
    liquidationThreshold = DEFAULT_LIQUIDATION_THRESHOLD,
    warningBuffer = DEFAULT_WARNING_BUFFER,
    precision = DEFAULT_PRECISION,
    dispatchEvent = (evt) => {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(evt);
      }
    },
  } = options;

  if (!container) {
    throw new Error('createHealthFactorWidget requires a container element');
  }

  let currentPosition = { ...position };
  let currentPrices = {};
  let unsubscribe = null;
  let lastWarningLevel = null;

  // Build DOM structure.
  const root = document.createElement('div');
  root.className = 'ndi-health-factor';

  const gauge = document.createElement('div');
  gauge.className = 'ndi-health-factor__gauge';
  gauge.setAttribute('role', 'meter');
  gauge.setAttribute('aria-valuemin', '0');
  gauge.setAttribute('aria-valuemax', '3');

  const gaugeFill = document.createElement('div');
  gaugeFill.className = 'ndi-health-factor__gauge-fill';
  gauge.appendChild(gaugeFill);

  const valueEl = document.createElement('div');
  valueEl.className = 'ndi-health-factor__value';

  const liquidationEl = document.createElement('div');
  liquidationEl.className = 'ndi-health-factor__liquidation';

  const riskEl = document.createElement('div');
  riskEl.className = 'ndi-health-factor__risk';

  root.appendChild(gauge);
  root.appendChild(valueEl);
  root.appendChild(liquidationEl);
  root.appendChild(riskEl);
  container.appendChild(root);

  function render() {
    const collateralPrice =
      currentPrices.collateralPrice !== undefined
        ? currentPrices.collateralPrice
        : currentPosition.collateralPrice;
    const debtPrice =
      currentPrices.debtPrice !== undefined
        ? currentPrices.debtPrice
        : currentPosition.debtPrice;

    const { healthFactor } = computeHealthFactor({
      collateralAmount: currentPosition.collateralAmount,
      collateralPrice,
      debtAmount: currentPosition.debtAmount,
      debtPrice,
      liquidationThreshold,
    });

    const liquidationPrice = computeLiquidationPrice({
      collateralAmount: currentPosition.collateralAmount,
      debtAmount: currentPosition.debtAmount,
      debtPrice,
      liquidationThreshold,
    });

    const risk = classifyRisk(healthFactor, warningBuffer);
    const color = riskColor(risk);

    // Gauge fill: clamp HF into [0, 3] for visual scale.
    const clamped = Number.isFinite(healthFactor)
      ? Math.max(0, Math.min(3, healthFactor))
      : healthFactor === Infinity
      ? 3
      : 0;
    const pct = (clamped / 3) * 100;

    gaugeFill.style.width = `${pct}%`;
    gaugeFill.style.backgroundColor = color;
    gauge.setAttribute('aria-valuenow', String(Number.isFinite(healthFactor) ? healthFactor : 0));

    valueEl.textContent = `Health Factor: ${formatNumber(healthFactor, precision)}`;
    liquidationEl.textContent = `Liquidation Price: ${formatNumber(liquidationPrice, precision)}`;
    riskEl.textContent = `Risk: ${risk.toUpperCase()}`;
    riskEl.style.color = color;

    // Dispatch warning banner when approaching liquidation threshold.
    const shouldWarn = risk === 'warning' || risk === 'danger';
    if (shouldWarn && lastWarningLevel !== risk) {
      lastWarningLevel = risk;
      const detail = {
        healthFactor,
        liquidationPrice,
        risk,
        message:
          risk === 'danger'
            ? 'Health factor below 1 — position is eligible for liquidation.'
            : 'Health factor is approaching the liquidation threshold.',
      };
      const evt =
        typeof CustomEvent === 'function'
          ? new CustomEvent('ndi-notice-banner', { detail })
          : { type: 'ndi-notice-banner', detail };
      dispatchEvent(evt);
    } else if (!shouldWarn) {
      lastWarningLevel = null;
    }

    return { healthFactor, liquidationPrice, risk };
  }

  function update(newPosition = {}, newPrices = {}) {
    currentPosition = { ...currentPosition, ...newPosition };
    currentPrices = { ...currentPrices, ...newPrices };
    return render();
  }

  function handlePriceUpdate(prices) {
    if (prices && typeof prices === 'object') {
      currentPrices = { ...currentPrices, ...prices };
    }
    render();
  }

  if (priceFeed && typeof priceFeed.subscribe === 'function') {
    unsubscribe = priceFeed.subscribe(handlePriceUpdate);
  }

  render();

  return {
    update,
    destroy() {
      if (typeof unsubscribe === 'function') unsubscribe();
      unsubscribe = null;
      if (root.parentNode) root.parentNode.removeChild(root);
    },
    getState() {
      return {
        position: { ...currentPosition },
        prices: { ...currentPrices },
      };
    },
  };
}

export {
  computeHealthFactor,
  computeLiquidationPrice,
  classifyRisk,
  riskColor,
  formatNumber,
  createHealthFactorWidget,
  DEFAULT_LIQUIDATION_THRESHOLD,
  DEFAULT_WARNING_BUFFER,
};