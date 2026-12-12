function isWindowsEngineRenameLock(output) {
  return /EPERM[\s\S]{0,1000}rename[\s\S]{0,1000}query_engine-windows\.dll\.node/i.test(output);
}

async function runWithWindowsEngineRetry({
  run,
  isWindows = process.platform === 'win32',
  delaysMs = [500, 1500],
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onAttempt = () => undefined,
  onRetry = () => undefined,
  onExhausted = () => undefined,
}) {
  const maxAttempts = delaysMs.length + 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const result = await run();
    onAttempt(result, attempt, maxAttempts);
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}\n${result.error?.message ?? ''}`;
    if (!result.error && result.status === 0) return 0;

    if (isWindows && isWindowsEngineRenameLock(output)) {
      if (attempt < maxAttempts) {
        const delay = delaysMs[attempt - 1];
        onRetry(attempt, maxAttempts, delay);
        await wait(delay);
        continue;
      }
      onExhausted(maxAttempts);
    }
    return result.status ?? 1;
  }
  return 1;
}

module.exports = { isWindowsEngineRenameLock, runWithWindowsEngineRetry };
