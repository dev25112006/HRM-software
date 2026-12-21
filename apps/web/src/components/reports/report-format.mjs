export function formatReportValue(value) {
  if (value == null) return '—';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '—' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(value);
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value)) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }
  if (Array.isArray(value)) return value.map(formatReportValue).join(' · ');
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    const currency = entries.find(([key, child]) => key === 'currency' && typeof child === 'string')?.[1];
    const moneyFields = new Set(['grossEarnings', 'deductions', 'netPay', 'totalAmount', 'amount']);
    return entries
      .map(([key, child]) => {
        const formatted = currency && moneyFields.has(key) && child != null && Number.isFinite(Number(child))
          ? new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(child))
          : formatReportValue(child);
        return `${key.replace(/([A-Z])/g, ' $1')}: ${formatted}`;
      })
      .join(' · ');
  }
  return String(value);
}
