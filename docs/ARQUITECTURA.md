# go-track — Arquitectura

> Documento vivo. Define cómo se construye go-track: la plataforma de Go para tickets, proyectos, horas, SLA y pagos, con notificaciones en todos los canales.

---

## 1. Visión

go-track es el **"super track" de Go**: un solo lugar para atender tickets, gestionar proyectos y llevar todo lo que ocurre en un proyecto. Busca ser lo opuesto a ALM: rápido, claro y agradable de usar.

**Lo que tiene que lograr:**

| #   | Capacidad       | Resultado esperado                                                       |
| --- | --------------- | ------------------------------------------------------------------------ |
| 1   | Tickets con SLA | Nadie pierde un ticket; el sistema avisa antes de que venza el SLA       |
| 2   | Proyectos       | Fases, tareas, entregables, responsables y avance en una vista           |
| 3   | Carga de horas  | Horas por ticket y por tarea, con aprobación y valorización              |
| 4   | Pagos           | Hitos de facturación y estado de pago por proyecto y por track           |
| 5   | Notificaciones  | Web, push en el teléfono, WhatsApp, Teams y correo                       |
| 6   | App instalable  | PWA con icono de Go-SCM, instalable en teléfono y escritorio             |
| 7   | MCP             | Claude y otros agentes pueden consultar y operar go-track                |
| 8   | Seguridad       | Login con Microsoft (dominio de Go) y roles estrictos: no todos ven todo |

---

## 2. Principios

1. **API First.** El contrato OpenAPI se escribe **antes** que el código. La web, la PWA, el MCP, WhatsApp e integraciones futuras consumen **la misma API**. No hay lógica de negocio en el frontend ni accesos "por atrás" a la base de datos.
2. **Seguro por defecto.** Todo está denegado hasta que un rol o una asignación lo permita. El control se aplica en la API y se refuerza en la base de datos.
3. **Orientado a eventos.** Cada cambio relevante (ticket creado, SLA en riesgo, hora aprobada, pago recibido) emite un evento. Las notificaciones, la auditoría y los webhooks reaccionan a esos eventos sin acoplarse al módulo que los generó.
4. **Monolito modular primero.** Un backend con módulos bien separados es más rápido de construir y operar que microservicios. Los límites entre módulos permiten separarlos después si hace falta.
5. **Móvil primero.** La experiencia se diseña para el teléfono y escala a escritorio.
6. **Auditable.** Toda acción sobre datos sensibles (horas, pagos, permisos, SLA) queda registrada: quién, qué, cuándo y desde dónde.

---

## 3. Arquitectura general

```mermaid
flowchart LR
    subgraph Clientes
        WEB[Web / PWA<br/>Next.js]
        MOB[Teléfono<br/>PWA instalada]
        CLAUDE[Claude / agentes<br/>vía MCP]
        WA_USER[Usuario en WhatsApp]
    end

    subgraph go-track
        MCP[Servidor MCP]
        API[API REST v1<br/>OpenAPI 3.1]
        WORKER[Worker<br/>colas y tareas programadas]
        NOTIF[Motor de notificaciones]
    end

    subgraph Datos
        PG[(PostgreSQL)]
        REDIS[(Redis<br/>colas y caché)]
        BLOB[(Blob Storage<br/>adjuntos)]
    end

    subgraph Externos
        ENTRA[Microsoft Entra ID<br/>dominio Go]
        GRAPH[Microsoft Graph<br/>correo y Teams]
        META[WhatsApp Business<br/>Cloud API]
        PUSH[Web Push<br/>APNs / FCM]
    end

    WEB --> API
    MOB --> API
    CLAUDE --> MCP --> API
    WA_USER <--> META <--> API
    API --> PG
    API --> REDIS
    API --> BLOB
    API --> ENTRA
    REDIS --> WORKER
    WORKER --> NOTIF
    NOTIF --> GRAPH
    NOTIF --> META
    NOTIF --> PUSH
    WORKER --> PG
```

### Componentes

| Componente                  | Responsabilidad                                                                                                       |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **API**                     | Única puerta de entrada a los datos. Autenticación, autorización, reglas de negocio, validación y emisión de eventos. |
| **Web / PWA**               | Interfaz de usuario. Instalable, con push y uso básico sin conexión. Solo habla con la API.                           |
| **Worker**                  | Procesa colas: notificaciones, cálculo y vigilancia de SLA, recordatorios de horas, webhooks e informes.              |
| **Motor de notificaciones** | Decide a quién, por qué canal y con qué plantilla avisar, según eventos y preferencias del usuario.                   |
| **Servidor MCP**            | Expone herramientas de go-track a Claude y otros agentes, usando la API con los permisos del usuario.                 |
| **Webhook de WhatsApp**     | Recibe mensajes y respuestas de WhatsApp y los convierte en llamadas a la API.                                        |

---

## 4. Stack tecnológico

| Capa            | Tecnología                                                                                       | Por qué                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Lenguaje        | **TypeScript** en todo el proyecto                                                               | Un solo lenguaje y tipos compartidos entre API, web, MCP y SDK                        |
| Contrato        | **OpenAPI 3.1**                                                                                  | Fuente de verdad de la API; de él se generan el SDK, la documentación y la validación |
| API             | **NestJS** sobre Fastify                                                                         | Módulos, inyección de dependencias, guards para permisos y buen rendimiento           |
| Base de datos   | **PostgreSQL 16**                                                                                | Relacional, robusta, con Row Level Security como segunda capa de seguridad            |
| ORM             | **Drizzle**                                                                                      | Migraciones versionadas y consultas tipadas                                           |
| Colas           | **PostgreSQL** (outbox con `SKIP LOCKED`); Redis + BullMQ solo si el volumen lo exige            | Trabajos en segundo plano y reintentos sin otra pieza que operar                      |
| Frontend        | **Next.js** (App Router) + **Tailwind** + **TanStack Query**, componentes propios                | UI moderna, rápida y accesible; el cliente de la API es el SDK generado del contrato  |
| PWA             | Web App Manifest + Service Worker propio (`public/sw.js`)                                        | Instalable, push y página sin conexión, sin dependencias extra                        |
| Autenticación   | **Microsoft Entra ID** (OIDC + PKCE) con **MSAL**                                                | Login con la cuenta de Go                                                             |
| MCP             | **@modelcontextprotocol/sdk**                                                                    | SDK oficial de MCP                                                                    |
| WhatsApp        | **WhatsApp Business Cloud API** (Meta, oficial)                                                  | Canal oficial y estable, con plantillas aprobadas                                     |
| Correo y Teams  | **Microsoft Graph**                                                                              | Ya está en el ecosistema de Go                                                        |
| Observabilidad  | **OpenTelemetry** + Azure Application Insights                                                   | Trazas, métricas y logs de punta a punta                                              |
| Infraestructura | **Azure**: Container Apps, PostgreSQL Flexible Server, Cache for Redis, Blob Storage y Key Vault | Encaja con Entra ID y Microsoft 365                                                   |
| CI/CD           | **GitHub Actions**                                                                               | Pruebas, lint del contrato, build y despliegue                                        |

---

## 5. API First

### Flujo de trabajo

```mermaid
flowchart LR
    A[Diseñar o cambiar<br/>openapi.yaml] --> B[Revisión del contrato<br/>en el PR]
    B --> C[Generar SDK<br/>y tipos]
    C --> D[Implementar API]
    C --> E[Implementar web,<br/>MCP y WhatsApp]
    D --> F[Pruebas de contrato]
    E --> F
```

1. Todo cambio de API empieza en `packages/contracts/openapi.yaml`.
2. El PR que cambia el contrato pasa por lint (**Spectral**) y detección de cambios incompatibles (**oasdiff**).
3. Del contrato se generan el SDK TypeScript (`packages/sdk`) y la documentación interactiva (Scalar o Redoc en `/docs`).
4. La API valida cada request y response contra el contrato en las pruebas.

### Convenciones

| Tema            | Regla                                                                  |
| --------------- | ---------------------------------------------------------------------- |
| Versión         | Prefijo `/api/v1`. Un cambio incompatible crea `/api/v2`.              |
| Recursos        | Sustantivos en plural y kebab-case: `/projects/{id}/time-entries`      |
| IDs             | UUID v7 (ordenables por fecha)                                         |
| Paginación      | Por cursor: `?limit=50&cursor=...`                                     |
| Filtros y orden | `?status=open&priority=high&sort=-createdAt`                           |
| Errores         | Formato **RFC 9457** (`application/problem+json`)                      |
| Idempotencia    | Header `Idempotency-Key` en los POST de creación y pagos               |
| Concurrencia    | `ETag` / `If-Match` para evitar que dos personas se pisen los cambios  |
| Fechas          | ISO 8601 en UTC. La zona horaria del usuario se aplica en la interfaz. |
| Webhooks        | Eventos firmados con HMAC para integraciones externas                  |

### Recursos principales

| Recurso          | Endpoints (resumen)                                                                                                                                                                    |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sesión           | `GET /me`, `GET /me/permissions`, `PATCH /me/preferences`                                                                                                                              |
| Usuarios         | `GET/POST /users`, `GET/PATCH /users/{id}` (incluye suspender y desactivar)                                                                                                            |
| Roles            | `GET /roles`, `PUT /users/{id}/roles`                                                                                                                                                  |
| Clientes         | `GET/POST /clients`, `GET/PATCH /clients/{id}`                                                                                                                                         |
| Contratos y SLA  | `GET/POST /clients/{id}/contracts`, `GET/POST /sla-policies`                                                                                                                           |
| Proyectos        | `GET/POST /projects`, `GET/PATCH /projects/{id}`, `GET/PUT /projects/{id}/members`                                                                                                     |
| Fases y tareas   | `GET/POST /projects/{id}/phases`, `GET/POST /projects/{id}/tasks`                                                                                                                      |
| Tickets          | `GET/POST /tickets`, `GET/PATCH /tickets/{id}`, `POST /tickets/{id}/assign`, `POST /tickets/{id}/transition`                                                                           |
| Comentarios      | `GET/POST /tickets/{id}/comments`                                                                                                                                                      |
| Adjuntos         | `POST /attachments` (URL firmada), `GET /attachments/{id}`                                                                                                                             |
| Horas            | `GET/POST /time-entries`, `PATCH/DELETE /time-entries/{id}`, `POST /time-entries/submit`, `POST /time-entries/decide`                                                                  |
| Tarifas y costos | `GET/PUT /projects/{id}/rates`, `GET/PUT /users/{id}/costs`                                                                                                                            |
| Pagos            | `GET/POST /projects/{id}/billing-milestones`, `PATCH /billing-milestones/{id}`, `GET/POST /invoices`, `GET /invoices/{id}`, `POST /invoices/{id}/void`, `POST /invoices/{id}/payments` |
| Rentabilidad     | `GET /projects/{id}/financials`                                                                                                                                                        |
| Notificaciones   | `GET /notifications`, `POST /notifications/read`, `PUT /me/notification-settings`                                                                                                      |
| Push             | `POST /me/push-subscriptions`                                                                                                                                                          |
| Informes         | `GET /reports/hours`, `GET /reports/receivables` (cartera); `GET /reports/sla` pendiente                                                                                               |
| Auditoría        | `GET /audit-log`                                                                                                                                                                       |

---

## 6. Identidad y acceso

### 6.1 Login con Microsoft (solo dominio de Go)

```mermaid
sequenceDiagram
    participant U as Usuario
    participant W as Web / PWA
    participant E as Microsoft Entra ID
    participant A as API go-track
    U->>W: Iniciar sesión
    W->>E: Authorization Code + PKCE
    E-->>W: id_token + access_token
    W->>A: Request con Bearer token
    A->>A: Valida firma, emisor, audiencia y tenant (tid)
    A->>A: ¿Usuario habilitado en go-track?
    alt habilitado
        A-->>W: 200 + permisos efectivos
    else no habilitado
        A-->>W: 403 "Solicita acceso a un administrador"
    end
```

- **App registration single-tenant** en el Entra ID de Go: solo cuentas del dominio de Go pueden autenticarse.
- La API valida **firma, `iss`, `aud` y `tid`** (tenant de Go) en cada request.
- **Dos llaves para entrar:**
  1. Tener cuenta en el dominio de Go (lo controla Microsoft).
  2. Estar **habilitado en go-track** (lo controlan los administradores de go-track).
- Un administrador puede **invitar, habilitar, suspender o desactivar** usuarios desde go-track sin tocar Entra ID.
- Opcional: asignar roles automáticamente según **grupos de Entra ID** (por ejemplo, `GO-Track-Finanzas` → rol Finanzas). Un administrador siempre puede ajustar el rol a mano.
- Si una cuenta se desactiva en Microsoft, pierde el acceso a go-track de inmediato.
- **Clientes externos (fase posterior):** como invitados B2B de Entra ID o con Entra External ID, siempre con el rol Cliente y limitados a sus propios proyectos.

### 6.2 Modelo de permisos: RBAC + alcance por proyecto

El acceso depende de **dos cosas a la vez**:

1. **Rol global**: lo que la persona puede hacer en la plataforma.
2. **Membresía en el proyecto**: sobre qué proyectos lo puede hacer.

Un consultor puede tener permiso para registrar horas, pero solo en los proyectos donde está asignado. Un PM gestiona solo sus proyectos.

```
permitido = rol_concede(permiso) AND alcance_cubre(recurso)
```

**Alcances:**

| Alcance   | Significado                                         |
| --------- | --------------------------------------------------- |
| `global`  | Todos los registros de la plataforma                |
| `client`  | Registros de los clientes asignados                 |
| `project` | Registros de los proyectos donde es miembro         |
| `own`     | Solo los registros propios (mis tickets, mis horas) |

### 6.3 Roles

| Rol                            | Para quién                                    | Alcance                                                              |
| ------------------------------ | --------------------------------------------- | -------------------------------------------------------------------- |
| **Super Admin**                | Dueños de la plataforma (2 o 3 personas)      | Global, incluida la seguridad                                        |
| **Administrador**              | Gestión de usuarios, clientes y configuración | Global, sin finanzas salvo que se le conceda                         |
| **Director**                   | Dirección y gerencia                          | Global en lectura; aprueba y ve rentabilidad                         |
| **Finanzas**                   | Facturación y cobranza                        | Global en pagos y horas valorizadas                                  |
| **Delivery Manager**           | Responsable de una cartera de clientes        | Clientes asignados                                                   |
| **Project Manager**            | Lidera proyectos                              | Proyectos donde es PM                                                |
| **Consultor**                  | Ejecuta tareas y atiende tickets              | Proyectos donde es miembro                                           |
| **Agente de soporte**          | Mesa de ayuda / AMS                           | Colas de tickets asignadas                                           |
| **Cliente** _(fase posterior)_ | Usuario del cliente                           | Sus proyectos; solo información marcada como visible para el cliente |

### 6.4 Matriz de permisos

Leyenda: ✅ total · 👁 solo lectura · 🔸 solo en su alcance · ❌ sin acceso

| Permiso                                    | Super Admin | Admin | Director | Finanzas | Delivery Mgr | PM   | Consultor | Soporte | Cliente |
| ------------------------------------------ | ----------- | ----- | -------- | -------- | ------------ | ---- | --------- | ------- | ------- |
| Gestionar usuarios y accesos               | ✅          | ✅    | ❌       | ❌       | ❌           | ❌   | ❌        | ❌      | ❌      |
| Asignar roles                              | ✅          | 🔸¹   | ❌       | ❌       | ❌           | ❌   | ❌        | ❌      | ❌      |
| Gestionar clientes y contratos             | ✅          | ✅    | 👁        | 👁        | 🔸           | 👁🔸  | ❌        | ❌      | ❌      |
| Configurar políticas de SLA                | ✅          | ✅    | 👁        | ❌       | 🔸           | 👁🔸  | ❌        | 👁🔸     | ❌      |
| Crear proyectos                            | ✅          | ✅    | ✅       | ❌       | 🔸           | ❌   | ❌        | ❌      | ❌      |
| Editar proyecto, fases y tareas            | ✅          | ✅    | ✅       | ❌       | 🔸           | 🔸   | 🔸²       | ❌      | ❌      |
| Ver proyectos                              | ✅          | ✅    | ✅       | 👁        | 🔸           | 🔸   | 🔸        | ❌      | 🔸³     |
| Crear tickets                              | ✅          | ✅    | ✅       | ❌       | 🔸           | 🔸   | 🔸        | 🔸      | 🔸      |
| Asignar y priorizar tickets                | ✅          | ✅    | ✅       | ❌       | 🔸           | 🔸   | ❌        | 🔸      | ❌      |
| Atender tickets (comentar, cambiar estado) | ✅          | ✅    | ✅       | ❌       | 🔸           | 🔸   | 🔸        | 🔸      | 🔸³     |
| Ver comentarios internos                   | ✅          | ✅    | ✅       | ❌       | 🔸           | 🔸   | 🔸        | 🔸      | ❌      |
| Registrar horas propias                    | ✅          | ✅    | ✅       | ❌       | ✅           | ✅   | 🔸        | 🔸      | ❌      |
| Ver horas del equipo                       | ✅          | ✅    | ✅       | ✅       | 🔸           | 🔸   | ❌        | ❌      | 👁🔸⁴    |
| Aprobar horas                              | ✅          | ❌    | ✅       | ❌       | 🔸           | 🔸   | ❌        | ❌      | ❌      |
| Ver tarifas y costos                       | ✅          | ❌    | ✅       | ✅       | 🔸           | ❌   | ❌        | ❌      | ❌      |
| Gestionar hitos de pago y facturas         | ✅          | ❌    | 👁        | ✅       | 👁🔸          | 👁🔸⁵ | ❌        | ❌      | ❌      |
| Registrar pagos recibidos                  | ✅          | ❌    | ❌       | ✅       | ❌           | ❌   | ❌        | ❌      | ❌      |
| Ver informes de rentabilidad               | ✅          | ❌    | ✅       | ✅       | 🔸           | ❌   | ❌        | ❌      | ❌      |
| Ver auditoría                              | ✅          | 👁     | 👁        | ❌       | ❌           | ❌   | ❌        | ❌      | ❌      |

1. Un Administrador no puede crear Super Admins ni darse más permisos a sí mismo.
2. Solo las tareas que tiene asignadas.
3. Solo lo marcado como visible para el cliente.
4. Solo el resumen de horas consumidas contra la bolsa contratada, sin detalle por consultor ni tarifas.
5. Ve el estado de los hitos (pendiente, facturado, pagado), no los montos de costo.

### 6.5 Cómo se aplican los permisos

Los permisos se aplican en **tres capas**, para que un error en una no exponga datos:

1. **API (guards de NestJS):** cada endpoint declara el permiso requerido, por ejemplo `@Requires('time-entry:approve')`. Un servicio de políticas resuelve el rol y el alcance.
2. **Consultas filtradas por alcance:** los listados siempre se filtran por lo que el usuario puede ver. Nunca se trae todo para filtrar después.
3. **PostgreSQL Row Level Security:** la base de datos rechaza filas fuera del alcance aunque la consulta tenga un error. Se activa desde la etapa 1, en las tablas con datos por cliente y proyecto.

Además:

- **Campos sensibles** (tarifas, costos, montos) vienen en `null` si el usuario no tiene `rates:read` sobre ese proyecto. La interfaz nunca recibe datos que no puede mostrar.
- `GET /me/permissions` devuelve los permisos efectivos, y la interfaz oculta botones y menús según ellos. Esto es solo comodidad: **la seguridad real está en la API**.
- Los permisos se definen en código como **constantes versionadas** (`ticket:create`, `invoice:write`...) y los roles son conjuntos de permisos. Se pueden crear roles personalizados más adelante sin tocar el código.
- Todo cambio de rol o de acceso queda en la **auditoría**.

---

## 7. Módulos funcionales

### 7.1 Tickets

- **Tipos:** incidente, requerimiento, consulta, cambio (CR) y defecto.
- **Estados:** `Nuevo → Asignado → En progreso → En espera (cliente) → Resuelto → Cerrado`, más `Reabierto`. El flujo es configurable por tipo.
- **Prioridad:** P1 crítica, P2 alta, P3 media, P4 baja. Se calcula a partir de impacto y urgencia, y se puede ajustar.
- **Campos:** cliente, proyecto, módulo (por ejemplo SAP IBP Demand o Supply), responsable, solicitante, observadores, etiquetas y adjuntos.
- **Comentarios** públicos o internos, con menciones `@persona` que notifican.
- **Historial completo** de cambios.
- **Vistas:** lista, kanban por estado, "mis tickets" y "en riesgo de SLA".
- **Creación desde varios canales:** web, PWA, WhatsApp, correo (fase posterior) y MCP.

### 7.2 SLA

- **Políticas de SLA** por cliente o contrato y por prioridad:
  - tiempo de primera respuesta;
  - tiempo de resolución.
- **Calendario laboral** por cliente: horario, zona horaria y feriados.
- **Pausa automática** en estados como "En espera (cliente)".
- **Alertas escalonadas** al 50 %, 75 % y 90 % del tiempo y al vencer. Cada nivel avisa a más personas: responsable → PM → Delivery Manager.
- **Cálculo en el worker:** cada ticket guarda sus vencimientos y una tarea programada detecta los que están por vencer.
- **Indicadores:** cumplimiento de SLA por cliente, proyecto, prioridad y persona.

### 7.3 Proyectos

- Proyecto → **fases** (por ejemplo, las fases de SAP Activate: Prepare, Explore, Realize, Deploy y Run) → **tareas** → **entregables**.
- **Miembros** con su rol en el proyecto y su porcentaje de asignación.
- **Avance** calculado (tareas y entregables completados) y estado (verde, amarillo o rojo) con comentario del PM.
- **Bolsa de horas** contratada contra horas consumidas.
- **RAID** (riesgos, supuestos, issues y dependencias) en una fase posterior.
- Panel del proyecto: avance, tickets abiertos, SLA, horas y pagos, según los permisos de quien mira.

### 7.4 Carga de horas

- Registro de horas **contra un ticket o una tarea**, con descripción, fecha y marca de facturable o no facturable.
- **Hoja de horas semanal** para cargar rápido, y temporizador desde el ticket.
- Flujo: `Borrador → Enviada → Aprobada / Rechazada`. Aprueba el PM o el Delivery Manager del proyecto.
- **Recordatorios automáticos** a quien no cargó sus horas de la semana.
- **Valorización:** las horas se multiplican por la tarifa vigente (por consultor, por rol o por contrato). Solo Finanzas, Director y Delivery Manager ven montos.
- Las horas aprobadas quedan bloqueadas; corregirlas requiere reabrirlas y queda auditado.

### 7.5 Pagos y facturación

- **Hitos de facturación** por proyecto o por track: monto, moneda, fecha esperada y entregable asociado.
- **Modalidades:** precio fijo por hitos, tiempo y materiales (horas aprobadas × tarifa) y bolsa de horas o soporte mensual.
- **Estados:** `Planificado → Listo para facturar → Facturado → Pagado parcial → Pagado`, con alerta de `Vencido`.
- **Pagos recibidos** con fecha, monto y referencia; se admiten pagos parciales.
- **Informes:** facturado contra cobrado, cartera por cliente y rentabilidad por proyecto (ingresos contra costo de horas).
- Integración futura con el sistema contable de Go por API o exportación.

---

## 8. Notificaciones "por todos lados"

### 8.1 Flujo

```mermaid
flowchart LR
    EV[Evento de dominio<br/>ticket.assigned] --> OUT[(Outbox en<br/>PostgreSQL)]
    OUT --> W[Worker<br/>SKIP LOCKED]
    W --> RULES[Reglas: ¿a quién<br/>le interesa?]
    RULES --> PREF[Preferencias<br/>del usuario]
    PREF --> CH{Canales}
    CH --> INAPP[En la app]
    CH --> WPUSH[Push en el<br/>teléfono]
    CH --> WA[WhatsApp]
    CH --> TEAMS[Teams]
    CH --> MAIL[Correo]
```

- **Patrón outbox:** el evento se guarda en la misma transacción que el cambio, así ninguna notificación se pierde ni se envía por un cambio que no se guardó.
- **La cola es PostgreSQL:** el worker toma eventos y envíos con `FOR UPDATE SKIP LOCKED`, así varias réplicas trabajan en paralelo sin repetir. No hace falta Redis para esto; se agregará si el volumen lo exige (ver decisión en la sección 16).
- **Nadie recibe lo que no puede ver:** antes de avisar, se verifica que cada destinatario tenga el permiso y el alcance sobre el recurso (por ejemplo, un comentario interno nunca le llega al cliente, aunque lo mencionen).
- Cada usuario elige **qué eventos recibe y por qué canal**, con horario de silencio. Las alertas críticas (P1 o SLA vencido) pueden saltarse el silencio.
- **Agrupación** (pendiente): varios cambios seguidos sobre el mismo ticket se enviarán como un solo mensaje.
- **Reintentos** con espera creciente y registro de entrega por canal.

### 8.2 Canales

| Canal               | Tecnología                                     | Notas                                                                                                                                                      |
| ------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| En la app           | Centro de notificaciones con tiempo real (SSE) | Siempre activo                                                                                                                                             |
| Push en el teléfono | **Web Push (VAPID)** desde la PWA              | Android y escritorio sin restricciones. iPhone requiere iOS 16.4 o superior y tener la app agregada a la pantalla de inicio.                               |
| WhatsApp            | **WhatsApp Business Cloud API** de Meta        | Requiere un número de WhatsApp Business de Go y plantillas aprobadas por Meta para iniciar conversaciones. El usuario debe dar su consentimiento (opt-in). |
| Microsoft Teams     | Microsoft Graph o bot de Teams                 | Mensajes al usuario o a un canal del proyecto                                                                                                              |
| Correo              | Microsoft Graph (`sendMail`)                   | Resúmenes diarios y avisos formales                                                                                                                        |

### 8.3 Eventos que notifican (inicial)

| Evento                       | Destinatarios por defecto                                |
| ---------------------------- | -------------------------------------------------------- |
| Ticket creado                | Responsable de la cola o del proyecto                    |
| Ticket asignado a mí         | Responsable                                              |
| Comentario o mención         | Mencionados y observadores                               |
| Cambio de estado             | Solicitante y observadores                               |
| SLA al 75 % / 90 % / vencido | Responsable → PM → Delivery Manager                      |
| Ticket P1 creado             | Responsable, PM y Delivery Manager por todos los canales |
| Horas pendientes de aprobar  | PM o Delivery Manager                                    |
| Horas sin cargar (viernes)   | Consultor                                                |
| Hito listo para facturar     | Finanzas y Delivery Manager                              |
| Pago vencido                 | Finanzas y Director                                      |

---

## 9. WhatsApp: notificar y operar

WhatsApp tiene dos usos:

1. **Notificar:** el motor de notificaciones envía plantillas aprobadas, por ejemplo "Ticket GT-1042 asignado a ti — P2 — SLA vence 15:30", con botones de respuesta rápida.
2. **Operar por chat:** el usuario responde o escribe y go-track ejecuta la acción en la API.
   - "tomar" → se asigna el ticket.
   - "mis tickets" → lista de pendientes.
   - "cargar 2h GT-1042 análisis de forecast" → registra horas.
   - "nuevo ticket ..." → crea un ticket.

**Seguridad:** el número de teléfono se **vincula a la cuenta Microsoft** del usuario desde la app, con un código de verificación. Un número no vinculado no puede operar. Cada acción pasa por la misma API y los mismos permisos que la web.

Para mensajes en lenguaje libre, el webhook de WhatsApp puede apoyarse en Claude con las herramientas del servidor MCP, de modo que interprete el pedido y llame a la API con los permisos del usuario.

---

## 10. Servidor MCP

El servidor MCP permite que Claude (en Claude.ai, Claude Code o Teams) y otros agentes trabajen con go-track.

- **Transporte:** HTTP Streamable, desplegado junto a la API (`/mcp`).
- **Autenticación:** OAuth 2.1 con Entra ID. El agente actúa **en nombre del usuario y con sus mismos permisos**. Nunca con más.
- Solo usa la API pública: **no accede a la base de datos**.

**Herramientas iniciales:**

| Herramienta      | Qué hace                                                           |
| ---------------- | ------------------------------------------------------------------ |
| `search_tickets` | Buscar tickets por texto, estado, cliente, prioridad o responsable |
| `get_ticket`     | Detalle de un ticket con comentarios y SLA                         |
| `create_ticket`  | Crear un ticket                                                    |
| `update_ticket`  | Cambiar estado, prioridad o responsable                            |
| `add_comment`    | Comentar un ticket                                                 |
| `log_time`       | Registrar horas                                                    |
| `my_work`        | Lo pendiente del usuario: tickets, tareas y horas por cargar       |
| `project_status` | Resumen de un proyecto: avance, SLA, horas y riesgos               |
| `sla_at_risk`    | Tickets por vencer                                                 |
| `hours_report`   | Horas por proyecto, persona o periodo (según permisos)             |

Ejemplos de uso: "¿qué tickets de mi cliente vencen hoy?", "carga 3 horas al GT-1042", "prepárame el status report del proyecto X".

---

## 11. App instalable (PWA) con icono de Go-SCM

- **Web App Manifest** con nombre "go-track", colores de marca Go-SCM (navy `#1F3864` y ámbar `#F2A53C`, los mismos de las presentaciones), `display: standalone` y accesos directos ("Nuevo ticket", "Mis tickets", "Cargar horas").
- **Iconos:** 192 y 512 px, versión _maskable_ para Android, `apple-touch-icon` para iPhone, favicon e insignia monocroma para la barra de notificaciones. Se generan desde SVG (`apps/web/public/icons`, `pnpm --filter @go-track/web icons`). Usan el logo oficial de Go-SCM (`apps/web/public/brand`), vectorizado desde el activo de marca de las skills de Go: sobre fondo navy el "GO" va en blanco, y los tamaños chicos (favicon, insignia) usan solo el "GO". Si Go entrega el logo en vector original (SVG o AI), se reemplazan `public/brand/*.svg` y los SVG de `public/icons` y se vuelve a correr el comando.
- **Service worker:** notificaciones push (las críticas quedan fijas hasta tocarlas), abre el enlace de cada aviso y muestra una página sin conexión. Los datos de la API no se guardan en caché. Más adelante: cola de acciones sin conexión (por ejemplo, horas cargadas sin señal que se envían al reconectar).
- **Instalación guiada:** botón "Instalar go-track" en Android y escritorio, e instrucciones paso a paso en iPhone ("Compartir → Agregar a inicio").
- **Distribución en tiendas (opcional, más adelante):** empaquetar la misma PWA con Capacitor o como TWA para publicarla en Google Play y App Store.

---

## 12. Modelo de datos (resumen)

```mermaid
erDiagram
    USER ||--o{ USER_ROLE : tiene
    ROLE ||--o{ USER_ROLE : asignado
    ROLE ||--o{ ROLE_PERMISSION : incluye
    CLIENT ||--o{ CONTRACT : firma
    CONTRACT ||--o{ SLA_POLICY : define
    CLIENT ||--o{ PROJECT : tiene
    PROJECT ||--o{ PROJECT_MEMBER : integra
    USER ||--o{ PROJECT_MEMBER : participa
    PROJECT ||--o{ PHASE : contiene
    PHASE ||--o{ TASK : contiene
    PROJECT ||--o{ TICKET : recibe
    TICKET ||--o{ COMMENT : tiene
    TICKET ||--o{ ATTACHMENT : adjunta
    TICKET ||--o{ SLA_CLOCK : mide
    USER ||--o{ TIME_ENTRY : registra
    TICKET ||--o{ TIME_ENTRY : imputa
    TASK ||--o{ TIME_ENTRY : imputa
    PROJECT ||--o{ BILLING_MILESTONE : planifica
    BILLING_MILESTONE ||--o{ INVOICE : genera
    INVOICE ||--o{ PAYMENT : recibe
    USER ||--o{ NOTIFICATION : recibe
    USER ||--o{ CHANNEL_LINK : vincula
```

**Entidades clave:**

| Entidad               | Campos principales                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| `user`                | id, entra_oid, email, nombre, estado (invitado, activo, suspendido), teléfono verificado        |
| `role` / `permission` | roles como conjuntos de permisos                                                                |
| `client`              | razón social, país, zona horaria, calendario laboral                                            |
| `contract`            | cliente, tipo (fijo, T&M, bolsa, AMS), vigencia, bolsa de horas, moneda                         |
| `sla_policy`          | contrato, prioridad, primera respuesta (min), resolución (min), calendario                      |
| `project`             | cliente, contrato, código, nombre, metodología, PM, estado, fechas                              |
| `project_member`      | proyecto, usuario, rol en el proyecto, % de asignación, tarifa                                  |
| `ticket`              | código (GT-1042), tipo, prioridad, estado, responsable, solicitante, proyecto, vencimientos SLA |
| `sla_clock`           | ticket, métrica, inicio, pausas, vencimiento, cumplido                                          |
| `time_entry`          | usuario, ticket o tarea, fecha, horas, facturable, estado, aprobador, tarifa al momento         |
| `billing_milestone`   | proyecto, descripción, monto, moneda, fecha esperada, estado                                    |
| `invoice` / `payment` | número, monto, fecha, estado; pagos con referencia                                              |
| `notification`        | usuario, evento, canal, estado de entrega, leída                                                |
| `channel_link`        | usuario, canal (WhatsApp o Teams), identificador, verificado                                    |
| `audit_log`           | actor, acción, entidad, antes/después, IP, fecha                                                |

Todas las tablas incluyen `created_at`, `updated_at`, `created_by` y borrado lógico donde aplica.

---

## 13. Estructura del repositorio

Monorepo con **pnpm workspaces + Turborepo**:

```
go-track/
├── apps/
│   ├── api/            # NestJS: API REST v1 y worker (src/worker.ts)
│   ├── web/            # Next.js: web + PWA
│   └── mcp/            # Servidor MCP
├── packages/
│   ├── contracts/      # openapi.yaml: fuente de verdad de la API
│   ├── sdk/            # Cliente TypeScript generado desde el contrato
│   ├── auth/           # Permisos, roles y políticas compartidas
│   ├── db/             # Esquema, migraciones y seeds
│   ├── ui/             # Componentes y tema Go-SCM
│   └── config/         # ESLint, TypeScript y Prettier compartidos
├── infra/              # Infraestructura como código (Bicep o Terraform) para Azure
├── docs/               # Arquitectura y decisiones (ADR)
└── .github/workflows/  # CI/CD
```

---

## 14. Seguridad y cumplimiento

- **Transporte:** HTTPS en todo, con HSTS.
- **Secretos** en Azure Key Vault; nunca en el código ni en variables del repositorio.
- **Datos en reposo** cifrados (PostgreSQL y Blob Storage).
- **Adjuntos** con URLs firmadas de corta duración y validación de tipo y tamaño.
- **Rate limiting** por usuario e IP; protección especial en los webhooks de WhatsApp (validación de firma de Meta).
- **Auditoría** inmutable de accesos, cambios de rol, horas y pagos.
- **Revisión periódica de accesos:** informe mensual de quién tiene qué rol, para que los administradores lo validen.
- **OWASP ASVS** como guía, con análisis de dependencias (Dependabot) y de código (CodeQL) en CI.
- **Respaldos** automáticos de PostgreSQL con restauración a un punto en el tiempo.

---

## 15. Plan por etapas

| Etapa                       | Contenido                                                                                          | Resultado                                  |
| --------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| **0. Fundaciones**          | Monorepo, contrato OpenAPI base, CI/CD, login con Microsoft, usuarios, roles y permisos, auditoría | Se puede entrar y administrar quién accede |
| **1. Tickets + SLA**        | Clientes, contratos, políticas de SLA, tickets, comentarios, adjuntos y vistas                     | Mesa de ayuda operativa                    |
| **2. PWA + notificaciones** | Instalable con icono Go-SCM, push, notificaciones en la app, correo y Teams                        | Avisos en el teléfono                      |
| **3. Proyectos + horas**    | Proyectos, fases, tareas, miembros, carga y aprobación de horas                                    | Gestión de proyectos y tiempo              |
| **4. Pagos**                | Tarifas, hitos, facturas, pagos e informes de rentabilidad                                         | Control financiero por proyecto            |
| **5. WhatsApp + MCP**       | Notificaciones y operación por WhatsApp; servidor MCP para Claude                                  | go-track en todos los canales              |
| **6. Clientes externos**    | Acceso de clientes, portal de tickets y avance                                                     | Transparencia con el cliente               |

---

## 16. Decisiones pendientes

| #   | Decisión                                                   | Opciones                                         | Responsable |
| --- | ---------------------------------------------------------- | ------------------------------------------------ | ----------- |
| 1   | Nube de despliegue                                         | Azure (recomendado) u otra                       | Go          |
| 2   | Número de WhatsApp Business                                | Número nuevo dedicado a go-track o uno existente | Go          |
| 3   | Logo oficial Go-SCM en vector original (opcional)          | Hoy se usa uno vectorizado desde el PNG de marca | Go          |
| 4   | Tenant de Entra ID y administrador que registre la app     | Requiere un administrador de Microsoft 365 de Go | Go          |
| 5   | Monedas e impuestos para pagos                             | Moneda local, USD, otras                         | Finanzas    |
| 6   | Catálogo inicial de tipos de ticket, módulos y prioridades | Según los servicios de Go (SAP IBP, AMS, etc.)   | Delivery    |
| 7   | Migración de datos desde ALM                               | Importar histórico o empezar desde cero          | Go          |
| 8   | Mapeo de grupos de Entra ID a roles                        | Automático, manual o mixto                       | Go          |
| 9   | Agregar Redis para colas y tiempo real                     | Solo si PostgreSQL no da abasto                  | Desarrollo  |
