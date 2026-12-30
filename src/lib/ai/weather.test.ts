import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const hour = (i: number) => ({ time: `${i}:00`, temp_c: i, chance_of_rain: i, condition: { text: "Fog " } });
const good = { current: { temp_c: 16.1, feelslike_c: 12.7, condition: { text: "Overcast " } }, alerts: { alert: [] }, forecast: { forecastday: [{ date: "2026-12-30", day: { mintemp_c: 7.1, maxtemp_c: 16.7, daily_chance_of_rain: 5, totalprecip_mm: 0, condition: { text: "Fog" } }, hour: Array.from({ length: 24 }, (_, i) => hour(i)) }] } };
beforeEach(() => { vi.resetModules(); (globalThis as { __crspWeather?: unknown }).__crspWeather = undefined; process.env.WEATHER_API_KEY = "secret-key"; });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); process.env.WEATHER_API_KEY = ""; });

it("asks for the shop's place once, and gives plain figures", async () => {
  const f = vi.fn<(u: string) => Promise<Response>>(async () => Response.json(good)); vi.stubGlobal("fetch", f);
  const { weather } = await import("./weather"), a = await weather(); await weather(); await weather();
  expect(f).toHaveBeenCalledTimes(1); expect(decodeURIComponent(f.mock.calls[0][0])).toContain("q=32.5794,71.5353");
  expect(a?.now).toEqual({ temp: 16, feelsLike: 13, sky: "Overcast" }); expect(a?.days[0].at8pm.temp).toBe(20);
});
it("a dead weather service never breaks the page or shows the key", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async () => { throw new Error("failed https://x?key=secret-key"); });
  const { weather } = await import("./weather");
  expect(await weather()).toBeNull(); expect(JSON.stringify(log.mock.calls)).not.toContain("secret-key");
});
