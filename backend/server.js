const express = require('express');
const cors = require('cors');
const axios = require('axios');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3001;
const COUNTRIES_API_BASE_URL =
  process.env.COUNTRIES_API_BASE_URL || 'https://restcountries.com/v3.1';
const COUNTRIES_API_FALLBACK_BASE_URL =
  process.env.COUNTRIES_API_FALLBACK_BASE_URL || 'https://api.geocoded.me/v2';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

app.use(cors());
app.use(express.json());

async function initDb() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS countries (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL UNIQUE,
        capital VARCHAR(255),
        population BIGINT,
        region VARCHAR(255),
        flag TEXT
      )
    `);
  } finally {
    client.release();
  }
}

async function waitForDb(retries = 30, delayMs = 2000) {
  for (let i = 0; i < retries; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch {
      console.log(`Waiting for database... (${i + 1}/${retries})`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error('Could not connect to database');
}

async function fetchFromRestCountries(name) {
  const response = await axios.get(
    `${COUNTRIES_API_BASE_URL}/name/${encodeURIComponent(name)}?fullText=false`
  );

  if (!Array.isArray(response.data) || !response.data[0]) {
    return null;
  }

  const country = response.data[0];
  return {
    name: country.name.common,
    capital: country.capital?.[0] || 'N/A',
    population: country.population || 0,
    region: country.region || 'N/A',
    flag: country.flags?.png || '',
  };
}

async function fetchFromFallback(name) {
  const response = await axios.get(`${COUNTRIES_API_FALLBACK_BASE_URL}/countries`, {
    params: { q: name, limit: 1 },
  });

  const country = response.data?.data?.[0];
  if (!country) {
    return null;
  }

  const iso2 = country.iso2?.toLowerCase();
  return {
    name: country.name,
    capital: country.capital || 'N/A',
    population: country.population || 0,
    region: country.region || 'N/A',
    flag: iso2 ? `https://flagcdn.com/w320/${iso2}.png` : country.flagUrl || '',
  };
}

async function lookupCountry(name) {
  try {
    const primary = await fetchFromRestCountries(name);
    if (primary) {
      return primary;
    }
  } catch (err) {
    if (err.response?.status !== 404) {
      console.warn('Primary countries API unavailable, trying fallback:', err.message);
    }
  }

  return fetchFromFallback(name);
}

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'error', message: 'Database unavailable' });
  }
});

app.get('/api/countries', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, name, capital, population, region, flag FROM countries ORDER BY name'
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch countries' });
  }
});

app.post('/api/countries', async (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Country name is required' });
  }

  try {
    const country = await lookupCountry(name.trim());
    if (!country) {
      return res.status(404).json({ error: 'Country not found' });
    }

    const { rows } = await pool.query(
      `INSERT INTO countries (name, capital, population, region, flag)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (name) DO NOTHING
       RETURNING id, name, capital, population, region, flag`,
      [country.name, country.capital, country.population, country.region, country.flag]
    );

    if (rows.length === 0) {
      return res.status(409).json({ error: 'Country already in your list' });
    }

    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.response?.status === 404) {
      return res.status(404).json({ error: 'Country not found' });
    }
    console.error(err);
    res.status(500).json({ error: 'Failed to add country' });
  }
});

app.delete('/api/countries/:id', async (req, res) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM countries WHERE id = $1', [
      req.params.id,
    ]);
    if (rowCount === 0) {
      return res.status(404).json({ error: 'Country not found' });
    }
    res.status(204).send();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to remove country' });
  }
});

async function start() {
  await waitForDb();
  await initDb();
  app.listen(PORT, () => {
    console.log(`Backend running on port ${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
