import { useState, useCallback, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { GoogleMap, Marker } from '@react-google-maps/api';
import { proximityApi } from '../../shared/api/client';

interface PostComposerProps {
  initialLocation: { lat: number; lng: number };
  onClose: () => void;
  onSuccess: () => void;
}

const DARK_MAP_STYLES = [
  { elementType: 'geometry', stylers: [{ color: '#0a0a14' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#94a3b8' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#1a1a2e' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0a0a14' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
];

export function PostComposer({ initialLocation, onClose, onSuccess }: PostComposerProps) {
  const [pinLocation, setPinLocation] = useState(initialLocation);
  const [content, setContent] = useState('');
  const [visibility, setVisibility] = useState<'everyone' | 'friends'>('friends');
  const mapRef = useRef<google.maps.Map | null>(null);

  const createPostMutation = useMutation({
    mutationFn: () =>
      proximityApi.createPost({
        content: content.trim() || undefined,
        lat: pinLocation.lat,
        lng: pinLocation.lng,
        visibility,
      }),
    onSuccess,
  });

  const handleMapClick = useCallback((e: google.maps.MapMouseEvent) => {
    if (e.latLng) {
      setPinLocation({ lat: e.latLng.lat(), lng: e.latLng.lng() });
    }
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    createPostMutation.mutate();
  };

  return (
    <>
      {/* Overlay */}
      <div
        style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)',
          backdropFilter: 'blur(4px)', zIndex: 200,
        }}
        onClick={onClose}
      />

      {/* Modal */}
      <div
        style={{
          position: 'fixed', top: '50%', left: '50%',
          transform: 'translate(-50%, -50%)',
          zIndex: 201, width: 'min(600px, calc(100vw - 32px))',
          background: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-2xl)',
          padding: '24px',
          boxShadow: 'var(--shadow-lg)',
          animation: 'fadeIn 0.2s ease',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
          <h2 style={{ fontSize: '1.25rem' }}>📍 New Post</h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>✕</button>
        </div>

        <form onSubmit={handleSubmit}>
          {/* Map for pin drop */}
          <div style={{ marginBottom: '16px' }}>
            <label className="label" style={{ marginBottom: '8px' }}>
              Drop pin location <span style={{ color: 'var(--color-text-dim)', fontWeight: 400 }}>(click map to move)</span>
            </label>
            <GoogleMap
              mapContainerStyle={{ width: '100%', height: '220px', borderRadius: '8px' }}
              center={pinLocation}
              zoom={14}
              options={{
                styles: DARK_MAP_STYLES,
                disableDefaultUI: true,
                zoomControl: true,
                clickableIcons: false,
              }}
              onClick={handleMapClick}
              onLoad={(map) => { mapRef.current = map; }}
            >
              <Marker
                position={pinLocation}
                icon={{
                  path: google.maps.SymbolPath.BACKWARD_CLOSED_ARROW,
                  scale: 6,
                  fillColor: '#8b5cf6',
                  fillOpacity: 1,
                  strokeColor: '#fff',
                  strokeWeight: 2,
                }}
              />
            </GoogleMap>
          </div>

          {/* Content */}
          <div className="form-group">
            <label className="label" htmlFor="post-content">What's here? <span style={{ color: 'var(--color-text-dim)', fontWeight: 400 }}>(optional)</span></label>
            <textarea
              id="post-content"
              className="input"
              rows={3}
              maxLength={2000}
              placeholder="Share something about this location…"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              style={{ resize: 'vertical', minHeight: '80px' }}
            />
            <span style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)', textAlign: 'right' }}>
              {content.length}/2000
            </span>
          </div>

          {/* Visibility */}
          <div className="form-group">
            <label className="label">Who can see this post?</label>
            <div style={{ display: 'flex', gap: '8px' }}>
              {(['friends', 'everyone'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  className={`btn ${visibility === v ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setVisibility(v)}
                  style={{ flex: 1 }}
                >
                  {v === 'everyone' ? '🌍 Everyone' : '👥 Friends only'}
                </button>
              ))}
            </div>
          </div>

          {createPostMutation.isError && (
            <div className="alert alert-error" style={{ marginBottom: '16px' }}>
              Failed to create post. Please try again.
            </div>
          )}

          <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button
              type="submit"
              className={`btn btn-primary${createPostMutation.isPending ? ' btn-loading' : ''}`}
              disabled={createPostMutation.isPending}
            >
              {createPostMutation.isPending ? '' : 'Post'}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
