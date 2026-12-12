# Imagen de producción de la API y del worker (mismo código, otro comando:
#   node dist/worker.js). Construir desde la raíz del repositorio:
#   docker build -f apps/api/Dockerfile -t go-track-api .
FROM node:22-slim AS build
WORKDIR /repo
RUN corepack enable
ENV TURBO_TELEMETRY_DISABLED=1
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@go-track/api
RUN pnpm --filter @go-track/api deploy --legacy --prod /out

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out .
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
