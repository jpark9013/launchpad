/**
 * Weather and place names from Open-Meteo, without a key. It's free for private and non-profit apps
 * without ads or subscriptions, up to 10,000 calls a day from one address. So call it from the
 * browser, where each visitor has their own, and show CREDIT, a link, wherever its data shows.
 */
export const CREDIT = { text: "Weather by Open-Meteo.com", url: "https://open-meteo.com/" } as const;
/** `sky` picks a picture, `says` is for reading. */
export type Sky = "clear" | "cloudy" | "fog" | "drizzle" | "rain" | "sleet" | "snow" | "storm";
export interface Hour { /** Milliseconds. */ at: number; temperature: number; /** Percent. */ rain: number; sky: Sky; says: string }
export interface Day { /** "2026-07-04", there. */ day: string; high: number; low: number; rain: number; sunrise: number; sunset: number; sky: Sky; says: string }
export interface Weather { now: { at: number; temperature: number; feels: number; wind: number; light: boolean; sky: Sky; says: string }; hours: Hour[]; days: Day[]; /** Of the place, for showing its times. */ zone: string }
export interface Place { id: number; name: string; /** "Ontario, Canada" */ region: string; lat: number; lon: number }

/** WMO's weather codes, by the highest number of each kind. */
const SKIES: [number, Sky, string][] = [[0, "clear", "Clear"], [1, "clear", "Mostly clear"], [2, "cloudy", "Partly cloudy"], [3, "cloudy", "Cloudy"], [48, "fog", "Fog"], [55, "drizzle", "Drizzle"], [57, "sleet", "Freezing drizzle"], [61, "rain", "Light rain"], [63, "rain", "Rain"], [65, "rain", "Heavy rain"], [67, "sleet", "Freezing rain"], [71, "snow", "Light snow"], [73, "snow", "Snow"], [75, "snow", "Heavy snow"], [77, "snow", "Snow grains"], [81, "rain", "Showers"], [82, "rain", "Heavy showers"], [86, "snow", "Snow showers"], [99, "storm", "Thunderstorm"]];
const skyOf = (code: number) => { const [, sky, says] = SKIES.find(([most]) => code <= most) ?? SKIES[3]; return { sky, says }; };

const had = new Map<string, { until: number; answer: Promise<any> }>();
/** The same question within a quarter of an hour isn't asked twice. */
function ask(url: string) {
  const h = had.get(url);
  if (h && h.until > Date.now()) return h.answer;
  if (had.size > 100) had.clear();
  const answer = fetch(url, { signal: AbortSignal.timeout(10_000) }).then(async (r) => {
    if (!r.ok) throw new Error(r.status === 429 ? "The weather service has had too many questions from here. Try again later." : "The weather isn't available right now.");
    return r.json();
  }, () => { throw new Error("The weather couldn't be reached."); });
  had.set(url, { until: Date.now() + 15 * 60_000, answer });
  answer.catch(() => had.delete(url));
  return answer;
}

/** Up to 16 days. In Celsius and km/h, or Fahrenheit and mph. */
export async function weather(lat: number, lon: number, { days = 7, fahrenheit = false } = {}): Promise<Weather> {
  const q = new URLSearchParams({
    // Two decimals is about a kilometre, which is finer than the forecast and doesn't tell where someone lives.
    latitude: lat.toFixed(2), longitude: lon.toFixed(2), timezone: "auto", timeformat: "unixtime", forecast_days: String(Math.min(16, Math.max(1, days))),
    current: "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day", hourly: "temperature_2m,precipitation_probability,weather_code",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset", ...(fahrenheit && { temperature_unit: "fahrenheit", wind_speed_unit: "mph" }),
  });
  const { current: c, hourly: h, daily: d, timezone: zone } = await ask(`https://api.open-meteo.com/v1/forecast?${q}`);
  const dayOf = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  return {
    zone,
    now: { at: c.time * 1000, temperature: c.temperature_2m, feels: c.apparent_temperature, wind: c.wind_speed_10m, light: Boolean(c.is_day), ...skyOf(c.weather_code) },
    hours: (h.time as number[]).map((t, i) => ({ at: t * 1000, temperature: h.temperature_2m[i], rain: h.precipitation_probability[i] ?? 0, ...skyOf(h.weather_code[i]) })).filter((x) => x.at > Date.now() - 3_600_000),
    // Noon, so that a day that starts an hour early or late is still the same day.
    days: (d.time as number[]).map((t, i) => ({ day: dayOf.format((t + 43_200) * 1000), high: d.temperature_2m_max[i], low: d.temperature_2m_min[i], rain: d.precipitation_probability_max[i] ?? 0, sunrise: d.sunrise[i] * 1000, sunset: d.sunset[i] * 1000, ...skyOf(d.weather_code[i]) })),
  };
}
/** Towns and cities by name, for "where?". Not streets. */
export async function findPlace(name: string, language = "en"): Promise<Place[]> {
  if (name.trim().length < 2) return [];
  const { results = [] } = await ask(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name: name.trim(), count: "6", language })}`);
  return (results as { id: number; name: string; admin1?: string; country?: string; latitude: number; longitude: number }[]).map((r) => ({ id: r.id, name: r.name, region: [r.admin1, r.country].filter((x) => x && x !== r.name).join(", "), lat: r.latitude, lon: r.longitude }));
}
