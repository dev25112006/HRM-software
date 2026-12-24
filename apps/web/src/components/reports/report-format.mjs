export function formatReportValue(value, field = '') {
  if (value == null) return '—';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '—' : /(?:checkInAt|checkOutAt|punchIn|punchOut|time)$/i.test(field) ? new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: true }).format(value) : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(value);
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) {
    if (/(?:checkInAt|checkOutAt|punchIn|punchOut|time)$/i.test(field)) return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(value));
    return value.slice(0, 10);
  }
  if (Array.isArray(value)) return value.map((item) => formatReportValue(item)).join(' · ');
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    const firstName = entries.find(([key]) => key === 'firstName')?.[1];
    const lastName = entries.find(([key]) => key === 'lastName')?.[1];
    if (typeof firstName === 'string' || typeof lastName === 'string') return [firstName, lastName].filter((part) => typeof part === 'string' && part.trim()).join(' ') || '—';
    const currency = entries.find(([key, child]) => key === 'currency' && typeof child === 'string')?.[1];
    const moneyFields = new Set(['grossEarnings', 'deductions', 'netPay', 'totalAmount', 'amount']);
    return entries
      .filter(([key]) => key !== 'firstName' && key !== 'lastName')
      .map(([key, child]) => {
        const formatted = currency && moneyFields.has(key) && child != null && Number.isFinite(Number(child))
          ? new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(child))
          : formatReportValue(child, key);
        return `${key.replace(/([A-Z])/g, ' $1')}: ${formatted}`;
      })
      .filter(Boolean)
      .join(' · ');
  }
  return String(value);
}
