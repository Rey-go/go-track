# Imagen de producción del servidor MCP. Construir desde la raíz del repositorio:
#   docker build -f apps/mcp/Dockerfile -t go-track-mcp .
FROM node:22-slim AS build
WORKDIR /repo
RUN corepack enable
ENV TURBO_TELEMETRY_DISABLED=1
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@go-track/mcp
RUN pnpm --filter @go-track/mcp deploy --legacy --prod /out

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out .
USER node
EXPOSE 3002
CMD ["node", "dist/main.js"]
