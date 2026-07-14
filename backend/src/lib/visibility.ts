/**
 * Visibility & Proximity Predicate — THE single source of truth.
 *
 * Both the feed query (GET /posts/feed) and the notification fan-out Lambda
 * use this module. Never duplicate this logic elsewhere.
 *
 * A viewer V can see a post P by author A if BOTH are true:
 *
 * 1. AUTHORIZATION:
 *    (P.visibility = 'everyone')
 *    OR (P.visibility = 'friends' AND A and V are friends)
 *    OR (P.visibility = 'custom' AND V in post_allowed_viewers for P)
 *    AND V's own preference allows seeing A:
 *    (V.visibility_scope = 'everyone')
 *    OR (V.visibility_scope = 'friends' AND V and A are friends)
 *    OR (V.visibility_scope = 'custom' AND A in viewer_allowed_authors for V)
 *
 * 2. PROXIMITY:
 *    ST_Distance_Sphere(P.location, POINT(lng, lat)) <= V.radius_miles * 1609.344
 *    (uses MBRContains bounding-box pre-filter for spatial index usage)
 *
 * @module visibility
 */

export interface VisibilityPredicateParams {
  /** Viewer's user ID */
  viewerId: string;
  /** Viewer's current latitude (from browser Geolocation API) */
  viewerLat: number;
  /** Viewer's current longitude */
  viewerLng: number;
  /** Viewer's radius preference in miles (fetched from user_preferences) */
  radiusMiles: number;
  /** Viewer's visibility_scope preference ('everyone' | 'friends' | 'custom') */
  viewerVisibilityScope: 'everyone' | 'friends' | 'custom';
  /** Maximum number of posts to return (pagination) */
  limit?: number;
  /** Offset for pagination */
  offset?: number;
}

export interface VisibilityPredicateResult {
  /** The complete SQL query string with ? placeholders */
  sql: string;
  /** Ordered parameter values corresponding to ? placeholders */
  params: unknown[];
}

/**
 * Build the complete feed SQL query with the combined authorization + proximity predicate.
 *
 * Returns a parameterized SQL string and params array — NEVER string-interpolates
 * user-provided values. The caller passes this directly to db.query().
 *
 * Spatial index strategy:
 * - MBRContains(bounding_box, location) uses the SPATIAL INDEX for a fast
 *   bounding-box pre-filter (eliminates most posts without calculating distance)
 * - ST_Distance_Sphere then does the precise circle calculation on the remainder
 * - This two-phase approach is standard for MySQL spatial radius queries
 */
export function buildFeedQuery(params: VisibilityPredicateParams): VisibilityPredicateResult {
  const {
    viewerId,
    viewerLat,
    viewerLng,
    radiusMiles,
    viewerVisibilityScope,
    limit = 50,
    offset = 0,
  } = params;

  // Convert miles to meters for ST_Distance_Sphere
  const radiusMeters = radiusMiles * 1609.344;

  // Bounding box delta in degrees (approx, used for MBRContains pre-filter)
  // 1 degree latitude ≈ 111,000 meters; longitude varies by lat (use cos approximation)
  const latDelta = radiusMiles / 69.0; // miles per degree latitude ≈ 69
  const lngDelta = radiusMiles / (69.0 * Math.cos((viewerLat * Math.PI) / 180));

  const minLat = viewerLat - latDelta;
  const maxLat = viewerLat + latDelta;
  const minLng = viewerLng - lngDelta;
  const maxLng = viewerLng + lngDelta;

  // ── Authorization Clauses ───────────────────────────────────────────────

  // Post-level: post is visible to viewer?
  // 'everyone' OR ('friends' AND are friends) OR ('custom' AND viewer in allow-list)
  const postAuthClause = `
    (
      p.visibility = 'everyone'
      OR (
        p.visibility = 'friends'
        AND EXISTS (
          SELECT 1 FROM friendships f
          WHERE f.user_id = ? AND f.friend_id = p.author_id
        )
      )
      OR (
        p.visibility = 'custom'
        AND EXISTS (
          SELECT 1 FROM post_allowed_viewers pav
          WHERE pav.post_id = p.id AND pav.user_id = ?
        )
      )
    )
  `;

  // Viewer-preference-level: viewer's scope allows seeing this author?
  // Parameterized based on the viewer's actual scope
  let viewerPrefClause: string;
  const viewerPrefParams: unknown[] = [];

  if (viewerVisibilityScope === 'everyone') {
    viewerPrefClause = '1=1'; // no additional filter
  } else if (viewerVisibilityScope === 'friends') {
    viewerPrefClause = `
      EXISTS (
        SELECT 1 FROM friendships f2
        WHERE f2.user_id = ? AND f2.friend_id = p.author_id
      )
    `;
    viewerPrefParams.push(viewerId);
  } else {
    // custom: author must be in viewer_allowed_authors
    viewerPrefClause = `
      EXISTS (
        SELECT 1 FROM viewer_allowed_authors vaa
        WHERE vaa.viewer_id = ? AND vaa.author_id = p.author_id
      )
    `;
    viewerPrefParams.push(viewerId);
  }

  // ── Final Query ────────────────────────────────────────────────────────
  const sql = `
    SELECT
      p.id,
      p.author_id,
      u.username AS author_username,
      u.display_name AS author_display_name,
      u.avatar_url AS author_avatar_url,
      p.content,
      -- Return pin location only (viewer sees where the post was pinned)
      -- Never return raw coordinates of other users' CURRENT locations
      ST_Y(p.location) AS pin_lat,
      ST_X(p.location) AS pin_lng,
      p.visibility,
      p.created_at,
      -- Distance in miles for client display
      ROUND(ST_Distance_Sphere(p.location, ST_SRID(POINT(?, ?), 4326)) / 1609.344, 2) AS distance_miles
    FROM posts p
    JOIN users u ON u.id = p.author_id
    WHERE
      -- 1. Author is not the viewer (viewer sees own posts separately)
      p.author_id != ?
      -- 2. Bounding box pre-filter (uses SPATIAL INDEX)
      AND MBRContains(
        ST_SRID(
          ST_GeomFromText(
            CONCAT('POLYGON((', ?, ' ', ?, ',', ?, ' ', ?, ',', ?, ' ', ?, ',', ?, ' ', ?, ',', ?, ' ', ?, '))')
          ),
          4326
        ),
        p.location
      )
      -- 3. Precise radius check
      AND ST_Distance_Sphere(p.location, ST_SRID(POINT(?, ?), 4326)) <= ?
      -- 4. Post-level authorization
      AND ${postAuthClause}
      -- 5. Viewer preference authorization
      AND ${viewerPrefClause}
    ORDER BY p.created_at DESC
    LIMIT ? OFFSET ?
  `;

  const sqlParams: unknown[] = [
    // distance_miles calculation: POINT(lng, lat) — MySQL POINT is (x=lng, y=lat)
    viewerLng, viewerLat,
    // p.author_id != viewerId
    viewerId,
    // MBRContains bounding box: POLYGON requires 5 points (close the ring)
    // Points: (minLng,minLat), (maxLng,minLat), (maxLng,maxLat), (minLng,maxLat), (minLng,minLat)
    minLng, minLat,
    maxLng, minLat,
    maxLng, maxLat,
    minLng, maxLat,
    minLng, minLat,
    // Precise radius: POINT(lng, lat)
    viewerLng, viewerLat, radiusMeters,
    // Post auth clause params
    viewerId, // friends check
    viewerId, // custom allow-list check
    // Viewer pref clause params
    ...viewerPrefParams,
    // Pagination
    limit, offset,
  ];

  return { sql, params: sqlParams };
}

/**
 * Build the authorization-only query for notification fan-out.
 *
 * In v1 we do NOT check proximity (no last-known-location cache).
 * We find all users who are authorized to see the post and have notifications_on.
 * The EventBridge fan-out Lambda uses this to find who to notify.
 *
 * Returns rows: { user_id, endpoint_arn, platform }
 */
export function buildFanoutQuery(params: {
  postId: number;
  authorId: string;
  postVisibility: 'everyone' | 'friends' | 'custom';
}): VisibilityPredicateResult {
  const { postId, authorId, postVisibility } = params;

  // We need to find users who:
  // 1. Have notifications_on = TRUE
  // 2. Have a registered device endpoint
  // 3. Pass the post-level authorization for this specific post
  // 4. Pass their own preference authorization (can they see this author?)
  // Note: We don't filter by proximity in v1 (no stored location)

  // SQL has exactly 8 ? placeholders — count carefully:
  // 1: u.id != authorId
  // 2: postVisibility = 'everyone'
  // 3: postVisibility = 'friends'
  // 4: f.friend_id = authorId
  // 5: postVisibility = 'custom'
  // 6: pav.post_id = postId
  // 7: f2.friend_id = authorId
  // 8: vaa.author_id = authorId
  const sql = `
    SELECT DISTINCT
      u.id AS user_id,
      de.endpoint_arn,
      de.platform
    FROM users u
    JOIN device_endpoints de ON de.user_id = u.id
    LEFT JOIN user_preferences up ON up.user_id = u.id
    WHERE
      u.id != ?
      AND COALESCE(up.notifications_on, TRUE) = TRUE
      AND (
        ? = 'everyone'
        OR (
          ? = 'friends'
          AND EXISTS (
            SELECT 1 FROM friendships f WHERE f.user_id = u.id AND f.friend_id = ?
          )
        )
        OR (
          ? = 'custom'
          AND EXISTS (
            SELECT 1 FROM post_allowed_viewers pav WHERE pav.post_id = ? AND pav.user_id = u.id
          )
        )
      )
      AND (
        COALESCE(up.visibility_scope, 'friends') = 'everyone'
        OR (
          COALESCE(up.visibility_scope, 'friends') = 'friends'
          AND EXISTS (
            SELECT 1 FROM friendships f2 WHERE f2.user_id = u.id AND f2.friend_id = ?
          )
        )
        OR (
          COALESCE(up.visibility_scope, 'friends') = 'custom'
          AND EXISTS (
            SELECT 1 FROM viewer_allowed_authors vaa WHERE vaa.viewer_id = u.id AND vaa.author_id = ?
          )
        )
      )
  `;

  const sqlParams: unknown[] = [
    authorId,       // 1: u.id != ?
    postVisibility, // 2: ? = 'everyone'
    postVisibility, // 3: ? = 'friends'
    authorId,       // 4: f.friend_id = ?
    postVisibility, // 5: ? = 'custom'
    postId,         // 6: pav.post_id = ?
    authorId,       // 7: f2.friend_id = ?
    authorId,       // 8: vaa.author_id = ?
  ];

  return { sql, params: sqlParams };
}
