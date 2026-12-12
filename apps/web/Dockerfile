# Imagen de producción de la app web (PWA). Construir desde la raíz del repositorio:
#   docker build -f apps/web/Dockerfile \
#     --build-arg NEXT_PUBLIC_ENTRA_CLIENT_ID=... --build-arg NEXT_PUBLIC_ENTRA_TENANT_ID=... \
#     --build-arg API_URL=http://api:3000 -t go-track-web .
FROM node:22-slim AS build
WORKDIR /repo
RUN corepack enable
ENV TURBO_TELEMETRY_DISABLED=1
ARG NEXT_PUBLIC_ENTRA_CLIENT_ID
ARG NEXT_PUBLIC_ENTRA_TENANT_ID
ARG NEXT_PUBLIC_API_SCOPE=api://go-track/access_as_user
ARG API_URL=http://api:3000
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@go-track/web

FROM node:22-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3001 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3001
CMD ["node", "apps/web/server.js"]
