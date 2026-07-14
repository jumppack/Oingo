/**
 * Typed API client.
 *
 * Wraps fetch with:
 * - Automatic Cognito JWT attachment (from Amplify current session)
 * - Base URL from validated env
 * - JSON serialization/deserialization
 * - Consistent error handling with typed ApiError
 *
 * Never use fetch() directly in feature code — always use this client.
 */
import { fetchAuthSession } from 'aws-amplify/auth';
import { API_BASE_URL } from '../../config/env';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: unknown,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const session = await fetchAuthSession();
    const token = session.tokens?.accessToken?.toString();
    if (!token) throw new Error('No access token');
    return { Authorization: `Bearer ${token}` };
  } catch {
    // If we can't get a token, return empty (will get 401 from API)
    return {};
  }
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const authHeaders = await getAuthHeaders();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...authHeaders,
  };

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  if (!response.ok) {
    let errorBody: unknown;
    try {
      errorBody = await response.json();
    } catch {
      errorBody = await response.text();
    }
    throw new ApiError(
      response.status,
      errorBody,
      `API ${method} ${path} failed with ${response.status}`,
    );
  }

  // Handle 204 No Content
  if (response.status === 204) return undefined as T;

  return response.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown) => request<T>('POST', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
};

// ── Typed endpoint methods ─────────────────────────────────────────────────

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
  created_at: string;
  visibility_scope: 'everyone' | 'friends' | 'custom';
  radius_miles: number;
  notifications_on: boolean;
}

export interface Post {
  id: number;
  author_id: string;
  author_username: string;
  author_display_name: string | null;
  author_avatar_url: string | null;
  content: string | null;
  pin_lat: number;
  pin_lng: number;
  visibility: 'everyone' | 'friends' | 'custom';
  created_at: string;
  distance_miles: number;
}

export interface FriendRequest {
  id: number;
  requester_id?: string;
  addressee_id?: string;
  username: string;
  display_name: string | null;
  created_at: string;
  status?: string;
}

export interface Friend {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  since: string;
}

export const proximityApi = {
  // Profile
  getMe: () => api.get<UserProfile>('/me'),
  updateMe: (data: { display_name?: string; avatar_url?: string }) =>
    api.patch<{ updated: boolean }>('/me', data),
  updatePreferences: (data: {
    visibility_scope?: 'everyone' | 'friends' | 'custom';
    radius_miles?: number;
    notifications_on?: boolean;
  }) => api.patch<{ visibility_scope: string; radius_miles: number; notifications_on: boolean }>('/me/preferences', data),

  // Users
  searchUsers: (q: string) =>
    api.get<Array<{ id: string; username: string; display_name: string | null }>>(
      `/users/search?q=${encodeURIComponent(q)}`,
    ),

  // Friends
  sendFriendRequest: (addresseeUsernameOrEmail: string) =>
    api.post<{ id: number; status: string }>('/friend-requests', { addresseeUsernameOrEmail }),
  respondToFriendRequest: (id: number, action: 'accept' | 'decline') =>
    api.patch<{ id: number; status: string }>(`/friend-requests/${id}`, { action }),
  getFriendRequests: () =>
    api.get<{ incoming: FriendRequest[]; outgoing: FriendRequest[] }>('/friend-requests'),
  getFriends: () => api.get<Friend[]>('/friends'),

  // Posts
  createPost: (data: {
    content?: string;
    lat: number;
    lng: number;
    visibility: 'everyone' | 'friends' | 'custom';
    allowedUserIds?: string[];
  }) => api.post<{ id: number; visibility: string; created: boolean }>('/posts', data),
  getFeed: (lat: number, lng: number, limit = 50, offset = 0) =>
    api.get<{ posts: Post[]; meta: { limit: number; offset: number; count: number } }>(
      `/posts/feed?lat=${lat}&lng=${lng}&limit=${limit}&offset=${offset}`,
    ),
  deletePost: (id: number) => api.delete<{ deleted: boolean }>(`/posts/${id}`),

  // Notifications
  registerDeviceEndpoint: (data: {
    token: string;
    platform: 'APNS' | 'FCM' | 'WEB';
    platformApplicationArn: string;
  }) => api.post<{ endpointArn: string }>('/me/device-endpoints', data),
};
