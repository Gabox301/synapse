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
- Contenedor no-root: la imagen corre con el usuario `deno` (uid 1993) y trae
  `HEALTHCHECK` contra `/api/health` (`deno eval`; la base no trae curl/wget).
- Runtime sin devDependencies: el build hace `pnpm install --frozen-lockfile --prod`
  después de bundlear.
- `dompurify` pineado a 3.5.0 por `overrides` en `pnpm-workspace.yaml`
  (transitiva de `monaco-editor`; CVE-2026-144292 HIGH y CVE-2026-140391 MEDIUM).
- Queda abierto (no bloquea publicar, sí antes de usuarios sensibles):
  CSP con nonce, `X-Forwarded-For` solo tras proxy confiable, rate-limit
  de auth, reset de contraseña, restaurar papelera, landing en `/`.

## Escaneo de seguridad (Trivy)

```bash
docker build -t synapse:verify .

# CVEs + secretos + misconfigs de la imagen
MSYS_NO_PATHCONV=1 docker run --rm \
  -v /var/run/docker.sock:/var/run/docker.sock \
  aquasec/trivy image --scanners vuln,secret,misconfig synapse:verify

# misconfigs del Dockerfile (trivy config toma UN target por corrida y no
# escanea docker-compose.yml)
docker run --rm -v "$PWD:/scan:ro" aquasec/trivy config /scan/Dockerfile
```

Baseline al 2026-12-30: 0 secretos, 0 misconfigs de imagen, 0 CRITICAL. La base
`denoland/deno:2.9.10` (debian 13.8) reporta ~230 CVEs de paquetes del sistema
(perl, tar, util-linux...) **sin versión corregida** publicada; son de la imagen
base, no del runtime de la app. `esbuild` 0.27.7 (LOW, dev server en Windows)
entra por `remix` y queda en producción; no aplica en Linux. Deuda de base
asumida (2026-12-30): `alpine` no es viable (musl: el binding nativo de
`oxc-parser` no carga) y `distroless` sí arranca pero exige `--allow-sys`
(42 CVEs de libc/libstdc++/libssl, igual sin fix). Se mantiene
`denoland/deno:2.9.10`.

