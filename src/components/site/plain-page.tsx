import Link from "next/link";
import type { ReactNode } from "react";

/** A quiet page of text in the website's colours (privacy policy, delete account). */
export function PlainPage({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#fbf5ea] text-zinc-900 antialiased">
      <main className="mx-auto max-w-2xl px-4 py-10 leading-relaxed sm:py-14">
        <Link href="/" className="font-bold text-[#b81f1f] underline underline-offset-4">CRSP</Link>
        <h1 className="mt-6 text-3xl font-extrabold leading-tight sm:text-4xl">{title}</h1>
        <div className="mt-3 text-zinc-700">{intro}</div>
        {children}
      </main>
    </div>
  );
}

export const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mt-8">
    <h2 className="text-xl font-bold">{title}</h2>
    <div className="mt-2 space-y-2 text-zinc-800 [&_li]:mt-1 [&_ul]:list-disc [&_ul]:pl-5">{children}</div>
  </section>
);
