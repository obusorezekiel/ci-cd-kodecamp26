import { useState, useEffect } from 'react';
import './App.css';

const API_URL = '/api';

function formatPopulation(num) {
  return new Intl.NumberFormat().format(num);
}

export default function App() {
  const [countries, setCountries] = useState([]);
  const [countryName, setCountryName] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState(null);

  async function fetchCountries() {
    try {
      const res = await fetch(`${API_URL}/countries`);
      if (!res.ok) throw new Error('Failed to load countries');
      const data = await res.json();
      setCountries(data);
    } catch {
      setMessage({ type: 'error', text: 'Could not load your vacation list.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchCountries();
  }, []);

  async function handleAdd(e) {
    e.preventDefault();
    if (!countryName.trim()) return;

    setSubmitting(true);
    setMessage(null);

    try {
      const res = await fetch(`${API_URL}/countries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: countryName.trim() }),
      });

      const data = await res.json();

      if (!res.ok) {
        setMessage({ type: 'error', text: data.error || 'Failed to add country' });
        return;
      }

      setCountries((prev) => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
      setCountryName('');
      setMessage({ type: 'success', text: `${data.name} added to your list!` });
    } catch {
      setMessage({ type: 'error', text: 'Something went wrong. Please try again.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRemove(id, name) {
    try {
      const res = await fetch(`${API_URL}/countries/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      setCountries((prev) => prev.filter((c) => c.id !== id));
      setMessage({ type: 'success', text: `${name} removed from your list.` });
    } catch {
      setMessage({ type: 'error', text: 'Failed to remove country.' });
    }
  }

  return (
    <div className="app">
      <header className="header">
        <h1>Dream Vacation Destinations</h1>
        <p>Build your bucket list of countries to visit</p>
      </header>

      <form className="add-form" onSubmit={handleAdd}>
        <input
          type="text"
          placeholder="Enter a country name (e.g. Japan, Brazil, Iceland)"
          value={countryName}
          onChange={(e) => setCountryName(e.target.value)}
          disabled={submitting}
        />
        <button type="submit" disabled={submitting || !countryName.trim()}>
          {submitting ? 'Adding...' : 'Add Country'}
        </button>
      </form>

      {message && (
        <div className={`message ${message.type}`}>{message.text}</div>
      )}

      {loading ? (
        <div className="loading">Loading your destinations...</div>
      ) : countries.length === 0 ? (
        <div className="empty-state">
          <p>Your list is empty. Add a country above to get started!</p>
        </div>
      ) : (
        <div className="country-grid">
          {countries.map((country) => (
            <article key={country.id} className="country-card">
              <div className="country-header">
                {country.flag && (
                  <img
                    src={country.flag}
                    alt={`${country.name} flag`}
                    className="country-flag"
                  />
                )}
                <h2 className="country-name">{country.name}</h2>
              </div>
              <div className="country-details">
                <p>
                  <span>Capital:</span> {country.capital}
                </p>
                <p>
                  <span>Population:</span> {formatPopulation(country.population)}
                </p>
                <p>
                  <span>Region:</span> {country.region}
                </p>
              </div>
              <button
                className="remove-btn"
                onClick={() => handleRemove(country.id, country.name)}
              >
                Remove from list
              </button>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
