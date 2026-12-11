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

**Etapa 0 — Fundaciones:** monorepo, contrato OpenAPI, login con Microsoft Entra ID, usuarios, roles, permisos y auditoría.
