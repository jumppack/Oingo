import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './app/App';
import { configureAmplify } from './shared/api/amplify-config';
import './app/index.css';

// Configure Amplify before React mounts (env validation happens inside configureAmplify)
configureAmplify();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
