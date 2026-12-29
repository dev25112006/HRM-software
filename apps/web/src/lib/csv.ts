const UTF8_BOM = '\uFEFF';

export function createUtf8CsvBlob(csv: string): Blob {
  return new Blob([UTF8_BOM, csv], { type: 'text/csv;charset=utf-8' });
}
