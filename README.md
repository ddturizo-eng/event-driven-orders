# Event-driven Orders

Backend modular para gestionar pedidos, reservas de inventario y autorización de pagos simulada. El proyecto explora decisiones de arquitectura con NestJS y TypeScript mediante un flujo acotado y verificable.

> **Estado:** en desarrollo. El modelo de dominio del pedido está implementado y probado sin infraestructura. Los módulos NestJS, la persistencia de eventos y las proyecciones todavía no existen.

## Implementado

El agregado `OrderAggregate` (`src/orders/domain/order.aggregate.ts`) modela el ciclo de vida completo de un pedido:

- Creación con validación: al menos un ítem, sin SKU repetidos y con cantidades enteras positivas.
- Resultado de la reserva de inventario: aceptada (`PENDING_PAYMENT`) o rechazada (`REJECTED`).
- Resultado de la autorización de pago: autorizada (`CONFIRMED`) o rechazada (`CANCELLATION_PENDING`).
- Compensación: al liberarse la reserva, el pedido pasa a `CANCELLED`. Solo se acepta la liberación de la reserva que tiene el pedido.
- Reconstrucción del estado a partir del historial de eventos (`fromHistory`), con validación de versión, orden y coherencia de los eventos.

Cada cambio de estado se registra como un evento con identidad, versión y fecha. Las transiciones no permitidas lanzan un error en lugar de ignorarse. El agregado no depende de NestJS, de la base de datos ni del transporte; las pruebas están en `test/orders/order.aggregate.spec.ts`.

Las transiciones y la decisión sobre resultados repetidos están documentadas en el [modelo de dominio](docs/02-modelo-de-dominio.md).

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

Comandos disponibles:

```bash
pnpm run build
pnpm run lint
pnpm run test
pnpm run test:e2e
```

## Enfoque

Este repositorio combina una implementación práctica con documentación de decisiones. Cada etapa añadirá una capacidad pequeña y explicará las garantías y limitaciones relevantes. El objetivo es que el diseño pueda justificarse y revisarse, no acumular patrones o infraestructura sin una necesidad concreta.
