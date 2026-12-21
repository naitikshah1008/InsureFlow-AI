import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { COVERAGE_LABELS, INDUSTRY_LABELS, SOC2_LABELS, type ApplicationFacts } from "@/domain/application";
import type { RatingResult } from "@/domain/rating";
import { formatUsd } from "./format";

const PAGE = { width: 612, height: 792, margin: 56 };
const INK = rgb(0.1, 0.11, 0.13);
const MUTED = rgb(0.42, 0.44, 0.48);
const RULE = rgb(0.85, 0.86, 0.88);

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  return lines;
}

class Writer {
  page!: PDFPage;
  y = 0;
  constructor(
    private doc: PDFDocument,
    public regular: PDFFont,
    public bold: PDFFont,
  ) {
    this.newPage();
  }
  newPage() {
    this.page = this.doc.addPage([PAGE.width, PAGE.height]);
    this.y = PAGE.height - PAGE.margin;
  }
  ensure(space: number) {
    if (this.y - space < PAGE.margin) this.newPage();
  }
  text(s: string, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; gap?: number; x?: number } = {}) {
    const size = opts.size ?? 10.5;
    const font = opts.bold ? this.bold : this.regular;
    const x = opts.x ?? PAGE.margin;
    for (const line of wrap(s, font, size, PAGE.width - x - PAGE.margin)) {
      this.ensure(size * 1.5);
      this.page.drawText(line, { x, y: this.y - size, size, font, color: opts.color ?? INK });
      this.y -= size * 1.45;
    }
    this.y -= opts.gap ?? 6;
  }
  row(left: string, right: string, opts: { bold?: boolean; size?: number } = {}) {
    const size = opts.size ?? 10.5;
    const font = opts.bold ? this.bold : this.regular;
    this.ensure(size * 1.6);
    this.page.drawText(left, { x: PAGE.margin, y: this.y - size, size, font, color: INK });
    const w = font.widthOfTextAtSize(right, size);
    this.page.drawText(right, { x: PAGE.width - PAGE.margin - w, y: this.y - size, size, font, color: INK });
    this.y -= size * 1.6;
  }
  rule(gap = 10) {
    this.ensure(gap * 2);
    this.y -= gap / 2;
    this.page.drawLine({
      start: { x: PAGE.margin, y: this.y },
      end: { x: PAGE.width - PAGE.margin, y: this.y },
      thickness: 0.6,
      color: RULE,
    });
    this.y -= gap;
  }
}

async function newWriter() {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { doc, w: new Writer(doc, regular, bold) };
}

/** Render an applicant's submission packet (one section per page). */
export async function renderPacketPdf(companyName: string, pages: { title: string; body: string[] }[]) {
  const { doc, w } = await newWriter();
  doc.setTitle(`${companyName} — insurance submission`);
  pages.forEach((p, i) => {
    if (i > 0) w.newPage();
    w.text(companyName, { size: 9, color: MUTED, gap: 2 });
    w.text(p.title, { size: 18, bold: true, gap: 14 });
    for (const para of p.body) w.text(para, { gap: 12 });
  });
  return Buffer.from(await doc.save());
}

export type QuotePdfInput = {
  quoteNumber: string;
  reference: string;
  issuedAt: Date;
  validUntil: Date;
  issuedBy: string;
  companyName: string;
  contactName: string;
  facts: ApplicationFacts;
  limit: number;
  retention: number;
  rating: Extract<RatingResult, { ok: true }>;
};

export async function renderQuotePdf(q: QuotePdfInput) {
  const { doc, w } = await newWriter();
  doc.setTitle(`Quote ${q.quoteNumber} — ${q.companyName}`);
  const date = (d: Date) => d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

  w.text("InsureFlow Specialty (demo carrier)", { size: 9, color: MUTED, gap: 2 });
  w.text(`Insurance quote ${q.quoteNumber}`, { size: 20, bold: true, gap: 4 });
  w.text(`Prepared for ${q.companyName} · Submission ${q.reference}`, { color: MUTED, gap: 14 });

  w.row("Issued", date(q.issuedAt));
  w.row("Valid until", date(q.validUntil));
  w.row("Policy limit (each claim and aggregate)", formatUsd(q.limit));
  w.row("Retention", formatUsd(q.retention));
  w.rule();

  w.text("Insured profile", { bold: true, size: 12, gap: 6 });
  const f = q.facts;
  w.row("Legal name", f.legal_name ?? q.companyName);
  w.row("Industry", f.industry ? INDUSTRY_LABELS[f.industry] : "—");
  w.row("Annual revenue", f.annual_revenue_usd != null ? formatUsd(f.annual_revenue_usd) : "—");
  w.row("Employees", f.employee_count != null ? String(f.employee_count) : "—");
  w.row("SOC 2", f.soc2_status ? SOC2_LABELS[f.soc2_status] : "—");
  w.rule();

  w.text("Premium", { bold: true, size: 12, gap: 6 });
  for (const line of q.rating.lines) {
    w.row(COVERAGE_LABELS[line.coverage], formatUsd(line.premium), { bold: true });
    const base = line.minimum_applied ? "Minimum premium" : "Revenue exposure (banded)";
    w.row(`    ${base}`, formatUsd(line.base_premium), { size: 9.5 });
    for (const factor of line.factors) {
      w.row(`    ${factor.name} (${factor.detail})`, `× ${factor.value.toFixed(2)}`, { size: 9.5 });
    }
    w.y -= 4;
  }
  w.rule();
  w.row("Total annual premium", formatUsd(q.rating.total), { bold: true, size: 13 });
  w.y -= 18;

  w.text(`Rated with rating plan ${q.rating.version}. Approved by ${q.issuedBy}.`, { size: 9, color: MUTED, gap: 4 });
  w.text(
    "This is a demonstration document generated by a portfolio project. Rates are illustrative and this is not an offer of insurance.",
    { size: 9, color: MUTED },
  );
  return Buffer.from(await doc.save());
}
