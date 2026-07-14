import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { proximityApi } from '../../shared/api/client';

export function FriendsPage() {
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'friends' | 'requests' | 'search'>('friends');
  const [requestError, setRequestError] = useState('');
  const [requestSent, setRequestSent] = useState('');

  const { data: friends = [], isLoading: friendsLoading } = useQuery({
    queryKey: ['friends'],
    queryFn: () => proximityApi.getFriends(),
  });

  const { data: friendRequests, isLoading: requestsLoading } = useQuery({
    queryKey: ['friend-requests'],
    queryFn: () => proximityApi.getFriendRequests(),
  });

  const { data: searchResults = [], isFetching: searchLoading } = useQuery({
    queryKey: ['user-search', searchQuery],
    queryFn: () => proximityApi.searchUsers(searchQuery),
    enabled: searchQuery.length >= 2,
  });

  const sendRequestMutation = useMutation({
    mutationFn: (addressee: string) => proximityApi.sendFriendRequest(addressee),
    onSuccess: () => {
      setRequestSent('Friend request sent!');
      setTimeout(() => setRequestSent(''), 3000);
      void queryClient.invalidateQueries({ queryKey: ['friend-requests'] });
    },
    onError: (err: Error) => {
      setRequestError(err.message);
      setTimeout(() => setRequestError(''), 4000);
    },
  });

  const respondMutation = useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'accept' | 'decline' }) =>
      proximityApi.respondToFriendRequest(id, action),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['friend-requests'] });
      void queryClient.invalidateQueries({ queryKey: ['friends'] });
    },
  });

  const incomingCount = friendRequests?.incoming.length ?? 0;

  return (
    <div style={{ paddingTop: '24px', maxWidth: '680px', margin: '0 auto' }}>
      <h1 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: '24px' }}>👥 Friends</h1>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '4px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-lg)', padding: '4px', marginBottom: '24px' }}>
        {(['friends', 'requests', 'search'] as const).map((tab) => (
          <button
            key={tab}
            className={`btn ${activeTab === tab ? 'btn-primary' : 'btn-ghost'}`}
            style={{ flex: 1 }}
            onClick={() => setActiveTab(tab)}
          >
            {tab === 'friends' && `My Friends (${friends.length})`}
            {tab === 'requests' && `Requests${incomingCount > 0 ? ` (${incomingCount})` : ''}`}
            {tab === 'search' && 'Find People'}
          </button>
        ))}
      </div>

      {/* Friends list */}
      {activeTab === 'friends' && (
        <>
          {friendsLoading && <div className="loading-state"><div className="spinner" /></div>}
          {!friendsLoading && friends.length === 0 && (
            <div className="empty-state">
              <div className="empty-state-icon">👋</div>
              <div className="empty-state-title">No friends yet</div>
              <p style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem', marginTop: '8px' }}>
                Use "Find People" to search and add friends.
              </p>
              <button className="btn btn-primary" onClick={() => setActiveTab('search')} style={{ marginTop: '16px' }}>
                Find Friends
              </button>
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {friends.map((friend) => (
              <div key={friend.id} className="card" style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '16px' }}>
                <div className="avatar">
                  {(friend.display_name ?? friend.username)[0]?.toUpperCase() ?? '?'}
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{friend.display_name ?? friend.username}</div>
                  <div style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem' }}>@{friend.username}</div>
                </div>
                <div style={{ color: 'var(--color-text-dim)', fontSize: '0.75rem' }}>
                  Friends since {new Date(friend.since).toLocaleDateString()}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Friend requests */}
      {activeTab === 'requests' && (
        <>
          {requestsLoading && <div className="loading-state"><div className="spinner" /></div>}

          {(friendRequests?.incoming.length ?? 0) > 0 && (
            <>
              <h3 style={{ marginBottom: '12px', color: 'var(--color-text-muted)', fontSize: '0.875rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Incoming Requests
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '24px' }}>
                {friendRequests?.incoming.map((req) => (
                  <div key={req.id} className="card" style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '16px' }}>
                    <div className="avatar">
                      {(req.display_name ?? req.username)[0]?.toUpperCase() ?? '?'}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{req.display_name ?? req.username}</div>
                      <div style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem' }}>@{req.username}</div>
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => respondMutation.mutate({ id: req.id, action: 'accept' })}
                        disabled={respondMutation.isPending}
                      >
                        ✓ Accept
                      </button>
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => respondMutation.mutate({ id: req.id, action: 'decline' })}
                        disabled={respondMutation.isPending}
                      >
                        ✕ Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {(friendRequests?.outgoing.length ?? 0) > 0 && (
            <>
              <h3 style={{ marginBottom: '12px', color: 'var(--color-text-muted)', fontSize: '0.875rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Sent Requests
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {friendRequests?.outgoing.map((req) => (
                  <div key={req.id} className="card" style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '16px' }}>
                    <div className="avatar">
                      {(req.display_name ?? req.username)[0]?.toUpperCase() ?? '?'}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{req.display_name ?? req.username}</div>
                      <div style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem' }}>@{req.username}</div>
                    </div>
                    <span className="badge badge-warning">Pending</span>
                  </div>
                ))}
              </div>
            </>
          )}

          {(friendRequests?.incoming.length ?? 0) === 0 && (friendRequests?.outgoing.length ?? 0) === 0 && !requestsLoading && (
            <div className="empty-state">
              <div className="empty-state-icon">📬</div>
              <div className="empty-state-title">No pending requests</div>
            </div>
          )}
        </>
      )}

      {/* Search */}
      {activeTab === 'search' && (
        <>
          {requestError && <div className="alert alert-error" style={{ marginBottom: '12px' }}>{requestError}</div>}
          {requestSent && <div className="alert alert-success" style={{ marginBottom: '12px' }}>{requestSent}</div>}

          <div className="form-group">
            <label className="label" htmlFor="user-search">Search by username or email</label>
            <input
              id="user-search"
              className="input"
              type="search"
              placeholder="username or exact@email.com"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              autoFocus
            />
          </div>

          {searchLoading && searchQuery.length >= 2 && (
            <div style={{ display: 'flex', justifyContent: 'center', padding: '16px' }}>
              <div className="spinner" />
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {searchResults.map((user) => (
              <div key={user.id} className="card" style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '16px' }}>
                <div className="avatar">
                  {(user.display_name ?? user.username)[0]?.toUpperCase() ?? '?'}
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{user.display_name ?? user.username}</div>
                  <div style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem' }}>@{user.username}</div>
                </div>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => sendRequestMutation.mutate(user.username)}
                  disabled={sendRequestMutation.isPending}
                >
                  + Add friend
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
