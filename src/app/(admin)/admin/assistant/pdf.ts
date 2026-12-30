import { plain } from "@/lib/ai/format";
import { planLines, show, type Visual } from "@/lib/ai/visuals";

/**
 * One answer as an A4 PDF, made on this device. The pages are drawn on a canvas and stored as pictures: the browser shapes
 * Urdu and Hindi correctly, which the built-in PDF fonts cannot do (see lib/reports/export.ts), and nothing has to be installed.
 */
export type PdfAnswer = { branch: string; question: string; answer: string; visuals: Visual[]; cards: { title: string; lines: string[]; state: string }[] };
const W = 1240, H = 1754, M = 84, IN = W - M * 2;
const INK = "#16161a", MUTED = "#6b6b76", LINE = "#dcdce0", SOFT = "#f4f4f6", RED = "#e30e1f", BLUE = "#2a78d6", GREY = "#a9a9b2", GOOD = "#15803d", BAD = "#b91c1c";
const RTL = /[\u0590-\u08ff\ufb1d-\ufefc]/;

function draw(a: PdfAnswer): HTMLCanvasElement[] {
  const family = getComputedStyle(document.body).fontFamily, pages: HTMLCanvasElement[] = [];
  let x!: CanvasRenderingContext2D, y = 0;
  const page = () => {
    const c = document.createElement("canvas");
    c.width = W; c.height = H; x = c.getContext("2d")!;
    x.fillStyle = "#fff"; x.fillRect(0, 0, W, H); x.textBaseline = "alphabetic";
    pages.push(c); y = M;
  };
  const room = (h: number) => { if (y + h > H - M - 30) page(); };
  const font = (size: number, bold = false) => { x.font = `${bold ? 700 : 400} ${size}px ${family}`; };
  const put = (t: string, px: number, py: number, color = INK, align: "left" | "right" | "center" = "left") => { x.fillStyle = color; x.textAlign = align; x.direction = "ltr"; x.fillText(t, px, py); };
  const fit = (t: string, w: number) => { if (x.measureText(t).width <= w) return t; let s = t; while (s && x.measureText(`${s}…`).width > w) s = s.slice(0, -1); return `${s}…`; };
  const box = (px: number, py: number, w: number, h: number, color: string, r: number | number[] = 0) => { x.fillStyle = color; x.beginPath(); x.roundRect(px, py, w, h, r); x.fill(); };
  const para = (text: string, size: number, color = INK, bold = false) => {
    for (const l of text.split("\n")) {
      font(size, bold);
      const rows: string[] = [];
      let row = "";
      for (const word of l.split(" ")) { const next = row ? `${row} ${word}` : word; if (row && x.measureText(next).width > IN) { rows.push(row); row = word; } else row = next; }
      rows.push(row);
      const rtl = RTL.test(l);
      for (const r of rows) { room(size * 1.6); font(size, bold); y += size * 1.6; x.fillStyle = color; x.direction = rtl ? "rtl" : "ltr"; x.textAlign = rtl ? "right" : "left"; x.fillText(r, rtl ? W - M : M, y - size * 0.45); }
    }
  };

  page();
  box(0, 0, W, 14, RED);
  font(40, true); put("CRSP", M, y + 34, RED); font(24); put(a.branch, W - M, y + 14, INK, "right");
  font(20); put(new Date().toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Karachi" }), W - M, y + 42, MUTED, "right");
  y += 80;
  if (a.question) { para(a.question, 30, INK, true); y += 18; }

  for (const v of a.visuals) {
    room(230);
    y += 34; font(28, true); put(v.title, M, y); const tw = x.measureText(v.title).width; font(22); put(`${v.period}${v.against ? ` against ${v.against}` : ""}`, M + tw + 18, y, MUTED); y += 20;
    const gap = 16, tile = (IN - gap * (v.tiles.length - 1)) / v.tiles.length;
    v.tiles.forEach((t, i) => {
      const px = M + i * (tile + gap);
      box(px, y, tile, 138, SOFT, 14);
      font(19); put(fit(t.label, tile - 36), px + 18, y + 34, MUTED); font(32, true); put(fit(t.value, tile - 36), px + 18, y + 78);
      let nx = px + 18;
      if (t.change !== undefined) { const good = !t.good || !t.change ? null : (t.change > 0) === (t.good === "up"), s = `${t.change > 0 ? "+" : ""}${t.change}%`; font(19, true); put(s, nx, y + 114, good === null ? INK : good ? GOOD : BAD); nx += x.measureText(s).width + 10; }
      if (t.note) { font(18); put(fit(t.note, px + tile - 14 - nx), nx, y + 114, MUTED); }
    });
    y += v.tiles.length ? 160 : 10;
    for (const c of v.charts) {
      const two = c.names[1] !== undefined, h = c.kind === "columns" ? 330 : 60 + c.points.length * (two ? 62 : 42);
      room(h);
      y += 32; font(22, true); put(c.title, M, y);
      if (two) { let lx = M + x.measureText(c.title).width + 30; font(18); for (const [n, col] of [[c.names[0], BLUE], [c.names[1]!, GREY]]) { box(lx, y - 14, 14, 14, col, 3); put(n, lx + 22, y, INK); lx += x.measureText(n).width + 50; } }
      y += 22;
      if (c.kind === "columns") {
        const all = c.points.flatMap((p) => [p.a, p.b ?? 0]), hi = Math.max(0, ...all), lo = Math.min(0, ...all), size = hi - lo || 1, ph = 190, top = y + 30, zero = top + (hi / size) * ph, slot = IN / c.points.length;
        const w = Math.max(2, Math.min(24, (slot - 6) / (two ? 2 : 1) - 2)), best = c.points.reduce((b, p, i) => (p.a > c.points[b].a ? i : b), 0);
        const few = c.points.length <= 8 && !two;
        c.points.forEach((p, i) => {
          const mid = M + slot * (i + 0.5), bar = (n: number, px: number, col: string) => { const bh = (Math.abs(n) / size) * ph; if (bh) box(px, n >= 0 ? zero - bh : zero, w, bh, col, n >= 0 ? [5, 5, 0, 0] : [0, 0, 5, 5]); };
          if (two) { bar(p.a, mid - w - 1, BLUE); bar(p.b ?? 0, mid + 1, GREY); } else bar(p.a, mid - w / 2, BLUE);
          if (few || i === best) { font(17, true); put(show(c, p.a), Math.min(Math.max(mid, M + 50), W - M - 50), zero - (Math.max(p.a, p.b ?? 0, 0) / size) * ph - 9, INK, "center"); }
          if (i % Math.ceil(c.points.length / 12) === 0) { font(16); put(p.label, mid, top + ph + 26, MUTED, "center"); }
        });
        x.fillStyle = LINE; x.fillRect(M, zero, IN, 1.5);
        y = top + ph + 44;
      } else {
        const max = Math.max(1, ...c.points.flatMap((p) => [p.a, p.b ?? 0])), left = M + 330, full = IN - 330 - 170;
        for (const p of c.points) {
          font(19); put(fit(p.label, 310), M, y + 20, INK);
          [[p.a, BLUE], ...(p.b === undefined ? [] : [[p.b, GREY]])].forEach(([n, col], k) => { const bw = (Math.max(0, n as number) / max) * full, by = y + 4 + k * 24; if (bw) box(left, by, Math.max(2, bw), 20, col as string, [0, 5, 5, 0]); font(18, true); put(show(c, n as number), left + bw + 10, by + 16); });
          y += two ? 62 : 42;
        }
      }
    }
    if (v.plan) for (const l of planLines(v.plan)) { para(l, 21); y += 6; }
    if (v.note) para(v.note, 18, MUTED);
    y += 10;
  }
  if (a.answer) { y += 12; para(plain(a.answer), 23); }
  for (const c of a.cards) { y += 22; room(110); para(c.title, 24, INK, true); for (const l of c.lines) para(l, 20); para(c.state, 20, MUTED, true); }
  pages.forEach((p, i) => { x = p.getContext("2d")!; font(17); put("Made by the CRSP assistant from the shop's records", M, H - 46, MUTED); put(`${i + 1} / ${pages.length}`, W - M, H - 46, MUTED, "right"); });
  return pages;
}

/** The smallest PDF that holds one JPEG per A4 page. */
export function pdfOf(pages: { jpeg: Uint8Array; w: number; h: number }[]): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], at: number[] = [];
  let size = 0;
  const add = (d: string | Uint8Array) => { const b = typeof d === "string" ? enc.encode(d) : d; parts.push(b); size += b.length; };
  const obj = (n: number, body: string, data?: Uint8Array) => { at[n] = size; add(`${n} 0 obj\n${body}\n`); if (data) { add("stream\n"); add(data); add("\nendstream\n"); } add("endobj\n"); };
  add("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`);
  pages.forEach((p, i) => {
    const n = 3 + i * 3, draw = enc.encode("q 595 0 0 842 0 0 cm /I Do Q");
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /I ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
    obj(n + 1, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, p.jpeg);
    obj(n + 2, `<< /Length ${draw.length} >>`, draw);
  });
  const xref = size, count = 3 + pages.length * 3;
  add(`xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, i) => `${String(at[i + 1]).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let o = 0;
  for (const b of parts) { out.set(b, o); o += b.length; }
  return out;
}

export async function makePdf(a: PdfAnswer): Promise<Blob> {
  await document.fonts.ready;
  const pages = await Promise.all(draw(a).map(async (c) => {
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.9));
    if (!blob) throw new Error("no picture");
    return { jpeg: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height };
  }));
  return new Blob([pdfOf(pages)], { type: "application/pdf" });
}
export async function downloadPdf(a: PdfAnswer) {
  const url = URL.createObjectURL(await makePdf(a)), link = document.createElement("a");
  link.href = url; link.download = `CRSP ${a.visuals[0]?.title ?? "answer"} ${new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" })}.pdf`;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
