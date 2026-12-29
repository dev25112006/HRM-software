export const COMMON_CURRENCIES = [
  { code: 'INR', symbol: '₹', name: 'Indian Rupee' },
  { code: 'USD', symbol: '$', name: 'US Dollar' },
  { code: 'EUR', symbol: '€', name: 'Euro' },
  { code: 'GBP', symbol: '£', name: 'British Pound' },
  { code: 'AED', symbol: 'د.إ', name: 'UAE Dirham' },
  { code: 'AUD', symbol: 'A$', name: 'Australian Dollar' },
  { code: 'BRL', symbol: 'R$', name: 'Brazilian Real' },
  { code: 'CAD', symbol: 'C$', name: 'Canadian Dollar' },
  { code: 'CHF', symbol: 'CHF', name: 'Swiss Franc' },
  { code: 'CNY', symbol: 'CN¥', name: 'Chinese Yuan' },
  { code: 'DKK', symbol: 'kr', name: 'Danish Krone' },
  { code: 'HKD', symbol: 'HK$', name: 'Hong Kong Dollar' },
  { code: 'JPY', symbol: '¥', name: 'Japanese Yen' },
  { code: 'KRW', symbol: '₩', name: 'South Korean Won' },
  { code: 'MXN', symbol: 'MX$', name: 'Mexican Peso' },
  { code: 'NOK', symbol: 'kr', name: 'Norwegian Krone' },
  { code: 'NZD', symbol: 'NZ$', name: 'New Zealand Dollar' },
  { code: 'SEK', symbol: 'kr', name: 'Swedish Krona' },
  { code: 'SGD', symbol: 'S$', name: 'Singapore Dollar' },
  { code: 'ZAR', symbol: 'R', name: 'South African Rand' },
] as const;

const currencySymbols: Record<string, string> = Object.fromEntries(COMMON_CURRENCIES.map(({ code, symbol }) => [code, symbol ?? code]));

export function currencyLabel(currency: string): string {
  const item = COMMON_CURRENCIES.find(({ code }) => code === currency);
  return item ? `${item.symbol} — ${item.name}` : currencySymbols[currency] ? `${currencySymbols[currency]} — ${currency}` : currency;
}

export function formatCurrency(amount: number | string, currency: string): string {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return `${currencySymbols[currency] ?? currency} ${amount}`;
  try {
    const options: Intl.NumberFormatOptions = { style: 'currency', currency, currencyDisplay: 'symbol' };
    if (currency === 'INR') {
      options.minimumFractionDigits = 2;
      options.maximumFractionDigits = 2;
    }
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : undefined, options).format(numericAmount);
  } catch {
    return `${currencySymbols[currency] ?? currency} ${numericAmount.toFixed(2)}`;
  }
}
