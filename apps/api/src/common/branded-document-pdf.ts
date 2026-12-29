import type { OrganizationBranding } from '../documents/organization-branding.service';
import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';

export type BrandedPdfSection = {
  title?: string;
  headers?: string[];
  rows: string[][];
};

export type BrandedPdfInput = {
  title: string;
  branding?: OrganizationBranding;
  metadata?: Array<[string, string]>;
  sections: BrandedPdfSection[];
  orientation?: 'portrait' | 'landscape';
};

type PdfImage = { width: number; height: number; data: Buffer; filter: 'FlateDecode' | 'DCTDecode'; alpha?: Buffer };
type PdfPage = { commands: string[] };
const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const LEFT = 48;
const RIGHT = PAGE_WIDTH - LEFT;
const ACCENT = '0.16 0.27 0.24';
const MUTED = '0.35 0.39 0.37';

function pdfText(value: unknown): string {
  return String(value ?? '').normalize('NFKD').replace(/—/g, '\x97').replace(/[^\x20-\x7E\x97]/g, '').replace(/[()\\]/g, '\\$&');
}

function pngImage(buffer: Buffer): PdfImage | null {
  if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  const width = buffer.readUInt32BE(16); const height = buffer.readUInt32BE(20); const depth = buffer[24]; const colorType = buffer[25];
  if (!width || !height || width > 1200 || height > 1200 || depth !== 8 || ![2, 6].includes(colorType!)) return null;
  const channels = colorType === 6 ? 4 : 3; const chunks: Buffer[] = []; let offset = 8;
  while (offset + 12 <= buffer.length) { const length = buffer.readUInt32BE(offset); const type = buffer.toString('ascii', offset + 4, offset + 8); if (offset + 12 + length > buffer.length) return null; if (type === 'IDAT') chunks.push(buffer.subarray(offset + 8, offset + 8 + length)); offset += 12 + length; if (type === 'IEND') break; }
  const packed = inflateSync(Buffer.concat(chunks)); const stride = width * channels; if (packed.length !== (stride + 1) * height) return null;
  const pixels = Buffer.alloc(stride * height);
  const paeth = (a: number, b: number, c: number) => { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
  for (let y = 0; y < height; y++) {
    const filter = packed[y * (stride + 1)]!; const source = y * (stride + 1) + 1; const row = y * stride;
    for (let x = 0; x < stride; x++) { const raw = packed[source + x]!; const left = x >= channels ? pixels[row + x - channels]! : 0; const above = y ? pixels[row + x - stride]! : 0; const upperLeft = y && x >= channels ? pixels[row + x - stride - channels]! : 0; const prediction = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? above : filter === 3 ? Math.floor((left + above) / 2) : filter === 4 ? paeth(left, above, upperLeft) : -1; if (prediction < 0) return null; pixels[row + x] = (raw + prediction) & 255; }
  }
  const rgb = Buffer.alloc(width * height * 3); const alpha = colorType === 6 ? Buffer.alloc(width * height) : undefined;
  for (let index = 0, pixel = 0; index < pixels.length; index += channels, pixel++) { rgb[pixel * 3] = pixels[index]!; rgb[pixel * 3 + 1] = pixels[index + 1]!; rgb[pixel * 3 + 2] = pixels[index + 2]!; if (alpha) alpha[pixel] = pixels[index + 3]!; }
  return { width, height, data: deflateSync(rgb), filter: 'FlateDecode', ...(alpha ? { alpha: deflateSync(alpha) } : {}) };
}

function jpegImage(buffer: Buffer): PdfImage | null {
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 < buffer.length) {
    if (buffer[offset] !== 0xff) { offset++; continue; }
    const marker = buffer[offset + 1]!; const length = buffer.readUInt16BE(offset + 2);
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) { const height = buffer.readUInt16BE(offset + 5); const width = buffer.readUInt16BE(offset + 7); const components = buffer[offset + 9]; if (width && height && components === 3) return { width, height, data: buffer, filter: 'DCTDecode' }; return null; }
    if (marker === 0xd9 || marker === 0xda || length < 2) break; offset += 2 + length;
  }
  return null;
}

function imageFromBranding(branding?: OrganizationBranding): PdfImage | null {
  if (!branding?.logo) return null;
  try { return pngImage(branding.logo) ?? jpegImage(branding.logo); } catch { return null; }
}

function brandingFingerprint(branding?: OrganizationBranding): string {
  const canonical = JSON.stringify({
    organizationId: branding?.organizationId ?? '', name: branding?.name ?? '',
    addressLines: branding?.addressLines ?? [], email: branding?.email ?? '',
    phone: branding?.phone ?? '', website: branding?.website ?? '',
    logo: branding?.logo ? createHash('sha256').update(branding.logo).digest('hex') : '',
  });
  return createHash('sha256').update(canonical).digest('hex');
}

export function hasCurrentDocumentBranding(pdf: Buffer, branding?: OrganizationBranding): boolean {
  return pdf.includes(Buffer.from(`%PeoplePilotBranding:${brandingFingerprint(branding)}`, 'ascii'));
}

function wrap(value: unknown, maxChars: number): string[] {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return [''];
  const words = text.split(' '); const lines: string[] = []; let line = '';
  for (const word of words) {
    if (!line) line = word;
    else if (`${line} ${word}`.length <= maxChars) line += ` ${word}`;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines.flatMap((part) => part.length <= maxChars ? [part] : Array.from({ length: Math.ceil(part.length / maxChars) }, (_, index) => part.slice(index * maxChars, (index + 1) * maxChars)));
}

function text(commands: string[], value: unknown, x: number, y: number, size = 9, color = '0.12 0.14 0.13', bold = false) {
  const content = pdfText(value);
  if (!content) return;
  commands.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${content}) Tj ET`);
}

function rect(commands: string[], x: number, y: number, width: number, height: number, color: string) {
  commands.push(`q ${color} rg ${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re f Q`);
}

function line(commands: string[], x1: number, y1: number, x2: number, y2: number, color = ACCENT, width = 0.7) {
  commands.push(`q ${color} RG ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`);
}

function header(commands: string[], input: BrandedPdfInput, image: PdfImage | null, pageWidth: number, pageHeight: number): number {
  const right = pageWidth - LEFT;
  line(commands, LEFT, pageHeight - 34, right, pageHeight - 34, ACCENT, 2.2);
  const branding = input.branding;
  const leftText = image ? LEFT + 60 : LEFT;
  if (image) {
    const scale = Math.min(48 / image.width, 48 / image.height);
    const width = image.width * scale; const height = image.height * scale;
    commands.push(`q ${width.toFixed(2)} 0 0 ${height.toFixed(2)} ${LEFT} ${(pageHeight - 88).toFixed(2)} cm /OrgLogo Do Q`);
  }
  if (branding?.name) {
    for (const [index, value] of wrap(branding.name, 36).slice(0, 2).entries()) text(commands, value, leftText, pageHeight - 57 - index * 18, 15, ACCENT, true);
  }
  const nameLines = wrap(branding?.name, 36).slice(0, 2).length;
  const addressStart = pageHeight - 74 - Math.max(0, nameLines - 1) * 16;
  branding?.addressLines.flatMap((value) => wrap(value, 34)).slice(0, 2).forEach((value, index) => text(commands, value, leftText, addressStart - index * 11, 8, MUTED));
  const contactX = right - 180;
  text(commands, 'PEOPLE PILOT HRM', contactX, pageHeight - 45, 8, ACCENT, true);
  const contacts = [branding?.phone, branding?.email, branding?.website].filter((value): value is string => Boolean(value));
  contacts.flatMap((value) => wrap(value, 30)).slice(0, 4).forEach((value, index) => text(commands, value, contactX, pageHeight - 59 - index * 11, 8, MUTED));
  line(commands, LEFT, pageHeight - 112, right, pageHeight - 112, '0.76 0.79 0.77', 0.6);
  text(commands, input.title.toUpperCase(), LEFT, pageHeight - 140, 15, ACCENT, true);
  return pageHeight - 160;
}

function drawFooter(commands: string[], input: BrandedPdfInput, page: number, total: number, pageWidth: number) {
  const right = pageWidth - LEFT;
  line(commands, LEFT, 52, right, 52, '0.76 0.79 0.77', 0.6);
  const branding = input.branding;
  const organizationName = branding?.name || 'People Pilot HRM';
  text(commands, 'PEOPLE PILOT HRM', LEFT, 39, 7, ACCENT, true);
  text(commands, `${wrap(organizationName, 84).slice(0, 1)[0] ?? organizationName} - CONFIDENTIAL`, LEFT + 105, 39, 7, MUTED);
  const generatedAt = input.metadata?.find(([label]) => label.toLowerCase() === 'generated at')?.[1];
  if (generatedAt) text(commands, `Generated ${generatedAt}`, LEFT, 16, 6.5, MUTED);
  const pageText = `${page} / ${total}`;
  text(commands, pageText, right - pageText.length * 4, 16, 7, MUTED);
}

function drawPayslipFooter(commands: string[], branding: OrganizationBranding, page: number, total: number) {
  line(commands, LEFT, 52, RIGHT, 52, '0.76 0.79 0.77', 0.6);
  const contacts = [branding.email, branding.phone, branding.website].filter((value): value is string => Boolean(value));
  wrap(contacts.join('  |  '), 75).slice(0, 2).forEach((value, index) => text(commands, value, LEFT, 36 - index * 10, 7, MUTED));
  const pageText = `${page} / ${total}`;
  text(commands, pageText, RIGHT - pageText.length * 4, 36, 7, MUTED);
}

export function renderBrandedDocumentPdf(input: BrandedPdfInput): Buffer {
  const image = imageFromBranding(input.branding);
  const pageWidth = input.orientation === 'landscape' ? PAGE_HEIGHT : PAGE_WIDTH;
  const pageHeight = input.orientation === 'landscape' ? PAGE_WIDTH : PAGE_HEIGHT;
  const right = pageWidth - LEFT;
  const bodyBottom = 66;
  const pages: PdfPage[] = [];
  let page!: PdfPage;
  let y!: number;
  const newPage = () => {
    page = { commands: [] };
    pages.push(page);
    y = header(page.commands, input, image, pageWidth, pageHeight);
  };
  const ensureSpace = (height: number) => { if (y - height < bodyBottom) newPage(); };
  newPage();

  for (const [label, value] of input.metadata ?? []) {
    const valueLines = wrap(value, 78);
    ensureSpace(valueLines.length * 11 + 4);
    text(page.commands, `${label}:`, LEFT, y, 8, MUTED, true);
    valueLines.forEach((part, index) => text(page.commands, part, LEFT + 92, y - index * 11, 8, MUTED));
    y -= valueLines.length * 11 + 4;
  }

  const drawSectionHeading = (title: string) => {
    ensureSpace(26);
    y -= 4;
    text(page.commands, title, LEFT, y, 10, ACCENT, true);
    y -= 15;
  };
  const drawTableHeader = (headers: string[], widths: number[]) => {
    const height = 20;
    ensureSpace(height + 8);
    rect(page.commands, LEFT, y - height + 4, right - LEFT, height, ACCENT);
    let x = LEFT + 7;
    headers.forEach((value, index) => { text(page.commands, wrap(value, Math.max(8, Math.floor(widths[index]! / 5.2)))[0], x, y - 9, 7.5, '1 1 1', true); x += widths[index]!; });
    y -= height;
  };

  const sections = input.sections.length ? input.sections : [{ title: 'Details', rows: [['', 'No records']] }];
  for (const section of sections) {
    if (section.title) drawSectionHeading(section.title);
    const headers = section.headers?.length ? section.headers : [];
    const columns = Math.max(1, headers.length || section.rows[0]?.length || 1);
    const availableWidth = right - LEFT;
    const widths = columns === 2 ? [availableWidth * 0.64, availableWidth * 0.36] : Array.from({ length: columns }, () => availableWidth / columns);
    if (headers.length) drawTableHeader(headers, widths);
    let rowIndex = 0;
    for (const row of section.rows) {
      const values = Array.from({ length: columns }, (_, index) => row[index] ?? '');
      const wrapped = values.map((value, index) => wrap(value, Math.max(8, Math.floor((widths[index]! - 12) / 4.3))));
      let start = 0;
      while (start < Math.max(...wrapped.map((lines) => lines.length))) {
        const remaining = Math.max(...wrapped.map((lines) => lines.length)) - start;
        const availableLines = Math.floor((y - bodyBottom - 5) / 10);
        if (availableLines < 1) { newPage(); if (section.title) { text(page.commands, `${section.title} (continued)`, LEFT, y, 9, ACCENT, true); y -= 14; } if (headers.length) drawTableHeader(headers, widths); continue; }
        const count = Math.min(remaining, availableLines);
        const height = count * 10 + 6;
        if (rowIndex % 2 === 1) rect(page.commands, LEFT, y - height + 2, availableWidth, height, '0.96 0.97 0.96');
        let x = LEFT + 7;
        values.forEach((_, column) => {
          for (let index = 0; index < count; index++) text(page.commands, wrapped[column]![start + index] ?? '', x, y - 9 - index * 10, 7.5, '0.12 0.14 0.13', start === 0 && column === 0);
          x += widths[column]!;
        });
        line(page.commands, LEFT, y - height + 1, right, y - height + 1, '0.86 0.88 0.86', 0.35);
        y -= height;
        start += count;
        if (start < Math.max(...wrapped.map((lines) => lines.length))) { newPage(); if (section.title) text(page.commands, `${section.title} (continued)`, LEFT, y, 9, ACCENT, true); y -= section.title ? 14 : 0; if (headers.length) drawTableHeader(headers, widths); }
      }
      rowIndex++;
    }
  }

  pages.forEach((item, index) => drawFooter(item.commands, input, index + 1, pages.length, pageWidth));
  const pageTreeId = 2;
  const firstPageId = 3;
  const fontRegularId = 3 + pages.length * 2;
  const fontBoldId = fontRegularId + 1;
  const logoId = image ? fontBoldId + 1 : null;
  const alphaId = image?.alpha && logoId ? logoId + 1 : null;
  const objects: Buffer[] = [];
  const addObject = (body: Buffer | string) => { objects.push(Buffer.concat([Buffer.from(`${objects.length + 1} 0 obj\n`, 'ascii'), typeof body === 'string' ? Buffer.from(body, 'ascii') : body, Buffer.from('\nendobj\n', 'ascii')])); };
  addObject('<< /Type /Catalog /Pages 2 0 R >>');
  addObject(`<< /Type /Pages /Kids [${pages.map((_, index) => `${firstPageId + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  pages.forEach((item, index) => {
    const pageId = firstPageId + index * 2; const contentId = pageId + 1;
    const imageResource = image && logoId ? `/XObject << /OrgLogo ${logoId} 0 R >>` : '';
    addObject(`<< /Type /Page /Parent ${pageTreeId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> ${imageResource} >> /Contents ${contentId} 0 R >>`);
    const data = Buffer.from(item.commands.join('\n'), 'ascii');
    addObject(Buffer.concat([Buffer.from(`<< /Length ${data.length} >>\nstream\n`, 'ascii'), data, Buffer.from('\nendstream', 'ascii')]));
  });
  addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  if (image && logoId) {
    const softMask = alphaId ? `/SMask ${alphaId} 0 R` : '';
    addObject(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${image.filter} ${softMask} /Length ${image.data.length} >>\nstream\n`, 'ascii'), image.data, Buffer.from('\nendstream', 'ascii')]));
    if (image.alpha && alphaId) addObject(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.alpha.length} >>\nstream\n`, 'ascii'), image.alpha, Buffer.from('\nendstream', 'ascii')]));
  }
  const chunks: Buffer[] = [Buffer.from(`%PDF-1.4\n%PeoplePilotBranding:${brandingFingerprint(input.branding)}\n`, 'ascii')]; const offsets = [0]; let offset = chunks[0]!.length;
  for (const object of objects) { offsets.push(offset); chunks.push(object); offset += object.length; }
  const xrefOffset = offset; let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const entry of offsets.slice(1)) xref += `${String(entry).padStart(10, '0')} 00000 n \n`;
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`, 'ascii'));
  return Buffer.concat(chunks);
}

export type BrandedPayslipInput = {
  branding: OrganizationBranding;
  employee: string;
  employeeId: string;
  department?: string;
  designation?: string;
  period: string;
  currency: string;
  monthlyBaseSalary: string;
  earnings: Array<{ label: string; amount: string }>;
  deductions: Array<{ label: string; amount: string }>;
  grossEarnings: string;
  totalDeductions: string;
  workingDays: string;
  paidDays?: string;
  unpaidDays: string;
  netPay: string;
  status: string;
  calculationNotes?: string[];
};

const PAYSLIP_LAYOUT_MARKER = '%PeoplePilotPayslipLayout:2';

export function isCurrentPayslipLayout(pdf: Buffer): boolean {
  return pdf.includes(Buffer.from(PAYSLIP_LAYOUT_MARKER, 'ascii'));
}

/** A payslip-specific A4 layout with fixed columns and amounts aligned to the right. */
export function renderPayslipDocumentPdf(input: BrandedPayslipInput): Buffer {
  const image = imageFromBranding(input.branding);
  const pages: PdfPage[] = [{ commands: [] }];
  let commands = pages[0]!.commands;
  const navy = '0.08 0.09 0.43';
  const pale = '0.93 0.95 0.98';
  const border = '0.77 0.81 0.88';
  const left = 43; const right = PAGE_WIDTH - left; const width = right - left;
  const cleanAmount = (amount: string) => `${input.currency} ${amount}`;
  const cell = (x: number, top: number, cellWidth: number, height: number, value: string, fill?: string, strong = false, alignRight = false, wrapFactor = 4.5) => {
    if (fill) rect(commands, x, top - height, cellWidth, height, fill);
    commands.push(`q ${border} RG 0.45 w ${x} ${top - height} ${cellWidth} ${height} re S Q`);
    const max = Math.max(8, Math.floor((cellWidth - 12) / wrapFactor));
    const valueLines = wrap(value, max);
    valueLines.forEach((valueLine, index) => {
      const xText = alignRight ? x + cellWidth - 7 - valueLine.length * 4.4 : x + 7;
      text(commands, valueLine, xText, top - 12 - index * 10, 8.7, '0.12 0.13 0.17', strong);
    });
  };
  const rightText = (value: string, y: number, size: number, color = navy, bold = true) => {
    const availableWidth = width - 8;
    const averageCharWidth = bold ? 0.56 : 0.54;
    const fittedSize = Math.min(size, availableWidth / Math.max(1, value.length * averageCharWidth));
    text(commands, value, right - 4 - value.length * fittedSize * averageCharWidth, y, fittedSize, color, bold);
  };

  line(commands, 0, PAGE_HEIGHT - 4, PAGE_WIDTH, PAGE_HEIGHT - 4, navy, 3);
  if (image) {
    const scale = Math.min(42 / image.width, 42 / image.height);
    commands.push(`q ${(image.width * scale).toFixed(2)} 0 0 ${(image.height * scale).toFixed(2)} ${left} 775 cm /OrgLogo Do Q`);
  }
  const companyName = input.branding.name || 'Company';
  const companyLines = wrap(companyName.toUpperCase(), 80);
  const headerShift = Math.max(0, companyLines.length - 1) * 12;
  companyLines.forEach((value, index) => rightText(value, 787 - index * 12, 11.5));
  const address = input.branding.addressLines.join(', ');
  if (address) rightText(address, 774 - headerShift, 8, MUTED, false);
  const contacts = [input.branding.phone, input.branding.email].filter(Boolean).join(' · ');
  if (contacts) rightText(contacts, 763 - headerShift, 8, MUTED, false);
  const headerDividerY = 748 - headerShift;
  line(commands, left, headerDividerY, right, headerDividerY, border, 0.6);

  const title = `PAYSLIP - ${input.period}`.toUpperCase();
  rect(commands, left, 711 - headerShift, width, 24, navy);
  text(commands, title, left + 8, 719 - headerShift, 11, '1 1 1', true);
  text(commands, `Payroll status: ${input.status.replaceAll('_', ' ')}`, right - 142, 719 - headerShift, 8, '1 1 1', true);

  const detailTop = 699 - headerShift; const rowHeight = 19; const widths = [120, 165, 105, width - 390];
  const detailRows = [
    ['EMPLOYEE NAME', input.employee, 'EMPLOYEE ID', input.employeeId],
    ['PAYROLL PERIOD', input.period, 'TOTAL WORKING DAYS', input.workingDays],
    ['MONTHLY BASE SALARY', cleanAmount(input.monthlyBaseSalary), 'DESIGNATION', input.designation || '—'],
    ...(input.department ? [['DEPARTMENT', input.department, 'PAID / UNPAID DAYS', `${input.paidDays ?? '—'} / ${input.unpaidDays}`]] : [['PAID / UNPAID DAYS', `${input.paidDays ?? '—'} / ${input.unpaidDays}`, 'PAYMENT STATUS', 'Not tracked']]),
  ];
  let detailHeight = 0;
  detailRows.forEach((row) => {
    const cells = [row[0]!, row[1]!, row[2]!, row[3]!];
    const cellWidths = widths;
    const lineCount = Math.max(...cells.map((value, index) => wrap(value, Math.max(8, Math.floor((cellWidths[index]! - 12) / 6))).length));
    const height = Math.max(rowHeight, lineCount * 10 + 5);
    const top = detailTop - detailHeight;
    cell(left, top, widths[0]!, height, row[0]!, pale, false, false, 6);
    cell(left + widths[0]!, top, widths[1]!, height, row[1]!, undefined, true, false, 6);
    cell(left + widths[0]! + widths[1]!, top, widths[2]!, height, row[2]!, pale, false, false, 6);
    cell(left + widths[0]! + widths[1]! + widths[2]!, top, widths[3]!, height, row[3]!, undefined, true, false, 6);
    detailHeight += height;
  });

  let tableTop = detailTop - detailHeight - 14;
  const gutter = 8; const tableWidth = (width - gutter) / 2; const amountWidth = 90; const labelWidth = tableWidth - amountWidth;
  const tableHeader = (x: number, label: string) => {
    rect(commands, x, tableTop - 20, tableWidth, 20, navy);
    text(commands, label, x + 7, tableTop - 13, 8.5, '1 1 1', true);
    text(commands, `AMOUNT (${input.currency})`, x + tableWidth - 107, tableTop - 13, 7.5, '1 1 1', true);
  };
  const continuePage = () => {
    const next: PdfPage = { commands: [] }; pages.push(next); commands = next.commands;
    line(commands, 0, PAGE_HEIGHT - 4, PAGE_WIDTH, PAGE_HEIGHT - 4, navy, 3);
    if (image) { const scale = Math.min(30 / image.width, 30 / image.height); commands.push(`q ${(image.width * scale).toFixed(2)} 0 0 ${(image.height * scale).toFixed(2)} ${left} 786 cm /OrgLogo Do Q`); }
    rightText((input.branding.name || 'Company').toUpperCase(), 791, 9.5);
    rightText(`PAYSLIP - ${input.period.toUpperCase()} (CONTINUED)`, 770, 8.5, navy, true);
    line(commands, left, 750, right, 750, border, 0.6);
    tableTop = 728;
    tableHeader(leftX, 'EARNINGS'); tableHeader(rightX, 'DEDUCTIONS');
    tableTop -= 20;
  };
  const drawLine = (x: number, top: number, label: string, amount: string, idx: number, strong = false) => {
    const fill = strong ? pale : idx % 2 ? '0.97 0.98 0.99' : undefined;
    const labelLines = wrap(label, Math.max(8, Math.floor((labelWidth - 12) / 4.5))).length;
    const amountText = amount ? cleanAmount(amount) : '';
    const amountLines = wrap(amountText, Math.max(8, Math.floor((amountWidth - 12) / 4.5))).length;
    const height = Math.max(20, Math.max(labelLines, amountLines) * 10 + 5);
    cell(x, top, labelWidth, height, label, fill, strong);
    cell(x + labelWidth, top, amountWidth, height, amountText, fill, strong, true);
    return height;
  };
  const leftX = left; const rightX = left + tableWidth + gutter;
  tableHeader(leftX, 'EARNINGS'); tableHeader(rightX, 'DEDUCTIONS');
  tableTop -= 20;
  const earnings = input.earnings.length ? input.earnings : [{ label: 'Base pay', amount: input.grossEarnings }];
  const deductions = input.deductions.length ? input.deductions : [{ label: 'Deductions', amount: '0.00' }];
  const rowCount = Math.max(earnings.length, deductions.length, 1);
  for (let index = 0; index < rowCount; index++) {
    if (tableTop < 190) continuePage();
    const leftHeight = drawLine(leftX, tableTop, earnings[index]?.label ?? '', earnings[index]?.amount ?? '', index);
    const rightHeight = drawLine(rightX, tableTop, deductions[index]?.label ?? '', deductions[index]?.amount ?? '', index);
    tableTop -= Math.max(leftHeight, rightHeight);
  }
  if (tableTop < 125) continuePage();
  const earningsTotalHeight = drawLine(leftX, tableTop, 'Total Earnings', input.grossEarnings, rowCount, true);
  const deductionsTotalHeight = drawLine(rightX, tableTop, 'Total Deductions', input.totalDeductions, rowCount, true);
  tableTop -= Math.max(earningsTotalHeight, deductionsTotalHeight);
  if (tableTop < 100) continuePage();
  rect(commands, left, tableTop - 25, width, 25, navy);
  text(commands, 'NET PAYABLE', left + 8, tableTop - 17, 10.5, '1 1 1', true);
  const net = cleanAmount(input.netPay);
  rightText(net, tableTop - 17, 13, '1 1 1', true);
  tableTop -= 25;
  if (input.calculationNotes?.length) {
    if (tableTop < 150) continuePage();
    const note = input.calculationNotes.join(' | ');
    const height = Math.max(30, wrap(note, Math.floor((width - 14) / 4.5)).length * 10 + 12);
    cell(left, tableTop, width, height, note, pale, false, false, 4.5);
    tableTop -= height;
  }
  const footerNote = 'Payment status: Not tracked. Bank transfer is not recorded by this payroll system.';
  cell(left, tableTop, width, 20, footerNote, pale, false);

  pages.forEach((item, index) => drawPayslipFooter(item.commands, input.branding, index + 1, pages.length));
  const pageTreeId = 2; const firstPageId = 3;
  const regularId = 3 + pages.length * 2; const boldId = regularId + 1;
  const logoId = image ? boldId + 1 : null; const alphaId = image?.alpha && logoId ? logoId + 1 : null;
  const objects: Buffer[] = [];
  const addObject = (body: Buffer | string) => { objects.push(Buffer.concat([Buffer.from(`${objects.length + 1} 0 obj\n`, 'ascii'), typeof body === 'string' ? Buffer.from(body, 'ascii') : body, Buffer.from('\nendobj\n', 'ascii')])); };
  addObject('<< /Type /Catalog /Pages 2 0 R >>');
  addObject(`<< /Type /Pages /Kids [${pages.map((_, index) => `${firstPageId + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  pages.forEach((item, index) => {
    const pageId = firstPageId + index * 2; const contentId = pageId + 1;
    const logoResource = image && logoId ? `/XObject << /OrgLogo ${logoId} 0 R >>` : '';
    addObject(`<< /Type /Page /Parent ${pageTreeId} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 ${regularId} 0 R /F2 ${boldId} 0 R >> ${logoResource} >> /Contents ${contentId} 0 R >>`);
    const stream = Buffer.from(item.commands.join('\n'), 'ascii');
    addObject(Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`, 'ascii'), stream, Buffer.from('\nendstream', 'ascii')]));
  });
  addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  if (image && logoId) {
    const softMask = alphaId ? `/SMask ${alphaId} 0 R` : '';
    addObject(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${image.filter} ${softMask} /Length ${image.data.length} >>\nstream\n`, 'ascii'), image.data, Buffer.from('\nendstream', 'ascii')]));
    if (image.alpha && alphaId) addObject(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.alpha.length} >>\nstream\n`, 'ascii'), image.alpha, Buffer.from('\nendstream', 'ascii')]));
  }
  const chunks: Buffer[] = [Buffer.from(`%PDF-1.4\n${PAYSLIP_LAYOUT_MARKER}\n%PeoplePilotBranding:${brandingFingerprint(input.branding)}\n`, 'ascii')];
  const offsets = [0]; let offset = chunks[0]!.length;
  for (const object of objects) { offsets.push(offset); chunks.push(object); offset += object.length; }
  const xrefOffset = offset; let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const entry of offsets.slice(1)) xref += `${String(entry).padStart(10, '0')} 00000 n \n`;
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`, 'ascii'));
  return Buffer.concat(chunks);
}
