import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  MapPin,
  Moon,
  RefreshCw,
  Search,
  Sun,
  Thermometer,
  Wind,
  X,
} from 'lucide-react';
import { api, type WeatherCity, type WeatherResponse } from '../api';

interface SavedWeatherLocation {
  city: string;
  country: string;
  latitude: number;
  longitude: number;
}

const WEATHER_LOC_KEY = 'nedshell_weather_location_v1';
const WEATHER_UNIT_KEY = 'nedshell_weather_unit_v1';

const DEFAULT_LOCATION: SavedWeatherLocation = {
  city: 'Tehran',
  country: 'Iran',
  latitude: 35.6892,
  longitude: 51.389,
};

const QUICK_CITIES: SavedWeatherLocation[] = [
  { city: 'Tehran', country: 'Iran', latitude: 35.6892, longitude: 51.389 },
  { city: 'Mashhad', country: 'Iran', latitude: 36.2972, longitude: 59.6067 },
  { city: 'Isfahan', country: 'Iran', latitude: 32.6546, longitude: 51.668 },
  { city: 'Shiraz', country: 'Iran', latitude: 29.5918, longitude: 52.5837 },
  { city: 'Tabriz', country: 'Iran', latitude: 38.0962, longitude: 46.2738 },
  { city: 'Karaj', country: 'Iran', latitude: 35.84, longitude: 50.9391 },
  { city: 'Kish', country: 'Iran', latitude: 26.5578, longitude: 53.9801 },
  { city: 'Berlin', country: 'Germany', latitude: 52.52, longitude: 13.405 },
  { city: 'London', country: 'UK', latitude: 51.5072, longitude: -0.1276 },
];

function WeatherIcon({
  code,
  isDay = true,
  className = 'h-8 w-8',
}: {
  code: number;
  isDay?: boolean;
  className?: string;
}) {
  if (code === 0) {
    return isDay ? (
      <Sun className={`${className} text-amber-300`} />
    ) : (
      <Moon className={`${className} text-indigo-300`} />
    );
  }
  if (code === 1 || code === 2) {
    return isDay ? (
      <CloudSun className={`${className} text-amber-200`} />
    ) : (
      <Cloud className={`${className} text-slate-300`} />
    );
  }
  if (code === 3) return <Cloud className={`${className} text-slate-300`} />;
  if (code === 45 || code === 48) return <CloudFog className={`${className} text-slate-400`} />;
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return <CloudRain className={`${className} text-sky-300`} />;
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return <CloudSnow className={`${className} text-cyan-200`} />;
  }
  if (code >= 95) return <CloudLightning className={`${className} text-amber-400`} />;
  return <Cloud className={`${className} text-slate-300`} />;
}

function formatTemp(c: number, unit: 'C' | 'F'): string {
  const val = unit === 'F' ? (c * 9) / 5 + 32 : c;
  return `${Math.round(val)}°`;
}

function formatWeekday(isoDate: string, idx: number): string {
  if (idx === 0) return 'Today';
  const dt = new Date(`${isoDate}T12:00:00`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString(undefined, { weekday: 'short' });
}

export function WeatherWidget() {
  const [location, setLocation] = useState<SavedWeatherLocation>(() => {
    try {
      const raw = localStorage.getItem(WEATHER_LOC_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SavedWeatherLocation>;
        if (
          typeof parsed.city === 'string' &&
          typeof parsed.latitude === 'number' &&
          typeof parsed.longitude === 'number'
        ) {
          return {
            city: parsed.city,
            country: parsed.country || '',
            latitude: parsed.latitude,
            longitude: parsed.longitude,
          };
        }
      }
    } catch {}
    return DEFAULT_LOCATION;
  });

  const [unit, setUnit] = useState<'C' | 'F'>(() => {
    try {
      return localStorage.getItem(WEATHER_UNIT_KEY) === 'F' ? 'F' : 'C';
    } catch {
      return 'C';
    }
  });

  const [weather, setWeather] = useState<WeatherResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [pickerOpen, setPickerOpen] = useState(false);
  const [cityQuery, setCityQuery] = useState('');
  const [cityResults, setCityResults] = useState<WeatherCity[]>([]);
  const [searchingCities, setSearchingCities] = useState(false);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getPreferences()
      .then((prefs) => {
        if (cancelled) return;
        const remote = prefs?.ui_state?.weather_location as Partial<SavedWeatherLocation> | undefined;
        if (
          remote &&
          typeof remote.city === 'string' &&
          typeof remote.latitude === 'number' &&
          typeof remote.longitude === 'number'
        ) {
          const next: SavedWeatherLocation = {
            city: remote.city,
            country: remote.country || '',
            latitude: remote.latitude,
            longitude: remote.longitude,
          };
          setLocation(next);
          try {
            localStorage.setItem(WEATHER_LOC_KEY, JSON.stringify(next));
          } catch {}
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const loadWeather = useCallback(
    async (loc: SavedWeatherLocation, forceRefresh = false) => {
      setLoading(true);
      setError('');
      try {
        const res = await api.getWeather({
          lat: loc.latitude,
          lon: loc.longitude,
          city: loc.city,
          country: loc.country,
          refresh: forceRefresh,
        });
        setWeather(res);
      } catch (err) {
        setError((err as Error).message || 'Unable to load weather');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadWeather(location, false);
    const timer = window.setInterval(() => {
      void loadWeather(location, false);
    }, 15 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [location, loadWeather]);

  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [pickerOpen]);

  useEffect(() => {
    const q = cityQuery.trim();
    if (!pickerOpen || q.length < 2) {
      setCityResults([]);
      setSearchingCities(false);
      return;
    }
    let cancelled = false;
    setSearchingCities(true);
    const timer = window.setTimeout(() => {
      api
        .searchWeatherCities(q)
        .then((res) => {
          if (!cancelled) setCityResults(res.results || []);
        })
        .catch(() => {
          if (!cancelled) setCityResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearchingCities(false);
        });
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cityQuery, pickerOpen]);

  const selectLocation = (loc: SavedWeatherLocation) => {
    setLocation(loc);
    setPickerOpen(false);
    setCityQuery('');
    setCityResults([]);
    try {
      localStorage.setItem(WEATHER_LOC_KEY, JSON.stringify(loc));
    } catch {}
    void api.savePreferences({ ui_state: { weather_location: loc } }).catch(() => {});
  };

  const toggleUnit = () => {
    const next = unit === 'C' ? 'F' : 'C';
    setUnit(next);
    try {
      localStorage.setItem(WEATHER_UNIT_KEY, next);
    } catch {}
  };

  const todayForecast = weather?.daily?.[0];

  return (
    <div
      ref={pickerRef}
      className="relative flex h-full flex-col justify-between gap-4 rounded-2xl border border-slate-800/90 bg-gradient-to-br from-slate-900/90 via-slate-900/75 to-sky-950/45 p-5 shadow-xl shadow-black/25"
    >
      {/* Top Row: City Picker + Actions */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setPickerOpen((v) => !v)}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-950/75 px-3 py-1.5 text-sm font-semibold text-white hover:border-sky-500/55 hover:text-sky-200 transition-colors"
          title="Change weather city"
        >
          <MapPin className="h-4 w-4 text-sky-400 shrink-0" />
          <span className="truncate max-w-[200px]">{location.city}</span>
          {location.country && (
            <span className="font-normal text-slate-400 hidden sm:inline">
              {location.country}
            </span>
          )}
          <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {weather && (
            <span className="hidden sm:inline rounded-lg border border-slate-800 bg-slate-950/60 px-2 py-1 text-xs text-slate-400">
              {weather.provider}
            </span>
          )}
          <button
            type="button"
            onClick={toggleUnit}
            className="rounded-xl border border-slate-700/80 bg-slate-900/90 px-2.5 py-1.5 font-mono text-xs font-bold text-slate-200 hover:border-sky-500/50 hover:text-white transition-colors"
            title="Switch between °C and °F"
          >
            °{unit}
          </button>
          <button
            type="button"
            onClick={() => void loadWeather(location, true)}
            disabled={loading}
            className="rounded-xl border border-slate-700/80 bg-slate-900/90 p-2 text-slate-300 hover:border-sky-500/50 hover:text-white disabled:opacity-40 transition-colors"
            title="Refresh weather"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-sky-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* Hero Temperature + Live Metrics */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-sky-400/25 bg-sky-500/15 shadow-inner shadow-sky-500/10">
            {weather ? (
              <WeatherIcon
                code={weather.current.weather_code}
                isDay={weather.current.is_day}
                className="h-9 w-9"
              />
            ) : (
              <CloudSun className={`h-9 w-9 text-sky-300 ${loading ? 'animate-pulse' : ''}`} />
            )}
          </div>

          <div className="min-w-0">
            {weather ? (
              <>
                <div className="flex items-baseline gap-2.5">
                  <span className="font-mono text-4xl font-extrabold tracking-tight text-white leading-none">
                    {formatTemp(weather.current.temp_c, unit)}
                    <span className="text-xl font-bold text-sky-300">{unit}</span>
                  </span>
                  <span className="text-base font-semibold text-sky-200 truncate">
                    {weather.current.condition}
                  </span>
                </div>
                {todayForecast && (
                  <p className="mt-1.5 text-sm text-slate-300">
                    High{' '}
                    <span className="font-mono font-semibold text-white">
                      {formatTemp(todayForecast.temp_max_c, unit)}
                    </span>{' '}
                    · Low{' '}
                    <span className="font-mono font-semibold text-slate-200">
                      {formatTemp(todayForecast.temp_min_c, unit)}
                    </span>
                  </p>
                )}
              </>
            ) : loading ? (
              <div className="text-base font-medium text-slate-300">Loading weather...</div>
            ) : (
              <div className="text-sm font-medium text-amber-300">
                {error || 'Weather unavailable offline'}
              </div>
            )}
          </div>
        </div>

        {/* Metrics Pills */}
        {weather && (
          <div className="grid grid-cols-3 gap-2 w-full sm:w-auto">
            <div className="rounded-xl border border-slate-800/90 bg-slate-950/65 px-3 py-2 text-center">
              <div className="flex items-center justify-center gap-1 text-[11px] font-medium text-slate-400">
                <Thermometer className="h-3.5 w-3.5 text-amber-300/80" />
                <span>Feels</span>
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-white">
                {formatTemp(weather.current.feels_like_c, unit)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800/90 bg-slate-950/65 px-3 py-2 text-center">
              <div className="flex items-center justify-center gap-1 text-[11px] font-medium text-slate-400">
                <Droplets className="h-3.5 w-3.5 text-sky-400" />
                <span>Humid</span>
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-white">
                {weather.current.humidity}%
              </div>
            </div>
            <div className="rounded-xl border border-slate-800/90 bg-slate-950/65 px-3 py-2 text-center">
              <div className="flex items-center justify-center gap-1 text-[11px] font-medium text-slate-400">
                <Wind className="h-3.5 w-3.5 text-cyan-400" />
                <span>Wind</span>
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-white">
                {Math.round(weather.current.wind_kmh)}
                <span className="text-[11px] font-normal text-slate-400"> km/h</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 4-Day Forecast Strip */}
      {weather && weather.daily.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-slate-800/75">
          {weather.daily.slice(0, 4).map((d, idx) => (
            <div
              key={d.date}
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                idx === 0
                  ? 'border-sky-500/40 bg-sky-500/12'
                  : 'border-slate-800/80 bg-slate-950/55'
              }`}
              title={`${formatWeekday(d.date, idx)}: ${d.condition}`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <WeatherIcon code={d.weather_code} isDay className="h-5 w-5 shrink-0" />
                <span className="text-xs font-semibold text-slate-200 truncate">
                  {formatWeekday(d.date, idx)}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5 font-mono shrink-0">
                <span className="text-sm font-bold text-white">
                  {formatTemp(d.temp_max_c, unit)}
                </span>
                <span className="text-xs text-slate-400">
                  {formatTemp(d.temp_min_c, unit)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* City Search Popover */}
      {pickerOpen && (
        <div className="absolute left-5 top-16 z-40 w-80 max-w-[calc(100vw-2.5rem)] rounded-2xl border border-slate-700/90 bg-slate-900/98 p-3.5 shadow-2xl shadow-black/85 backdrop-blur-md space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Select Weather City
            </span>
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              autoFocus
              value={cityQuery}
              onChange={(e) => setCityQuery(e.target.value)}
              placeholder="Search any city (e.g. Tehran, Mashhad)..."
              className="h-9 w-full rounded-xl border border-slate-700 bg-slate-950 pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          {cityQuery.trim().length >= 2 ? (
            <div className="max-h-48 overflow-y-auto divide-y divide-slate-800/70 rounded-xl border border-slate-800 bg-slate-950/75">
              {searchingCities ? (
                <div className="px-3 py-3 text-center text-sm text-slate-400">Searching...</div>
              ) : cityResults.length === 0 ? (
                <div className="px-3 py-3 text-center text-sm text-slate-500">No cities found</div>
              ) : (
                cityResults.map((c, idx) => (
                  <button
                    key={`${c.name}-${c.latitude}-${idx}`}
                    type="button"
                    onClick={() =>
                      selectLocation({
                        city: c.name,
                        country: c.country || c.country_code || '',
                        latitude: c.latitude,
                        longitude: c.longitude,
                      })
                    }
                    className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm hover:bg-slate-800/80"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-white truncate">{c.name}</div>
                      <div className="text-xs text-slate-400 truncate">
                        {[c.admin1, c.country].filter(Boolean).join(', ')}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-slate-500">
                      {c.country_code}
                    </span>
                  </button>
                ))
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-400">Quick Cities</div>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_CITIES.map((preset) => {
                  const active = preset.city === location.city;
                  return (
                    <button
                      key={preset.city}
                      type="button"
                      onClick={() => selectLocation(preset)}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                          : 'border-slate-800 bg-slate-950/80 text-slate-300 hover:border-slate-700 hover:text-white'
                      }`}
                    >
                      {preset.city}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
