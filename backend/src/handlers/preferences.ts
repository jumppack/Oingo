import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyResultV2 } from 'aws-lambda';
import { getUserId, errorResponse, okResponse } from '../lib/auth';
import { logger } from '../lib/logger';
import { query, execute } from '../lib/db';
import { z } from 'zod';

// ── Zod Schemas ────────────────────────────────────────────────────────────

const PatchPreferencesSchema = z.object({
  visibility_scope: z.enum(['everyone', 'friends', 'custom']).optional(),
  radius_miles: z.number().min(0.1).max(500).optional(),
  notifications_on: z.boolean().optional(),
}).strict();

// ── Handler ────────────────────────────────────────────────────────────────

export const handler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;
  const log = logger.child({ handler: 'preferences', method, path });

  try {
    const userId = getUserId(event);

    // PATCH /me/preferences
    if (method === 'PATCH' && path === '/me/preferences') {
      const body = JSON.parse(event.body ?? '{}');
      const parsed = PatchPreferencesSchema.safeParse(body);
      if (!parsed.success) {
        return errorResponse(400, 'Invalid request body', parsed.error.flatten());
      }

      const { visibility_scope, radius_miles, notifications_on } = parsed.data;

      if (visibility_scope === undefined && radius_miles === undefined && notifications_on === undefined) {
        return errorResponse(400, 'At least one preference field is required');
      }

      // Upsert: create if not exists, update if exists
      await execute(
        `INSERT INTO user_preferences (user_id, visibility_scope, radius_miles, notifications_on)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           visibility_scope = COALESCE(VALUES(visibility_scope), visibility_scope),
           radius_miles = COALESCE(VALUES(radius_miles), radius_miles),
           notifications_on = COALESCE(VALUES(notifications_on), notifications_on)`,
        [
          userId,
          visibility_scope ?? null,
          radius_miles ?? null,
          notifications_on ?? null,
        ],
      );

      // Return the current state
      const rows = await query<{
        visibility_scope: string;
        radius_miles: number;
        notifications_on: boolean;
      }>(
        `SELECT visibility_scope, radius_miles, notifications_on
         FROM user_preferences WHERE user_id = ?`,
        [userId],
      );

      log.info({ userId, updates: Object.keys(parsed.data) }, 'PATCH /me/preferences');
      return okResponse(rows[0] ?? { visibility_scope: 'friends', radius_miles: 5, notifications_on: true });
    }

    return errorResponse(404, 'Route not found');
  } catch (err) {
    logger.error({ err }, 'Unhandled error in preferences handler');
    return errorResponse(500, 'Internal server error');
  }
};
