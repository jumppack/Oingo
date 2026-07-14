import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { proximityApi } from '../../shared/api/client';
import { useAuthStore } from './auth-store';

export function ProfilePage() {
  const { user: _user, signOut } = useAuthStore();
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState('');
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  const { data: profile, isLoading } = useQuery({
    queryKey: ['me'],
    queryFn: () => proximityApi.getMe(),
  });

  // Sync server state → local state once loaded
  useEffect(() => {
    if (profile?.display_name && !displayName) {
      setDisplayName(profile.display_name);
    }
  }, [profile?.display_name]);

  const mutation = useMutation({
    mutationFn: () => proximityApi.updateMe({ display_name: displayName.trim() || undefined }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    },
    onError: (err: Error) => {
      setError(err.message);
      setTimeout(() => setError(''), 4000);
    },
  });

  if (isLoading) {
    return <div className="loading-state" style={{ paddingTop: '80px' }}><div className="spinner" /></div>;
  }

  return (
    <div style={{ paddingTop: '24px', maxWidth: '480px', margin: '0 auto' }}>
      <h1 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: '32px' }}>👤 Profile</h1>

      {/* Avatar */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: '32px' }}>
        <div className="avatar" style={{
          width: 80, height: 80, fontSize: '2rem',
          boxShadow: '0 0 24px var(--color-primary-glow)',
        }}>
          {((profile?.display_name ?? profile?.username ?? 'U')[0] ?? 'U').toUpperCase()}
        </div>
        <div style={{ marginTop: '12px', fontWeight: 700, fontSize: '1.1rem' }}>
          @{profile?.username}
        </div>
        <div style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem' }}>
          Member since {profile?.created_at ? new Date(profile.created_at).toLocaleDateString() : ''}
        </div>
      </div>

      {saved && <div className="alert alert-success" style={{ marginBottom: '16px' }}>✓ Profile updated</div>}
      {error && <div className="alert alert-error" style={{ marginBottom: '16px' }}>{error}</div>}

      <div className="card" style={{ marginBottom: '24px' }}>
        <div className="form-group">
          <label className="label" htmlFor="display-name">Display name</label>
          <input
            id="display-name"
            className="input"
            type="text"
            maxLength={60}
            placeholder={profile?.username ?? 'Your name'}
            value={displayName || (profile?.display_name ?? '')}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </div>

        <div className="form-group" style={{ marginBottom: 0 }}>
          <label className="label">Email</label>
          <input
            className="input"
            type="email"
            value={profile?.email ?? ''}
            disabled
            style={{ opacity: 0.6 }}
          />
          <span style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)' }}>
            Email is managed by your Cognito account
          </span>
        </div>
      </div>

      <button
        className={`btn btn-primary btn-full${mutation.isPending ? ' btn-loading' : ''}`}
        onClick={() => mutation.mutate()}
        disabled={mutation.isPending}
        style={{ marginBottom: '12px' }}
      >
        {mutation.isPending ? '' : 'Update profile'}
      </button>

      <button className="btn btn-danger btn-full" onClick={signOut}>
        Sign out
      </button>
    </div>
  );
}
