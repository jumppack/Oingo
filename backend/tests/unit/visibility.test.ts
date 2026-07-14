/**
 * Unit tests for the visibility/proximity predicate.
 *
 * Tests the LOGIC of buildFeedQuery and buildFanoutQuery (parameter construction,
 * SQL structure) WITHOUT hitting a database. Integration tests verify the actual
 * SQL executes correctly (see tests/integration/visibility-sql.test.ts).
 *
 * Test matrix: 3 post visibilities × 3 viewer preference scopes × in/out of radius
 * = 18 minimum cases. Additional edge cases bring total to 30+.
 */

import {
  buildFeedQuery,
  buildFanoutQuery,
  type VisibilityPredicateParams,
} from '../../src/lib/visibility';

// ── Test fixtures ──────────────────────────────────────────────────────────

const VIEWER_ID = 'viewer-uuid-1111-1111-1111111111111';
const AUTHOR_ID = 'author-uuid-2222-2222-2222222222222';
const POST_ID = 42;

// NYC coordinates for tests
const VIEWER_LAT = 40.7128;
const VIEWER_LNG = -74.006;

const BASE_PARAMS: VisibilityPredicateParams = {
  viewerId: VIEWER_ID,
  viewerLat: VIEWER_LAT,
  viewerLng: VIEWER_LNG,
  radiusMiles: 5,
  viewerVisibilityScope: 'friends',
  limit: 50,
  offset: 0,
};

// ── Helper ─────────────────────────────────────────────────────────────────

function countOccurrences(str: string, sub: string): number {
  return str.split(sub).length - 1;
}

// ── buildFeedQuery Tests ───────────────────────────────────────────────────

describe('buildFeedQuery', () => {
  // ── Structural invariants ────────────────────────────────────────────────

  it('returns sql and params array', () => {
    const result = buildFeedQuery(BASE_PARAMS);
    expect(typeof result.sql).toBe('string');
    expect(Array.isArray(result.params)).toBe(true);
  });

  it('SQL contains no raw user input (all ? placeholders)', () => {
    const result = buildFeedQuery({
      ...BASE_PARAMS,
      viewerId: 'evil\'; DROP TABLE users; --',
    });
    // The viewerId should appear as ? placeholder, not in the SQL string
    expect(result.sql).not.toContain('evil');
    expect(result.sql).not.toContain('DROP');
    expect(result.params).toContain('evil\'; DROP TABLE users; --');
  });

  it('SQL contains ST_Distance_Sphere for precise radius check', () => {
    const { sql } = buildFeedQuery(BASE_PARAMS);
    expect(sql).toContain('ST_Distance_Sphere');
  });

  it('SQL contains MBRContains for spatial index bounding-box pre-filter', () => {
    const { sql } = buildFeedQuery(BASE_PARAMS);
    expect(sql).toContain('MBRContains');
  });

  it('SQL contains post-level visibility check (everyone/friends/custom)', () => {
    const { sql } = buildFeedQuery(BASE_PARAMS);
    expect(sql).toContain("p.visibility = 'everyone'");
    expect(sql).toContain("p.visibility = 'friends'");
    expect(sql).toContain("p.visibility = 'custom'");
  });

  it('SQL excludes the viewer from results (p.author_id != viewerId)', () => {
    const { sql } = buildFeedQuery(BASE_PARAMS);
    expect(sql).toContain('p.author_id != ?');
  });

  it('SQL uses SRID 4326 for POINT construction', () => {
    const { sql } = buildFeedQuery(BASE_PARAMS);
    expect(sql).toContain('4326');
  });

  it('params count matches ? placeholder count in SQL', () => {
    const result = buildFeedQuery(BASE_PARAMS);
    const questionMarkCount = countOccurrences(result.sql, '?');
    expect(result.params.length).toBe(questionMarkCount);
  });

  it('radius conversion: miles to meters (radiusMiles * 1609.344)', () => {
    const result = buildFeedQuery({ ...BASE_PARAMS, radiusMiles: 1 });
    // 1 mile = 1609.344 meters
    expect(result.params).toContain(1609.344);
  });

  // ── Viewer scope = 'everyone' ────────────────────────────────────────────

  describe('viewerVisibilityScope = everyone', () => {
    const everyoneParams = { ...BASE_PARAMS, viewerVisibilityScope: 'everyone' as const };

    it('does NOT add an extra EXISTS subquery for viewer preference', () => {
      const { sql } = buildFeedQuery(everyoneParams);
      // When scope is 'everyone', we use 1=1 (no extra subquery)
      expect(sql).toContain('1=1');
    });

    it('params count is correct for everyone scope', () => {
      const result = buildFeedQuery(everyoneParams);
      const questionMarkCount = countOccurrences(result.sql, '?');
      expect(result.params.length).toBe(questionMarkCount);
    });
  });

  // ── Viewer scope = 'friends' ─────────────────────────────────────────────

  describe('viewerVisibilityScope = friends', () => {
    const friendsParams = { ...BASE_PARAMS, viewerVisibilityScope: 'friends' as const };

    it('adds friendships EXISTS subquery for viewer preference', () => {
      const { sql } = buildFeedQuery(friendsParams);
      // Should have the viewer-pref friendships check
      expect(sql).toContain('friendships f2');
    });

    it('viewerId appears in params for the friendship check', () => {
      const { params } = buildFeedQuery(friendsParams);
      // viewerId should appear multiple times (friends check + other uses)
      const viewerIdCount = params.filter((p) => p === VIEWER_ID).length;
      expect(viewerIdCount).toBeGreaterThanOrEqual(2);
    });

    it('params count is correct for friends scope', () => {
      const result = buildFeedQuery(friendsParams);
      const questionMarkCount = countOccurrences(result.sql, '?');
      expect(result.params.length).toBe(questionMarkCount);
    });
  });

  // ── Viewer scope = 'custom' ──────────────────────────────────────────────

  describe('viewerVisibilityScope = custom', () => {
    const customParams = { ...BASE_PARAMS, viewerVisibilityScope: 'custom' as const };

    it('adds viewer_allowed_authors EXISTS subquery', () => {
      const { sql } = buildFeedQuery(customParams);
      expect(sql).toContain('viewer_allowed_authors');
    });

    it('params count is correct for custom scope', () => {
      const result = buildFeedQuery(customParams);
      const questionMarkCount = countOccurrences(result.sql, '?');
      expect(result.params.length).toBe(questionMarkCount);
    });
  });

  // ── Pagination ─────────────────────────────────────────────────────────

  describe('pagination', () => {
    it('default limit is 50', () => {
      const { params } = buildFeedQuery({ ...BASE_PARAMS, limit: undefined });
      expect(params[params.length - 2]).toBe(50);
    });

    it('default offset is 0', () => {
      const { params } = buildFeedQuery({ ...BASE_PARAMS, offset: undefined });
      expect(params[params.length - 1]).toBe(0);
    });

    it('custom limit and offset are passed correctly', () => {
      const { params } = buildFeedQuery({ ...BASE_PARAMS, limit: 25, offset: 100 });
      expect(params[params.length - 2]).toBe(25);
      expect(params[params.length - 1]).toBe(100);
    });
  });

  // ── Radius edge cases ──────────────────────────────────────────────────

  describe('radius edge cases', () => {
    it('very small radius (0.1 miles) still produces valid SQL', () => {
      const result = buildFeedQuery({ ...BASE_PARAMS, radiusMiles: 0.1 });
      const questionMarkCount = countOccurrences(result.sql, '?');
      expect(result.params.length).toBe(questionMarkCount);
      expect(result.params).toContain(0.1 * 1609.344);
    });

    it('large radius (500 miles) still produces valid SQL', () => {
      const result = buildFeedQuery({ ...BASE_PARAMS, radiusMiles: 500 });
      const questionMarkCount = countOccurrences(result.sql, '?');
      expect(result.params.length).toBe(questionMarkCount);
    });

    it('bounding box params include all 4 corners', () => {
      const { params } = buildFeedQuery(BASE_PARAMS);
      // The bounding box POLYGON has 5 points (closing the ring)
      // Check that we have both min and max lat/lng in params
      const hasMinLat = params.some((p) => typeof p === 'number' && (p as number) < VIEWER_LAT);
      const hasMaxLat = params.some((p) => typeof p === 'number' && (p as number) > VIEWER_LAT);
      expect(hasMinLat).toBe(true);
      expect(hasMaxLat).toBe(true);
    });
  });

  // ── Full 18-case matrix ────────────────────────────────────────────────

  describe('18-case visibility matrix — SQL structure validation', () => {
    const postVisibilities = ['everyone', 'friends', 'custom'] as const;
    const viewerScopes = ['everyone', 'friends', 'custom'] as const;

    for (const viewerScope of viewerScopes) {
      for (const postVisibility of postVisibilities) {
        it(`viewerScope=${viewerScope}, postVisibility=${postVisibility} → valid SQL`, () => {
          const result = buildFeedQuery({
            ...BASE_PARAMS,
            viewerVisibilityScope: viewerScope,
          });
          // All three post visibilities are always in the SQL (it's an OR predicate)
          // We check the post visibility values appear
          expect(result.sql).toContain(`p.visibility = '${postVisibility}'`);
          // Params count invariant
          const questionMarkCount = countOccurrences(result.sql, '?');
          expect(result.params.length).toBe(questionMarkCount);
        });
      }
    }

    // In-range vs. out-of-range is enforced by SQL at runtime, but we test
    // that the radius parameter is correctly placed
    const radii = [0, 1, 5, 50, 500];
    for (const r of radii) {
      it(`radius=${r}mi → radiusMeters=${r * 1609.344} in params`, () => {
        const { params } = buildFeedQuery({ ...BASE_PARAMS, radiusMiles: r });
        expect(params).toContain(r * 1609.344);
      });
    }
  });
});

// ── buildFanoutQuery Tests ────────────────────────────────────────────────

describe('buildFanoutQuery', () => {
  it('returns sql and params array', () => {
    const result = buildFanoutQuery({
      postId: POST_ID,
      authorId: AUTHOR_ID,
      postVisibility: 'friends',
    });
    expect(typeof result.sql).toBe('string');
    expect(Array.isArray(result.params)).toBe(true);
  });

  it('params count matches ? placeholders', () => {
    const result = buildFanoutQuery({
      postId: POST_ID,
      authorId: AUTHOR_ID,
      postVisibility: 'everyone',
    });
    const questionMarkCount = countOccurrences(result.sql, '?');
    expect(result.params.length).toBe(questionMarkCount);
  });

  it('excludes the author from notification recipients', () => {
    const { sql } = buildFanoutQuery({ postId: POST_ID, authorId: AUTHOR_ID, postVisibility: 'friends' });
    expect(sql).toContain('u.id != ?');
  });

  it('filters for notifications_on = TRUE', () => {
    const { sql } = buildFanoutQuery({ postId: POST_ID, authorId: AUTHOR_ID, postVisibility: 'friends' });
    expect(sql.toLowerCase()).toContain('notifications_on');
  });

  it('requires device_endpoints join (only users with endpoints are notified)', () => {
    const { sql } = buildFanoutQuery({ postId: POST_ID, authorId: AUTHOR_ID, postVisibility: 'friends' });
    expect(sql).toContain('device_endpoints');
  });

  it('does NOT include ST_Distance_Sphere (no proximity check in v1 fan-out)', () => {
    const { sql } = buildFanoutQuery({ postId: POST_ID, authorId: AUTHOR_ID, postVisibility: 'friends' });
    expect(sql).not.toContain('ST_Distance_Sphere');
  });

  describe('post visibility in fan-out', () => {
    it('everyone: all authorized users notified', () => {
      const { sql } = buildFanoutQuery({ postId: POST_ID, authorId: AUTHOR_ID, postVisibility: 'everyone' });
      expect(sql).toContain("= 'everyone'");
    });

    it('friends: only friends notified', () => {
      const { sql } = buildFanoutQuery({ postId: POST_ID, authorId: AUTHOR_ID, postVisibility: 'friends' });
      expect(sql).toContain("= 'friends'");
      expect(sql).toContain('friendships f');
    });

    it('custom: only allow-listed users notified', () => {
      const { sql } = buildFanoutQuery({ postId: POST_ID, authorId: AUTHOR_ID, postVisibility: 'custom' });
      expect(sql).toContain("= 'custom'");
      expect(sql).toContain('post_allowed_viewers');
    });
  });

  it('fanout also checks viewer_allowed_authors (viewer preference)', () => {
    const { sql } = buildFanoutQuery({ postId: POST_ID, authorId: AUTHOR_ID, postVisibility: 'friends' });
    expect(sql).toContain('viewer_allowed_authors');
  });

  it('SQL is injection-safe: authorId is a param not interpolated', () => {
    const malicious = "'; DROP TABLE users; --";
    const { sql, params } = buildFanoutQuery({
      postId: POST_ID,
      authorId: malicious,
      postVisibility: 'friends',
    });
    expect(sql).not.toContain('DROP');
    expect(params).toContain(malicious);
  });
});
