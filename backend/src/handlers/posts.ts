import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyResultV2 } from 'aws-lambda';
import { getUserId, errorResponse, okResponse } from '../lib/auth';
import { logger } from '../lib/logger';
import { query, execute } from '../lib/db';
import { buildFeedQuery } from '../lib/visibility';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { z } from 'zod';

// ── AWS Clients (initialized outside handler for container reuse) ──────────

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing required env var: ${name}`);
  return val;
}

const eventBridgeClient = new EventBridgeClient({ region: requireEnv('AWS_REGION') });
const POST_CREATED_EVENT_BUS_ARN = requireEnv('POST_CREATED_EVENT_BUS_ARN');

// ── Zod Schemas ────────────────────────────────────────────────────────────

const CreatePostSchema = z.object({
  content: z.string().max(2000).optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  visibility: z.enum(['everyone', 'friends', 'custom']).default('friends'),
  // custom allow-list (v1: accepted but not wired to UX)
  allowedUserIds: z.array(z.string().uuid()).max(500).optional(),
}).strict();

const FeedQuerySchema = z.object({
  lat: z.string().regex(/^-?\d+(\.\d+)?$/).transform(Number),
  lng: z.string().regex(/^-?\d+(\.\d+)?$/).transform(Number),
  limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().min(1).max(100)).optional(),
  offset: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().min(0)).optional(),
}).strict();

// ── Handler ────────────────────────────────────────────────────────────────

export const handler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;
  const log = logger.child({ handler: 'posts', method, path });

  try {
    const userId = getUserId(event);

    // POST /posts
    if (method === 'POST' && path === '/posts') {
      const body = JSON.parse(event.body ?? '{}');
      const parsed = CreatePostSchema.safeParse(body);
      if (!parsed.success) {
        return errorResponse(400, 'Invalid request body', parsed.error.flatten());
      }

      const { content, lat, lng, visibility, allowedUserIds } = parsed.data;

      // Verify user exists in our DB (they may have just signed up via Cognito)
      const users = await query<{ id: string }>(
        'SELECT id FROM users WHERE id = ?',
        [userId],
      );
      if (users.length === 0) {
        return errorResponse(404, 'User profile not found — complete profile setup first');
      }

      // Insert post — location stored as POINT(lng, lat) with SRID 4326
      const result = await execute(
        `INSERT INTO posts (author_id, content, location, visibility)
         VALUES (?, ?, ST_SRID(POINT(?, ?), 4326), ?)`,
        [userId, content ?? null, lng, lat, visibility],
      );
      const postId = result.insertId;

      // If custom visibility, insert allow-list
      if (visibility === 'custom' && allowedUserIds && allowedUserIds.length > 0) {
        // Batch insert (parameterized — never string-build this)
        const placeholders = allowedUserIds.map(() => '(?, ?)').join(', ');
        const allowParams = allowedUserIds.flatMap((uid) => [postId, uid]);
        await execute(
          `INSERT IGNORE INTO post_allowed_viewers (post_id, user_id) VALUES ${placeholders}`,
          allowParams,
        );
      }

      // Publish post.created event to EventBridge for async fan-out
      // We do this AFTER the DB commit to avoid phantom events on rollback
      try {
        await eventBridgeClient.send(
          new PutEventsCommand({
            Entries: [
              {
                EventBusName: POST_CREATED_EVENT_BUS_ARN,
                Source: 'proximity-social',
                DetailType: 'post.created',
                Detail: JSON.stringify({
                  postId,
                  authorId: userId,
                  visibility,
                  // Note: we do NOT include lat/lng in the event (minimize location in logs/events)
                }),
              },
            ],
          }),
        );
      } catch (eventErr) {
        // Non-fatal: the post was created; fan-out failure is handled separately
        log.error({ err: eventErr, postId }, 'Failed to publish post.created event');
      }

      log.info({ userId, postId, visibility }, 'POST /posts');
      return okResponse({ id: postId, visibility, created: true }, 201);
    }

    // GET /posts/feed?lat=&lng=&limit=&offset=
    if (method === 'GET' && path === '/posts/feed') {
      const parsed = FeedQuerySchema.safeParse(event.queryStringParameters ?? {});
      if (!parsed.success) {
        return errorResponse(400, 'Invalid query parameters — lat and lng are required', parsed.error.flatten());
      }

      const { lat, lng, limit = 50, offset = 0 } = parsed.data;

      // Fetch viewer's preferences to parameterize the visibility predicate
      const prefs = await query<{
        visibility_scope: 'everyone' | 'friends' | 'custom';
        radius_miles: number;
      }>(
        `SELECT COALESCE(visibility_scope, 'friends') AS visibility_scope,
                COALESCE(radius_miles, 5.00) AS radius_miles
         FROM user_preferences WHERE user_id = ?`,
        [userId],
      );

      const viewerVisibilityScope = prefs[0]?.visibility_scope ?? 'friends';
      const radiusMiles = prefs[0]?.radius_miles ?? 5;

      // Build the shared predicate query
      const { sql, params } = buildFeedQuery({
        viewerId: userId,
        viewerLat: lat,
        viewerLng: lng,
        radiusMiles,
        viewerVisibilityScope,
        limit,
        offset,
      });

      const posts = await query(sql, params);

      log.info({ userId, postCount: (posts as unknown[]).length, radiusMiles }, 'GET /posts/feed');
      return okResponse({ posts, meta: { limit, offset, count: (posts as unknown[]).length } });
    }

    // DELETE /posts/:id
    const deleteMatch = path.match(/^\/posts\/(\d+)$/);
    if (method === 'DELETE' && deleteMatch) {
      const postId = parseInt(deleteMatch[1]!, 10);

      // Verify the post exists and the requester is the author (from JWT sub — not request body)
      const posts = await query<{ id: number; author_id: string }>(
        'SELECT id, author_id FROM posts WHERE id = ?',
        [postId],
      );

      if (posts.length === 0) return errorResponse(404, 'Post not found');
      if (posts[0]!.author_id !== userId) {
        return errorResponse(403, 'Only the author can delete this post');
      }

      await execute('DELETE FROM posts WHERE id = ?', [postId]);
      log.info({ userId, postId }, 'DELETE /posts/:id');
      return okResponse({ deleted: true });
    }

    return errorResponse(404, 'Route not found');
  } catch (err) {
    logger.error({ err }, 'Unhandled error in posts handler');
    return errorResponse(500, 'Internal server error');
  }
};
