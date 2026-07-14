import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyResultV2 } from 'aws-lambda';
import { getUserId, errorResponse, okResponse } from '../lib/auth';
import { logger } from '../lib/logger';
import { query, execute, withTransaction } from '../lib/db';
import { z } from 'zod';
import type mysql from 'mysql2/promise';

// ── Zod Schemas ────────────────────────────────────────────────────────────

const SearchQuerySchema = z.object({
  q: z.string().min(1).max(100),
}).strict();

const CreateFriendRequestSchema = z.object({
  addresseeUsernameOrEmail: z.string().min(1).max(255),
}).strict();

const PatchFriendRequestSchema = z.object({
  action: z.enum(['accept', 'decline']),
}).strict();

// ── Handler ────────────────────────────────────────────────────────────────

export const handler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;
  const log = logger.child({ handler: 'friends', method, path });

  try {
    const userId = getUserId(event);

    // GET /users/search?q=
    if (method === 'GET' && path === '/users/search') {
      const parsed = SearchQuerySchema.safeParse(event.queryStringParameters ?? {});
      if (!parsed.success) {
        return errorResponse(400, 'Query parameter "q" is required', parsed.error.flatten());
      }
      const { q } = parsed.data;

      // Email match is EXACT only (prevent enumeration via partial match)
      // Username match can be prefix (LIKE 'q%')
      const isEmail = q.includes('@');
      let rows: Array<{ id: string; username: string; display_name: string | null }>;

      if (isEmail) {
        rows = await query(
          `SELECT id, username, display_name FROM users
           WHERE email = ? AND id != ?
           LIMIT 10`,
          [q, userId],
        );
      } else {
        rows = await query(
          `SELECT id, username, display_name FROM users
           WHERE username LIKE ? AND id != ?
           LIMIT 10`,
          [`${q}%`, userId],
        );
      }

      log.info({ userId, resultCount: rows.length }, 'GET /users/search');
      return okResponse(rows);
    }

    // POST /friend-requests
    if (method === 'POST' && path === '/friend-requests') {
      const body = JSON.parse(event.body ?? '{}');
      const parsed = CreateFriendRequestSchema.safeParse(body);
      if (!parsed.success) {
        return errorResponse(400, 'Invalid request body', parsed.error.flatten());
      }

      const { addresseeUsernameOrEmail } = parsed.data;
      const isEmail = addresseeUsernameOrEmail.includes('@');

      // Look up addressee
      const addressees = await query<{ id: string }>(
        isEmail
          ? 'SELECT id FROM users WHERE email = ? LIMIT 1'
          : 'SELECT id FROM users WHERE username = ? LIMIT 1',
        [addresseeUsernameOrEmail],
      );

      if (addressees.length === 0) {
        // Return 404 but don't distinguish "email not found" from "username not found"
        // to avoid user enumeration
        return errorResponse(404, 'User not found');
      }

      const addresseeId = addressees[0]!.id;

      if (addresseeId === userId) {
        return errorResponse(400, 'Cannot send friend request to yourself');
      }

      // Check if already friends or request pending
      const existing = await query<{ status: string }>(
        `SELECT status FROM friend_requests
         WHERE (requester_id = ? AND addressee_id = ?)
            OR (requester_id = ? AND addressee_id = ?)
         LIMIT 1`,
        [userId, addresseeId, addresseeId, userId],
      );

      if (existing.length > 0) {
        const status = existing[0]!.status;
        if (status === 'accepted') return errorResponse(409, 'Already friends');
        if (status === 'pending') return errorResponse(409, 'Friend request already pending');
      }

      const result = await execute(
        `INSERT INTO friend_requests (requester_id, addressee_id, status)
         VALUES (?, ?, 'pending')`,
        [userId, addresseeId],
      );

      log.info({ userId, addresseeId }, 'POST /friend-requests');
      return okResponse({ id: result.insertId, status: 'pending' }, 201);
    }

    // PATCH /friend-requests/:id
    const friendRequestMatch = path.match(/^\/friend-requests\/(\d+)$/);
    if (method === 'PATCH' && friendRequestMatch) {
      const requestId = parseInt(friendRequestMatch[1]!, 10);
      const body = JSON.parse(event.body ?? '{}');
      const parsed = PatchFriendRequestSchema.safeParse(body);
      if (!parsed.success) {
        return errorResponse(400, 'Invalid request body', parsed.error.flatten());
      }

      const { action } = parsed.data;
      const newStatus = action === 'accept' ? 'accepted' : 'declined';

      // Only the addressee can accept/decline
      const requests = await query<{
        id: number;
        requester_id: string;
        addressee_id: string;
        status: string;
      }>(
        `SELECT id, requester_id, addressee_id, status
         FROM friend_requests WHERE id = ?`,
        [requestId],
      );

      if (requests.length === 0) return errorResponse(404, 'Friend request not found');
      const req = requests[0]!;

      if (req.addressee_id !== userId) {
        return errorResponse(403, 'Only the addressee can respond to a friend request');
      }
      if (req.status !== 'pending') {
        return errorResponse(409, `Request is already ${req.status}`);
      }

      if (action === 'accept') {
        // Accept: update request + insert both-direction friendship rows atomically
        await withTransaction(async (conn: mysql.PoolConnection) => {
          await conn.execute(
            `UPDATE friend_requests SET status = 'accepted' WHERE id = ?`,
            [requestId],
          );
          // Insert both directions for O(1) friendship lookup
          await conn.execute(
            `INSERT IGNORE INTO friendships (user_id, friend_id) VALUES (?, ?), (?, ?)`,
            [req.requester_id, req.addressee_id, req.addressee_id, req.requester_id],
          );
        });
        log.info({ userId, requestId }, 'Friend request accepted');
      } else {
        await execute(
          `UPDATE friend_requests SET status = 'declined' WHERE id = ?`,
          [requestId],
        );
        log.info({ userId, requestId }, 'Friend request declined');
      }

      return okResponse({ id: requestId, status: newStatus });
    }

    // GET /friend-requests
    if (method === 'GET' && path === '/friend-requests') {
      const incoming = await query<{
        id: number;
        requester_id: string;
        username: string;
        display_name: string | null;
        created_at: Date;
      }>(
        `SELECT fr.id, fr.requester_id, u.username, u.display_name, fr.created_at
         FROM friend_requests fr
         JOIN users u ON u.id = fr.requester_id
         WHERE fr.addressee_id = ? AND fr.status = 'pending'
         ORDER BY fr.created_at DESC`,
        [userId],
      );

      const outgoing = await query<{
        id: number;
        addressee_id: string;
        username: string;
        display_name: string | null;
        created_at: Date;
        status: string;
      }>(
        `SELECT fr.id, fr.addressee_id, u.username, u.display_name, fr.created_at, fr.status
         FROM friend_requests fr
         JOIN users u ON u.id = fr.addressee_id
         WHERE fr.requester_id = ? AND fr.status = 'pending'
         ORDER BY fr.created_at DESC`,
        [userId],
      );

      return okResponse({ incoming, outgoing });
    }

    // GET /friends
    if (method === 'GET' && path === '/friends') {
      const friends = await query<{
        id: string;
        username: string;
        display_name: string | null;
        avatar_url: string | null;
        since: Date;
      }>(
        `SELECT u.id, u.username, u.display_name, u.avatar_url, f.created_at AS since
         FROM friendships f
         JOIN users u ON u.id = f.friend_id
         WHERE f.user_id = ?
         ORDER BY f.created_at DESC`,
        [userId],
      );

      return okResponse(friends);
    }

    return errorResponse(404, 'Route not found');
  } catch (err) {
    logger.error({ err }, 'Unhandled error in friends handler');
    return errorResponse(500, 'Internal server error');
  }
};
