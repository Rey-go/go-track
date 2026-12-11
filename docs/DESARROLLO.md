# Guía de desarrollo

## Requisitos

- **Node.js 22** (ver `.nvmrc`)
- **pnpm 10**: `corepack enable`
- **Docker** para PostgreSQL y Redis en local

## Puesta en marcha

```bash
corepack enable
pnpm install
cp .env.example .env        # y completa los valores
docker compose up -d        # PostgreSQL (gotrack y gotrack_test) y Redis
pnpm build
pnpm db:migrate             # usa DATABASE_URL del .env
pnpm --filter @go-track/api dev
```

La API queda en `http://localhost:3000/api/v1`. Prueba rápida:

```bash
curl http://localhost:3000/api/v1/health
```

## Comandos

| Comando                  | Qué hace                                                              |
| ------------------------ | --------------------------------------------------------------------- |
| `pnpm build`             | Compila todos los paquetes en orden                                   |
| `pnpm test`              | Ejecuta todas las pruebas (necesita PostgreSQL)                       |
| `pnpm typecheck`         | Verifica tipos                                                        |
| `pnpm contract:lint`     | Valida el contrato OpenAPI                                            |
| `pnpm contract:generate` | Regenera los tipos TypeScript desde el contrato                       |
| `pnpm db:generate`       | Crea una migración a partir de cambios en `packages/db/src/schema.ts` |
| `pnpm db:migrate`        | Aplica las migraciones pendientes                                     |
| `pnpm format`            | Da formato al código                                                  |

## Estructura

```
apps/api              API REST (NestJS + Fastify)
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

### 2. Web (se usará en la etapa de la interfaz)

1. Nueva app registration: `go-track Web`, single tenant.
2. Plataforma **Single-page application** con redirect URI `http://localhost:3001/auth/callback`
   (y la URL de producción cuando exista).
3. En **API permissions**, agrega `go-track API → access_as_user` y concede el consentimiento
   del administrador.

### 3. Primer acceso

En `BOOTSTRAP_SUPER_ADMIN_EMAILS` pon el correo de quien será el primer Super Admin. En su primer
inicio de sesión queda como Super Admin y desde ahí invita al resto. Después puedes dejar la
variable vacía.

### Opcional: restringir desde Microsoft

En **Enterprise applications → go-track Web → Properties**, activa **Assignment required** y asigna
solo a los grupos que pueden usar go-track. Así Microsoft ni siquiera entrega el token a quien no
esté asignado: es una tercera capa además del dominio y de la habilitación en go-track.
