# Dream Vacation Destinations — Complete Project Documentation

This document explains **what** was built, **how** it was implemented, **why** each decision was made, and how the pieces fit together. It is intended as a learning reference for full-stack development with Docker.

---

## Table of contents

1. [Project overview](#1-project-overview)
2. [What was implemented](#2-what-was-implemented)
3. [Architecture](#3-architecture)
4. [Backend implementation](#4-backend-implementation)
5. [Frontend implementation](#5-frontend-implementation)
6. [Docker and deployment](#6-docker-and-deployment)
7. [Data flow (end to end)](#7-data-flow-end-to-end)
8. [Design decisions and rationale](#8-design-decisions-and-rationale)
9. [Running the project](#9-running-the-project)
10. [Project structure reference](#10-project-structure-reference)

---

## 1. Project overview

**Dream Vacation Destinations** is a full-stack web application that lets users build a personal bucket list of countries they want to visit. Users type a country name, the app fetches real-world data from external APIs, stores the result in a PostgreSQL database, and displays each destination as a card with flag, capital, population, and region.

The project was inspired by [Dream-Vacation-App](https://github.com/obusorezekiel/Dream-Vacation-App) and was structured primarily as a **Docker learning exercise**: it demonstrates how to containerize a React frontend, a Node.js API, and a database, then orchestrate them with Docker Compose.

| Layer      | Technology                          |
|------------|-------------------------------------|
| Frontend   | React 18, Vite 6, CSS               |
| Backend    | Node.js 20, Express 4, `pg`         |
| Database   | PostgreSQL 16                       |
| External   | REST Countries API (+ fallback API) |
| Containers | Docker, Docker Compose, nginx     |

---

## 2. What was implemented

### User-facing features

| Feature | Description |
|---------|-------------|
| **Add a country** | User enters a name (e.g. "Japan"); the backend looks it up and saves it to the list |
| **View the list** | All saved countries appear as cards, sorted alphabetically by name |
| **Country details** | Each card shows flag image, capital, formatted population, and geographic region |
| **Remove a country** | User can delete any entry from their bucket list |
| **Feedback messages** | Success and error messages for add, remove, and load operations |
| **Loading states** | UI shows loading while fetching the list and while adding a country |

### Backend capabilities

| Capability | Description |
|------------|-------------|
| **REST API** | Four endpoints under `/api` for health, list, add, and delete |
| **Database persistence** | PostgreSQL table `countries` with auto-created schema on startup |
| **External API integration** | Primary lookup via REST Countries; automatic fallback to Geocoded.me |
| **Resilience** | Retry loop waiting for DB; health check endpoint; duplicate-country handling |
| **Startup sequencing** | Waits for PostgreSQL before creating tables and listening for requests |

### Infrastructure

| Capability | Description |
|------------|-------------|
| **Three-service stack** | `db`, `backend`, and `frontend` defined in `docker-compose.yml` |
| **Persistent storage** | Named Docker volume `postgres_data` survives container restarts |
| **Health-based dependencies** | Backend starts only after PostgreSQL passes `pg_isready` |
| **Production-style frontend** | Multi-stage Docker build: Node compiles React; nginx serves static files |
| **API proxying** | nginx (production) and Vite dev server (local dev) forward `/api` to the backend |
| **Local dev without Docker** | Backend and frontend can run independently with npm |

---

## 3. Architecture

### High-level diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                         User browser                            │
│                    http://localhost:8080                        │
└────────────────────────────┬────────────────────────────────────┘
                             │
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│  frontend (vacation-frontend)                                   │
│  nginx:alpine — serves React static build on port 80            │
│  Proxies /api/* → backend:3001                                  │
└────────────────────────────┬────────────────────────────────────┘
                             │  /api/countries, etc.
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│  backend (vacation-backend)                                     │
│  node:20-alpine — Express API on port 3001                      │
│  Talks to PostgreSQL + external country APIs                    │
└──────────────┬─────────────────────────────┬──────────────────┘
               │                             │
               ▼                             ▼
┌──────────────────────────┐    ┌─────────────────────────────────┐
│  db (vacation-db)        │    │  External APIs                  │
│  postgres:16-alpine      │    │  • restcountries.com/v3.1       │
│  Internal port 5432      │    │  • api.geocoded.me/v2 (fallback)│
│  Volume: postgres_data   │    └─────────────────────────────────┘
└──────────────────────────┘
```

### Service responsibilities

- **Frontend** — UI only. It never talks to the database or external APIs directly. All data goes through `/api` on the same origin (avoiding CORS issues in the browser).
- **Backend** — Business logic, validation, external API calls, and database reads/writes.
- **Database** — Long-term storage of the user's vacation list.

### Network and ports (Docker)

| Service  | Host port | Container port | Exposed to host? |
|----------|-----------|----------------|------------------|
| frontend | 8080      | 80             | Yes              |
| backend  | 3001      | 3001           | Yes              |
| db       | —         | 5432           | No (internal)    |

The database is **not** published to the host. Only the backend container can reach it via the hostname `db` on Docker's internal network. This is a common security pattern: the DB stays inside the compose network.

---

## 4. Backend implementation

**Location:** `backend/server.js`

### Dependencies

| Package   | Role |
|-----------|------|
| `express` | HTTP server and routing |
| `cors`    | Allows cross-origin requests (useful for local dev when frontend runs on a different port) |
| `axios`   | HTTP client for external country APIs |
| `pg`      | PostgreSQL connection pool |

### Database schema

On startup, `initDb()` runs:

```sql
CREATE TABLE IF NOT EXISTS countries (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL UNIQUE,
  capital VARCHAR(255),
  population BIGINT,
  region VARCHAR(255),
  flag TEXT
)
```

- **`name` is UNIQUE** — prevents duplicate entries at the database level.
- **`SERIAL` primary key** — auto-incrementing integer used by the DELETE endpoint.
- **Schema is created at runtime** — no separate migration tool; suitable for a small learning project.

### Startup sequence

1. **`waitForDb()`** — Retries `SELECT 1` up to 30 times (2 seconds apart) until PostgreSQL accepts connections. This complements Docker Compose's `depends_on` health check: even after the DB container is "healthy," the Node process may start before the connection is fully ready.
2. **`initDb()`** — Creates the `countries` table if it does not exist.
3. **`app.listen(PORT)`** — Starts the HTTP server (default port 3001).

If startup fails, the process exits with code 1 so Docker can restart the container (`restart: on-failure`).

### External country lookup

Two functions fetch country data:

| Function | API | Endpoint pattern |
|----------|-----|------------------|
| `fetchFromRestCountries(name)` | REST Countries v3.1 | `GET /name/{name}?fullText=false` |
| `fetchFromFallback(name)` | Geocoded.me v2 | `GET /countries?q={name}&limit=1` |

`lookupCountry(name)` tries the primary API first. If it fails (except for a 404 "not found") or returns no data, it falls back to Geocoded.me. The fallback builds flag URLs from ISO2 codes via `flagcdn.com` when needed.

**Why a fallback?** REST Countries v3.1 has been deprecated. The fallback keeps the app working when the primary API is down or rate-limited.

Both sources are normalized into the same shape before insert:

```javascript
{
  name, capital, population, region, flag
}
```

### API endpoints

#### `GET /api/health`

- Runs `SELECT 1` against the database.
- Returns `{ status: 'ok' }` or HTTP 503 if the DB is unreachable.
- Useful for monitoring and orchestration health checks.

#### `GET /api/countries`

- Returns all rows: `id, name, capital, population, region, flag`.
- Ordered alphabetically by `name`.

#### `POST /api/countries`

**Request body:** `{ "name": "Japan" }`

**Flow:**

1. Validate that `name` is non-empty.
2. Call `lookupCountry(name.trim())`.
3. If not found → HTTP 404.
4. `INSERT ... ON CONFLICT (name) DO NOTHING RETURNING *`.
5. If no row returned (duplicate) → HTTP 409.
6. Otherwise → HTTP 201 with the new country object.

Using `ON CONFLICT DO NOTHING` avoids race conditions and gives a clear 409 response when the country is already on the list.

#### `DELETE /api/countries/:id`

- Deletes by primary key `id`.
- Returns HTTP 204 on success, HTTP 404 if no row matched.

### Environment variables

| Variable | Purpose | Docker Compose value |
|----------|---------|----------------------|
| `DATABASE_URL` | PostgreSQL connection string | `postgres://vacation:vacation@db:5432/vacation_db` |
| `PORT` | HTTP listen port | `3001` |
| `COUNTRIES_API_BASE_URL` | Primary country API | `https://restcountries.com/v3.1` |
| `COUNTRIES_API_FALLBACK_BASE_URL` | Fallback API | `https://api.geocoded.me/v2` |

For local non-Docker development, copy `backend/.env.example` to `backend/.env` and point `DATABASE_URL` at a local PostgreSQL instance.

### Backend Dockerfile

```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
EXPOSE 3001
CMD ["npm", "start"]
```

- **`node:20-alpine`** — Small image, LTS Node version.
- **`--omit=dev`** — Production install only (no devDependencies in this project anyway).
- **`.dockerignore`** — Excludes `node_modules`, `.env`, and logs from the build context.

---

## 5. Frontend implementation

**Location:** `frontend/src/`

### Stack

| Piece | Choice | Why |
|-------|--------|-----|
| React 18 | UI library | Component model fits list + form + cards |
| Vite 6 | Build tool | Fast dev server, simple config, modern ESM |
| Plain CSS | Styling | No extra UI framework; keeps the project small |
| DM Sans (Google Fonts) | Typography | Clean, readable sans-serif |

### Main component: `App.jsx`

State is managed with React hooks (no Redux or external state library):

| State | Purpose |
|-------|---------|
| `countries` | Array of country objects from the API |
| `countryName` | Controlled input for the add form |
| `loading` | Initial fetch in progress |
| `submitting` | Add request in progress |
| `message` | `{ type: 'success' \| 'error', text: string }` or `null` |

**`API_URL = '/api'`** — Relative path so the same code works in:

- **Docker/production** — nginx proxies `/api` to the backend.
- **Local dev** — Vite dev server proxies `/api` to `localhost:3001`.

### Key behaviors

1. **On mount** — `useEffect` calls `fetchCountries()` to load the saved list.
2. **Add country** — Form submit POSTs `{ name }`, appends the returned country, re-sorts alphabetically client-side, clears the input, shows success message.
3. **Remove country** — DELETE by `id`, filters local state on success.
4. **Population formatting** — `Intl.NumberFormat()` for locale-aware thousands separators.
5. **Error handling** — API error messages from `data.error` are shown when available.

### UI structure

```
App
├── Header (title + subtitle)
├── Add form (text input + submit button)
├── Message banner (conditional)
└── Content area
    ├── Loading text
    ├── Empty state (dashed border)
    └── Country grid
        └── Country cards (flag, name, details, remove button)
```

### Styling approach

- **`index.css`** — Global reset, dark gradient background, base typography.
- **`App.css`** — Component layout: responsive CSS grid (`auto-fill, minmax(280px, 1fr)`), card hover effects, semantic success/error colors.

The design uses a dark theme (`#0f172a` → `#0c4a6e` gradient) with slate cards and sky-blue accents for primary actions.

### Vite configuration (`vite.config.js`)

```javascript
server: {
  port: 3000,
  proxy: {
    '/api': { target: 'http://localhost:3001', changeOrigin: true },
  },
}
```

This mirrors production nginx behavior during development: the browser always calls `/api/...` on the frontend origin.

### Frontend Dockerfile (multi-stage)

**Stage 1 — `build` (node:20-alpine):**

1. Install dependencies.
2. Run `npm run build` → outputs static files to `dist/`.

**Stage 2 — production (nginx:alpine):**

1. Copy `dist/` to `/usr/share/nginx/html`.
2. Copy custom `nginx.conf`.
3. Run nginx in foreground (`daemon off`).

**Why multi-stage?** The final image contains only nginx and static HTML/JS/CSS — not Node, `node_modules`, or source files. Smaller image, faster deploys, smaller attack surface.

### nginx configuration (`nginx.conf`)

| Location | Behavior |
|----------|----------|
| `/api/` | Reverse proxy to `http://backend:3001` (Docker service name) |
| `/` | `try_files` for SPA routing — falls back to `index.html` |

`backend` resolves via Docker Compose's internal DNS to the backend container.

---

## 6. Docker and deployment

### `docker-compose.yml` breakdown

#### `db` service

```yaml
image: postgres:16-alpine
environment:
  POSTGRES_USER: vacation
  POSTGRES_PASSWORD: vacation
  POSTGRES_DB: vacation_db
volumes:
  - postgres_data:/var/lib/postgresql/data
healthcheck:
  test: ["CMD-SHELL", "pg_isready -U vacation -d vacation_db"]
```

- **Alpine variant** — Smaller image.
- **Named volume** — Data persists when containers are recreated; wiped only with `docker compose down -v`.
- **Health check** — `pg_isready` confirms PostgreSQL accepts connections before dependents start.

#### `backend` service

```yaml
build: ./backend
depends_on:
  db:
    condition: service_healthy
restart: on-failure
ports:
  - "3001:3001"
```

- **`condition: service_healthy`** — Waits for DB health check, not just container start.
- **`restart: on-failure`** — Restarts if the Node process crashes (e.g. DB connection failure at startup).

#### `frontend` service

```yaml
build: ./frontend
depends_on:
  - backend
ports:
  - "8080:80"
```

- **`depends_on: backend`** — Ensures backend starts first (order only; no health condition).
- **Port 8080 on host** — Avoids needing admin rights for port 80 on the host.

### What Docker Compose provides automatically

- **Default network** — All services can reach each other by service name (`db`, `backend`, `frontend`).
- **Volume management** — `postgres_data` created and attached automatically.
- **Build context** — `build: ./backend` and `build: ./frontend` use each folder's Dockerfile.

---

## 7. Data flow (end to end)

### Adding a country

```
User types "Brazil" → clicks Add
        │
        ▼
Frontend: POST /api/countries  { name: "Brazil" }
        │
        ▼
nginx: proxy_pass → backend:3001
        │
        ▼
Backend: lookupCountry("Brazil")
        │
        ├─► GET restcountries.com/v3.1/name/Brazil
        │   (or fallback: api.geocoded.me/v2/countries?q=Brazil)
        │
        ▼
Backend: INSERT INTO countries (...) VALUES (...)
        │
        ▼
PostgreSQL: stores row, returns id + fields
        │
        ▼
Backend: 201 { id, name, capital, population, region, flag }
        │
        ▼
Frontend: updates state, shows card + success message
```

### Loading the list on page open

```
Browser loads http://localhost:8080
        │
        ▼
nginx serves index.html + JS bundle
        │
        ▼
React mounts → GET /api/countries
        │
        ▼
Backend: SELECT ... ORDER BY name
        │
        ▼
Frontend: renders country grid (or empty state)
```

### Removing a country

```
User clicks "Remove from list"
        │
        ▼
DELETE /api/countries/:id
        │
        ▼
Backend: DELETE FROM countries WHERE id = $1
        │
        ▼
204 No Content
        │
        ▼
Frontend: filters country out of local state
```

---

## 8. Design decisions and rationale

| Decision | Rationale |
|----------|-----------|
| **Three-tier architecture** | Separates concerns: UI, API, and data. Each layer can be scaled or replaced independently. |
| **Backend as API gateway to external services** | Hides third-party API details, normalizes response shape, and keeps API keys/URLs server-side if added later. |
| **PostgreSQL over SQLite** | Realistic production setup; teaches connection strings, pooling, and Docker volume persistence. |
| **No ORM (raw SQL via `pg`)** | Keeps dependencies minimal and SQL visible for learning. |
| **Relative `/api` paths** | Same frontend code works behind nginx proxy and Vite dev proxy without environment-specific API URLs. |
| **CORS enabled on backend** | Supports local dev when frontend might hit backend directly on port 3001. |
| **Duplicate handling via UNIQUE + ON CONFLICT** | Database enforces integrity; API returns clear 409 message. |
| **DB wait retry in application** | `depends_on` does not guarantee the app can connect immediately; retries handle startup race conditions. |
| **Multi-stage frontend Docker build** | Production best practice: small nginx image without build toolchain. |
| **DB not exposed on host** | Reduces accidental public exposure; backend is the only DB client. |
| **Inspired by Dream-Vacation-App** | Familiar domain (travel bucket list) keeps focus on infrastructure and full-stack patterns rather than novel product logic. |

### Trade-offs acknowledged

- **No authentication** — Anyone with access to the app shares one global list. Acceptable for a local learning demo.
- **No migrations** — Schema is `CREATE TABLE IF NOT EXISTS` only. Fine for v1; a production app would use migration tools.
- **Single global list** — No per-user data; simplifies the data model.
- **Frontend port 8080** — Chosen for ease of local use; production would typically use 80/443 behind a reverse proxy.

---

## 9. Running the project

### With Docker (recommended)

```bash
docker compose up --build
```

Open **http://localhost:8080**.

```bash
# Background
docker compose up --build -d

# Logs
docker compose logs -f backend

# Stop (keep data)
docker compose down

# Stop and wipe database
docker compose down -v
```

### Without Docker

**Terminal 1 — PostgreSQL:** Run PostgreSQL 16 locally with database `vacation_db`, user/password `vacation`.

**Terminal 2 — Backend:**

```bash
cd backend
npm install
cp .env.example .env
npm start
```

**Terminal 3 — Frontend:**

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:3000** (Vite default).

---

## 10. Project structure reference

```
KH_PRACTICE/
├── docker-compose.yml          # Orchestrates db, backend, frontend
├── README.md                   # Quick start and command cheat sheet
├── DOCUMENTATION.md            # This file — full technical documentation
│
├── backend/
│   ├── Dockerfile              # Node 20 Alpine image
│   ├── .dockerignore
│   ├── .env.example            # Local dev environment template
│   ├── package.json
│   └── server.js               # Express API, DB init, country lookup
│
└── frontend/
    ├── Dockerfile              # Multi-stage: Vite build + nginx
    ├── .dockerignore
    ├── nginx.conf              # Static files + /api proxy
    ├── index.html
    ├── vite.config.js          # Dev server + API proxy
    ├── package.json
    └── src/
        ├── main.jsx            # React entry point
        ├── App.jsx             # Main UI and API calls
        ├── App.css             # Component styles
        └── index.css           # Global styles
```

### API quick reference

| Method | Endpoint | Success | Error codes |
|--------|----------|---------|-------------|
| GET | `/api/health` | 200 `{ status: 'ok' }` | 503 |
| GET | `/api/countries` | 200 `[...]` | 500 |
| POST | `/api/countries` | 201 `{ country }` | 400, 404, 409, 500 |
| DELETE | `/api/countries/:id` | 204 | 404, 500 |

---

## Summary

This project implements a **containerized full-stack vacation bucket list app**: React collects user input and displays saved countries; Express validates requests, fetches country metadata from external APIs, and persists data in PostgreSQL; Docker Compose wires the three services together with health checks, networking, and persistent storage. The implementation prioritizes **clarity for learning** — explicit SQL, minimal abstractions, documented proxies, and production-oriented patterns (multi-stage builds, internal DB networking, API fallback) without unnecessary complexity.

For day-to-day commands, see [README.md](./README.md).
