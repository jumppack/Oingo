# Proximity Social — Implementation Plan

A location-aware social app: users authenticate, add friends, post pinned
locations, and see friends'/public posts only when they are within a
user-configured radius. Notifications (SNS) fire only when a viewer is both
authorized (friend/allowed-list/public) and in-range.

---

## 1. High-Level Architecture

```
┌─────────────┐      HTTPS/JWT       ┌──────────────────┐      ┌─────────────────────┐
│  React SPA   │ ───────────────────▶│  API Gateway (HTTP)│───▶│  Lambda (Node/TS)     │
│ (CloudFront +│                     │  + Cognito Authorizer│   │  per-domain handlers  │
│   S3 hosting)│◀─── WebSocket ──────│  (JWT verify)      │    │                       │
└─────┬────────┘                     └──────────────────┘      └─────────┬─────────────┘
      │                                                                   │
      │ Google Maps JS API (client-side only, restricted key)            │
      ▼                                                                   ▼
 Browser Geolocation API                                        ┌──────────────────┐
                                                                  │ RDS MySQL (Multi-AZ) │
                                                                  │ in private subnet   │
                                                                  └──────────────────┘
                                                                           │
                                                        ┌──────────────────┴──────────────────┐
                                                        ▼                                      ▼
                                                 SNS Topics/Platform Endpoints          EventBridge (async
                                                 (push/email notifications)             fan-out for proximity
                                                                                          matching jobs)
```

**Auth**: AWS Cognito User Pool (username+email sign-in, email verification,
optional MFA). Cognito issues JWTs; API Gateway JWT authorizer validates them
on every request — Lambdas never re-implement auth, they trust the verified
`sub` claim.

**Compute**: AWS Lambda (Node.js 20.x, TypeScript), one handler per bounded
context (auth-profile, friends, posts, preferences, notifications), fronted by
API Gateway HTTP API. Lambdas sit in the same VPC as RDS, using RDS Proxy to
pool connections.

**Data**: Amazon RDS for MySQL 8 (Multi-AZ for prod), accessed via RDS Proxy +
IAM auth or Secrets Manager-rotated credentials. Geospatial columns use MySQL
`POINT`/`SPATIAL INDEX` for efficient radius queries.

**Notifications**: Amazon SNS (mobile push via platform endpoints, or email/SMS
topics) triggered by a Lambda that runs the "who should be notified" matching
logic after a post is created/updated.

**Frontend hosting**: S3 + CloudFront (SPA), or Amplify Hosting — either is
fine; plan assumes S3+CloudFront for explicit control over caching/security
headers.

---

## 2. AWS Services & Their Roles

| Service | Purpose |
|---|---|
| **Cognito User Pool** | Sign-up/sign-in by username or email, email verification, password policy, optional MFA, refresh-token rotation |
| **Cognito Identity Pool** *(optional)* | Only needed if the client calls AWS services directly (not required here since all data access goes through API Gateway/Lambda) |
| **API Gateway (HTTP API)** | Public entrypoint, JWT authorizer bound to Cognito, request validation, throttling |
| **Lambda** | Business logic, one function per route group, TypeScript, packaged with esbuild |
| **RDS MySQL 8** | System of record: users, friendships, posts/locations, preferences, notification log |
| **RDS Proxy** | Connection pooling for Lambda (avoids connection storms), IAM auth |
| **Secrets Manager** | DB credentials, rotated automatically; Lambda fetches via RDS Proxy IAM auth (no long-lived secret needed in Lambda env) |
| **SNS** | Push/email/SMS delivery to notified users |
| **EventBridge** | Decouples "post created" from "compute who to notify" — async worker Lambda |
| **S3 + CloudFront** | Static hosting for the React build, plus any user-uploaded post images |
| **CloudWatch + X-Ray** | Logging, metrics, tracing across Lambdas |
| **WAF (on CloudFront/API Gateway)** | Basic protection against common web exploits, rate-based rules |
| **KMS** | Encryption of RDS storage, Secrets Manager secrets, SNS topics |

---

## 3. Data Model (MySQL)

```sql
-- users: Cognito 'sub' is the source of truth for identity; this table mirrors profile data
CREATE TABLE users (
  id            CHAR(36) PRIMARY KEY,        -- Cognito sub
  username      VARCHAR(30) UNIQUE NOT NULL,
  email         VARCHAR(255) UNIQUE NOT NULL,
  display_name  VARCHAR(60),
  avatar_url    VARCHAR(512),
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE friend_requests (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  requester_id  CHAR(36) NOT NULL,
  addressee_id  CHAR(36) NOT NULL,
  status        ENUM('pending','accepted','declined','blocked') DEFAULT 'pending',
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pair (requester_id, addressee_id),
  FOREIGN KEY (requester_id) REFERENCES users(id),
  FOREIGN KEY (addressee_id) REFERENCES users(id)
);

-- materialized friendship (both directions) for fast lookup, kept in sync by trigger/app logic
CREATE TABLE friendships (
  user_id       CHAR(36) NOT NULL,
  friend_id     CHAR(36) NOT NULL,
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, friend_id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (friend_id) REFERENCES users(id)
);

CREATE TABLE posts (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  author_id     CHAR(36) NOT NULL,
  content       VARCHAR(2000),
  location      POINT NOT NULL SRID 4326,     -- lat/lng
  visibility    ENUM('everyone','friends','custom') DEFAULT 'friends',
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  SPATIAL INDEX idx_location (location),
  FOREIGN KEY (author_id) REFERENCES users(id)
);

-- explicit allow-list when visibility = 'custom'
CREATE TABLE post_allowed_viewers (
  post_id   BIGINT NOT NULL,
  user_id   CHAR(36) NOT NULL,
  PRIMARY KEY (post_id, user_id),
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE user_preferences (
  user_id           CHAR(36) PRIMARY KEY,
  visibility_scope  ENUM('everyone','friends','custom') DEFAULT 'friends',
  radius_miles      DECIMAL(6,2) DEFAULT 5.00,
  notifications_on  BOOLEAN DEFAULT TRUE,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- who a user has chosen to allow (when preference scope = 'custom'),
-- separate from post-level allow-list: this is "whose posts do I want to see at all"
CREATE TABLE viewer_allowed_authors (
  viewer_id  CHAR(36) NOT NULL,
  author_id  CHAR(36) NOT NULL,
  PRIMARY KEY (viewer_id, author_id),
  FOREIGN KEY (viewer_id) REFERENCES users(id),
  FOREIGN KEY (author_id) REFERENCES users(id)
);

CREATE TABLE device_endpoints (          -- SNS platform endpoints per device
  user_id       CHAR(36) NOT NULL,
  endpoint_arn  VARCHAR(512) NOT NULL,
  platform      ENUM('APNS','FCM','WEB') NOT NULL,
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, endpoint_arn),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE notification_log (
  id          BIGINT AUTO_INCREMENT PRIMARY KEY,
  post_id     BIGINT NOT NULL,
  recipient_id CHAR(36) NOT NULL,
  sent_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_post_recipient (post_id, recipient_id),
  FOREIGN KEY (post_id) REFERENCES posts(id),
  FOREIGN KEY (recipient_id) REFERENCES users(id)
);
```

Notes:
- Use `ST_Distance_Sphere(location, POINT(:lng,:lat))` (MySQL 8) for radius
  filtering combined with the `SPATIAL INDEX` and a bounding-box pre-filter
  (`MBRContains`) for performance at scale.
- `friendships` is denormalized (both directions inserted) so lookups are O(1)
  index hits instead of joining `friend_requests` with OR conditions.

---

## 4. Visibility & Proximity Matching Logic

A viewer `V` can see a post `P` by author `A` if **both** are true:

1. **Authorization**: `P.visibility = 'everyone'`
   OR (`P.visibility = 'friends'` AND `A` and `V` are friends)
   OR (`P.visibility = 'custom'` AND `V` in `post_allowed_viewers` for `P`)
   — **AND** `V`'s own preference allows seeing `A`:
   `V.user_preferences.visibility_scope = 'everyone'`
   OR (`= 'friends'` AND friends with `A`)
   OR (`= 'custom'` AND `A` in `viewer_allowed_authors` for `V`)
2. **Proximity**: distance(`V.current_location`, `P.location`) <=
   `V.user_preferences.radius_miles`

Both the **feed query** (pull, run when viewer opens home/map) and the
**notification fan-out** (push, run once when a post is created) use the same
predicate, implemented as a single reusable SQL function/stored procedure or a
shared query builder in the Lambda data-access layer — do not duplicate the
logic in two places.

**Feed/map query** (viewer-initiated, has live current location from browser):
run directly against RDS with the combined predicate above, bounded by page
size and a bounding-box pre-filter for index use.

**Notification fan-out** (author-initiated event): naively checking every
user's current location against a new post doesn't scale and also requires
storing "last known location" per user (privacy-sensitive — see below). Two
supported approaches, pick one and document the choice in the README delivered
with the code:
- **Pull-friendly / simplest (recommended to start)**: Do not push proactively
  based on live location. Instead, when a post is created, notify only users
  who (a) pass the authorization predicate, and (b) have an active session
  with a recently-reported location update within radius (see below). This
  avoids storing precise location history beyond a short TTL.
- **Opt-in last-known-location cache**: Store `last_lat`, `last_lng`,
  `last_seen_at` on `users` only when `notifications_on = true`, refreshed by
  a lightweight `PATCH /me/location` call the client makes on a throttled
  interval (e.g., every 5 minutes) or on significant movement
  (`watchPosition` + distance threshold). TTL the value (e.g., ignore if
  `last_seen_at` older than 30 minutes) so stale locations never trigger
  notifications. This is the approach detailed in the schema above — add
  `last_lat DECIMAL(9,6)`, `last_lng DECIMAL(9,6)`, `last_seen_at TIMESTAMP`
  to `users` if the option is used.

Either way, treat location as sensitive data: minimize retention, encrypt at
rest, and only ever compute distance server-side (never send other users' raw
coordinates to the client — send only pins the viewer is authorized to see).

---

## 5. API Design (API Gateway HTTP API + Lambda)

All routes require a valid Cognito JWT (via the HTTP API JWT authorizer)
except `/health`.

| Method & Path | Lambda | Notes |
|---|---|---|
| `GET /me` | profile | Returns own profile + preferences |
| `PATCH /me` | profile | Update display name/avatar |
| `PATCH /me/preferences` | preferences | Update visibility scope, radius, notification toggle |
| `PATCH /me/location` | location | Throttled last-known-location update (if using that approach) |
| `GET /users/search?q=` | users | Search by username/email (email match is exact-only, never partial, to prevent enumeration) |
| `POST /friend-requests` | friends | Body: `{ addresseeUsernameOrEmail }` |
| `PATCH /friend-requests/:id` | friends | Accept/decline |
| `GET /friend-requests` | friends | Incoming/outgoing lists |
| `GET /friends` | friends | Current friend list |
| `POST /posts` | posts | Create post w/ location, visibility, optional allow-list |
| `GET /posts/feed?lat=&lng=` | posts | Returns posts passing authorization + radius predicate |
| `DELETE /posts/:id` | posts | Author-only delete |
| `POST /me/device-endpoints` | notifications | Register SNS platform endpoint (push token) |
| `GET /health` | — | Public, for load balancer / uptime checks |

Request/response bodies validated with a schema library (e.g., `zod`) at the
top of every handler before touching the DB.

---

## 6. Frontend (React)

**Stack**: React 18 + TypeScript, Vite, React Router, TanStack Query for
server state, Zustand/Context for light client state, `@react-google-maps/api`
for the map, AWS Amplify Auth (or `amazon-cognito-identity-js` directly) for
Cognito integration.

**Structure**:
```
src/
  app/                 # routing, providers, layout shell (nav bar)
  features/
    auth/              # sign-in, sign-up, confirm, forgot-password
    friends/           # search, requests, list
    posts/             # composer (map pin picker), feed, post card
    map/                # map view, marker clustering, current-location button
    preferences/        # settings page (radius slider, visibility scope, allow-list)
    notifications/      # in-app notification center, push permission prompt
  shared/
    api/               # typed API client (fetch wrapper, attaches Cognito JWT)
    hooks/             # useGeolocation, useDebouncedSearch
    components/        # buttons, inputs, modals (design-system level)
  config/
    env.ts             # reads import.meta.env, validated with zod at boot
```

**Google Maps usage**:
- Load the JS API with a **browser-restricted** API key (HTTP referrer
  restriction in Google Cloud Console) — never the same unrestricted key used
  server-side for anything else.
- Use `@react-google-maps/api`'s `useLoadScript` once at the app root (avoid
  reloading the script per page).
- Marker clustering via `@googlemaps/markerclusterer` once pin counts grow.
- Ask for geolocation permission contextually (when the user opens the map or
  composer), not on page load, and handle denial gracefully (manual pin
  placement fallback).

**Auth flow**: Amplify/Cognito SDK handles sign-up, email confirmation,
sign-in, refresh-token silent renewal. Store tokens in memory + httpOnly
refresh where supported; avoid `localStorage` for access tokens if feasible
(Amplify's default secure storage is acceptable for this scope).

---

## 7. Security Checklist

- **Authn/Authz**: API Gateway JWT authorizer validates Cognito tokens on
  every call; Lambdas additionally re-check resource ownership (e.g., only the
  author can delete a post) — never trust the client-supplied user id, always
  derive it from the verified JWT `sub`.
- **Least privilege IAM**: each Lambda gets its own execution role scoped to
  exactly the resources it needs (its RDS Proxy, its SNS topics) — no
  wildcard `*` policies.
- **Network isolation**: RDS and RDS Proxy in private subnets, no public
  accessibility; Lambdas attached to the same VPC with security groups
  allowing only Lambda → RDS Proxy on 3306.
- **Secrets**: DB credentials in Secrets Manager with rotation enabled; no
  secrets in Lambda environment variables in plaintext beyond non-sensitive
  config (ARNs, table names).
- **Input validation**: schema-validate every request body/query param
  (`zod`) before use; parameterized queries only (no string concatenation)
  to prevent SQL injection.
- **Rate limiting / abuse prevention**: API Gateway usage plans/throttling;
  WAF rate-based rule on `/users/search` and `/friend-requests` to blunt
  enumeration and spam.
- **PII/location minimization**: only store last-known-location if the
  opt-in caching approach is used, with a short TTL and a clear toggle to
  disable it (`notifications_on = false` stops location storage entirely).
- **Transport security**: HTTPS everywhere (CloudFront + API Gateway enforce
  TLS); HSTS header via CloudFront response headers policy.
- **CORS**: API Gateway CORS locked to the deployed CloudFront domain only.
- **Content Security Policy**: served via CloudFront response headers,
  restricting script/style/connect-src to self, Google Maps, and the API
  domain.
- **Dependency hygiene**: `npm audit`/Dependabot in CI; pin Lambda runtime
  and Node version explicitly.
- **Logging**: structured JSON logs to CloudWatch, no PII (emails, exact
  coordinates) in log lines beyond user IDs; enable X-Ray tracing for
  cross-service latency debugging.

---

## 8. Environment Variables

Frontend (`.env`, build-time via Vite, all keys prefixed `VITE_`):
```
VITE_AWS_REGION=
VITE_COGNITO_USER_POOL_ID=
VITE_COGNITO_CLIENT_ID=
VITE_API_BASE_URL=
VITE_GOOGLE_MAPS_API_KEY=      # browser-restricted key
```

Backend/Lambda (set via IaC, sourced from Secrets Manager/SSM at deploy time —
not committed):
```
DB_PROXY_ENDPOINT=
DB_NAME=
DB_SECRET_ARN=
COGNITO_USER_POOL_ID=
SNS_TOPIC_ARN=           # or per-platform application ARNs
NODE_ENV=production
LOG_LEVEL=info
```

This plan assumes all of the above already exist and are supplied; the
implementation should read them via `process.env`/`import.meta.env` with
runtime validation (fail fast if missing) rather than hardcoding fallbacks.

---

## 9. Infrastructure as Code & Deployment

- Use **AWS CDK (TypeScript)** for all infrastructure: Cognito, VPC, RDS +
  RDS Proxy, Lambdas, API Gateway, SNS, S3+CloudFront, WAF, IAM roles.
  One stack per environment (`dev`, `staging`, `prod`), parameterized.
- **CI/CD**: GitHub Actions (or equivalent) — on PR: lint, type-check, unit
  test, `cdk synth`; on merge to `main`: `cdk deploy` to staging; manual
  approval gate to promote to prod.
- Lambda bundling via `esbuild` (through CDK's `NodejsFunction` construct)
  for small, fast-cold-start bundles.
- Database migrations managed with a versioned migration tool
  (e.g., `db-migrate` or Flyway) run as a one-off CDK custom resource or a
  CI step against RDS Proxy.
- Frontend build (`vite build`) deployed to S3 with CloudFront invalidation
  on each release.

---

## 10. Testing Strategy

- **Unit tests**: Lambda handlers (mock DB layer), React components/hooks
  (Vitest + React Testing Library), the visibility/proximity predicate logic
  in isolation (this is the highest-risk logic — test every visibility ×
  preference combination as a matrix).
- **Integration tests**: spin up a local MySQL (Docker/Testcontainers) and
  run the actual SQL predicates against seeded fixtures for friends/strangers
  at various distances.
- **E2E**: Playwright against a deployed `dev` stack — sign-up, add friend,
  post, verify feed visibility rules and radius filtering.
- **Load/perf**: k6 or Artillery against `/posts/feed` with a realistic
  friend-graph + post volume to validate the spatial index is actually being
  used (`EXPLAIN` the query plan).

---

## 11. Build Order / Milestones

1. **Infra skeleton**: VPC, RDS + Proxy, Cognito User Pool, S3/CloudFront,
   empty API Gateway — deployable via CDK from day one.
2. **Auth**: sign-up/sign-in/confirm flows end-to-end (frontend + Cognito).
3. **Profile & DB schema**: migrations, `/me` endpoints.
4. **Friends**: search, request, accept/decline, friendship table sync.
5. **Preferences**: settings UI + `/me/preferences`.
6. **Posts + Map**: composer with pin drop, `POST /posts`, map rendering.
7. **Feed/visibility engine**: implement and thoroughly test the combined
   authorization + proximity predicate; wire into `/posts/feed`.
8. **Notifications**: SNS platform endpoint registration, post-create fan-out
   Lambda (via EventBridge), in-app notification center.
9. **Hardening pass**: WAF rules, CSP headers, rate limits, log scrubbing,
   dependency audit.
10. **Load test + tune indexes**, then production cutover.

---

## 12. Open Decisions to Confirm Before/During Implementation

- Push notification transport: native mobile (APNS/FCM via SNS platform
  endpoints) vs. web push vs. email-only for v1 — affects `device_endpoints`
  usage and client permission prompts.
- Whether to implement the "last-known-location" cache (needed for proactive
  push notifications) or ship v1 without proactive push and only surface
  proximity-filtered posts on feed refresh — recommend the latter for v1 to
  minimize location retention/privacy surface, adding proactive push in v2.
- Custom visibility UX: is the per-post allow-list (`post_allowed_viewers`)
  and the standing preference allow-list (`viewer_allowed_authors`) both
  needed for v1, or can v1 ship with just `everyone`/`friends` and defer
  `custom` to v2.
