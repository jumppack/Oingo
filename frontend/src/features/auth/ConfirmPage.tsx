import { useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useAuthStore } from './auth-store';

export function ConfirmPage() {
  const { confirmSignUp, signIn } = useAuthStore();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const defaultUsername = searchParams.get('username') ?? '';
  const [username, setUsername] = useState(defaultUsername);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await confirmSignUp(username, code);
      setConfirmed(true);
      // Auto sign-in after confirmation if password provided
      if (password) {
        await signIn(username, password);
        navigate('/feed');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Confirmation failed';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  if (confirmed && !password) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <div className="auth-logo">
            <div style={{ fontSize: '3rem', marginBottom: '16px' }}>✅</div>
            <div className="auth-logo-title">Email Confirmed!</div>
          </div>
          <p style={{ textAlign: 'center', color: 'var(--color-text-muted)', marginBottom: '24px' }}>
            Your account has been verified.
          </p>
          <Link to="/signin" className="btn btn-primary btn-full btn-lg">
            Sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-logo">
          <div style={{ fontSize: '2rem', marginBottom: '8px' }}>📧</div>
          <div className="auth-logo-title">Check your email</div>
          <div className="auth-logo-subtitle">We sent a verification code to your email</div>
        </div>

        <h1 className="auth-title">Confirm your account</h1>
        <p className="auth-subtitle">Enter the 6-digit code from your email</p>

        {error && <div className="alert alert-error" style={{ marginBottom: '16px' }}>{error}</div>}

        <form onSubmit={handleSubmit}>
          {!defaultUsername && (
            <div className="form-group">
              <label className="label" htmlFor="username">Username</label>
              <input
                id="username"
                className="input"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>
          )}

          <div className="form-group">
            <label className="label" htmlFor="code">Verification code</label>
            <input
              id="code"
              className="input"
              type="text"
              inputMode="numeric"
              pattern="\d{6}"
              maxLength={6}
              placeholder="000000"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              required
              autoFocus
              style={{ fontSize: '1.5rem', letterSpacing: '0.5rem', textAlign: 'center' }}
            />
          </div>

          <div className="form-group">
            <label className="label" htmlFor="confirm-password">
              Password <span style={{ color: 'var(--color-text-dim)', fontWeight: 400 }}>(to sign in immediately)</span>
            </label>
            <input
              id="confirm-password"
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Optional — sign in automatically"
            />
          </div>

          <button
            type="submit"
            className={`btn btn-primary btn-full btn-lg${loading ? ' btn-loading' : ''}`}
            disabled={loading}
          >
            {loading ? '' : 'Confirm account'}
          </button>
        </form>

        <div className="auth-footer">
          <Link to="/signin" style={{ color: 'var(--color-text-muted)' }}>
            ← Back to sign in
          </Link>
        </div>
      </div>
    </div>
  );
}
