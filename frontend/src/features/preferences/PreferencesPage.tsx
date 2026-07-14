import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { proximityApi } from '../../shared/api/client';

export function PreferencesPage() {
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  const { data: profile, isLoading } = useQuery({
    queryKey: ['me'],
    queryFn: () => proximityApi.getMe(),
  });

  const [radiusMiles, setRadiusMiles] = useState<number | null>(null);
  const [visibilityScope, setVisibilityScope] = useState<'everyone' | 'friends' | null>(null);
  const [notificationsOn, setNotificationsOn] = useState<boolean | null>(null);

  // Use server state as defaults, local state for pending changes
  const currentRadius = radiusMiles ?? profile?.radius_miles ?? 5;
  const currentScope = visibilityScope ?? (profile?.visibility_scope as 'everyone' | 'friends') ?? 'friends';
  const currentNotifs = notificationsOn ?? profile?.notifications_on ?? true;

  const mutation = useMutation({
    mutationFn: () =>
      proximityApi.updatePreferences({
        visibility_scope: currentScope,
        radius_miles: currentRadius,
        notifications_on: currentNotifs,
      }),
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
    return <div className="loading-state" style={{ paddingTop: '80px' }}><div className="spinner" /><span>Loading preferences…</span></div>;
  }

  return (
    <div style={{ paddingTop: '24px', maxWidth: '580px', margin: '0 auto' }}>
      <h1 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: '8px' }}>⚙️ Preferences</h1>
      <p style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem', marginBottom: '32px' }}>
        Control what you see and who can see your posts
      </p>

      {saved && <div className="alert alert-success" style={{ marginBottom: '16px' }}>✓ Preferences saved</div>}
      {error && <div className="alert alert-error" style={{ marginBottom: '16px' }}>{error}</div>}

      {/* Visibility scope */}
      <div className="card" style={{ marginBottom: '16px' }}>
        <h3 style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '4px' }}>Whose posts do I see?</h3>
        <p style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem', marginBottom: '16px' }}>
          Only posts from authorized authors within your radius appear in your feed.
        </p>
        <div style={{ display: 'flex', gap: '8px' }}>
          {(['friends', 'everyone'] as const).map((scope) => (
            <button
              key={scope}
              className={`btn ${currentScope === scope ? 'btn-primary' : 'btn-secondary'}`}
              style={{ flex: 1 }}
              onClick={() => setVisibilityScope(scope)}
            >
              {scope === 'everyone' ? '🌍 Everyone' : '👥 Friends only'}
            </button>
          ))}
        </div>
        {currentScope === 'everyone' && (
          <p style={{ marginTop: '12px', fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
            You'll see public posts from anyone nearby within your radius.
          </p>
        )}
      </div>

      {/* Radius slider */}
      <div className="card" style={{ marginBottom: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
          <h3 style={{ fontSize: '1rem', fontWeight: 600 }}>Discovery radius</h3>
          <span style={{
            background: 'var(--color-primary-glow)',
            color: 'var(--color-primary)',
            padding: '4px 12px',
            borderRadius: '99px',
            fontWeight: 700,
            fontSize: '0.9rem',
          }}>
            {currentRadius < 1
              ? `${(currentRadius * 5280).toFixed(0)} ft`
              : `${currentRadius.toFixed(1)} mi`}
          </span>
        </div>
        <p style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem', marginBottom: '16px' }}>
          Posts and notifications only appear when within this distance.
        </p>
        <input
          type="range"
          className="slider"
          min={0.1}
          max={50}
          step={0.1}
          value={currentRadius}
          onChange={(e) => setRadiusMiles(parseFloat(e.target.value))}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: 'var(--color-text-dim)', marginTop: '4px' }}>
          <span>0.1 mi</span>
          <span>25 mi</span>
          <span>50 mi</span>
        </div>
      </div>

      {/* Notifications toggle */}
      <div className="card" style={{ marginBottom: '24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <h3 style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '4px' }}>Push notifications</h3>
            <p style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem' }}>
              Receive alerts when friends post nearby. Requires a registered device.
            </p>
          </div>
          <label className="toggle">
            <input
              type="checkbox"
              checked={currentNotifs}
              onChange={(e) => setNotificationsOn(e.target.checked)}
            />
            <span className="toggle-slider" />
          </label>
        </div>
      </div>

      <button
        className={`btn btn-primary btn-full btn-lg${mutation.isPending ? ' btn-loading' : ''}`}
        onClick={() => mutation.mutate()}
        disabled={mutation.isPending}
      >
        {mutation.isPending ? '' : 'Save preferences'}
      </button>
    </div>
  );
}
