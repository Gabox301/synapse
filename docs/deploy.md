# Deploy de Synapse

App full-stack (Deno 2 + Remix v3 + WS propio) + Postgres (+ Redis opcional).
La imagen se buildea con `Dockerfile` (bundles precompilados adentro).

## Puesta en marcha

```bash
# 1. Build + levantar todo (app + postgres)
docker compose up --build

# 2. Migraciones (release step, con la DB ya arriba)
docker compose run --rm app deno task migrate
```

Local sin Docker: `deno task dev` (buildea bundles y sirve en `:44100`),
con Postgres corriendo y `DATABASE_URL` apuntando ahí.

## Variables de entorno

| Var | Default | Qué hace |
| --- | ------- | -------- |
| `PORT` | `44100` | Puerto HTTP + WS (`/ws/*`). |
| `DATABASE_URL` | `postgresql://synapse:synapse@localhost:5432/synapse` | Postgres (Etapa 3: docs, miembros, links). En compose se pisa con `@postgres`. |
| `ALLOWED_ORIGINS` | `http://localhost:44100` | Orígenes browser aceptados en el handshake WS (lista separada por comas). **En prod hay que setear el dominio real**: sin el env, todo handshake de browser se rechaza. `curl` (sin `Origin`) no se filtra. |
| `REDIS_URL` | (vacío = off) | Bus pub/sub + presencia entre instancias (Etapa 6). Sin esto todo sigue local. Nunca commitear ni loguear su valor. |
| `METRICS_TOKEN` | (vacío = abierto) | Si está seteado, `GET /api/metrics` exige `Authorization: Bearer <token>`. Sin el env el endpoint queda público y el boot avisa: solo dev/local. |

## Seguridad incluida

- Headers en toda respuesta HTTP (no WS): `nosniff`, `Referrer-Policy:
  no-referrer` (el token de invite viaja en la URL y así no fuga por
  `Referer`), `frame-ancestors 'self'` + `X-Frame-Options: DENY`,
  `object-src 'none'`, `base-uri 'self'`, HSTS solo en https.
- CSP **sin** `script-src` a propósito: la página trae un inline script
  (confirm de borrado) que `script-src 'self'` rompería. Endurecerlo pide
  nonce por request (backlog).
- Tickets WS de un solo uso con TTL 60s; roles revalidados por mensaje.
- Queda abierto (no bloquea publicar, sí antes de usuarios sensibles):
  CSP con nonce, `X-Forwarded-For` solo tras proxy confiable, rate-limit
  de auth, reset de contraseña, restaurar papelera, landing en `/`.
