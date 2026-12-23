/**
 * Exact Decimal Arithmetic for Indian Rupee (INR) Gold Pricing.
 * Uses BigInt scaled by 10^4 (SCALE = 10000n) to eliminate floating-point errors.
 */

const SCALE = 10000n;
const SCALE_DECIMALS = 4;

/**
 * Parse a numeric or string INR value (e.g. "1,35,000.50", 135000, "₹ 1,35,500")
 * into a scaled BigInt.
 */
function parseInr(input) {
  if (typeof input === 'bigint') return input;
  const cleaned = String(input)
    .replace(/₹/g, '')
    .replace(/INR/gi, '')
    .replace(/Rs\.?/gi, '')
    .replace(/,/g, '')
    .trim();

  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
    throw new Error(`Invalid INR numeric value: "${input}"`);
  }

  const negative = cleaned.startsWith('-');
  const abs = negative ? cleaned.slice(1) : cleaned;
  const [intPart, fracPart = ''] = abs.split('.');
  const paddedFrac = (fracPart + '0000').slice(0, SCALE_DECIMALS);
  const raw = BigInt(intPart) * SCALE + BigInt(paddedFrac);
  return negative ? -raw : raw;
}

/**
 * Divide a scaled BigInt by a positive integer (e.g. 10n for per-gram)
 * with round-half-up to the nearest scaled unit.
 */
function divExact(scaledValue, divisorInt) {
  const d = BigInt(divisorInt);
  if (d <= 0n) throw new Error('Divisor must be positive');
  const negative = scaledValue < 0n;
  const abs = negative ? -scaledValue : scaledValue;
  const quotient = abs / d;
  const remainder = abs % d;
  const rounded = remainder * 2n >= d ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

/**
 * Format a scaled BigInt as a fixed 2-decimal string (e.g. "135500.00").
 */
function toFixed2(scaledValue) {
  const negative = scaledValue < 0n;
  const abs = negative ? -scaledValue : scaledValue;
  // Round to 2 decimal places (scale 100 from 10000)
  const factor = 100n;
  const q = abs / factor;
  const r = abs % factor;
  const roundedPaise = r * 2n >= factor ? q + 1n : q;
  const rupees = roundedPaise / 100n;
  const paise = roundedPaise % 100n;
  return `${negative ? '-' : ''}${rupees}.${String(paise).padStart(2, '0')}`;
}

/**
 * Format a scaled BigInt using Indian numbering system (e.g. "1,35,500.00").
 */
function formatInrIndian(scaledValue, showDecimals = false) {
  const fixed = toFixed2(scaledValue);
  const negative = fixed.startsWith('-');
  const abs = negative ? fixed.slice(1) : fixed;
  const [intPart, fracPart] = abs.split('.');

  let formattedInt;
  if (intPart.length <= 3) {
    formattedInt = intPart;
  } else {
    const last3 = intPart.slice(-3);
    const rest = intPart.slice(0, -3);
    formattedInt = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3;
  }

  const dec = showDecimals || fracPart !== '00' ? `.${fracPart}` : '';
  return `${negative ? '-' : ''}₹${formattedInt}${dec}`;
}

/**
 * Compute full PC Bullion pricing breakdown from KDBullion 24K GST-inclusive price (per 10g)
 * and additional markup (per 10g).
 */
function computePricing(sourcePer10gInput, markupPer10gInput) {
  const source10g = parseInr(sourcePer10gInput);
  const markup10g = parseInr(markupPer10gInput);
  const final10g = source10g + markup10g;
  const source1g = divExact(source10g, 10);
  const markup1g = divExact(markup10g, 10);
  const final1g = divExact(final10g, 10);

  return {
    sourcePer10g: toFixed2(source10g),
    markupPer10g: toFixed2(markup10g),
    finalPer10g: toFixed2(final10g),
    sourcePer1g: toFixed2(source1g),
    markupPer1g: toFixed2(markup1g),
    finalPer1g: toFixed2(final1g),
    formatted: {
      sourcePer10g: formatInrIndian(source10g),
      markupPer10g: formatInrIndian(markup10g),
      finalPer10g: formatInrIndian(final10g),
      sourcePer1g: formatInrIndian(source1g, true),
      markupPer1g: formatInrIndian(markup1g, true),
      finalPer1g: formatInrIndian(final1g, true),
    },
  };
}

module.exports = {
  SCALE,
  parseInr,
  divExact,
  toFixed2,
  formatInrIndian,
  computePricing,
};
