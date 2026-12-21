package appserver

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type weatherCurrent struct {
	TempC       float64 `json:"temp_c"`
	FeelsLikeC  float64 `json:"feels_like_c"`
	Humidity    int     `json:"humidity"`
	WindKmh     float64 `json:"wind_kmh"`
	WeatherCode int     `json:"weather_code"`
	Condition   string  `json:"condition"`
	IsDay       bool    `json:"is_day"`
}

type weatherDaily struct {
	Date        string  `json:"date"`
	WeatherCode int     `json:"weather_code"`
	Condition   string  `json:"condition"`
	TempMaxC    float64 `json:"temp_max_c"`
	TempMinC    float64 `json:"temp_min_c"`
}

type weatherResponse struct {
	Provider  string         `json:"provider"`
	City      string         `json:"city"`
	Country   string         `json:"country,omitempty"`
	Latitude  float64        `json:"latitude"`
	Longitude float64        `json:"longitude"`
	Timezone  string         `json:"timezone,omitempty"`
	UpdatedAt string         `json:"updated_at"`
	Current   weatherCurrent `json:"current"`
	Daily     []weatherDaily `json:"daily"`
}

type weatherCityResult struct {
	Name        string  `json:"name"`
	Admin1      string  `json:"admin1,omitempty"`
	Country     string  `json:"country"`
	CountryCode string  `json:"country_code,omitempty"`
	Latitude    float64 `json:"latitude"`
	Longitude   float64 `json:"longitude"`
}

type cachedWeather struct {
	data      weatherResponse
	expiresAt time.Time
}

var (
	weatherCacheMu sync.RWMutex
	weatherCache   = make(map[string]cachedWeather)
)

const weatherCacheTTL = 15 * time.Minute

func wmoConditionLabel(code int) string {
	switch code {
	case 0:
		return "Clear Sky"
	case 1:
		return "Mainly Clear"
	case 2:
		return "Partly Cloudy"
	case 3:
		return "Overcast"
	case 45, 48:
		return "Foggy"
	case 51, 53, 55:
		return "Drizzle"
	case 56, 57:
		return "Freezing Drizzle"
	case 61, 63:
		return "Rain"
	case 65:
		return "Heavy Rain"
	case 66, 67:
		return "Freezing Rain"
	case 71, 73, 75, 77:
		return "Snow"
	case 80, 81, 82:
		return "Rain Showers"
	case 85, 86:
		return "Snow Showers"
	case 95:
		return "Thunderstorm"
	case 96, 99:
		return "Thunderstorm & Hail"
	default:
		return "Cloudy"
	}
}

func metSymbolToWMO(sym string) int {
	s := strings.ToLower(strings.TrimSpace(sym))
	switch {
	case strings.Contains(s, "thunder"):
		return 95
	case strings.Contains(s, "snow") || strings.Contains(s, "sleet"):
		return 71
	case strings.Contains(s, "heavyrain"):
		return 65
	case strings.Contains(s, "rainshowers"):
		return 80
	case strings.Contains(s, "rain"):
		return 61
	case strings.Contains(s, "fog"):
		return 45
	case strings.HasPrefix(s, "clearsky"):
		return 0
	case strings.HasPrefix(s, "fair"):
		return 1
	case strings.HasPrefix(s, "partlycloudy"):
		return 2
	case strings.HasPrefix(s, "cloudy"):
		return 3
	default:
		return 2
	}
}

func fetchOpenMeteo(ctx context.Context, lat, lon float64, city, country string) (weatherResponse, error) {
	endpoint := fmt.Sprintf(
		"https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=4&timezone=auto",
		lat, lon,
	)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return weatherResponse{}, err
	}
	req.Header.Set("User-Agent", "NedShell/0.9 (https://github.com/arashforoughi/NedShell)")

	client := &http.Client{Timeout: 6 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return weatherResponse{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return weatherResponse{}, fmt.Errorf("open-meteo HTTP %d", resp.StatusCode)
	}

	var raw struct {
		Timezone string `json:"timezone"`
		Current  struct {
			Temperature2m       float64 `json:"temperature_2m"`
			ApparentTemperature float64 `json:"apparent_temperature"`
			RelativeHumidity2m  int     `json:"relative_humidity_2m"`
			WeatherCode         int     `json:"weather_code"`
			WindSpeed10m        float64 `json:"wind_speed_10m"`
			IsDay               int     `json:"is_day"`
		} `json:"current"`
		Daily struct {
			Time             []string  `json:"time"`
			WeatherCode      []int     `json:"weather_code"`
			Temperature2mMax []float64 `json:"temperature_2m_max"`
			Temperature2mMin []float64 `json:"temperature_2m_min"`
		} `json:"daily"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return weatherResponse{}, err
	}

	daily := make([]weatherDaily, 0, len(raw.Daily.Time))
	for i, d := range raw.Daily.Time {
		code := 0
		if i < len(raw.Daily.WeatherCode) {
			code = raw.Daily.WeatherCode[i]
		}
		hi, lo := 0.0, 0.0
		if i < len(raw.Daily.Temperature2mMax) {
			hi = raw.Daily.Temperature2mMax[i]
		}
		if i < len(raw.Daily.Temperature2mMin) {
			lo = raw.Daily.Temperature2mMin[i]
		}
		daily = append(daily, weatherDaily{
			Date:        d,
			WeatherCode: code,
			Condition:   wmoConditionLabel(code),
			TempMaxC:    hi,
			TempMinC:    lo,
		})
	}

	return weatherResponse{
		Provider:  "Open-Meteo",
		City:      city,
		Country:   country,
		Latitude:  lat,
		Longitude: lon,
		Timezone:  raw.Timezone,
		UpdatedAt: time.Now().UTC().Format(time.RFC3339),
		Current: weatherCurrent{
			TempC:       raw.Current.Temperature2m,
			FeelsLikeC:  raw.Current.ApparentTemperature,
			Humidity:    raw.Current.RelativeHumidity2m,
			WindKmh:     raw.Current.WindSpeed10m,
			WeatherCode: raw.Current.WeatherCode,
			Condition:   wmoConditionLabel(raw.Current.WeatherCode),
			IsDay:       raw.Current.IsDay == 1,
		},
		Daily: daily,
	}, nil
}

func fetchMetNorway(ctx context.Context, lat, lon float64, city, country string) (weatherResponse, error) {
	endpoint := fmt.Sprintf(
		"https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=%.4f&lon=%.4f",
		lat, lon,
	)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return weatherResponse{}, err
	}
	req.Header.Set("User-Agent", "NedShell/0.9 (https://github.com/arashforoughi/NedShell)")

	client := &http.Client{Timeout: 7 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return weatherResponse{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return weatherResponse{}, fmt.Errorf("met.no HTTP %d", resp.StatusCode)
	}

	var raw struct {
		Properties struct {
			Timeseries []struct {
				Time string `json:"time"`
				Data struct {
					Instant struct {
						Details struct {
							AirTemperature   float64 `json:"air_temperature"`
							RelativeHumidity float64 `json:"relative_humidity"`
							WindSpeed        float64 `json:"wind_speed"`
						} `json:"details"`
					} `json:"instant"`
					Next1Hours *struct {
						Summary struct {
							SymbolCode string `json:"symbol_code"`
						} `json:"summary"`
					} `json:"next_1_hours"`
					Next6Hours *struct {
						Summary struct {
							SymbolCode string `json:"symbol_code"`
						} `json:"summary"`
					} `json:"next_6_hours"`
				} `json:"data"`
			} `json:"timeseries"`
		} `json:"properties"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return weatherResponse{}, err
	}
	if len(raw.Properties.Timeseries) == 0 {
		return weatherResponse{}, fmt.Errorf("met.no returned empty timeseries")
	}

	first := raw.Properties.Timeseries[0]
	curSym := ""
	if first.Data.Next1Hours != nil {
		curSym = first.Data.Next1Hours.Summary.SymbolCode
	} else if first.Data.Next6Hours != nil {
		curSym = first.Data.Next6Hours.Summary.SymbolCode
	}
	curCode := metSymbolToWMO(curSym)
	isDay := !strings.HasSuffix(curSym, "_night")

	type dayAgg struct {
		minT float64
		maxT float64
		code int
		has  bool
	}
	daysMap := make(map[string]*dayAgg)
	for _, ts := range raw.Properties.Timeseries {
		if len(ts.Time) < 10 {
			continue
		}
		day := ts.Time[:10]
		t := ts.Data.Instant.Details.AirTemperature
		agg, ok := daysMap[day]
		if !ok {
			agg = &dayAgg{minT: t, maxT: t, code: curCode}
			daysMap[day] = agg
		} else {
			if t < agg.minT {
				agg.minT = t
			}
			if t > agg.maxT {
				agg.maxT = t
			}
		}
		if !agg.has || strings.Contains(ts.Time, "T12:") {
			sym := ""
			if ts.Data.Next6Hours != nil {
				sym = ts.Data.Next6Hours.Summary.SymbolCode
			} else if ts.Data.Next1Hours != nil {
				sym = ts.Data.Next1Hours.Summary.SymbolCode
			}
			if sym != "" {
				agg.code = metSymbolToWMO(sym)
				agg.has = true
			}
		}
	}

	dateKeys := make([]string, 0, len(daysMap))
	for k := range daysMap {
		dateKeys = append(dateKeys, k)
	}
	sort.Strings(dateKeys)
	if len(dateKeys) > 4 {
		dateKeys = dateKeys[:4]
	}

	daily := make([]weatherDaily, 0, len(dateKeys))
	for _, d := range dateKeys {
		a := daysMap[d]
		daily = append(daily, weatherDaily{
			Date:        d,
			WeatherCode: a.code,
			Condition:   wmoConditionLabel(a.code),
			TempMaxC:    math.Round(a.maxT*10) / 10,
			TempMinC:    math.Round(a.minT*10) / 10,
		})
	}

	windKmh := math.Round(first.Data.Instant.Details.WindSpeed*3.6*10) / 10
	return weatherResponse{
		Provider:  "MET Norway",
		City:      city,
		Country:   country,
		Latitude:  lat,
		Longitude: lon,
		UpdatedAt: time.Now().UTC().Format(time.RFC3339),
		Current: weatherCurrent{
			TempC:       first.Data.Instant.Details.AirTemperature,
			FeelsLikeC:  first.Data.Instant.Details.AirTemperature,
			Humidity:    int(math.Round(first.Data.Instant.Details.RelativeHumidity)),
			WindKmh:     windKmh,
			WeatherCode: curCode,
			Condition:   wmoConditionLabel(curCode),
			IsDay:       isDay,
		},
		Daily: daily,
	}, nil
}

func initWeatherRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/weather", func(w http.ResponseWriter, r *http.Request) {
		lat := 35.6892
		lon := 51.3890
		if v := strings.TrimSpace(r.URL.Query().Get("lat")); v != "" {
			if parsed, err := strconv.ParseFloat(v, 64); err == nil && parsed >= -90 && parsed <= 90 {
				lat = parsed
			}
		}
		if v := strings.TrimSpace(r.URL.Query().Get("lon")); v != "" {
			if parsed, err := strconv.ParseFloat(v, 64); err == nil && parsed >= -180 && parsed <= 180 {
				lon = parsed
			}
		}
		city := strings.TrimSpace(r.URL.Query().Get("city"))
		if city == "" {
			city = "Tehran"
		}
		country := strings.TrimSpace(r.URL.Query().Get("country"))
		forceRefresh := r.URL.Query().Get("refresh") == "1"

		cacheKey := fmt.Sprintf("%.2f,%.2f", lat, lon)
		if !forceRefresh {
			weatherCacheMu.RLock()
			if entry, ok := weatherCache[cacheKey]; ok && time.Now().Before(entry.expiresAt) {
				cached := entry.data
				cached.City = city
				if country != "" {
					cached.Country = country
				}
				weatherCacheMu.RUnlock()
				writeJSON(w, http.StatusOK, cached)
				return
			}
			weatherCacheMu.RUnlock()
		}

		res, err := fetchOpenMeteo(r.Context(), lat, lon, city, country)
		if err != nil {
			fallbackRes, fbErr := fetchMetNorway(r.Context(), lat, lon, city, country)
			if fbErr != nil {
				writeErr(w, http.StatusBadGateway, fmt.Errorf("weather unavailable (open-meteo: %v; met.no: %v)", err, fbErr))
				return
			}
			res = fallbackRes
		}

		weatherCacheMu.Lock()
		weatherCache[cacheKey] = cachedWeather{
			data:      res,
			expiresAt: time.Now().Add(weatherCacheTTL),
		}
		weatherCacheMu.Unlock()

		writeJSON(w, http.StatusOK, res)
	})

	mux.HandleFunc("GET /api/weather/cities", func(w http.ResponseWriter, r *http.Request) {
		q := strings.TrimSpace(r.URL.Query().Get("q"))
		if len(q) < 2 {
			writeJSON(w, http.StatusOK, map[string]any{"results": []weatherCityResult{}})
			return
		}
		endpoint := fmt.Sprintf(
			"https://geocoding-api.open-meteo.com/v1/search?name=%s&count=6&language=en&format=json",
			url.QueryEscape(q),
		)
		req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, endpoint, nil)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		req.Header.Set("User-Agent", "NedShell/0.9 (https://github.com/arashforoughi/NedShell)")
		client := &http.Client{Timeout: 5 * time.Second}
		resp, err := client.Do(req)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			writeErr(w, http.StatusBadGateway, fmt.Errorf("geocoding HTTP %d", resp.StatusCode))
			return
		}

		var raw struct {
			Results []weatherCityResult `json:"results"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		if raw.Results == nil {
			raw.Results = []weatherCityResult{}
		}
		writeJSON(w, http.StatusOK, map[string]any{"results": raw.Results})
	})
}
