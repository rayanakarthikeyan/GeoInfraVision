import React, { useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';

export default function LoginScreen({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Login failed');
      } else {
        onLogin(data);
      }
    } catch {
      setError('Cannot reach local GeoHex server. Ensure the backend is running.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-badge">
          <ShieldCheck size={14} />
          100% Local &amp; Offline
        </div>
        <h1>GeoInfraVision</h1>
        <p>
          Sign in to plan surveys, verify aerial evidence, and view municipal reports.
        </p>

        {error && <div className="error-msg">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="username">Username</label>
            <input id="username" value={username} maxLength={40} autoComplete="username"
              onChange={(event) => setUsername(event.target.value)} placeholder="Leave blank for the local administrator" />
          </div>
          <div className="form-group">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter local access password"
              autoComplete="current-password"
              required
            />
          </div>
          <button type="submit" className="btn-primary" disabled={loading}>
            <Lock size={16} />
            {loading ? 'Verifying...' : 'Open Dashboard'}
          </button>
        </form>
        <a className="maintenance-back" href="#report">Report a street issue</a>
      </div>
    </div>
  );
}
