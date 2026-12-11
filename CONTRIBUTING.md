# Contribuir

Este repositorio usa un flujo basado en Git Flow para mantener `develop` como rama de integración y `main` como rama estable.

## Ramas

- `main`: versiones estables del proyecto.
- `develop`: integración del trabajo preparado para la siguiente versión.
- Las ramas de trabajo se crean desde `develop` y sus pull requests apuntan a `develop`.

Prefijos recomendados:

```text
feature/<descripcion-corta>
fix/<descripcion-corta>
docs/<descripcion-corta>
refactor/<descripcion-corta>
test/<descripcion-corta>
chore/<descripcion-corta>
```

No uses nombres ligados a una herramienta o agente. El nombre debe describir el cambio.

## Commits

Usa mensajes breves con formato Conventional Commits:

```text
feat: add order placement rules
fix: reject invalid inventory quantities
docs: explain event replay
refactor: isolate order state transitions
test: cover duplicate event delivery
chore: update development tooling
```

Usa `feat`, `fix`, `docs`, `refactor`, `test`, `chore` u otro tipo convencional apropiado. Describe el cambio en inglés para mantener los mensajes compactos; la documentación y los comentarios del proyecto se escriben en español.

## Pull requests

1. Actualiza tu rama desde `develop`.
2. Abre el pull request hacia `develop`.
3. Resume el problema, el cambio y cómo se comprobó.
4. Integra el cambio después de revisar conflictos y verificaciones disponibles.

Las ramas `release/*` y `hotfix/*` no forman parte del flujo inicial de aprendizaje; se documentarán si el proyecto llega a necesitarlas.
