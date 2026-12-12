# Guía de desarrollo

## Requisitos

- **Node.js 22** (ver `.nvmrc`)
- **pnpm 10**: `corepack enable`
- **Docker** para PostgreSQL en local

## Puesta en marcha

```bash
corepack enable
pnpm install
cp .env.example .env        # y completa los valores
docker compose up -d        # PostgreSQL (gotrack y gotrack_test)
pnpm build
pnpm db:migrate             # usa DATABASE_URL del .env
pnpm --filter @go-track/api dev          # API
pnpm --filter @go-track/api dev:worker   # worker: notificaciones y SLA (otra terminal)
pnpm --filter @go-track/web dev          # app web en http://localhost:3001 (otra terminal)
```

La API queda en `http://localhost:3000/api/v1`. Prueba rápida:

```bash
curl http://localhost:3000/api/v1/health
```

### Probar sin Microsoft Entra ID (modo desarrollo)

Para trabajar en local sin registrar las apps en Entra, hay un "Entra local" que firma tokens que
la API acepta igual que los reales, y un script que carga datos de demostración usando solo la API:

1. En `.env` agrega `ENTRA_JWKS_URI=http://localhost:3999/jwks.json` y
   `BOOTSTRAP_SUPER_ADMIN_EMAILS=admin@go-scm.com` (deja `ENTRA_TENANT_ID` y `ENTRA_API_AUDIENCE`
   como en `.env.example`).
2. En otra terminal: `node --env-file=.env apps/api/scripts/dev-auth.mjs` (escucha solo en
   `127.0.0.1:3999`).
3. Con la API corriendo sobre una base vacía: `node apps/api/scripts/seed-demo.mjs`. Crea dos
   clientes, dos proyectos, un equipo con todos los roles, tickets, horas, hitos y facturas.
4. Arranca la web en modo desarrollo:
   `NEXT_PUBLIC_AUTH_MODE=dev pnpm --filter @go-track/web dev`. La pantalla de inicio pide un token:
   pégale el de `curl "http://localhost:3999/token?email=ana.perez@go-scm.com"` (o el de cualquier
   persona de la demo: `admin`, `rodrigo.diaz`, `carla.rojas`, `luis.soto`, `marta.vega`,
   `jorge.mella`, todos `@go-scm.com`) para ver la app con los permisos de ese rol.

El modo desarrollo nunca se activa en una compilación de producción, y la API de producción no
tiene `ENTRA_JWKS_URI`: solo confía en las llaves de Microsoft.

## Comandos

| Comando                  | Qué hace                                                              |
| ------------------------ | --------------------------------------------------------------------- |
| `pnpm build`             | Compila todos los paquetes en orden                                   |
| `pnpm test`              | Ejecuta todas las pruebas (necesita PostgreSQL)                       |
| `pnpm e2e`               | Pruebas de punta a punta de la web (ver «Pruebas de la web»)          |
| `pnpm typecheck`         | Verifica tipos                                                        |
| `pnpm contract:lint`     | Valida el contrato OpenAPI                                            |
| `pnpm contract:generate` | Regenera los tipos TypeScript desde el contrato                       |
| `pnpm db:generate`       | Crea una migración a partir de cambios en `packages/db/src/schema.ts` |
| `pnpm db:migrate`        | Aplica las migraciones pendientes                                     |
| `pnpm format`            | Da formato al código                                                  |

## Pruebas de la web

Las pruebas de punta a punta (`apps/web/e2e`, Playwright) recorren la app como lo haría una
persona: el cliente abre un ticket, soporte lo toma, carga horas y lo resuelve, el cliente lo
cierra; una consultora envía su semana y la jefa de proyecto la aprueba; administración crea
cliente, contrato, SLA, proyecto, equipo y plan; y cada rol ve solo su parte del menú.

```bash
createdb gotrack_e2e   # una sola vez
pnpm turbo run build --filter=@go-track/api --filter=@go-track/sdk
pnpm e2e
```

Playwright levanta lo que no esté corriendo: el «Entra local» (`dev-auth.mjs`), la API compilada
contra `gotrack_e2e` (o `E2E_DATABASE_URL`) y la web en modo desarrollo. Si la base está vacía,
carga los datos de demostración. Los datos que crean las pruebas llevan un sufijo único, así que
se pueden repetir sin limpiar la base. Si fallan, las capturas quedan en `apps/web/test-results`.

## Docker Compose (sistema completo)

Para levantar todo sin instalar Node, por ejemplo en un servidor de pruebas:

```bash
cp .env.example .env    # completa Entra ID, VAPID, Graph, WhatsApp…
docker compose --profile app up -d --build
```

| Servicio   | Puerto | Qué es                                                        |
| ---------- | ------ | ------------------------------------------------------------- |
| `postgres` | 5432   | Base de datos (`POSTGRES_PORT` cambia el puerto en el equipo) |
| `api`      | 3000   | API; aplica las migraciones al partir                         |
| `worker`   | —      | Notificaciones y SLA (misma imagen que la API)                |
| `web`      | 3001   | App web; llega a la API por la red interna (`/api/v1`)        |
| `mcp`      | 3002   | Servidor MCP                                                  |

- `DATABASE_URL` y las URL internas las fija `docker-compose.yml`; el resto sale de `.env`.
- Las variables `NEXT_PUBLIC_*` quedan dentro de la imagen web: si cambian, ejecuta
  `docker compose --profile app build web`.
- `docker compose up -d` sin `--profile app` levanta solo PostgreSQL y Redis, para desarrollar.
- La web de producción no tiene el modo desarrollo: el login es siempre con Microsoft.

## Estructura

```
apps/api              API REST (NestJS + Fastify) y worker
apps/web              App web instalable (Next.js, PWA)
apps/mcp              Servidor MCP para Claude y otros agentes
packages/sdk          Cliente TypeScript tipado de la API
packages/contracts    openapi.yaml: el contrato de la API y sus tipos generados
packages/auth         Permisos, roles y reglas de acceso
packages/db           Esquema, migraciones y conexión a PostgreSQL
docs/                 Arquitectura y guías
```

## Flujo API First

1. Cambia `packages/contracts/openapi.yaml`.
2. `pnpm contract:lint` y `pnpm build` (regenera los tipos).
3. Implementa el endpoint en `apps/api` y vincúlalo con `@Operation('operationId')`.
   La API valida cada solicitud contra el contrato automáticamente.
4. En las pruebas, usa `h.expectContract('operationId', respuesta)` para comprobar que la
   respuesta cumple el contrato.
5. La prueba `contract.test.ts` falla si una operación del contrato no está implementada o no
   exige autenticación cuando debería.

En cada pull request, la integración continua rechaza cambios incompatibles en el contrato
(eliminar campos, cambiar tipos, etc.).

## Permisos en un endpoint nuevo

```ts
@Get()
@Operation('listTickets')
@RequirePermission('tickets:read')   // ¿algún rol del usuario concede el permiso?
list(@CurrentUser() user: Principal) {
  // El alcance (own / project / client / global) se aplica en el servicio,
  // filtrando la consulta con scopeFor() e isInScope() de @go-track/auth.
}
```

Todo endpoint exige autenticación salvo los marcados con `@Public()`.

## Registrar la app en Microsoft Entra ID

Lo hace un administrador de Microsoft 365 de Go, una sola vez por entorno.

### 1. API

1. Entra a **portal.azure.com → Microsoft Entra ID → App registrations → New registration**.
2. Nombre: `go-track API`. Tipo de cuenta: **Accounts in this organizational directory only
   (single tenant)**. Sin redirect URI.
3. En **Expose an API**:
   - Define el **Application ID URI**, por ejemplo `api://go-track`.
   - Agrega el scope `access_as_user` ("Acceder a go-track como el usuario").
4. En **Manifest**, asegúrate de que `"requestedAccessTokenVersion": 2` (tokens v2.0).
5. Anota:
   - **Directory (tenant) ID** → `ENTRA_TENANT_ID`
   - **Application ID URI** y **Application (client) ID** → `ENTRA_API_AUDIENCE`
     (puedes poner ambos separados por coma)

### 2. Web

1. Nueva app registration: `go-track Web`, single tenant.
2. Plataforma **Single-page application** con redirect URI `http://localhost:3001/auth/callback`
   (y la URL de producción cuando exista).
3. En **API permissions**, agrega `go-track API → access_as_user` y concede el consentimiento
   del administrador.
4. Copia el **Application (client) ID** y el **Directory (tenant) ID** en
   `NEXT_PUBLIC_ENTRA_CLIENT_ID` y `NEXT_PUBLIC_ENTRA_TENANT_ID` (en `.env` para desarrollo, o como
   `--build-arg` al construir la imagen: Next.js los fija al compilar).

### 3. Primer acceso

En `BOOTSTRAP_SUPER_ADMIN_EMAILS` pon el correo de quien será el primer Super Admin. En su primer
inicio de sesión queda como Super Admin y desde ahí invita al resto. Después puedes dejar la
variable vacía.

### Opcional: restringir desde Microsoft

En **Enterprise applications → go-track Web → Properties**, activa **Assignment required** y asigna
solo a los grupos que pueden usar go-track. Así Microsoft ni siquiera entrega el token a quien no
esté asignado: es una tercera capa además del dominio y de la habilitación en go-track.

## App web (PWA)

`apps/web` es una app Next.js que solo habla con la API (`/api/v1`, mismo origen). No tiene lógica
de permisos propia: muestra u oculta botones según `GET /me/permissions`, pero quien decide es la
API.

- **Instalable:** en Android/Chrome/Edge aparece "Instalar app"; en iPhone, **Compartir → Agregar a
  inicio**. El ícono está en `apps/web/public/icons/` (SVG fuente; los PNG se regeneran con
  `pnpm --filter @go-track/web icons`). Están hechos con el logo oficial de Go-SCM
  (`public/brand/goscm.svg` y su variante para fondo oscuro `goscm-dark.svg`).
- **Push:** el service worker (`public/sw.js`) muestra las notificaciones y abre el enlace al
  tocarlas. Cada persona lo activa en **Mi perfil → Notificaciones push**. En iPhone solo funciona
  con la app instalada (iOS 16.4 o superior).
- **Sin conexión:** si no hay red, se muestra `offline.html`; los datos de la API nunca quedan en
  caché.
- **Producción:** `apps/web/Dockerfile` genera una imagen standalone. `API_URL` indica dónde está
  la API para reenviar `/api/v1`; también se puede enrutar `/api/v1` directo a la API desde el
  balanceador.

## Notificaciones

El **worker** (`apps/api/src/worker.ts`) procesa el outbox cada 2 segundos, envía por los canales
externos con reintentos y revisa los SLA cada minuto. Usa la misma imagen que la API con otro
comando (`node dist/worker.js`). Se pueden correr varias réplicas.

Cada canal se activa solo cuando tiene configuración; sin ella, la notificación queda en la app.

### Push en el teléfono (Web Push)

```bash
npx web-push generate-vapid-keys
```

Copia las llaves a `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY`. La llave pública la entrega la API
en `GET /me/push-subscriptions` para que la app suscriba el navegador. Las llaves no se cambian
después: si cambian, todos los dispositivos deben suscribirse de nuevo.

### Correo y Teams (Microsoft Graph)

1. Nueva app registration: `go-track Notificaciones`, single tenant.
2. **Certificates & secrets → New client secret** → `GRAPH_CLIENT_SECRET`; el client id →
   `GRAPH_CLIENT_ID`.
3. **API permissions → Microsoft Graph → Application permissions**:
   - `Mail.Send` para el correo.
   - `TeamsActivity.Send` para los avisos de Teams.
   - Concede el consentimiento del administrador.
4. Crea un buzón compartido, por ejemplo `go-track@go-scm.com` → `MAIL_SENDER`. Para que la app
   solo pueda enviar desde ese buzón, limita `Mail.Send` con una
   [Application Access Policy](https://learn.microsoft.com/graph/auth-limit-mailbox-access) de
   Exchange Online.
5. **Teams:** los avisos llegan al feed de actividad y requieren publicar la app de go-track en
   el catálogo de Teams de Go e instalarla para los usuarios (por política de configuración de
   apps). Luego `TEAMS_NOTIFICATIONS=true`.

### WhatsApp

1. En [Meta for Developers](https://developers.facebook.com) crea una app de tipo **Business** y
   agrega el producto **WhatsApp**. Asocia el número de WhatsApp Business de Go.
2. Crea un **usuario del sistema** con un token permanente con permiso
   `whatsapp_business_messaging` → `WHATSAPP_TOKEN`. El **Phone number ID** →
   `WHATSAPP_PHONE_NUMBER_ID`, y el número visible → `WHATSAPP_DISPLAY_NUMBER`.
3. Crea la plantilla `go_track_aviso` (categoría _Utility_, español) con dos variables en el
   cuerpo, por ejemplo: `{{1}}` en una línea y `{{2}}` en la siguiente. Espera la aprobación.
4. En **WhatsApp → Configuration → Webhook**:
   - URL: `https://<dominio>/api/v1/whatsapp/webhook`
   - Verify token: el valor que pongas en `WHATSAPP_VERIFY_TOKEN`
   - Suscríbete al campo `messages`.
5. **App settings → Basic → App secret** → `WHATSAPP_APP_SECRET` (valida la firma de cada mensaje).

**Vincular un número:** en la app, Perfil → WhatsApp genera un código de un solo uso; la persona lo
envía desde su WhatsApp al número de Go (`vincular CODIGO`). Así se comprueba que el número es
suyo. Cada número opera con los permisos de su cuenta, y desvincularlo corta el acceso al instante.

**Comandos:** `ayuda`, `mis tickets`, `ver GT-1042`, `tomar GT-1042`, `comentar GT-1042 texto`,
`resolver GT-1042 texto` y `cargar 2h GT-1042 descripción` (también `30m` o `1,5h`).

## Servidor MCP

`apps/mcp` permite que Claude y otros agentes trabajen con go-track. No toca la base de datos:
llama a la API con el token de la persona, así que ve y hace exactamente lo mismo que ella.

```bash
pnpm --filter @go-track/mcp dev     # http://localhost:3002/mcp
```

Variables: `API_URL`, `MCP_PUBLIC_URL`, `APP_URL`, `ENTRA_TENANT_ID` y `ENTRA_API_SCOPE`
(por defecto `api://go-track/access_as_user`).

Herramientas: `search_tickets`, `get_ticket`, `create_ticket`, `update_ticket`, `add_comment`,
`log_time`, `my_work`, `list_projects`, `project_status`, `sla_at_risk` y `hours_report`.

### Conectar Claude

El servidor publica sus metadatos OAuth en `/.well-known/oauth-protected-resource/mcp`, apuntando
al Entra ID de Go. Entra ID no admite registro dinámico de clientes, así que se registra uno:

1. Nueva app registration: `go-track MCP`, single tenant.
2. **Authentication → Add a platform → Web**, con la redirect URI que indique el cliente. Para
   Claude: `https://claude.ai/api/mcp/auth_callback`.
3. Crea un client secret y, en **API permissions**, agrega `go-track API → access_as_user` con
   consentimiento del administrador.
4. En Claude: **Configuración → Conectores → Agregar conector personalizado**, con la URL
   `https://<dominio>/mcp` y, en opciones avanzadas, el client id y el secret del paso anterior.

**Claude Code** (prueba rápida con un token de la CLI de Azure):

```bash
claude mcp add --transport http go-track https://<dominio>/mcp --header "Authorization: Bearer $(az account get-access-token --resource api://go-track --query accessToken -o tsv)"
```
