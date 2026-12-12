# go-track

Plataforma de Go para atender tickets, gestionar proyectos y llevar todo lo relacionado con un proyecto en un solo lugar, de forma simple y rápida de usar.

## Objetivo

Reemplazar el día a día que hoy se hace en herramientas pesadas como ALM por una app clara, ágil y pensada para cómo trabaja el equipo de Go.

## Alcance inicial

- **Tickets:** registro, estado, prioridad, responsable, comentarios e historial.
- **Proyectos:** fases, tareas, entregables y avance.
- **Panel:** vista rápida del estado de cada proyecto y de los tickets abiertos.

## Próximas funcionalidades (a definir)

- Riesgos, issues y dependencias (RAID)
- Registro de horas
- Documentos asociados al proyecto
- Acceso para clientes

## Documentación

- [Arquitectura](docs/ARQUITECTURA.md): principios API First, componentes, roles y permisos, notificaciones, WhatsApp, MCP, PWA, modelo de datos y plan por etapas.
- [Guía de desarrollo](docs/DESARROLLO.md): cómo correrlo en local, flujo API First y registro de la app en Microsoft Entra ID.
- [Contrato de la API](packages/contracts/openapi.yaml): OpenAPI 3.1, fuente de verdad de la API.

## Estado

API construida y probada contra PostgreSQL real (pruebas de integración que validan cada respuesta contra el contrato):

- **Etapa 0 — Fundaciones:** monorepo, contrato OpenAPI, login con Microsoft Entra ID, usuarios, roles, permisos y auditoría.
- **Etapa 1 — Tickets y SLA:** clientes, Delivery Managers, calendario laboral, contratos, políticas de SLA, proyectos, miembros, tickets con reloj de SLA, comentarios e historial.
- **Etapa 3 — Proyectos y horas:** fases, tareas, entregables con aprobación, registro de horas con envío y aprobación, resumen del proyecto.
- **Etapa 4 — Pagos:** tarifas por proyecto y persona, costo por hora, hitos de facturación, facturas, pagos parciales, rentabilidad por proyecto, informe de horas y cartera por cliente.

- **Notificaciones:** centro de notificaciones en la app, preferencias por categoría y canal, horario de silencio, push en el teléfono (Web Push), correo y Teams (Microsoft Graph), alertas de SLA al 75 %, 90 % y vencido, y un worker con reintentos.
- **WhatsApp:** vinculación segura del número con código, avisos con plantilla aprobada y comandos por chat (mis tickets, ver, tomar, comentar, resolver y cargar horas) con los permisos de cada cuenta.
- **Servidor MCP:** Claude y otros agentes consultan y operan go-track con los permisos de cada persona (tickets, horas, estado de proyectos, SLA en riesgo e informes). SDK TypeScript generado desde el contrato.

- **App web instalable (PWA):** login con Microsoft, inicio con lo urgente, tickets con SLA, conversación y carga de horas, proyectos con plan de trabajo, equipo y facturación, mis horas y aprobación, facturas y pagos, informes, notificaciones, perfil (canales, horario de silencio, push y WhatsApp) y administración (usuarios, clientes, contratos y SLA, feriados, proyectos, equipo, plan de trabajo, tarifas y costos). Se instala en el teléfono con el ícono de Go-SCM y recibe push.

- **Calidad y despliegue:** pruebas de punta a punta de la web (Playwright) y de la API en cada cambio (GitHub Actions), e imágenes Docker de API, worker, web y MCP que se levantan juntas con `docker compose --profile app up -d`.

Pendiente: el logo oficial de Go-SCM para el ícono, y probar con Entra, WhatsApp y Azure reales.
