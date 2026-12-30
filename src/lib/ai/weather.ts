import "server-only";
import { runtimeEnv } from "@/lib/env";

type Hour = { time: string; temp_c: number; chance_of_rain: number; condition: { text: string } };
type Answer = { current: { temp_c: number; feelslike_c: number; condition: { text: string } }; alerts?: { alert?: { headline?: string }[] };
  forecast: { forecastday: { date: string; day: { mintemp_c: number; maxtemp_c: number; daily_chance_of_rain: number; totalprecip_mm: number; condition: { text: string } }; hour: Hour[] }[] } };
export type Weather = Awaited<ReturnType<typeof read>>;

const SHOP = "32.5794,71.5353"; // Watta Khail Chowk, Mianwali: the same point as the map link on the website
const FRESH_MS = 30 * 60_000;
const g = globalThis as unknown as { __crspWeather?: { until: number; value: Promise<Weather | null> } };

async function read(key: string) {
  const q = new URLSearchParams({ key, q: (runtimeEnv("WEATHER_PLACE") ?? "").trim() || SHOP, days: "3", aqi: "no", alerts: "yes" });
  const res = await fetch(`https://api.weatherapi.com/v1/forecast.json?${q}`, { cache: "no-store", signal: AbortSignal.timeout(4_000) });
  if (!res.ok) throw new Error(`weather ${res.status}`); // never the address: it holds the key
  const j = (await res.json()) as Answer;
  const at = (h: Hour) => ({ temp: Math.round(h.temp_c), sky: h.condition.text.trim(), rainChance: h.chance_of_rain });
  return {
    place: "Mianwali", now: { temp: Math.round(j.current.temp_c), feelsLike: Math.round(j.current.feelslike_c), sky: j.current.condition.text.trim() },
    days: j.forecast.forecastday.map((d) => ({ date: d.date, coldest: Math.round(d.day.mintemp_c), warmest: Math.round(d.day.maxtemp_c), sky: d.day.condition.text.trim(), rainChance: d.day.daily_chance_of_rain, rainMm: d.day.totalprecip_mm, at1pm: at(d.hour[13]), at8pm: at(d.hour[20]) })),
    warnings: (j.alerts?.alert ?? []).map((a) => String(a.headline ?? "").slice(0, 200)).filter(Boolean).slice(0, 3),
  };
}

export const hasWeather = () => !!(runtimeEnv("WEATHER_API_KEY") ?? "").trim();
/** Weather at the shop, now and for three days. Asked at most twice an hour, by the whole shop together; null when it cannot be had. */
export function weather(): Promise<Weather | null> {
  const key = (runtimeEnv("WEATHER_API_KEY") ?? "").trim();
  if (!key) return Promise.resolve(null);
  if (g.__crspWeather && g.__crspWeather.until > Date.now()) return g.__crspWeather.value;
  const value = read(key).catch((e) => { console.error("[ai] weather", e instanceof Error ? e.message.replaceAll(key, "[key]") : "failed"); g.__crspWeather = { until: Date.now() + 60_000, value: Promise.resolve(null) }; return null; });
  g.__crspWeather = { until: Date.now() + FRESH_MS, value };
  return value;
}
