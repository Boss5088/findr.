# findr.

**Lost something? Let findr find it.**

findr. is an AI-powered Lost & Found platform built for college campuses and scalable to offices, airports, and public spaces. It combines Firebase Authentication and Cloud Firestore with five server-side Gemini agents to analyse item photos, compute explainable match scores, verify ownership without leaking private details, route notifications, and coordinate safe handovers.

## Architecture

- **Frontend:** React 19, Vite, Tailwind CSS v4, TypeScript (light-theme consumer interface).
- **Backend:** Express server (`server.ts`, Node 22 native TypeScript support) hosting authenticated `/api/*` endpoints, security headers, sliding-window rate limiting, and magic-byte-validated fallback image uploads.
- **Database & Auth:** Firebase Authentication (Google + Email/Password) and Cloud Firestore with strict role-based security rules (`firestore.rules`).
- **Five Server-Side Gemini Agents (`server/agents/`):**
  1. **Image Intelligence Agent** — Extracts item type, brand, colours, material, shape, and tags from uploaded photos and draft notes for user review.
  2. **Matching Agent** — Compares candidate lost/found pairs with configurable, explainable weighted scoring (default: 35% visual, 25% description, 15% location, 10% time, 15% category/attributes).
  3. **Verification Agent** — Generates neutral ownership questions from isolated private distinguishing features, seals expected rubrics with AES-256-GCM bound to the session ID, and evaluates claimant answers (max 3 attempts) without exposing secret details.
  4. **Notification Agent** — Produces concise, recipient-scoped notifications across match, claim, verification, handover, and recovery events.
  5. **Recovery Coordinator Agent** — Generates practical next-step recommendations and safety checklists across the 7-step handover workflow.

## Security & Privacy Highlights

- All Gemini API calls run exclusively on the server using `GEMINI_API_KEY`.
- Protected `/api/*` routes verify Firebase RS256 ID tokens against Google's public X.509 certificates and enforce verified email status.
- Finder distinguishing features are stored in `reports/{id}/private/details` (owner/admin only) and never exposed on public Explore pages.
- Expected verification answers are encrypted server-side with AES-256-GCM (`VERIFICATION_SECRET`) using the session ID as associated authenticated data.
- Clearly labelled Demo Sample records are strictly separated from live Firestore reports.

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and configure variables:
   - `GEMINI_API_KEY` — Gemini API key (required for AI agents).
   - `VERIFICATION_SECRET` — Strong random string used to derive the AES-256-GCM sealing key for verification rubrics (recommended in production so sealed sessions survive restarts).
   - `APP_URL` — Public origin URL for CORS alignment.
3. Start the full-stack dev server on port 3000:
   ```bash
   npm run dev
   ```

## Firebase Configuration

- **Google Sign-In** is enabled automatically when Firebase is provisioned.
- **Email/Password Sign-In:** Enable under **Firebase Console → Authentication → Sign-in method → Email/Password** so users can register and sign in with email.
- **Rules:** Review and deploy `firestore.rules` and `storage.rules` before opening the app to a wider community:
  ```bash
  npm run lint:rules
  ```

## Scripts

- `npm run dev` — Start Express + Vite middleware dev server (`tsx server.ts`).
- `npm run build` — Build frontend bundle into `dist/`.
- `npm start` — Run production server (`node server.ts`).
- `npm run lint` — TypeScript type check (`tsc --noEmit`).
- `npm run lint:rules` — Lint Firestore security rules with `@firebase/eslint-plugin-security-rules`.
- `npm test` — Run unit and security rule test suites with Vitest.

## Deploying to Google Cloud Run

```bash
gcloud run deploy findr \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,APP_URL=https://YOUR-SERVICE-URL" \
  --set-secrets "GEMINI_API_KEY=GEMINI_API_KEY:latest,VERIFICATION_SECRET=VERIFICATION_SECRET:latest"
```
