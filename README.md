# Event-driven Orders

Backend modular para gestionar pedidos, reservas de inventario y autorización de pagos simulada. El proyecto explora decisiones de arquitectura con NestJS y TypeScript mediante un flujo acotado y verificable.

> **Estado:** en desarrollo. El repositorio parte del scaffold de NestJS; el flujo de negocio y sus decisiones iniciales están documentados, y la implementación se construirá por etapas.

## Alcance

El sistema modelará el ciclo de vida de un pedido: recepción, reserva de inventario, autorización de pago y confirmación o cancelación. Inventario y pagos serán simulados. No se conectan proveedores de pago ni servicios externos.

El diseño irá incorporando, cuando el flujo lo justifique:

- EDA para comunicar resultados entre módulos.
- CQRS para separar operaciones de escritura y modelos de consulta.
- Event Sourcing para conservar los cambios de negocio y reconstruir estado.
- DDD pragmático para delimitar responsabilidades y proteger invariantes.
- Idempotencia y control de concurrencia para manejar reintentos y reservas simultáneas.
- Consistencia eventual y observabilidad para entender el procesamiento asíncrono.

Estos conceptos se introducirán gradualmente; su presencia en esta lista no implica que ya estén implementados.

## Stack

- NestJS y TypeScript
- pnpm
- Vitest
- oxlint

La infraestructura de persistencia y mensajería se decidirá al llegar a las fases correspondientes. El primer objetivo es entender el flujo en un monolito modular antes de considerar un broker o despliegue distribuido.

## Documentación

- [Brief del proyecto](BRIEF.md): objetivos, alcance, fases y criterios de éxito.
- [Flujo del dominio](docs/01-flujo-del-dominio.md): actores, casos exitosos y fallidos, invariantes y decisiones pendientes.
- [Modelo de dominio](docs/02-modelo-de-dominio.md): límites entre módulos, comandos, eventos y reglas del agregado.
- [Guía de contribución](CONTRIBUTING.md): ramas, commits y pull requests.

## Desarrollo

Requiere Node.js y pnpm.

```bash
pnpm install
pnpm run start:dev
```

Comandos disponibles en el scaffold actual:

```bash
pnpm run build
pnpm run lint
pnpm run test
pnpm run test:e2e
```

## Enfoque

Este repositorio combina una implementación práctica con documentación de decisiones. Cada etapa añadirá una capacidad pequeña y explicará las garantías y limitaciones relevantes. El objetivo es que el diseño pueda justificarse y revisarse, no acumular patrones o infraestructura sin una necesidad concreta.
