# Houssem Portfolio

Monorepo for the Payload CMS, Astro website, and Python AI content service.

## Project layout

- `src/` — Payload CMS and admin app (Next.js)
- `astro-frontend/` — Public Astro website, rendered by its Node server
- `ai-engine/` — FastAPI/LangGraph content-generation service
- `.upsun/config.yaml` — Upsun application, service, and route definitions

## Local development

Use the Node versions allowed by the root and Astro `package.json` files.

1. Start MongoDB:

   ```sh
   docker compose up -d mongo
   ```

2. Configure and run Payload:

   ```sh
   cp .env.example .env
   npm ci
   npm run dev
   ```

   Set `DATABASE_URL` to your local MongoDB URL and replace the example secrets
   before using this app outside local development.

3. Configure and run Astro in another terminal:

   ```sh
   cp astro-frontend/.env.example astro-frontend/.env
   npm --prefix astro-frontend ci
   npm --prefix astro-frontend run dev
   ```

   `PAYLOAD_URL` should point to the running Payload app (by default,
   `http://localhost:3000`).

4. To run the AI service locally, install `ai-engine/requirements.txt`, set
   `ANTHROPIC_API_KEY` in your environment, then run:

   ```sh
   cd ai-engine
   uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
   ```

## Production builds

```sh
npm run build
npm --prefix astro-frontend run build
npm --prefix astro-frontend run start
```

Astro renders pages at request time and reads published content from Payload
using `PAYLOAD_URL`, so the frontend does not need Payload data during its build.

## Editing hero backgrounds

In Payload Admin, open a page and choose an image in the **Hero → Background
Image** field. If it is left empty, the website uses a locally selected image
based on the page purpose. Insight heroes use the post's **Hero Image**, and
project heroes use the project's **Cover Image**.

## Upsun deployment

The `.upsun/config.yaml` file defines Payload, Astro, a MongoDB service, and the
Python AI service. The default route serves Astro; `cms.{default}` serves
Payload. The AI service has no public route and is not yet called by either web
app.

After connecting this repository to an Upsun project, set environment variables
in the Upsun dashboard rather than committing secrets:

- **Payload app:** `DATABASE_URL` (for the Upsun MongoDB service),
  `PAYLOAD_SECRET`, `CRON_SECRET`, `PREVIEW_SECRET`,
  `NEXT_PUBLIC_SERVER_URL` (the CMS URL), and `ASTRO_ORIGIN` (the website URL).
- **Astro app:** `PAYLOAD_URL` (the CMS URL).
- **AI app:** `ANTHROPIC_API_KEY` and, optionally, `ANTHROPIC_MODEL`.

The repository configuration prepares the apps and routes; it does not connect
the GitHub repository to Upsun or create an Upsun project. Configure the
connection and runtime secrets in Upsun before deploying.

## Public repository and secrets

Environment files are ignored by Git. Commit only the `.env.example` templates;
never commit real API keys, database URLs, or application secrets.
