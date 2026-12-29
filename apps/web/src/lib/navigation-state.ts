function normalizedPath(path: string): string {
  const withoutQueryOrHash = path.split(/[?#]/, 1)[0] || '/';
  const withLeadingSlash = withoutQueryOrHash.startsWith('/') ? withoutQueryOrHash : `/${withoutQueryOrHash}`;
  return withLeadingSlash.length > 1 ? withLeadingSlash.replace(/\/+$/, '') : withLeadingSlash;
}

function containsPath(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

export function isActiveNavigationPath(pathname: string, href: string, navigationHrefs: readonly string[]): boolean {
  const current = normalizedPath(pathname);
  const target = normalizedPath(href);
  if (!containsPath(current, target)) return false;

  const deepestMatch = navigationHrefs
    .map(normalizedPath)
    .filter((candidate) => containsPath(current, candidate))
    .sort((left, right) => right.length - left.length)[0];

  return deepestMatch === target;
}
