import { useState, useCallback, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { GoogleMap, Marker, InfoWindow } from '@react-google-maps/api';
import { proximityApi, type Post } from '../../shared/api/client';
import { PostComposer } from './PostComposer';

const MAP_STYLES = [
  { elementType: 'geometry', stylers: [{ color: '#0a0a14' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#94a3b8' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0a0a14' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#1a1a2e' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#22223a' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0a0a14' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
];

const MAP_OPTIONS: google.maps.MapOptions = {
  styles: MAP_STYLES,
  disableDefaultUI: false,
  zoomControl: true,
  mapTypeControl: false,
  streetViewControl: false,
  fullscreenControl: false,
  clickableIcons: false,
};

function formatDistance(miles: number): string {
  if (miles < 0.1) return '< 0.1 mi';
  if (miles < 1) return `${(miles * 5280).toFixed(0)} ft`;
  return `${miles.toFixed(1)} mi`;
}

function formatTime(dateStr: string): string {
  const date = new Date(dateStr);
  const diff = Date.now() - date.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return date.toLocaleDateString();
}

export function FeedPage() {
  const queryClient = useQueryClient();
  const [viewerLocation, setViewerLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locationError, setLocationError] = useState('');
  const [showComposer, setShowComposer] = useState(false);
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);
  const [mapCenter, setMapCenter] = useState({ lat: 40.7128, lng: -74.006 }); // NYC default
  const mapRef = useRef<google.maps.Map | null>(null);

  // Get viewer's current location contextually (not on page load)
  const requestLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationError('Geolocation is not supported by your browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setViewerLocation(loc);
        setMapCenter(loc);
        mapRef.current?.panTo(loc);
      },
      (err) => {
        setLocationError(`Location access denied: ${err.message}. You can still browse the map manually.`);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }, []);

  // Feed query — only runs when we have a location
  const { data: feedData, isLoading, error: feedError } = useQuery({
    queryKey: ['feed', viewerLocation?.lat, viewerLocation?.lng],
    queryFn: () =>
      proximityApi.getFeed(viewerLocation!.lat, viewerLocation!.lng),
    enabled: viewerLocation !== null,
    refetchInterval: 60_000, // refresh every minute
  });

  const deletePostMutation = useMutation({
    mutationFn: (postId: number) => proximityApi.deletePost(postId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      setSelectedPost(null);
    },
  });

  const posts = feedData?.posts ?? [];

  return (
    <div style={{ paddingTop: '24px' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '24px' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: '4px' }}>Feed</h1>
          <p style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem' }}>
            {viewerLocation
              ? `Showing posts within your radius`
              : 'Share your location to see nearby posts'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '12px' }}>
          {!viewerLocation && (
            <button className="btn btn-secondary" onClick={requestLocation}>
              📍 Enable location
            </button>
          )}
          <button className="btn btn-primary" onClick={() => setShowComposer(true)}>
            ✏️ New post
          </button>
        </div>
      </div>

      {locationError && (
        <div className="alert alert-info" style={{ marginBottom: '16px' }}>{locationError}</div>
      )}

      {/* Feed layout: list + map */}
      <div className="feed-layout">
        {/* Post list */}
        <div className="feed-list">
          {!viewerLocation && (
            <div className="empty-state">
              <div className="empty-state-icon">🗺️</div>
              <div className="empty-state-title">Enable location to see posts</div>
              <p style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem', marginTop: '8px' }}>
                We only request your location when you open the feed — never in the background.
              </p>
              <button className="btn btn-primary" onClick={requestLocation} style={{ marginTop: '16px' }}>
                📍 Share location
              </button>
            </div>
          )}

          {viewerLocation && isLoading && (
            <div className="loading-state">
              <div className="spinner" />
              <span>Loading nearby posts…</span>
            </div>
          )}

          {viewerLocation && feedError && (
            <div className="alert alert-error">
              Failed to load feed. Please try again.
            </div>
          )}

          {viewerLocation && !isLoading && posts.length === 0 && (
            <div className="empty-state">
              <div className="empty-state-icon">👋</div>
              <div className="empty-state-title">No posts nearby yet</div>
              <p style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem', marginTop: '8px' }}>
                Be the first to post in your area, or expand your radius in Preferences.
              </p>
            </div>
          )}

          {posts.map((post) => (
            <div
              key={post.id}
              className="post-card"
              onClick={() => {
                setSelectedPost(post);
                mapRef.current?.panTo({ lat: post.pin_lat, lng: post.pin_lng });
              }}
              style={{ cursor: 'pointer' }}
            >
              <div className="post-card-header">
                <div className="avatar">
                  {(post.author_display_name ?? post.author_username)[0]?.toUpperCase() ?? '?'}
                </div>
                <div className="post-card-meta">
                  <div className="post-card-author">
                    {post.author_display_name ?? post.author_username}
                    {' '}
                    <span style={{ color: 'var(--color-text-muted)', fontWeight: 400 }}>
                      @{post.author_username}
                    </span>
                  </div>
                  <div className="post-card-time">
                    <span>{formatTime(post.created_at)}</span>
                    <span>•</span>
                    <span>📍 {formatDistance(post.distance_miles)}</span>
                    <span className={`badge badge-${post.visibility === 'everyone' ? 'success' : 'primary'}`}>
                      {post.visibility === 'everyone' ? '🌍 Public' : '👥 Friends'}
                    </span>
                  </div>
                </div>
              </div>
              {post.content && (
                <div className="post-card-content">{post.content}</div>
              )}
            </div>
          ))}
        </div>

        {/* Map */}
        <div style={{ position: 'sticky', top: 'calc(var(--nav-height) + 24px)', height: 'calc(100vh - var(--nav-height) - 48px)' }}>
          <GoogleMap
            mapContainerStyle={{ width: '100%', height: '100%', borderRadius: '12px' }}
            center={mapCenter}
            zoom={13}
            options={MAP_OPTIONS}
            onLoad={(map) => { mapRef.current = map; }}
          >
            {/* Viewer's own location */}
            {viewerLocation && (
              <Marker
                position={viewerLocation}
                icon={{
                  path: google.maps.SymbolPath.CIRCLE,
                  scale: 10,
                  fillColor: '#8b5cf6',
                  fillOpacity: 1,
                  strokeColor: '#fff',
                  strokeWeight: 2,
                }}
                title="Your location"
              />
            )}

            {/* Post markers */}
            {posts.map((post) => (
              <Marker
                key={post.id}
                position={{ lat: post.pin_lat, lng: post.pin_lng }}
                onClick={() => setSelectedPost(post)}
                icon={{
                  path: google.maps.SymbolPath.CIRCLE,
                  scale: 8,
                  fillColor: post.visibility === 'everyone' ? '#10b981' : '#f59e0b',
                  fillOpacity: 0.9,
                  strokeColor: '#fff',
                  strokeWeight: 2,
                }}
              />
            ))}

            {/* InfoWindow for selected post */}
            {selectedPost && (
              <InfoWindow
                position={{ lat: selectedPost.pin_lat, lng: selectedPost.pin_lng }}
                onCloseClick={() => setSelectedPost(null)}
              >
                <div style={{ background: '#1a1a2e', color: '#f1f5f9', padding: '12px', maxWidth: '240px', borderRadius: '8px' }}>
                  <div style={{ fontWeight: 600, marginBottom: '4px' }}>
                    @{selectedPost.author_username}
                  </div>
                  <div style={{ fontSize: '0.875rem', color: '#94a3b8', marginBottom: '8px' }}>
                    {formatDistance(selectedPost.distance_miles)} away • {formatTime(selectedPost.created_at)}
                  </div>
                  {selectedPost.content && (
                    <div style={{ fontSize: '0.875rem' }}>{selectedPost.content}</div>
                  )}
                </div>
              </InfoWindow>
            )}
          </GoogleMap>
        </div>
      </div>

      {/* Post Composer Modal */}
      {showComposer && viewerLocation && (
        <PostComposer
          initialLocation={viewerLocation}
          onClose={() => setShowComposer(false)}
          onSuccess={() => {
            setShowComposer(false);
            void queryClient.invalidateQueries({ queryKey: ['feed'] });
          }}
        />
      )}

      {showComposer && !viewerLocation && (
        <div className="alert alert-info">
          Please enable your location first to create a post.
        </div>
      )}
    </div>
  );
}
