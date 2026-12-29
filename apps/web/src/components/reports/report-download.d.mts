export type ReportDownloadFile = { blob: Blob; filename: string };
export function runReportDownload(input: {
  fetchFile: () => Promise<ReportDownloadFile>;
  triggerDownload: (file: ReportDownloadFile) => void | Promise<void>;
  onStart?: () => void;
  onSuccess?: (file: ReportDownloadFile) => void;
  onError?: (cause: unknown) => void;
  onFinish?: () => void;
}): Promise<boolean>;
