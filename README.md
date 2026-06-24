# Dream Vacation Destinations

A simple full-stack app for building a bucket list of countries to visit — built to help you learn **Docker** and **Docker Compose**.

Inspired by [Dream-Vacation-App](https://github.com/obusorezekiel/Dream-Vacation-App).

**Full technical documentation:** [DOCUMENTATION.md](./DOCUMENTATION.md) — architecture, implementation details, data flow, and design rationale.

**Docker reference (plain text):** [DOCUMENTATION.txt](./DOCUMENTATION.txt) — Dockerfile standards, Compose, volumes, networking, registry, and CI/CD patterns for this project.

## What it does

- **Add countries** to your dream vacation list (data fetched from the [REST Countries API](https://restcountries.com))
- **View details** — capital, population, region, and flag for each country
- **Remove countries** from your list

## Architecture

```
┌─────────────┐     ┌─────────────┐     ┌──────────────┐
│  Frontend   │────▶│   Backend   │────▶│  PostgreSQL  │
│  (React)    │     │  (Express)  │     │   (db)       │
│  port 8080  │     │  port 3001  │     │  (internal)  │
└─────────────┘     └─────────────┘     └──────────────┘
```

| Service  | Tech              | Docker image        |
|----------|-------------------|---------------------|
| frontend | React + Vite + nginx | Multi-stage build |
| backend  | Node.js + Express | node:20-alpine      |
| db       | PostgreSQL 16     | postgres:16-alpine  |

## Quick start with Docker

**Prerequisites:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed and running.

```bash
# Build and start all services
docker compose up --build

# Or run in the background
docker compose up --build -d
```

Open **http://localhost:8080** in your browser.

## Useful Docker commands

```bash
# View running containers
docker compose ps

# View logs
docker compose logs -f

# View logs for one service
docker compose logs -f backend

# Stop all services
docker compose down

# Stop and remove volumes (clears database)
docker compose down -v

# Rebuild a single service
docker compose up --build backend
```

## Run locally without Docker

### Backend

```bash
cd backend
npm install
cp .env.example .env   # then edit values if needed
npm start
```

Key environment variables:

| Variable | Default | Description |
|----------|---------|-------------|
| `DATABASE_URL` | — | PostgreSQL connection string |
| `PORT` | `3001` | Backend server port |
| `COUNTRIES_API_BASE_URL` | `https://restcountries.com/v3.1` | REST Countries API base URL (v3.1 is deprecated; fallback is used automatically) |
| `COUNTRIES_API_FALLBACK_BASE_URL` | `https://api.geocoded.me/v2` | Fallback API when the primary source is unavailable |

### Frontend

```bash
cd frontend
npm install
npm run dev
```

The Vite dev server proxies `/api` requests to `http://localhost:3001`.

## Project structure

```
.
├── docker-compose.yml      # Orchestrates all 3 services
├── backend/
│   ├── Dockerfile
│   ├── server.js           # Express API
│   └── package.json
└── frontend/
    ├── Dockerfile          # Multi-stage: build + nginx
    ├── nginx.conf          # Proxies /api to backend
    ├── src/
    └── package.json
```

## API endpoints

| Method | Endpoint              | Description              |
|--------|-----------------------|--------------------------|
| GET    | `/api/health`         | Health check             |
| GET    | `/api/countries`      | List saved countries     |
| POST   | `/api/countries`      | Add a country by name    |
| DELETE | `/api/countries/:id`  | Remove a country         |

## Learning notes

- **`Dockerfile`** — instructions to build a single container image
- **`docker-compose.yml`** — defines multiple services, networking, volumes, and dependencies
- **`depends_on` + `healthcheck`** — backend waits until PostgreSQL is ready before starting
- **Multi-stage frontend build** — Node builds the React app; nginx serves the static files (smaller final image)
- **Named volume (`postgres_data`)** — database data persists across container restarts
