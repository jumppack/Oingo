import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          // Separate Google Maps into its own chunk (large library)
          'google-maps': ['@react-google-maps/api'],
          // Separate AWS Amplify (large)
          'amplify': ['aws-amplify'],
          // React + router
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          // Data layer
          'data': ['@tanstack/react-query', 'zustand', 'zod'],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    globals: true,
  },
});
