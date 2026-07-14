import { NavLink } from 'react-router-dom';
import { useAuthStore } from '../features/auth/auth-store';

export function NavBar() {
  const { user, signOut } = useAuthStore();

  return (
    <nav className="navbar glass">
      <span className="navbar-brand">📍 Proximity Social</span>

      <div className="navbar-nav">
        <NavLink to="/feed" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
          🗺️ Feed
        </NavLink>
        <NavLink to="/friends" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
          👥 Friends
        </NavLink>
        <NavLink to="/preferences" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
          ⚙️ Preferences
        </NavLink>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
        {user && (
          <NavLink to="/profile" className="nav-link">
            <span className="avatar" style={{ width: 28, height: 28, fontSize: '0.7rem' }}>
              {(user.username ?? 'U')[0]?.toUpperCase()}
            </span>
            <span style={{ fontSize: '0.8rem' }}>{user.username}</span>
          </NavLink>
        )}
        <button className="btn btn-ghost btn-sm" onClick={signOut}>
          Sign out
        </button>
      </div>
    </nav>
  );
}
