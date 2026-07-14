import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuthStore } from './auth-store';

export function SignUpPage() {
  const { signUp } = useAuthStore();
  const navigate = useNavigate();

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await signUp(username, email, password);
      navigate(`/confirm?username=${encodeURIComponent(username)}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Sign up failed';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  const passwordStrength = (() => {
    if (password.length === 0) return null;
    let score = 0;
    if (password.length >= 10) score++;
    if (/[A-Z]/.test(password)) score++;
    if (/[a-z]/.test(password)) score++;
    if (/\d/.test(password)) score++;
    if (score <= 2) return { label: 'Weak', color: 'var(--color-error)' };
    if (score === 3) return { label: 'Good', color: 'var(--color-warning)' };
    return { label: 'Strong', color: 'var(--color-success)' };
  })();

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-logo">
          <div className="auth-logo-title">📍 Proximity Social</div>
          <div className="auth-logo-subtitle">Connect with friends nearby</div>
        </div>

        <h1 className="auth-title">Create account</h1>
        <p className="auth-subtitle">Join Proximity Social today</p>

        {error && <div className="alert alert-error" style={{ marginBottom: '16px' }}>{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label className="label" htmlFor="username">Username</label>
            <input
              id="username"
              className="input"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s/g, ''))}
              required
              minLength={3}
              maxLength={30}
              pattern="[a-z0-9_]+"
              title="Lowercase letters, numbers, and underscores only"
              autoFocus
            />
          </div>

          <div className="form-group">
            <label className="label" htmlFor="email">Email</label>
            <input
              id="email"
              className="input"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label className="label" htmlFor="password">
              Password
              {passwordStrength && (
                <span style={{ marginLeft: '8px', fontSize: '0.75rem', color: passwordStrength.color, fontWeight: 600 }}>
                  {passwordStrength.label}
                </span>
              )}
            </label>
            <input
              id="password"
              className="input"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={10}
            />
            <span className="form-error" style={{ color: 'var(--color-text-muted)' }}>
              Min 10 characters, uppercase, lowercase & number required
            </span>
          </div>

          <button
            type="submit"
            className={`btn btn-primary btn-full btn-lg${loading ? ' btn-loading' : ''}`}
            disabled={loading}
          >
            {loading ? '' : 'Create account'}
          </button>
        </form>

        <div className="auth-footer">
          Already have an account?{' '}
          <Link to="/signin" style={{ color: 'var(--color-primary)', fontWeight: 600 }}>
            Sign in
          </Link>
        </div>
      </div>
    </div>
  );
}
