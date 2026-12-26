export async function runReportDownload({ fetchFile, triggerDownload, onStart, onSuccess, onError, onFinish }) {
  try {
    onStart?.();
    const file = await fetchFile();
    if (!file?.blob || !file.blob.size || typeof file.filename !== 'string' || !file.filename) {
      throw new Error('The report export was empty or invalid. No file was downloaded.');
    }
    await triggerDownload(file);
    onSuccess?.(file);
    return true;
  } catch (cause) {
    onError?.(cause);
    return false;
  } finally {
    onFinish?.();
  }
}
