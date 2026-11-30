import { readFile } from 'node:fs/promises';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, type PDFFont, rgb } from 'pdf-lib';
import type { Printable, printableTables } from './report-export';

let faces: Promise<Buffer[]> | undefined;
const numberFields = new Set([
  'amount',
  'reportingAmount',
  'opening',
  'movement',
  'debit',
  'credit',
  'previous',
  'variance',
]);
const ink = rgb(0.1, 0.16, 0.22),
  muted = rgb(0.24, 0.32, 0.37),
  rule = rgb(0.82, 0.86, 0.88),
  pale = rgb(0.92, 0.95, 0.96);

export async function reportPdf(
  p: Printable,
  sections: ReturnType<typeof printableTables>,
  heading: string[],
) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(p.name);
  pdf.setCreationDate(new Date(p.to + 'T00:00:00Z'));
  pdf.setModificationDate(new Date(p.to + 'T00:00:00Z'));
  faces ??= Promise.all(
    ['DejaVuSans.ttf', 'DejaVuSans-Bold.ttf'].map((file) =>
      readFile(require.resolve('dejavu-fonts-ttf/ttf/' + file)),
    ),
  );
  const [regular, bold] = await Promise.all(
    (await faces).map((bytes) => pdf.embedFont(bytes, { subset: true })),
  );
  const glyphs = new Set(regular.getCharacterSet());
  const safe = (text: string) =>
    Array.from(text, (c) => {
      const point = c.codePointAt(0)!;
      if (c === '\n') return c;
      if (point < 32) return ' ';
      return glyphs.has(point)
        ? c
        : '[U+' + point.toString(16).toUpperCase() + ']';
    }).join('');
  function wrap(text: string, font: PDFFont, size: number, width: number) {
    const lines: string[] = [];
    for (const paragraph of safe(text).split('\n')) {
      let current = '';
      for (const word of paragraph.split(/\s+/)) {
        if (!word) continue;
        const proposal = current ? current + ' ' + word : word;
        if (font.widthOfTextAtSize(proposal, size) <= width) {
          current = proposal;
          continue;
        }
        if (current) lines.push(current);
        current = '';
        for (const c of word) {
          if (current && font.widthOfTextAtSize(current + c, size) > width) {
            lines.push(current);
            current = '';
          }
          current += c;
        }
      }
      lines.push(current);
    }
    return lines;
  }
  const groupedAmount = (v: string) =>
    v.replace(/^-?\d+/, (digits) =>
      digits.replace(/\B(?=(\d{3})+(?!\d))/g, ','),
    );
  const minimums = sections.map((s) =>
    s.fields.map((field, i) => {
      const heading = s.headers[i]
        .split(' ')
        .reduce(
          (wid, word) => Math.max(wid, bold.widthOfTextAtSize(word, 8)),
          0,
        );
      if (!numberFields.has(field))
        return Math.max(
          heading + 9,
          field === 'label' || field === 'detail' ? 80 : 32,
        );
      return s.rows.reduce(
        (wid, r) =>
          Math.max(
            wid,
            regular.widthOfTextAtSize(groupedAmount(r[i]), 8.2) + 10,
          ),
        heading + 9,
      );
    }),
  );
  const left = 32,
    width = Math.max(
      778,
      ...minimums.map((cols) => cols.reduce((a, b) => a + b, 0)),
    ),
    bottom = 42;
  let page = pdf.addPage([width + 2 * left, 595]),
    y = 558;
  const openPage = () => {
    page = pdf.addPage([width + 2 * left, 595]);
    y = 561;
    for (const line of wrap(
      [p.identity?.legalName, p.name].filter(Boolean).join(' · ') +
        '  |  ' +
        p.currency +
        '  |  ' +
        p.from +
        ' to ' +
        p.to +
        '  |  ' +
        p.status +
        ' v' +
        p.version,
      bold,
      9,
      width,
    )) {
      page.drawText(line, { x: left, y, size: 9, font: bold, color: muted });
      y -= 12;
    }
    y -= 7;
  };
  for (const [i, h] of heading.entries()) {
    const font = i === 0 ? bold : regular,
      size = i === 0 ? 17 : 9;
    for (const line of wrap(h, font, size, width)) {
      if (y < bottom + 14) openPage();
      page.drawText(line, {
        x: left,
        y,
        size,
        font,
        color: i === 0 ? ink : muted,
      });
      y -= size + 4;
    }
  }
  for (const [sectionIndex, s] of sections.entries()) {
    const weights = s.fields.map((k) =>
      k === 'label'
        ? 3.1
        : k === 'detail'
          ? 3.4
          : k === 'accounts' || k === 'reference'
            ? 1.9
            : k === 'currency'
              ? 0.8
              : 1.45,
    );
    const total = weights.reduce((n, v) => n + v, 0),
      minimum = minimums[sectionIndex],
      extra = width - minimum.reduce((a, b) => a + b, 0),
      widths = weights.map((w, i) => minimum[i] + (extra * w) / total);
    const offsets = widths.map(
      (_, i) => left + widths.slice(0, i).reduce((n, v) => n + v, 0),
    );
    const headings = s.headers.map((h, i) => wrap(h, bold, 8, widths[i] - 8));
    const headerHeight = Math.max(
      21,
      Math.max(...headings.map((h) => h.length)) * 10 + 9,
    );
    const header = () => {
      page.drawText(s.name, { x: left, y, size: 13, font: bold, color: ink });
      y -= 9;
      page.drawRectangle({
        x: left,
        y: y - headerHeight,
        width,
        height: headerHeight,
        color: pale,
      });
      headings.forEach((parts, i) =>
        parts.forEach((text, line) =>
          page.drawText(text, {
            x: offsets[i] + 4,
            y: y - 13 - line * 10,
            size: 8,
            font: bold,
            color: ink,
          }),
        ),
      );
      y -= headerHeight + 6;
    };
    y -= 15;
    if (y < bottom + headerHeight + 44) openPage();
    header();
    if (!s.rows.length) {
      page.drawText('No entries for this selection.', {
        x: left + 4,
        y: y - 7,
        size: 9,
        font: regular,
        color: muted,
      });
      y -= 19;
    }
    for (const values of s.rows) {
      const cells = values.map((v, i) =>
        wrap(
          numberFields.has(s.fields[i]) ? groupedAmount(v) : v,
          regular,
          8.2,
          widths[i] - 9,
        ),
      );
      const height = Math.max(...cells.map((c) => c.length));
      if (height <= 30 && y - height * 11 - 6 < bottom) {
        openPage();
        header();
      }
      for (let line = 0; line < height; line++) {
        if (y < bottom + 12) {
          openPage();
          header();
        }
        cells.forEach((c, i) => {
          const content = c[line];
          if (!content) return;
          const x = numberFields.has(s.fields[i])
            ? offsets[i] +
              widths[i] -
              4 -
              regular.widthOfTextAtSize(content, 8.2)
            : offsets[i] + 4;
          page.drawText(content, {
            x,
            y: y - 7,
            size: 8.2,
            font: regular,
            color: ink,
          });
        });
        y -= 11;
      }
      page.drawLine({
        start: { x: left, y: y - 1 },
        end: { x: left + width, y: y - 1 },
        color: rule,
        thickness: 0.4,
      });
      y -= 5;
    }
  }
  for (const [i, pg] of pdf.getPages().entries()) {
    const text = 'Page ' + (i + 1) + ' of ' + pdf.getPageCount();
    pg.drawText(text, {
      x: 810 - regular.widthOfTextAtSize(text, 8),
      y: 19,
      size: 8,
      font: regular,
      color: muted,
    });
  }
  return Buffer.from(await pdf.save());
}
