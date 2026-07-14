<div align="center">

# 📍 Oingo

### Location-Aware Social Network

**Connect with the people around you — not just the people you follow.**

![TypeScript](https://img.shields.io/badge/TypeScript-5.5-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![AWS](https://img.shields.io/badge/AWS-CDK-FF9900?style=for-the-badge&logo=amazonaws&logoColor=white)
![MySQL](https://img.shields.io/badge/MySQL-8.0-4479A1?style=for-the-badge&logo=mysql&logoColor=white)

</div>

---

## 📖 Description

**Oingo** is a full-stack, location-aware social platform where users share posts pinned to real-world map locations. Your feed only shows posts from people within your chosen radius — making every interaction hyper-local and meaningful.

Built with a **serverless AWS backend** (API Gateway → Lambda → RDS Proxy → MySQL), a **React + Vite frontend** with Google Maps integration, and infrastructure fully defined as code using **AWS CDK**.

---

## ✨ Features

### 🗺️ Location-Aware Feed
- Browse posts pinned to real-world map coordinates within your chosen radius (0.1–50 miles)
- Interactive dark-themed Google Maps view with post markers alongside a scrollable post list
- Location is requested **on demand only** — never tracked in the background

### ✏️ Post Composer
- Drop a pin anywhere on an in-modal map to set your post's location
- Attach text content (up to 2,000 characters)
- Choose who can see it: **Friends only** or **Everyone**

### 👥 Friends System
- Send and receive friend requests by username or exact email
- Accept or decline incoming requests
- Bidirectional friendships stored efficiently for O(1) feed filtering

### 🔒 Visibility & Privacy Controls
- **Everyone** — Public posts visible to any Oingo user within radius
- **Friends only** — Posts visible only to confirmed friends within radius
- **Custom** — Schema and SQL predicate built; UI deferred to v2
- Viewer preference: independently control *whose* posts appear in your own feed

### ⚙️ Preferences
- Adjustable discovery radius (animated slider, live unit conversion ft ↔ mi)
- Visibility scope toggle (Everyone / Friends)
- Push notification opt-in / opt-out toggle

### 🔔 Push Notifications
- EventBridge-driven fan-out Lambda fires when a post is created
- Delivers push notifications via **AWS SNS** to all authorized recipients within the author's radius
- Supports Web (FCM), iOS (APNS), and Android (FCM) endpoints
- Deduplication via `notification_log` table — no double-sends

### 🔐 Authentication
- Powered by **AWS Cognito** with SRP-based secure remote password auth
- Email verification with 6-digit code confirmation
- Password strength indicator on sign-up
- JWT-based API authorization (never trust client-supplied IDs)

### 🎨 Design
- Dark-mode glassmorphism UI with indigo-violet / amber color palette
- Google Inter font, micro-animations, smooth transitions
- Responsive layout (desktop + mobile)

---

## 🏗️ Architecture

```
Browser (React + Vite)
       │  HTTPS
       ▼
CloudFront (S3 origin, OAC, CSP/HSTS headers)
       │  JWT
       ▼
API Gateway (HTTP API, Cognito JWT authorizer)
       │
       ├── GET  /health
       ├── GET  /me                    ─┐
       ├── PATCH /me                   │ Profile Lambda
       ├── PATCH /me/preferences       ─┘
       ├── POST  /me/device-endpoints  ── Notifications Lambda
       ├── GET   /users/search         ─┐
       ├── POST  /friend-requests       │ Friends Lambda
       ├── PATCH /friend-requests/:id   │
       ├── GET   /friend-requests       │
       ├── GET   /friends              ─┘
       ├── POST  /posts               ─┐
       ├── GET   /posts/feed           │ Posts Lambda
       └── DELETE /posts/:id          ─┘
              │
              ▼
       RDS Proxy (IAM Auth, connection pooling)
              │
              ▼
       MySQL 8 (VPC-private, Multi-AZ, KMS encrypted)

POST /posts ──► EventBridge ──► Fan-out Lambda ──► SNS ──► Device endpoints
```

### AWS Services
| Service | Usage |
|---|---|
| **Cognito** | User pool, JWT auth, SRP, MFA |
| **API Gateway (HTTP)** | Route dispatch, JWT authorizer |
| **Lambda** (ARM64/Graviton2) | All business logic, X-Ray tracing |
| **RDS Proxy** | IAM auth, connection pooling |
| **RDS MySQL 8** | Multi-AZ, spatial indexes (SRID 4326) |
| **SNS** | Push notifications (FCM/APNS/Web) |
| **EventBridge** | Decoupled fan-out trigger on post creation |
| **S3 + CloudFront** | Frontend hosting with OAC and security headers |
| **KMS** | Encryption at rest (DB, SNS) |
| **Secrets Manager** | DB credentials with auto-rotation |

---

## 📁 Project Structure

```
oingo/
├── .github/
│   └── workflows/
│       └── ci.yml              # CI: lint + typecheck + test + build
├── infra/                      # AWS CDK (TypeScript)
│   ├── bin/app.ts              # CDK app entrypoint (dev/prod stacks)
│   └── lib/
│       ├── constructs/
│       │   └── secure-lambda.ts
│       └── stacks/
│           ├── network-stack.ts
│           ├── database-stack.ts
│           ├── auth-stack.ts
│           ├── hosting-stack.ts
│           ├── api-stack.ts
│           └── notifications-stack.ts
├── backend/                    # Lambda handlers (Node 20, TypeScript)
│   ├── src/
│   │   ├── lib/
│   │   │   ├── auth.ts         # JWT claim extraction
│   │   │   ├── db.ts           # RDS Proxy IAM pool
│   │   │   ├── logger.ts       # Pino (PII redaction)
│   │   │   └── visibility.ts   # Shared feed + fan-out SQL predicate
│   │   ├── handlers/
│   │   │   ├── health.ts
│   │   │   ├── profile.ts
│   │   │   ├── friends.ts
│   │   │   ├── posts.ts
│   │   │   ├── preferences.ts
│   │   │   ├── notifications.ts
│   │   │   └── fanout.ts
│   │   └── migrations/         # V001–V005 SQL migrations
│   └── tests/
│       └── unit/
│           └── visibility.test.ts  # 47 tests, 100% coverage
├── frontend/                   # React 18 + Vite + TypeScript
│   ├── src/
│   │   ├── app/                # App shell, routing, NavBar, global CSS
│   │   ├── config/env.ts       # Zod-validated VITE_* env vars
│   │   ├── features/
│   │   │   ├── auth/           # SignIn, SignUp, Confirm, Profile pages
│   │   │   ├── posts/          # FeedPage, PostComposer
│   │   │   ├── friends/        # FriendsPage
│   │   │   └── preferences/    # PreferencesPage
│   │   └── shared/
│   │       └── api/            # Typed API client + Amplify config
│   └── .env.example
└── README.md
```

---

## 🚀 Getting Started

### Prerequisites

- **Node.js 20+** and **npm 10+**
- **AWS CLI** configured with credentials (`aws configure`)
- **AWS CDK v2** installed globally: `npm i -g aws-cdk`
- **Google Maps API key** with Maps JavaScript API + Places API enabled
- **Docker** (optional — for integration tests with Testcontainers)

---

### 1. Clone the Repository

```bash
git clone https://github.com/<your-username>/Oingo.git
cd Oingo
```

---

### 2. Deploy Infrastructure (AWS CDK)

```bash
cd infra
npm install
npx cdk bootstrap   # First-time only — sets up CDK assets bucket
npx cdk deploy --all --context env=dev
```

After deploy, note the **CDK outputs** — you'll need them for the frontend `.env`.

---

### 3. Run Database Migrations

Connect to MySQL via RDS Proxy (use a bastion or AWS Session Manager to reach the private subnet):

```bash
mysql -h <rds-proxy-endpoint> \
      -u proxsocial_admin \
      --ssl-mode=REQUIRED \
      proximity_social \
  < backend/src/migrations/V001__create_users.sql

# Repeat for V002–V005
```

---

### 4. Backend (Lambda Handlers)

The backend runs as Lambda functions — no local server needed.

To type-check and run unit tests locally:

```bash
cd backend
npm install
npm run typecheck   # tsc --noEmit
npm test            # Jest — 47 unit tests, 100% visibility coverage
```

---

### 5. Frontend

```bash
cd frontend
npm install
```

Create your `.env` file from the example and fill in values from CDK outputs:

```bash
cp .env.example .env
```

```dotenv
VITE_AWS_REGION=us-east-1
VITE_COGNITO_USER_POOL_ID=us-east-1_XXXXXXXXX        # From AuthStack output
VITE_COGNITO_CLIENT_ID=XXXXXXXXXXXXXXXXXXXXXXXXXX     # From AuthStack output
VITE_API_BASE_URL=https://XXXX.execute-api.us-east-1.amazonaws.com  # From ApiStack output
VITE_GOOGLE_MAPS_API_KEY=AIzaXXXXXXXXXXXXXXXXXXXXX  # From Google Cloud Console
```

**Run development server:**

```bash
npm run dev
# → http://localhost:5173
```

**Type-check:**

```bash
npm run typecheck
```

**Build for production:**

```bash
npm run build
# Output in frontend/dist/
```

**Deploy frontend to CloudFront:**

```bash
aws s3 sync dist/ s3://<site-bucket-name>/
aws cloudfront create-invalidation \
  --distribution-id <dist-id> \
  --paths "/*"
```

---

## 🧪 Testing

### Unit Tests (Backend)
```bash
cd backend
npm test                      # Run all unit tests
npm test -- --coverage        # With coverage report
```

**Coverage**: `visibility.ts` (the core authorization + proximity predicate) is tested at **100% statements/branches/functions/lines** across a full **18-case visibility matrix** (3 post visibilities × 3 viewer scopes) plus radius edge cases, pagination, and SQL injection prevention.

### CI Pipeline

On every pull request and push to `main`, GitHub Actions runs:
- ✅ Backend: typecheck + Jest unit tests
- ✅ Infra: CDK typecheck (`tsc --noEmit`)
- ✅ Frontend: typecheck + Vite build
- ✅ `npm audit` on both backend and frontend

---

## 🔐 Security

- **Zero hardcoded credentials** — all secrets from environment variables or AWS Secrets Manager
- **Parameterized SQL only** — `db.ts` never accepts string-interpolated queries
- **JWT sub extraction** — `getUserId()` reads from API Gateway authorizer context, never request body
- **PII redaction** — Pino logger redacts `email`, `password`, `token`, `lat`, `lng` on every log line
- **Network isolation** — RDS in private-isolated subnets; Lambda connects only on port 3306
- **CSP + HSTS** — CloudFront response headers policy locks down content sources and enforces HTTPS
- **Least-privilege IAM** — Each Lambda has its own role with only the permissions it needs

---

## 📄 License

MIT — see [LICENSE](LICENSE) for details.

---

<div align="center">
Built with ❤️ using React, AWS CDK, and Google Maps
</div>
