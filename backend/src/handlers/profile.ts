import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyResultV2 } from 'aws-lambda';
import { getUserId, errorResponse, okResponse } from '../lib/auth';
import { logger } from '../lib/logger';
import { query, execute } from '../lib/db';
import { z } from 'zod';

// ── Zod Schemas ────────────────────────────────────────────────────────────

const PatchMeSchema = z.object({
  display_name: z.string().min(1).max(60).optional(),
  avatar_url: z.string().url().max(512).optional(),
}).strict();

const PatchLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
}).strict();

// ── Handler ────────────────────────────────────────────────────────────────

export const handler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;
  const log = logger.child({ handler: 'profile', method, path });

  try {
    const userId = getUserId(event);

    // GET /me
    if (method === 'GET' && path === '/me') {
      const rows = await query<{
        id: string;
        username: string;
        email: string;
        display_name: string | null;
        avatar_url: string | null;
        created_at: Date;
        visibility_scope: string;
        radius_miles: number;
        notifications_on: boolean;
      }>(
        `SELECT u.id, u.username, u.email, u.display_name, u.avatar_url, u.created_at,
                COALESCE(p.visibility_scope, 'friends') AS visibility_scope,
                COALESCE(p.radius_miles, 5.00) AS radius_miles,
                COALESCE(p.notifications_on, TRUE) AS notifications_on
         FROM users u
         LEFT JOIN user_preferences p ON p.user_id = u.id
         WHERE u.id = ?`,
        [userId],
      );

      if (rows.length === 0) {
        return errorResponse(404, 'User profile not found');
      }

      log.info({ userId }, 'GET /me');
      return okResponse(rows[0]);
    }

    // PATCH /me
    if (method === 'PATCH' && path === '/me') {
      const body = JSON.parse(event.body ?? '{}');
      const parsed = PatchMeSchema.safeParse(body);
      if (!parsed.success) {
        return errorResponse(400, 'Invalid request body', parsed.error.flatten());
      }

      const { display_name, avatar_url } = parsed.data;
      if (!display_name && !avatar_url) {
        return errorResponse(400, 'At least one field (display_name, avatar_url) is required');
      }

      const updates: string[] = [];
      const params: unknown[] = [];
      if (display_name !== undefined) { updates.push('display_name = ?'); params.push(display_name); }
      if (avatar_url !== undefined) { updates.push('avatar_url = ?'); params.push(avatar_url); }
      params.push(userId);

      await execute(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params);

      log.info({ userId, fields: Object.keys(parsed.data) }, 'PATCH /me');
      return okResponse({ updated: true });
    }

    // PATCH /me/location — stub in v1 (no proactive push; see implementation decision)
    if (method === 'PATCH' && path === '/me/location') {
      const body = JSON.parse(event.body ?? '{}');
      const parsed = PatchLocationSchema.safeParse(body);
      if (!parsed.success) {
        return errorResponse(400, 'Invalid request body', parsed.error.flatten());
      }
      // v1: accept the call but do not persist (no last-known-location cache)
      // v2: persist only if notifications_on = true with short TTL
      log.info({ userId }, 'PATCH /me/location (v1 stub — no persistence)');
      return okResponse({ acknowledged: true });
    }

    return errorResponse(404, 'Route not found');
  } catch (err) {
    logger.error({ err }, 'Unhandled error in profile handler');
    return errorResponse(500, 'Internal server error');
  }
};
