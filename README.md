# 🗺️ Google Maps Lead Scraper

A production-grade Node.js web scraper that extracts business leads directly from Google Maps using Puppeteer stealth automation — no API required.

---

## 📁 Folder Structure

```
gmaps-leads/
├── server.js                 # Express entry point
├── package.json
├── .env                      # Config (copy from .env.example)
├── .gitignore
│
├── scraper/
│   ├── maps.js               # Core Google Maps scraper
│   └── email.js              # Website email extractor
│
├── routes/
│   └── search.js             # /search API endpoint + CSV export
│
├── utils/
│   ├── browser.js            # Stealth Puppeteer factory
│   └── logger.js             # Winston logger + stats tracker
│
├── public/
│   └── index.html            # Frontend UI
│
└── logs/                     # Auto-created on first run
    ├── combined.log
    └── errors.log
```

---

## 🚀 Installation

### Prerequisites
- **Node.js** v18+
- **Chrome** or **Chromium** (Puppeteer downloads it automatically)

### Steps

```bash
# 1. Clone / download the project
cd gmaps-leads

# 2. Install dependencies
npm install

# 3. Configure environment
cp .env .env.local      # Optional: keep .env as-is or customize

# 4. Start the server
npm start

# 5. Open browser
open http://localhost:3000
```

---

## ⚙️ Configuration (.env)

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Server port |
| `MAX_RESULTS` | `20` | Max leads per search (cap: 50) |
| `SCROLL_DELAY_MS` | `2000` | Delay between scrolls |
| `DETAIL_CONCURRENCY` | `3` | Parallel detail scrapers |
| `EMAIL_CONCURRENCY` | `2` | Parallel email scrapers |
| `MIN_DELAY_MS` | `1000` | Min random delay |
| `MAX_DELAY_MS` | `3000` | Max random delay |
| `PAGE_TIMEOUT_MS` | `30000` | Page load timeout |
| `HEADLESS` | `true` | Set `false` to watch browser |
| `PROXY_HOST` | _(empty)_ | Proxy hostname (optional) |
| `PROXY_PORT` | _(empty)_ | Proxy port (optional) |
| `PROXY_USER` | _(empty)_ | Proxy username (optional) |
| `PROXY_PASS` | _(empty)_ | Proxy password (optional) |

---

## 🔌 API Reference

### `GET /search`

Search Google Maps and extract leads.

**Query Parameters:**

| Param | Required | Description |
|-------|----------|-------------|
| `q` | ✅ | Search query e.g. `dentists in Mumbai` |
| `max` | ❌ | Max results (default: 20, max: 50) |
| `emails` | ❌ | Extract emails: `true`/`false` (default: true) |
| `format` | ❌ | `json` (default) or `csv` |
| `nocache` | ❌ | Skip 10-min cache: `true`/`false` |

**Example:**
```
GET /search?q=dentists+in+mumbai&max=20&emails=true
```

**Response:**
```json
{
  "query": "dentists in Mumbai",
  "count": 18,
  "timestamp": "2024-01-15T10:30:00.000Z",
  "stats": {
    "total": 18,
    "success": 18,
    "withEmail": 7,
    "withPhone": 16,
    "withWebsite": 12,
    "emailRate": "39%"
  },
  "data": [
    {
      "name": "Smile Dental Clinic",
      "phone": "+91 98765 43210",
      "email": "info@smiledental.com",
      "website": "https://smiledental.com",
      "address": "123 MG Road, Bandra, Mumbai 400050",
      "map_link": "https://www.google.com/maps/place/..."
    }
  ]
}
```

### `POST /search/export`

Export data as CSV.

**Body:**
```json
{ "data": [ ...leads ] }
```

### `GET /search/stats`

Get current session statistics.

### `GET /health`

Server health check.

---

## 🛡️ Anti-Detection Features

1. **puppeteer-extra-plugin-stealth** — Patches 10+ browser detection fingerprints
2. **User agent rotation** — Pool of real Chrome/Firefox/Safari UAs
3. **Random delays** — Human-like 1–3s pauses between actions
4. **Resource blocking** — Images/fonts/ads blocked for speed
5. **Navigator override** — `webdriver` flag removed
6. **Proxy support** — Pass through any HTTP proxy
7. **Request headers** — Realistic Accept-Language, Accept-Encoding

---

## 🔧 Troubleshooting

| Problem | Solution |
|---------|----------|
| No results found | Google Maps UI changed — check selectors in `scraper/maps.js` |
| CAPTCHA blocked | Enable proxy, reduce concurrency, increase delays |
| Puppeteer won't launch | Run `npx puppeteer browsers install chrome` |
| Missing emails | Normal — many sites don't publicly list emails |
| Slow performance | Disable email extraction: `emails=false` |
| Debug mode | Set `HEADLESS=false` in `.env` to watch the browser |

---

## 📊 Performance Tips

- **20 results without emails**: ~2-3 minutes
- **20 results with emails**: ~5-10 minutes
- **50 results with emails**: ~15-25 minutes
- Reduce `DETAIL_CONCURRENCY` if getting blocked
- Use a residential proxy for better reliability

---

## ⚠️ Legal Notice

This tool is for educational purposes. Always comply with:
- Google's [Terms of Service](https://policies.google.com/terms)
- The target websites' robots.txt and ToS
- Applicable data protection laws (GDPR, CCPA, etc.)

Use responsibly and only for legitimate business purposes.
