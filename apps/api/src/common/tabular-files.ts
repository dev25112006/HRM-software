import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { BadRequestException } from '@nestjs/common';

export type TableCell = string | number | boolean | null;
export type Table = { headers: string[]; rows: string[][] };
export type SpreadsheetTable = { headers: string[]; rows: TableCell[][] };
const MAX_EXPANDED_BYTES = 16 * 1024 * 1024;

export function csvCell(value: unknown): string {
  const text = value instanceof Date ? value.toISOString() : String(value ?? '');
  const safe = !(typeof value === 'number' && Number.isFinite(value)) && /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function renderCsv(table: SpreadsheetTable): Buffer {
  return Buffer.from(`\uFEFF${[table.headers, ...table.rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}`, 'utf8');
}

function xml(value: unknown): string {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return table;
})();
function crc32(bytes: Buffer): number { let c = 0xffffffff; for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function makeZip(files: Array<[string, string]>): Buffer {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [path, content] of files) {
    const name = Buffer.from(path), raw = Buffer.from(content), compressed = deflateRawSync(raw), crc = crc32(raw);
    const header = Buffer.alloc(30); header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0, 6); header.writeUInt16LE(8, 8); header.writeUInt32LE(crc, 14); header.writeUInt32LE(compressed.length, 18); header.writeUInt32LE(raw.length, 22); header.writeUInt16LE(name.length, 26);
    local.push(header, name, compressed);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0, 8); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(compressed.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(name.length, 28); dir.writeUInt32LE(offset, 42);
    central.push(dir, name); offset += header.length + name.length + compressed.length;
  }
  const centralBytes = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(centralBytes.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, centralBytes, end]);
}

export function renderXlsx(table: SpreadsheetTable, sheetName = 'Report'): Buffer {
  const allRows = [table.headers, ...table.rows];
  const widths = table.headers.map((header, column) => {
    const longest = allRows.reduce((maximum, row) => Math.max(maximum, String(row[column] ?? '').length), header.length);
    return Math.min(60, Math.max(12, longest + 2));
  });
  const columns = `<cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>`;
  const rows = allRows.map((row, r) => `<row r="${r + 1}">${row.map((cell, c) => {
    const reference = `${columnName(c)}${r + 1}`;
    const style = r === 0 ? ' s="1"' : '';
    if (typeof cell === 'number' && Number.isFinite(cell)) return `<c r="${reference}"${style}><v>${cell}</v></c>`;
    if (typeof cell === 'boolean') return `<c r="${reference}" t="b"${style}><v>${cell ? 1 : 0}</v></c>`;
    return `<c r="${reference}" t="inlineStr"${style}><is><t xml:space="preserve">${xml(cell)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const safeSheet = xml(sheetName.slice(0, 31).replace(/[\\/?*\[\]:]/g, ' '));
  return makeZip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${safeSheet}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs></styleSheet>'],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${columns}<sheetData>${rows}</sheetData></worksheet>`],
  ]);
}

function pdfText(value: string): string { return value.replace(/[^\x20-\x7e]/g, '?').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'); }
export function renderPdf(table: Table, title: string): Buffer {
  const first = table.rows[0] ?? [];
  const allLines = [title, `Organization: ${first[1] ?? 'All organizations'}`, `Generated at: ${first[2] ?? ''}`, `Selected filters: ${first[3] ?? 'None'}`, '', 'Metric / record | Value', ...table.rows.map((row) => `${row[4] ?? ''} | ${row[5] ?? ''}`)];
  const pages: string[][] = [];
  for (let i = 0; i < allLines.length; i += 45) pages.push(allLines.slice(i, i + 45));
  if (!pages.length) pages.push([title, 'No records']);
  const objects: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`];
  pages.forEach((lines, i) => {
    const pageId = 3 + i * 2, streamId = pageId + 1;
    const commands = ['BT', '/F1 10 Tf', '50 790 Td', '14 TL', ...lines.flatMap((line, index) => [index ? 'T*' : '', `(${pdfText(line.slice(0, 120))}) Tj`]).filter(Boolean), 'ET'].join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 ${3 + pages.length * 2} 0 R >> >> /Contents ${streamId} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(commands, 'latin1')} >>\nstream\n${commands}\nendstream`);
  });
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  let pdf = '%PDF-1.4\n%âãÏÓ\n'; const offsets = [0];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(pdf, 'latin1')); pdf += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf, 'latin1'); pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

function readZipEntry(buffer: Buffer, name: string): Buffer | null {
  const start = Math.max(0, buffer.length - 65557); let eocd = -1;
  for (let i = buffer.length - 22; i >= start; i -= 1) if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new BadRequestException('XLSX file is not a valid ZIP workbook');
  const count = buffer.readUInt16LE(eocd + 10), directory = buffer.readUInt32LE(eocd + 16);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  if (count > 1000 || directory > eocd || directory + centralSize > eocd) throw new BadRequestException('XLSX central directory exceeds the allowed bounds');
  let cursor = directory;
  for (let n = 0; n < count; n += 1) {
    if (cursor + 46 > buffer.length) throw new BadRequestException('XLSX central directory is truncated');
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) throw new BadRequestException('XLSX central directory is invalid');
    const method = buffer.readUInt16LE(cursor + 10), compressedSize = buffer.readUInt32LE(cursor + 20), size = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28), extraLength = buffer.readUInt16LE(cursor + 30), commentLength = buffer.readUInt16LE(cursor + 32), localOffset = buffer.readUInt32LE(cursor + 42);
    const path = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength); cursor += 46 + nameLength + extraLength + commentLength;
    if (path !== name) continue;
    if (size > MAX_EXPANDED_BYTES || compressedSize > buffer.length || localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new BadRequestException('XLSX entry exceeds the allowed size');
    const localName = buffer.readUInt16LE(localOffset + 26), localExtra = buffer.readUInt16LE(localOffset + 28), dataStart = localOffset + 30 + localName + localExtra;
    if (dataStart + compressedSize > buffer.length) throw new BadRequestException('XLSX entry is truncated');
    const payload = buffer.subarray(dataStart, dataStart + compressedSize);
    try {
      const expanded = method === 0 ? payload : method === 8 ? inflateRawSync(payload, { maxOutputLength: MAX_EXPANDED_BYTES }) : null;
      if (expanded && (expanded.length !== size || crc32(expanded) !== buffer.readUInt32LE(cursor - (46 + nameLength + extraLength + commentLength) + 16))) throw new BadRequestException('XLSX entry integrity check failed');
      return expanded;
    }
    catch { throw new BadRequestException('XLSX workbook could not be decompressed safely'); }
  }
  return null;
}

function unxml(value: string): string { return value.replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, code: string) => String.fromCodePoint(code[0]?.toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : parseInt(code, 10))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }
function colIndex(cell: string): number { const letters = /^[A-Z]+/i.exec(cell)?.[0]?.toUpperCase() ?? ''; let n = 0; for (const letter of letters) n = n * 26 + letter.charCodeAt(0) - 64; return n - 1; }

export function parseXlsx(buffer: Buffer): Table {
  if (buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) throw new BadRequestException('XLSX file is not a valid ZIP workbook');
  const sheet = readZipEntry(buffer, 'xl/worksheets/sheet1.xml');
  if (!sheet) throw new BadRequestException('XLSX workbook has no first worksheet');
  const sheetXml = sheet.toString('utf8');
  if (/<!DOCTYPE|<!ENTITY/i.test(sheetXml)) throw new BadRequestException('XLSX XML declarations are not supported');
  const stringsXml = readZipEntry(buffer, 'xl/sharedStrings.xml')?.toString('utf8') ?? '';
  if (/<!DOCTYPE|<!ENTITY/i.test(stringsXml)) throw new BadRequestException('XLSX XML declarations are not supported');
  const shared = [...stringsXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => [...match[1]!.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((part) => unxml(part[1]!)).join(''));
  const rows = [...sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((match) => {
    const cells: string[] = [];
    for (const cell of match[1]!.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const reference = /\br="([A-Z]+\d+)"/i.exec(cell[1]!)?.[1] ?? '';
      const index = colIndex(reference); if (index < 0 || index > 255) continue;
      const type = /\bt="([^"]+)"/.exec(cell[1]!)?.[1];
      const raw = /<v>([\s\S]*?)<\/v>/.exec(cell[2]!)?.[1];
      const inline = [...cell[2]!.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((part) => unxml(part[1]!)).join('');
      cells[index] = type === 's' ? shared[Number(raw)] ?? '' : type === 'inlineStr' ? inline : type === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE') : unxml(raw ?? '');
    }
    return cells;
  }).filter((row) => row.some((cell) => cell));
  if (rows.length < 1) throw new BadRequestException('XLSX must include a header row');
  const headers = rows[0]!.map((value) => value.trim());
  if (headers.some((value) => !value) || new Set(headers).size !== headers.length) throw new BadRequestException('XLSX headers must be non-empty and unique');
  return { headers, rows: rows.slice(1).map((row) => headers.map((_, i) => row[i] ?? '')) };
}

export function parseCsv(input: string): Table {
  input = input.replace(/^\uFEFF/, '');
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]!;
    if (quoted) { if (char === '"' && input[i + 1] === '"') { field += '"'; i += 1; } else if (char === '"') quoted = false; else field += char; }
    else if (char === '"' && field.length === 0) quoted = true;
    else if (char === ',') { row.push(field.trim()); field = ''; }
    else if (char === '\n' || char === '\r') { if (char === '\r' && input[i + 1] === '\n') i += 1; row.push(field.trim()); field = ''; if (row.some(Boolean)) rows.push(row); row = []; }
    else field += char;
  }
  if (quoted) throw new BadRequestException('CSV contains an unterminated quoted field');
  row.push(field.trim()); if (row.some(Boolean)) rows.push(row);
  if (rows.length < 1) throw new BadRequestException('CSV must include a header row');
  const headers = rows[0]!.map((value) => value.replace(/^\uFEFF/, '').trim());
  if (headers.some((value) => !value) || new Set(headers).size !== headers.length) throw new BadRequestException('CSV headers must be non-empty and unique');
  return { headers, rows: rows.slice(1).map((cells, index) => { if (cells.length !== headers.length) throw new BadRequestException(`Row ${index + 2} has ${cells.length} columns; expected ${headers.length}`); return cells; }) };
}
