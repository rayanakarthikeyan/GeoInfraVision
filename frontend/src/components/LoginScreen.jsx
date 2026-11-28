import React, { useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';

export default function LoginScreen({ onLogin }) {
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
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Login failed');
      } else {
        onLogin(data.token);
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
        <h1>GeoHex Municipal Portal</h1>
        <p>
          Sign in to inspect drone orthomosaics, infrastructure gaps, and AI detections on your
          local machine.
        </p>

        {error && <div className="error-msg">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="password">Officer Access Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter local access password"
              autoFocus
              required
            />
          </div>
          <button type="submit" className="btn-primary" disabled={loading}>
            <Lock size={16} />
            {loading ? 'Verifying...' : 'Open Dashboard'}
          </button>
        </form>

        <div className="demo-hint">
          Default offline demo password: <strong>geohex2026</strong>
        </div>
      </div>
    </div>
  );
}
