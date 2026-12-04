export const SECTOR_COLORS: Record<string, string> = {
  Technology: '#a78bfa',
  'Financial Services': '#60a5fa',
  Financials: '#60a5fa',
  Healthcare: '#34d399',
  Energy: '#f59e0b',
  'Consumer Cyclical': '#fb7185',
  'Consumer Defensive': '#f97316',
  Industrials: '#94a3b8',
  'Communication Services': '#22d3ee',
  'Real Estate': '#84cc16',
  'Basic Materials': '#a3e635',
  Materials: '#a3e635',
  Utilities: '#facc15',
  Cash: '#2dd4bf',
  Other: '#71717a',
};

const FALLBACK_PALETTE = [
  '#38bdf8',
  '#c084fc',
  '#e879f9',
  '#fb923c',
  '#4ade80',
  '#818cf8',
  '#f472b6',
  '#eab308',
] as const;

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Returns the canonical hex color for a known sector, or a deterministic
 * fallback hex color for unrecognized sector names.
 */
export function getSectorColor(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return SECTOR_COLORS.Other;
  if (Object.prototype.hasOwnProperty.call(SECTOR_COLORS, trimmed)) {
    return SECTOR_COLORS[trimmed];
  }
  return FALLBACK_PALETTE[hashString(trimmed) % FALLBACK_PALETTE.length];
}
