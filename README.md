# SkyCast — Real-Time Weather Dashboard

A vanilla JavaScript weather dashboard demonstrating asynchronous JS and RESTful API consumption — no frameworks, no build tools, no API key required.

## Features

- **Fetch API + async/await** — all network calls use modern `fetch()` wrapped in `async` functions with `try/catch`.
- **Comprehensive error handling** — network failures, timeouts (via `AbortController`), non-200 HTTP responses, malformed JSON, and "city not found" all show distinct, user-friendly messages with a Retry button.
- **Nested JSON parsing** — renders Open-Meteo's nested `current` / `hourly` / `daily` objects into the current conditions card, an hourly scroller, and a 7-day forecast grid.
- **City search** — type-ahead autocomplete (debounced geocoding lookups) plus full keyboard navigation (arrow keys, Enter, Escape).
- **Geolocation** — "Use my location" button fetches weather for the browser's current position.
- **°C / °F toggle**, **dark/light theme** (respects system preference, persisted), and **recent searches** — all via `localStorage`.
- Fully responsive, semantic HTML, ARIA live regions for loading/error states, and keyboard-accessible controls.

## Data Source

Weather and geocoding data come from [Open-Meteo](https://open-meteo.com/), a free public API that **requires no API key or sign-up**, so the app works immediately after download.

- Geocoding: `https://geocoding-api.open-meteo.com/v1/search`
- Forecast: `https://api.open-meteo.com/v1/forecast`

## Running it

No build step needed.

1. Unzip the folder.
2. Open `index.html` directly in a browser, **or** serve it locally (recommended, avoids any browser file:// quirks):
   ```bash
   npx serve .
   # or
   python3 -m http.server 8080
   ```
3. Search a city, allow location access, or click a recent-search chip.

## File structure

```
weather-dashboard/
├── index.html      # Markup & ARIA structure
├── style.css       # Theming (CSS custom properties), responsive layout
├── script.js       # Fetch logic, error handling, rendering, state
└── README.md
```

## Notes

- Internet access is required at runtime to reach the Open-Meteo API.
- If geolocation or a search fails, the dashboard shows a clear error card with a Retry button rather than a blank/broken screen.
