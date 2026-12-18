# Astro frontend

Astro website for the Houssem Portfolio monorepo. It renders pages on the Node
server and reads published content from Payload at request time.

## Development

From the monorepo root:

```sh
cp astro-frontend/.env.example astro-frontend/.env
npm --prefix astro-frontend ci
npm --prefix astro-frontend run dev
```

Set `PAYLOAD_URL` to the URL of the running Payload app.

## Production

```sh
npm --prefix astro-frontend run build
npm --prefix astro-frontend run start
```
