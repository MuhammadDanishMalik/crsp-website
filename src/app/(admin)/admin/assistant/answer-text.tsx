import { blocks } from "@/lib/ai/format";

/** Every word on its own while the answer is new, so it can come in one by one. */
const Words = ({ t, fresh }: { t: string; fresh?: boolean }) => (!fresh ? t : t.split(" ").map((w, i, all) => <span key={i}><span data-word className="inline-block max-w-full">{w}</span>{i < all.length - 1 ? " " : ""}</span>));

/** The answer: the main point larger, then headings, points, steps and small tables, each in its own shape. */
export function AnswerText({ text, fresh }: { text: string; fresh?: boolean }) {
  return blocks(text).map((b, k) => {
    if (b.t === "head") return <h3 key={k} data-line dir="auto" className="pt-3 text-sm font-semibold first:pt-0"><Words t={b.text} fresh={fresh} /></h3>;
    if (b.t === "text") return <p key={k} data-line dir="auto" className={k === 0 ? "text-pretty font-medium" : "text-pretty text-sm leading-relaxed text-muted"}><Words t={b.text} fresh={fresh} /></p>;
    if (b.t === "table") return (
      <div key={k} data-line className="overflow-x-auto rounded-xl border border-border scroll-thin"><table className="w-full text-sm">
        <thead className="bg-surface-2"><tr>{b.head.map((h, i) => <th key={i} dir="auto" className="px-3 py-2 text-start text-xs font-medium text-muted">{h}</th>)}</tr></thead>
        <tbody>{b.rows.map((r, i) => <tr key={i} className="border-t border-border">{b.head.map((_, c) => <td key={c} dir="auto" className={c ? "px-3 py-2 tabular-nums" : "px-3 py-2 font-medium"}>{r[c] ?? ""}</td>)}</tr>)}</tbody>
      </table></div>);
    const List = b.t === "steps" ? "ol" : "ul";
    return <List key={k} className="divide-y divide-border overflow-hidden rounded-xl border border-border">{b.items.map((x, i) => (
      <li key={i} data-line dir="auto" className="flex gap-3 px-3 py-2.5 text-sm leading-relaxed">
        {b.t === "steps" ? <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2 text-xs font-semibold tabular-nums">{i + 1}</span> : <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-muted" />}
        <div className="min-w-0 flex-1">{x.lead && <b className="block font-semibold"><Words t={x.lead} fresh={fresh} /></b>}<span className={x.lead ? "text-muted" : undefined}><Words t={x.text} fresh={fresh} /></span></div>
      </li>))}</List>;
  });
}
