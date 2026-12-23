# Synapse app — imagen de producción (Deno 2 + bundles precompilados).
# Uso: docker build -t synapse . && docker run -p 44100:44100 --env-file .env synapse
# Compose: docker compose up --build (servicio `app` + `postgres`).
# Migraciones: correr como release step -> `deno task migrate` (o el mismo
# comando dentro de un contenedor efímero con DATABASE_URL apuntando a PG).

# ---------- build: toolchain + deps + bundles ----------
FROM denoland/deno:2.9.10 AS build
ENV DENO_DIR=/deno-dir
RUN apt-get update \
  && apt-get install -y --no-install-recommends nodejs npm \
  && npm install -g pnpm@12.30.1 \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml deno.json deno.lock ./
COPY apps/server/package.json apps/server/package.json
COPY packages/protocol/package.json packages/protocol/package.json
COPY packages/sdk/package.json packages/sdk/package.json
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @synapse/server run build:editor \
  && pnpm --filter @synapse/server run build:code \
  && deno cache apps/server/server.ts

# ---------- runtime: solo lo necesario para servir ----------
FROM denoland/deno:2.9.10
ENV DENO_DIR=/deno-dir
WORKDIR /app
COPY --from=build /app/deno.json /app/deno.lock /app/package.json ./
COPY --from=build /app/apps ./apps
COPY --from=build /app/packages ./packages
COPY --from=build /app/infrastructure ./infrastructure
# node_modules raíz: completa los symlinks de pnpm en apps/packages.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /deno-dir /deno-dir
ENV PORT=44100
EXPOSE 44100
CMD ["deno", "task", "start"]
