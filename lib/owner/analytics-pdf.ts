import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import { buildAnalyticsReport, reportWindow, type BusinessAnalytics, type ReportMetric, type ReportTable } from './analytics-report';

/* The report on SIR. Network letterhead, US Letter, drawn as vector text in the owner's browser from the numbers already
   on screen. Loaded only when Download is pressed. */

const LOGO_URL = '/assets/sir-network-gold-crown-logo.webp';
/** The mark inside the 1536 x 1024 artwork, without its wide black margins. */
const LOGO_CROP = { x: 170, y: 48, width: 1200, height: 852 };
const SITE = 'www.sirwilliamnetwork.live';

const PAGE = { width: 612, height: 792 };
const MARGIN = 48;
const WIDTH = PAGE.width - MARGIN * 2;
const HEADER = 104;
const FOOTER_TOP = 58;

const OBSIDIAN = rgb(0.055, 0.055, 0.067);
const BLACK = rgb(0, 0, 0);
const WHITE = rgb(1, 1, 1);
const GOLD = rgb(0.722, 0.569, 0.227);
const GOLD_TEXT = rgb(0.5, 0.37, 0.1);
const GOLD_PALE = rgb(0.985, 0.97, 0.935);
const GREY = rgb(0.36, 0.36, 0.39);
const HAIRLINE = rgb(0.87, 0.84, 0.77);

type Fonts = { serif: PDFFont; sans: PDFFont; bold: PDFFont };

async function logoPng() {
  const response = await fetch(LOGO_URL);
  if (!response.ok) throw new Error('The SIR. Network logo could not be loaded.');
  const bitmap = await createImageBitmap(await response.blob());
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = Math.round(720 * LOGO_CROP.height / LOGO_CROP.width);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser could not prepare the logo.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, LOGO_CROP.x, LOGO_CROP.y, LOGO_CROP.width, LOGO_CROP.height, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('This browser could not prepare the logo.');
  return blob.arrayBuffer();
}

export async function createAnalyticsPdf(data: BusinessAnalytics): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fonts: Fonts = {
    serif: await pdf.embedFont(StandardFonts.TimesRomanBold),
    sans: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  };
  const logo = await pdf.embedPng(await logoPng());
  const period = reportWindow(data);
  const generated = new Date(data.to * 1000).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  pdf.setTitle(`SIR. Network Partnership and Investor Report (${period})`);
  pdf.setAuthor('SIR. Network');
  pdf.setCreator('SIR. Network');

  // The built-in fonts cover Western characters only; a bundle name with anything else must not stop the download.
  const encodable = new Set(fonts.sans.getCharacterSet());
  const safe = (value: string) => [...value].filter(char => encodable.has(char.codePointAt(0) ?? 0)).join('').replace(/ {2,}/g, ' ');

  let page!: PDFPage;
  let y = 0;
  const write = (value: string, x: number, baseline: number, size: number, font: PDFFont, color: RGB = OBSIDIAN) =>
    page.drawText(safe(value), { x, y: baseline, size, font, color });
  const writeRight = (value: string, right: number, baseline: number, size: number, font: PDFFont, color: RGB = OBSIDIAN) =>
    write(value, right - font.widthOfTextAtSize(safe(value), size), baseline, size, font, color);
  const fit = (value: string, font: PDFFont, size: number, width: number) => {
    let text = safe(value);
    if (font.widthOfTextAtSize(text, size) <= width) return text;
    while (text && font.widthOfTextAtSize(`${text}...`, size) > width) text = text.slice(0, -1);
    return `${text}...`;
  };
  const wrap = (value: string, font: PDFFont, size: number, width: number) => {
    const lines: string[] = [];
    for (const word of safe(value).split(' ')) {
      const next = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
      if (lines.length && font.widthOfTextAtSize(next, size) <= width) lines[lines.length - 1] = next;
      else lines.push(word);
    }
    return lines;
  };

  const newPage = () => {
    page = pdf.addPage([PAGE.width, PAGE.height]);
    drawLetterhead(page, logo, fonts, generated, period);
    y = PAGE.height - HEADER - 34;
  };
  const ensure = (height: number) => { if (y - height < FOOTER_TOP + 14) newPage(); };

  const metricGrid = (metrics: ReportMetric[]) => {
    const columns = 3;
    const gap = 10;
    const width = (WIDTH - gap * (columns - 1)) / columns;
    for (let start = 0; start < metrics.length; start += columns) {
      const row = metrics.slice(start, start + columns).map(metric => ({ metric, note: wrap(metric.note, fonts.sans, 7.5, width - 20) }));
      const height = 49 + Math.max(...row.map(item => item.note.length)) * 9.5;
      ensure(height);
      row.forEach(({ metric, note }, index) => {
        const x = MARGIN + index * (width + gap);
        const untracked = metric.kind === 'untracked';
        page.drawRectangle({ x, y: y - height, width, height, color: untracked ? WHITE : GOLD_PALE, borderColor: HAIRLINE, borderWidth: 0.6 });
        page.drawRectangle({ x, y: y - 2, width, height: 2, color: untracked ? HAIRLINE : GOLD });
        write(metric.label, x + 10, y - 16, 8, fonts.bold, GREY);
        write(metric.value, x + 10, y - 36, untracked ? 11 : 17, untracked ? fonts.sans : fonts.serif, untracked ? GREY : OBSIDIAN);
        note.forEach((line, lineIndex) => write(line, x + 10, y - 50 - lineIndex * 9.5, 7.5, fonts.sans, GREY));
      });
      y -= height + 10;
    }
  };

  const table = (item: ReportTable) => {
    const rowHeight = 17;
    const numeric = 96;
    ensure(46 + rowHeight * Math.min(3, Math.max(1, item.rows.length)));
    y -= 12;
    write(item.title, MARGIN, y, 10.5, fonts.bold);
    y -= 10;
    const heading = () => {
      page.drawRectangle({ x: MARGIN, y: y - rowHeight, width: WIDTH, height: rowHeight, color: OBSIDIAN });
      item.columns.forEach((column, index) => {
        if (index === 0) write(column, MARGIN + 8, y - 11.5, 8, fonts.bold, WHITE);
        else writeRight(column, PAGE.width - MARGIN - 8 - (item.columns.length - 1 - index) * numeric, y - 11.5, 8, fonts.bold, WHITE);
      });
      y -= rowHeight;
    };
    heading();
    for (const cells of item.rows.length ? item.rows : [[item.empty]]) {
      if (y - rowHeight < FOOTER_TOP + 14) { newPage(); heading(); }
      const font = cells[0] === 'Total' ? fonts.bold : fonts.sans;
      cells.forEach((cell, index) => {
        if (index === 0) write(fit(cell, font, 8.5, WIDTH - 16 - (cells.length - 1) * numeric), MARGIN + 8, y - 11.5, 8.5, font);
        else writeRight(cell, PAGE.width - MARGIN - 8 - (cells.length - 1 - index) * numeric, y - 11.5, 8.5, font);
      });
      page.drawLine({ start: { x: MARGIN, y: y - rowHeight }, end: { x: PAGE.width - MARGIN, y: y - rowHeight }, thickness: 0.5, color: HAIRLINE });
      y -= rowHeight;
    }
    y -= 8;
  };

  for (const section of buildAnalyticsReport(data)) {
    newPage();
    write(section.title, MARGIN, y, 19, fonts.serif);
    y -= 15;
    write(section.summary, MARGIN, y, 9, fonts.sans, GREY);
    y -= 10;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE.width - MARGIN, y }, thickness: 1.2, color: GOLD });
    y -= 14;
    metricGrid(section.metrics);
    section.tables.forEach(table);
    y -= 4;
    for (const note of section.notes) {
      const lines = wrap(note, fonts.sans, 7.5, WIDTH);
      ensure(lines.length * 10);
      for (const line of lines) { write(line, MARGIN, y, 7.5, fonts.sans, GREY); y -= 10; }
      y -= 2;
    }
  }

  const pages = pdf.getPages();
  pages.forEach((sheet, index) => drawFooter(sheet, fonts, index + 1, pages.length));
  return pdf.save();
}

function drawLetterhead(page: PDFPage, logo: PDFImage, fonts: Fonts, generated: string, period: string) {
  const bottom = PAGE.height - HEADER;
  // The official mark is gold and white on black, so it keeps its black ground.
  page.drawRectangle({ x: 0, y: bottom, width: PAGE.width, height: HEADER, color: BLACK });
  page.drawRectangle({ x: 0, y: bottom - 3, width: PAGE.width, height: 3, color: GOLD });
  const height = 78;
  const width = height * logo.width / logo.height;
  page.drawImage(logo, { x: MARGIN, y: bottom + (HEADER - height) / 2, width, height });
  const x = MARGIN + width + 18;
  page.drawText('SIR. NETWORK', { x, y: bottom + 54, size: 20, font: fonts.serif, color: WHITE });
  page.drawText('CULTURE IN MOTION', { x, y: bottom + 38, size: 8.5, font: fonts.bold, color: rgb(0.86, 0.72, 0.4) });
  const right = PAGE.width - MARGIN;
  const line = (value: string, y: number, font: PDFFont, color: RGB) =>
    page.drawText(value, { x: right - font.widthOfTextAtSize(value, 8), y, size: 8, font, color });
  line('Partnership and Investor Report', bottom + 64, fonts.bold, WHITE);
  line(`Generated ${generated}`, bottom + 50, fonts.sans, rgb(0.82, 0.82, 0.84));
  line(period, bottom + 37, fonts.sans, rgb(0.82, 0.82, 0.84));
}

function drawFooter(page: PDFPage, fonts: Fonts, number: number, total: number) {
  page.drawLine({ start: { x: MARGIN, y: FOOTER_TOP }, end: { x: PAGE.width - MARGIN, y: FOOTER_TOP }, thickness: 0.8, color: GOLD });
  page.drawText('SIR. Network Partnerships', { x: MARGIN, y: FOOTER_TOP - 14, size: 8.5, font: fonts.bold, color: OBSIDIAN });
  page.drawText('Prepared for prospective sponsors, advertisers and investors. Totals only; no member is identified.', { x: MARGIN, y: FOOTER_TOP - 26, size: 7.5, font: fonts.sans, color: GREY });
  const right = PAGE.width - MARGIN;
  page.drawText(SITE, { x: right - fonts.bold.widthOfTextAtSize(SITE, 8.5), y: FOOTER_TOP - 14, size: 8.5, font: fonts.bold, color: GOLD_TEXT });
  const label = `Page ${number} of ${total}`;
  page.drawText(label, { x: right - fonts.sans.widthOfTextAtSize(label, 7.5), y: FOOTER_TOP - 26, size: 7.5, font: fonts.sans, color: GREY });
}
