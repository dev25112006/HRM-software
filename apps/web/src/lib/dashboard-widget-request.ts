/** Build a widget URL while preserving query parameters already on its path. */
export function dashboardWidgetUrl(path: string, query: string): string {
  const separator = path.indexOf('?');
  const pathname = separator < 0 ? path : path.slice(0, separator);
  const params = new URLSearchParams(separator < 0 ? '' : path.slice(separator + 1));
  new URLSearchParams(query).forEach((value, key) => params.set(key, value));
  const search = params.toString();
  return search ? `${pathname}?${search}` : pathname;
}
