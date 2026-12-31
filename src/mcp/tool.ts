import { z } from "zod";
import type { Permission } from "@/lib/domain/permissions";
import { mcpConfig } from "./config";
import type { Data } from "./data-access";
import { McpToolError } from "./types";

/** What a tool is. `needs` hides it from people without the permission; the data layer checks again. */
export type Tool = {
  name: string; title: string; description: string; needs: Permission[]; input: z.ZodObject;
  run: (d: Data, input: never) => Promise<{ summary: string; data: Record<string, unknown> }>;
};
export const tool = <S extends z.ZodObject>(t: Omit<Tool, "input" | "run"> & { input: S; run: (d: Data, input: z.output<S>) => ReturnType<Tool["run"]> }): Tool => t as unknown as Tool;

const L = mcpConfig.limits;
export const pageInput = {
  page: z.number().int().min(1).max(10_000).default(1).describe("Page number, from 1. Use next_page of the last answer to go on."),
  page_size: z.number().int().min(1).max(L.pageMax).default(L.pageDefault).describe(`Rows per page (default ${L.pageDefault}, at most ${L.pageMax}).`),
};
export const date = z.iso.date();
export const rangeInput = {
  from: date.optional().describe("First business day, YYYY-MM-DD."),
  to: date.optional().describe("Last business day (included), YYYY-MM-DD."),
};
export const branchInput = { branch: z.string().trim().min(1).max(100).optional().describe("Branch name or code. Leave out for all branches this person may see.") };
export const id = z.uuid();
export const searchInput = { search: z.string().trim().min(1).max(100).optional().describe("Part of the name.") };

/** Period of a report. With nothing given: this month so far. */
export function period(d: Data, a: { from?: string; to?: string }) {
  const today = d.today(), to = a.to ?? (a.from && a.from > today ? a.from : today), from = a.from ?? `${to.slice(0, 7)}-01`;
  checkOrder(from, to);
  const days = daysIn(from, to);
  if (days > L.maxRangeDays) throw new McpToolError(`Ask for at most ${L.maxRangeDays} days at once.`);
  return { from, to, days };
}
export function checkOrder(from?: string, to?: string) { if (from && to && from > to) throw new McpToolError("`from` must not be after `to`."); }
export const daysIn = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

/** Minor units (paisa) to the currency's normal unit. */
export const money = (minor: unknown) => (minor === null || minor === undefined ? null : Math.round(Number(minor)) / 100);
export const say = (d: Data, minor: unknown) => `${d.user.currency} ${(Number(minor ?? 0) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
export const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
export const counted = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const missing = (what: string) => new McpToolError(`No ${what} with that id.`, "not_found");
