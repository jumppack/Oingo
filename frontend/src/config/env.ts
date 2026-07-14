/**
 * Environment variable validation for the React frontend.
 *
 * This module reads import.meta.env (Vite-prefixed VITE_* vars) and validates
 * them with zod at module load time. If any required variable is missing or
 * malformed, the app throws immediately at startup — fail fast, never serve
 * a broken UI that silently calls the wrong endpoints.
 *
 * ALL environment access goes through this module. Never use import.meta.env
 * directly in application code.
 */
import { z } from 'zod';

const EnvSchema = z.object({
  VITE_AWS_REGION: z.string().min(1, 'VITE_AWS_REGION is required'),
  VITE_COGNITO_USER_POOL_ID: z
    .string()
    .regex(/^[a-z]{2}-[a-z]+-\d+_[A-Za-z0-9]+$/, 'Invalid Cognito User Pool ID format'),
  VITE_COGNITO_CLIENT_ID: z
    .string()
    .min(10, 'VITE_COGNITO_CLIENT_ID is required'),
  VITE_API_BASE_URL: z
    .string()
    .url('VITE_API_BASE_URL must be a valid URL')
    .regex(/^https:\/\//, 'VITE_API_BASE_URL must use HTTPS'),
  VITE_GOOGLE_MAPS_API_KEY: z
    .string()
    .min(10, 'VITE_GOOGLE_MAPS_API_KEY is required'),
});

function validateEnv() {
  const result = EnvSchema.safeParse({
    VITE_AWS_REGION: import.meta.env['VITE_AWS_REGION'],
    VITE_COGNITO_USER_POOL_ID: import.meta.env['VITE_COGNITO_USER_POOL_ID'],
    VITE_COGNITO_CLIENT_ID: import.meta.env['VITE_COGNITO_CLIENT_ID'],
    VITE_API_BASE_URL: import.meta.env['VITE_API_BASE_URL'],
    VITE_GOOGLE_MAPS_API_KEY: import.meta.env['VITE_GOOGLE_MAPS_API_KEY'],
  });

  if (!result.success) {
    const missing = result.error.issues
      .map((i) => `  • ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(
      `[Proximity Social] Missing or invalid environment variables:\n${missing}\n\n` +
        'Copy .env.example to .env and fill in all values before running the app.',
    );
  }

  return result.data;
}

// Validated at module load time — throws before React mounts
export const env = validateEnv();

// Typed convenience exports
export const AWS_REGION = env.VITE_AWS_REGION;
export const COGNITO_USER_POOL_ID = env.VITE_COGNITO_USER_POOL_ID;
export const COGNITO_CLIENT_ID = env.VITE_COGNITO_CLIENT_ID;
export const API_BASE_URL = env.VITE_API_BASE_URL.replace(/\/$/, ''); // strip trailing slash
export const GOOGLE_MAPS_API_KEY = env.VITE_GOOGLE_MAPS_API_KEY;
