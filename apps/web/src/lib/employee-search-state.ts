/** A response may update the directory only while it belongs to the latest query. */
export function isCurrentEmployeeSearchRequest(requestVersion: number, currentVersion: number): boolean {
  return requestVersion === currentVersion;
}
