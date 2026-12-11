# Instrucciones para Claude en go-track

## Commits

- Hacer **siempre** commit y push al terminar cada cambio, sin esperar a que se pida.
- Trabajar en ramas `claude/...` y no subir directo a `main` salvo que se pida.
- Mensajes de commit claros y en inglés, en modo imperativo.

## Arquitectura

- Seguir `docs/ARQUITECTURA.md`.
- **API First:** todo cambio de API empieza en el contrato OpenAPI.
- Respetar el modelo de roles y permisos: la seguridad se aplica en la API, no solo en la interfaz.

## Idioma

- La documentación y los textos de la interfaz van en español.
