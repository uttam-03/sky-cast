'use strict';

/* =========================================================
   SkyCast — Real-Time Weather Dashboard
   Vanilla JS | Fetch API | async/await | Open-Meteo (no key)
   ========================================================= */

const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

const RECENTS_KEY = 'skycast_recent_cities';
const THEME_KEY = 'skycast_theme';
const UNIT_KEY = 'skycast_unit';
const MAX_RECENTS = 6;

/* ---------- DOM references ---------- */
const els = {
  form: document.getElementById('searchForm'),
  input: document.getElementById('cityInput'),
  suggestionList: document.getElementById('suggestionList'),
  locateBtn: document.getElementById('locateBtn'),
  themeToggle: document.getElementById('themeToggle'),

  loading: document.getElementById('loadingState'),
  error: document.getElementById('errorState'),
  errorMessage: document.getElementById('errorMessage'),
  retryBtn: document.getElementById('retryBtn'),
  empty: document.getElementById('emptyState'),
  dashboard: document.getElementById('dashboard'),

  cityName: document.getElementById('cityName'),
  cityMeta: document.getElementById('cityMeta'),
  localTime: document.getElementById('localTime'),
  currentIcon: document.getElementById('currentIcon'),
  currentTemp: document.getElementById('currentTemp'),
  currentDesc: document.getElementById('currentDesc'),
  feelsLike: document.getElementById('feelsLike'),
  unitC: document.getElementById('unitC'),
  unitF: document.getElementById('unitF'),

  humidity: document.getElementById('humidity'),
  windSpeed: document.getElementById('windSpeed'),
  windUnit: document.getElementById('windUnit'),
  windDir: document.getElementById('windDir'),
  pressure: document.getElementById('pressure'),
  cloudCover: document.getElementById('cloudCover'),
  uvIndex: document.getElementById('uvIndex'),
  sunrise: document.getElementById('sunrise'),
  sunset: document.getElementById('sunset'),

  hourlyScroll: document.getElementById('hourlyScroll'),
  dailyGrid: document.getElementById('dailyGrid'),
  recentList: document.getElementById('recentList'),
};

/* ---------- State ---------- */
let state = {
  unit: localStorage.getItem(UNIT_KEY) || 'celsius',
  lastWeatherData: null, // raw API response (always fetched in celsius/kmh, converted client-side)
  lastLocationLabel: null,
  debounceTimer: null,
  activeSuggestionIndex: -1,
  currentSuggestions: [],
};

/* =========================================================
   Weather code -> icon + description (WMO codes)
   ========================================================= */
const WEATHER_CODES = {
  0: ['☀️', 'Clear sky'],
  1: ['🌤️', 'Mainly clear'],
  2: ['⛅', 'Partly cloudy'],
  3: ['☁️', 'Overcast'],
  45: ['🌫️', 'Fog'],
  48: ['🌫️', 'Depositing rime fog'],
  51: ['🌦️', 'Light drizzle'],
  53: ['🌦️', 'Moderate drizzle'],
  55: ['🌧️', 'Dense drizzle'],
  56: ['🌧️', 'Light freezing drizzle'],
  57: ['🌧️', 'Dense freezing drizzle'],
  61: ['🌦️', 'Slight rain'],
  63: ['🌧️', 'Moderate rain'],
  65: ['🌧️', 'Heavy rain'],
  66: ['🌧️', 'Light freezing rain'],
  67: ['🌧️', 'Heavy freezing rain'],
  71: ['🌨️', 'Slight snow fall'],
  73: ['🌨️', 'Moderate snow fall'],
  75: ['❄️', 'Heavy snow fall'],
  77: ['❄️', 'Snow grains'],
  80: ['🌦️', 'Slight rain showers'],
  81: ['🌧️', 'Moderate rain showers'],
  82: ['⛈️', 'Violent rain showers'],
  85: ['🌨️', 'Slight snow showers'],
  86: ['❄️', 'Heavy snow showers'],
  95: ['⛈️', 'Thunderstorm'],
  96: ['⛈️', 'Thunderstorm with hail'],
  99: ['⛈️', 'Thunderstorm with heavy hail'],
};

function describeWeatherCode(code) {
  return WEATHER_CODES[code] || ['🌡️', 'Unknown conditions'];
}

function degToCompass(deg) {
  const dirs = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
  const ix = Math.round(deg / 22.5) % 16;
  return dirs[ix];
}

/* =========================================================
   Custom error type for clearer handling
   ========================================================= */
class WeatherAppError extends Error {
  constructor(message, type = 'generic') {
    super(message);
    this.name = 'WeatherAppError';
    this.type = type; // 'network' | 'not_found' | 'http' | 'generic'
  }
}

/* =========================================================
   Fetch helpers (async/await + error handling)
   ========================================================= */

/**
 * Wraps fetch with timeout, HTTP status checks, and JSON parsing.
 */
async function fetchJSON(url, { timeoutMs = 10000 } = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(url, { signal: controller.signal });
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      throw new WeatherAppError('The request timed out. Please check your connection and try again.', 'network');
    }
    throw new WeatherAppError('Network error — unable to reach the weather service. Check your internet connection.', 'network');
  }
  clearTimeout(timeoutId);

  if (!response.ok) {
    throw new WeatherAppError(`Weather service returned an error (HTTP ${response.status}). Please try again.`, 'http');
  }

  try {
    return await response.json();
  } catch (err) {
    throw new WeatherAppError('Received malformed data from the weather service.', 'generic');
  }
}

/**
 * Geocode a city name into { name, country, admin1, latitude, longitude, timezone }
 */
async function geocodeCity(query) {
  const url = `${GEOCODE_URL}?name=${encodeURIComponent(query)}&count=5&language=en&format=json`;
  const data = await fetchJSON(url);

  if (!data.results || data.results.length === 0) {
    throw new WeatherAppError(`No city found matching "${query}". Try a different spelling or a nearby major city.`, 'not_found');
  }
  return data.results;
}

/**
 * Fetch full forecast (current + hourly + daily) for given coordinates.
 */
async function fetchForecast(lat, lon, timezone) {
  const params = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    current: [
      'temperature_2m', 'relative_humidity_2m', 'apparent_temperature',
      'weather_code', 'wind_speed_10m', 'wind_direction_10m',
      'surface_pressure', 'cloud_cover', 'is_day'
    ].join(','),
    hourly: ['temperature_2m', 'weather_code', 'precipitation_probability'].join(','),
    daily: [
      'weather_code', 'temperature_2m_max', 'temperature_2m_min',
      'sunrise', 'sunset', 'uv_index_max'
    ].join(','),
    timezone: timezone || 'auto',
    forecast_days: 7,
  });

  const url = `${FORECAST_URL}?${params.toString()}`;
  return fetchJSON(url);
}

/* =========================================================
   Geocoding suggestions (debounced as-you-type search)
   ========================================================= */
els.input.addEventListener('input', () => {
  clearTimeout(state.debounceTimer);
  const query = els.input.value.trim();

  if (query.length < 2) {
    hideSuggestions();
    return;
  }

  state.debounceTimer = setTimeout(async () => {
    try {
      const results = await geocodeCity(query);
      renderSuggestions(results);
    } catch (err) {
      hideSuggestions();
    }
  }, 350);
});

function renderSuggestions(results) {
  state.currentSuggestions = results;
  state.activeSuggestionIndex = -1;
  els.suggestionList.innerHTML = '';

  results.forEach((place, idx) => {
    const li = document.createElement('li');
    li.className = 'suggestion-item';
    li.setAttribute('role', 'option');
    li.id = `suggestion-${idx}`;

    const labelParts = [place.admin1, place.country].filter(Boolean).join(', ');
    li.innerHTML = `<span>${escapeHTML(place.name)}</span><small>${escapeHTML(labelParts)}</small>`;

    li.addEventListener('click', () => selectSuggestion(place));
    els.suggestionList.appendChild(li);
  });

  els.suggestionList.classList.toggle('hidden', results.length === 0);
}

function hideSuggestions() {
  els.suggestionList.classList.add('hidden');
  els.suggestionList.innerHTML = '';
  state.currentSuggestions = [];
  state.activeSuggestionIndex = -1;
}

function selectSuggestion(place) {
  els.input.value = place.name;
  hideSuggestions();
  loadWeatherForPlace(place);
}

/* Keyboard navigation for suggestions */
els.input.addEventListener('keydown', (e) => {
  const items = els.suggestionList.querySelectorAll('.suggestion-item');
  if (els.suggestionList.classList.contains('hidden') || items.length === 0) return;

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    state.activeSuggestionIndex = (state.activeSuggestionIndex + 1) % items.length;
    updateActiveSuggestion(items);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    state.activeSuggestionIndex = (state.activeSuggestionIndex - 1 + items.length) % items.length;
    updateActiveSuggestion(items);
  } else if (e.key === 'Enter' && state.activeSuggestionIndex >= 0) {
    e.preventDefault();
    selectSuggestion(state.currentSuggestions[state.activeSuggestionIndex]);
  } else if (e.key === 'Escape') {
    hideSuggestions();
  }
});

function updateActiveSuggestion(items) {
  items.forEach((item, idx) => {
    item.classList.toggle('active', idx === state.activeSuggestionIndex);
  });
  if (state.activeSuggestionIndex >= 0) {
    items[state.activeSuggestionIndex].scrollIntoView({ block: 'nearest' });
  }
}

document.addEventListener('click', (e) => {
  if (!els.suggestionList.contains(e.target) && e.target !== els.input) {
    hideSuggestions();
  }
});

/* =========================================================
   Form submit -> geocode the typed city, then fetch weather
   ========================================================= */
els.form.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideSuggestions();
  const query = els.input.value.trim();
  if (!query) return;

  setLoading();
  try {
    const results = await geocodeCity(query);
    await loadWeatherForPlace(results[0]);
  } catch (err) {
    setError(err);
  }
});

els.retryBtn.addEventListener('click', () => {
  els.form.requestSubmit ? els.form.requestSubmit() : els.form.dispatchEvent(new Event('submit'));
});

/* =========================================================
   Geolocation ("Use my location")
   ========================================================= */
els.locateBtn.addEventListener('click', () => {
  if (!('geolocation' in navigator)) {
    setError(new WeatherAppError('Geolocation is not supported by your browser.', 'generic'));
    return;
  }

  setLoading();
  navigator.geolocation.getCurrentPosition(
    async (position) => {
      const { latitude, longitude } = position.coords;
      try {
        await loadWeatherForPlace({
          name: 'Your Location',
          country: '',
          admin1: '',
          latitude,
          longitude,
        });
      } catch (err) {
        setError(err);
      }
    },
    () => {
      setError(new WeatherAppError('Location access was denied or unavailable. Please search for a city instead.', 'generic'));
    },
    { timeout: 10000 }
  );
});

/* =========================================================
   Core: load + render weather for a resolved place
   ========================================================= */
async function loadWeatherForPlace(place) {
  setLoading();
  try {
    const data = await fetchForecast(place.latitude, place.longitude, place.timezone);
    state.lastWeatherData = data;

    const labelParts = [place.admin1, place.country].filter(Boolean).join(', ');
    state.lastLocationLabel = {
      name: place.name,
      meta: labelParts || data.timezone,
    };

    renderDashboard();
    saveRecent(place);
    renderRecents();
    setSuccess();
  } catch (err) {
    setError(err instanceof WeatherAppError ? err : new WeatherAppError('Unable to fetch weather data. Please try again.', 'generic'));
  }
}

/* =========================================================
   UI state management
   ========================================================= */
function setLoading() {
  els.loading.classList.remove('hidden');
  els.error.classList.add('hidden');
  els.empty.classList.add('hidden');
  els.dashboard.classList.add('hidden');
}

function setError(err) {
  els.loading.classList.add('hidden');
  els.empty.classList.add('hidden');
  els.dashboard.classList.add('hidden');
  els.error.classList.remove('hidden');
  els.errorMessage.textContent = err.message || 'Something went wrong. Please try again.';
}

function setSuccess() {
  els.loading.classList.add('hidden');
  els.error.classList.add('hidden');
  els.empty.classList.add('hidden');
  els.dashboard.classList.remove('hidden');
}

/* =========================================================
   Rendering: parses nested JSON (current/hourly/daily) into DOM
   ========================================================= */
function renderDashboard() {
  const data = state.lastWeatherData;
  if (!data || !data.current) return;

  const isF = state.unit === 'fahrenheit';
  const tempUnitSymbol = isF ? '°F' : '°C';

  /* --- Header / current --- */
  els.cityName.textContent = state.lastLocationLabel?.name || 'Unknown location';
  els.cityMeta.textContent = state.lastLocationLabel?.meta || data.timezone || '';

  const localDate = new Date(data.current.time);
  els.localTime.textContent = `Local time: ${localDate.toLocaleString(undefined, {
    weekday: 'short', hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric'
  })}`;

  const [icon, desc] = describeWeatherCode(data.current.weather_code);
  els.currentIcon.textContent = data.current.is_day === 0 && icon === '☀️' ? '🌙' : icon;
  els.currentDesc.textContent = desc;

  const curTemp = convertTemp(data.current.temperature_2m, isF);
  const feelsTemp = convertTemp(data.current.apparent_temperature, isF);
  els.currentTemp.textContent = `${Math.round(curTemp)}${tempUnitSymbol}`;
  els.feelsLike.textContent = `Feels like ${Math.round(feelsTemp)}${tempUnitSymbol}`;

  /* --- Metrics grid --- */
  els.humidity.textContent = Math.round(data.current.relative_humidity_2m);
  els.windSpeed.textContent = Math.round(data.current.wind_speed_10m);
  els.windUnit.textContent = 'km/h';
  els.windDir.textContent = degToCompass(data.current.wind_direction_10m);
  els.pressure.textContent = Math.round(data.current.surface_pressure);
  els.cloudCover.textContent = Math.round(data.current.cloud_cover);

  const todayUv = data.daily?.uv_index_max?.[0];
  els.uvIndex.textContent = todayUv !== undefined ? todayUv.toFixed(1) : '—';

  const sunriseTime = data.daily?.sunrise?.[0];
  const sunsetTime = data.daily?.sunset?.[0];
  els.sunrise.textContent = sunriseTime ? formatTime(sunriseTime) : '—';
  els.sunset.textContent = sunsetTime ? formatTime(sunsetTime) : '—';

  /* --- Hourly forecast (next 24h from current time) --- */
  renderHourly(data, isF);

  /* --- 7-day forecast --- */
  renderDaily(data, isF);

  /* --- Unit toggle buttons --- */
  els.unitC.classList.toggle('active', !isF);
  els.unitF.classList.toggle('active', isF);
}

function renderHourly(data, isF) {
  els.hourlyScroll.innerHTML = '';
  const { time = [], temperature_2m = [], weather_code = [] } = data.hourly || {};

  const now = new Date(data.current.time);
  let startIdx = time.findIndex((t) => new Date(t) >= now);
  if (startIdx === -1) startIdx = 0;

  const slice = time.slice(startIdx, startIdx + 24);

  slice.forEach((t, i) => {
    const idx = startIdx + i;
    const [icon] = describeWeatherCode(weather_code[idx]);
    const temp = convertTemp(temperature_2m[idx], isF);

    const item = document.createElement('div');
    item.className = 'hourly-item';
    item.innerHTML = `
      <p class="h-time">${formatHour(t)}</p>
      <span class="h-icon" aria-hidden="true">${icon}</span>
      <p class="h-temp">${Math.round(temp)}°</p>
    `;
    els.hourlyScroll.appendChild(item);
  });
}

function renderDaily(data, isF) {
  els.dailyGrid.innerHTML = '';
  const {
    time = [], weather_code = [], temperature_2m_max = [], temperature_2m_min = []
  } = data.daily || {};

  time.forEach((t, idx) => {
    const [icon] = describeWeatherCode(weather_code[idx]);
    const maxT = Math.round(convertTemp(temperature_2m_max[idx], isF));
    const minT = Math.round(convertTemp(temperature_2m_min[idx], isF));
    const dayLabel = idx === 0 ? 'Today' : new Date(t).toLocaleDateString(undefined, { weekday: 'short' });

    const item = document.createElement('div');
    item.className = 'daily-item';
    item.innerHTML = `
      <p class="d-day">${dayLabel}</p>
      <span class="d-icon" aria-hidden="true">${icon}</span>
      <p class="d-temps"><strong>${maxT}°</strong> / ${minT}°</p>
    `;
    els.dailyGrid.appendChild(item);
  });
}

/* =========================================================
   Unit conversion + formatting helpers
   ========================================================= */
function convertTemp(celsius, toFahrenheit) {
  if (celsius === undefined || celsius === null) return NaN;
  return toFahrenheit ? (celsius * 9) / 5 + 32 : celsius;
}

function formatTime(isoString) {
  return new Date(isoString).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function formatHour(isoString) {
  return new Date(isoString).toLocaleTimeString(undefined, { hour: 'numeric' });
}

function escapeHTML(str = '') {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

/* =========================================================
   Unit toggle buttons
   ========================================================= */
[els.unitC, els.unitF].forEach((btn) => {
  btn.addEventListener('click', () => {
    const unit = btn.dataset.unit;
    if (unit === state.unit) return;
    state.unit = unit;
    localStorage.setItem(UNIT_KEY, unit);
    if (state.lastWeatherData) renderDashboard();
  });
});

/* =========================================================
   Recent searches (localStorage)
   ========================================================= */
function getRecents() {
  try {
    return JSON.parse(localStorage.getItem(RECENTS_KEY)) || [];
  } catch {
    return [];
  }
}

function saveRecent(place) {
  if (!place.name || place.name === 'Your Location') return;
  let recents = getRecents();
  recents = recents.filter((r) => !(r.name === place.name && r.country === place.country));
  recents.unshift({
    name: place.name,
    country: place.country || '',
    admin1: place.admin1 || '',
    latitude: place.latitude,
    longitude: place.longitude,
    timezone: place.timezone,
  });
  recents = recents.slice(0, MAX_RECENTS);
  localStorage.setItem(RECENTS_KEY, JSON.stringify(recents));
}

function renderRecents() {
  const recents = getRecents();
  els.recentList.innerHTML = '';

  if (recents.length === 0) {
    els.recentList.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">No recent searches yet.</p>';
    return;
  }

  recents.forEach((place) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'recent-chip';
    chip.textContent = place.name;
    chip.addEventListener('click', () => {
      els.input.value = place.name;
      loadWeatherForPlace(place);
    });
    els.recentList.appendChild(chip);
  });
}

/* =========================================================
   Theme toggle (light/dark, with system preference + persistence)
   ========================================================= */
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  els.themeToggle.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
  els.themeToggle.querySelector('.theme-icon').textContent = theme === 'dark' ? '☀️' : '🌙';
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved) {
    applyTheme(saved);
    return;
  }
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(prefersDark ? 'dark' : 'light');
}

els.themeToggle.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  localStorage.setItem(THEME_KEY, next);
});

/* =========================================================
   Init
   ========================================================= */
function init() {
  initTheme();
  renderRecents();

  // Set initial unit toggle UI
  els.unitC.classList.toggle('active', state.unit === 'celsius');
  els.unitF.classList.toggle('active', state.unit === 'fahrenheit');

  // Auto-load the most recent city, if any, on first visit
  const recents = getRecents();
  if (recents.length > 0) {
    loadWeatherForPlace(recents[0]);
  }
}

init();
