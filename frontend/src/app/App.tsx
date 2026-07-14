import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLoadScript } from '@react-google-maps/api';
import { GOOGLE_MAPS_API_KEY } from '../config/env';
import { useAuthStore } from '../features/auth/auth-store';
import { NavBar } from './NavBar';
import { SignInPage } from '../features/auth/SignInPage';
import { SignUpPage } from '../features/auth/SignUpPage';
import { ConfirmPage } from '../features/auth/ConfirmPage';
import { FeedPage } from '../features/posts/FeedPage';
import { FriendsPage } from '../features/friends/FriendsPage';
import { PreferencesPage } from '../features/preferences/PreferencesPage';
import { ProfilePage } from '../features/auth/ProfilePage';

const MAPS_LIBRARIES: ('places' | 'geometry')[] = ['places', 'geometry'];

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000, // 30s
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 0,
    },
  },
});

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  if (!isAuthenticated) return <Navigate to="/signin" replace />;
  return <>{children}</>;
}

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  if (isAuthenticated) return <Navigate to="/feed" replace />;
  return <>{children}</>;
}

export default function App() {
  // Load Google Maps JS API once at app root (never per-page)
  useLoadScript({
    googleMapsApiKey: GOOGLE_MAPS_API_KEY,
    libraries: MAPS_LIBRARIES,
  });

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthInitializer>
          <Routes>
            {/* Public auth routes */}
            <Route path="/signin" element={<PublicOnlyRoute><SignInPage /></PublicOnlyRoute>} />
            <Route path="/signup" element={<PublicOnlyRoute><SignUpPage /></PublicOnlyRoute>} />
            <Route path="/confirm" element={<ConfirmPage />} />

            {/* Protected app routes */}
            <Route path="/feed" element={<ProtectedRoute><AppShell><FeedPage /></AppShell></ProtectedRoute>} />
            <Route path="/friends" element={<ProtectedRoute><AppShell><FriendsPage /></AppShell></ProtectedRoute>} />
            <Route path="/preferences" element={<ProtectedRoute><AppShell><PreferencesPage /></AppShell></ProtectedRoute>} />
            <Route path="/profile" element={<ProtectedRoute><AppShell><ProfilePage /></AppShell></ProtectedRoute>} />

            {/* Default redirect */}
            <Route path="/" element={<Navigate to="/feed" replace />} />
            <Route path="*" element={<Navigate to="/feed" replace />} />
          </Routes>
        </AuthInitializer>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

/** Initializes auth state from Amplify on mount */
function AuthInitializer({ children }: { children: React.ReactNode }) {
  const initialize = useAuthStore((s) => s.initialize);
  const initialized = useAuthStore((s) => s.initialized);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  if (!initialized) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}>
        <div className="spinner" />
      </div>
    );
  }

  return <>{children}</>;
}

/** App shell with persistent nav bar */
function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="page-layout">
      <NavBar />
      <main className="main-content">{children}</main>
    </div>
  );
}
