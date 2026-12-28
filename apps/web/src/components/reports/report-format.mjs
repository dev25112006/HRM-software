const dateOnlyFields = new Set(['date', 'hireDate', 'startDate', 'endDate', 'effectiveDate', 'lastWorkingDate', 'probationEndDate', 'confirmationDate', 'exitDate', 'periodStart', 'periodEnd']);
const punchFields = /(?:checkInAt|checkOutAt|punchIn|punchOut)$/i;

function safeTimeZone(value) {
  try {
    const timeZone = typeof value === 'string' && value ? value : 'UTC';
    new Intl.DateTimeFormat('en', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
}

function dateText(date) {
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
}

function timestampText(date, timeZone) {
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone }).format(date).replace(/\b(am|pm)\b/i, (meridiem) => meridiem.toUpperCase());
}

function punchText(date, timeZone) {
  return new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone }).format(date);
}

function formatDate(value, field, timeZone) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  if (punchFields.test(field)) return punchText(date, timeZone);
  return dateOnlyFields.has(field) ? dateText(date) : timestampText(date, timeZone);
}

export function formatReportValue(value, field = '', requestedTimeZone = 'UTC') {
  if (value == null) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  const timeZone = safeTimeZone(requestedTimeZone);
  if (value instanceof Date) return formatDate(value, field, timeZone);
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value, 'date', 'UTC');
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) return formatDate(value, field, timeZone);
  if (field === 'actualWorkMinutes' && Number.isFinite(Number(value))) {
    const minutes = Math.max(0, Math.round(Number(value)));
    return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
  }
  if (Array.isArray(value)) return value.map((item) => formatReportValue(item, '', timeZone)).join(' · ');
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
          : formatReportValue(child, key, timeZone);
        return `${key.replace(/([A-Z])/g, ' $1')}: ${formatted}`;
      })
      .join(' · ');
  }
  if (typeof value === 'string' && /^(?:status|state|stage|employmentStatus|workLocation|priority|type)$/.test(field) && /^[A-Z][A-Z0-9_]*$/.test(value)) {
    return value.toLowerCase().replace(/(?:^|_)([a-z0-9])/g, (_, letter) => ` ${letter.toUpperCase()}`).trim();
  }
  return String(value);
}
