# Modelo de dominio: límites, comandos y eventos

> Propuesta inicial derivada del flujo de negocio. La intención es hacer explícitas las decisiones antes de expresarlas en clases NestJS. Ajustaremos el modelo si una regla o escenario no encaja.

## Decisión de diseño

El sistema tiene tres áreas con reglas diferentes:

| Área | Es responsable de | No es responsable de |
| --- | --- | --- |
| Pedidos | Ciclo de vida del pedido, ítems solicitados y decisión de confirmarlo o cancelarlo. | Saber el total global de inventario o simular las reglas internas de autorización. |
| Inventario | Disponibilidad por producto, reservas, liberaciones y evitar sobreventa. | Decidir si el pedido se confirma. |
| Pagos | Resultado de la autorización simulada y evitar procesar dos veces la misma solicitud. | Cambiar directamente el estado del pedido o la reserva. |

En código serán módulos NestJS del mismo proceso. Cada área conserva la autoridad sobre sus datos y comunica resultados mediante contratos explícitos. No son microservicios por el hecho de estar separados en módulos.

## Agregados y límites de consistencia

### `Order` (Pedidos)

El agregado `Order` representa el estado de negocio de un pedido y protege las transiciones válidas de ese pedido. Tendrá identidad estable y aplicará eventos en orden para obtener su estado. En Event Sourcing, el estado en memoria es una reconstrucción; el historial persistido es la fuente de verdad.

Reglas bajo su responsabilidad:

- No confirmar antes de tener evidencia de reserva aceptada y pago autorizado.
- No aceptar resultados que contradigan un estado terminal.
- No cancelar por fallo de pago sin iniciar la compensación de inventario.
- Aplicar cada resultado relevante de manera coherente con la secuencia del pedido.

Un agregado no coordina transacciones que abarcan a Inventario y Pagos. La coordinación ocurre en varios pasos mediante mensajes/eventos.

### `Inventory` / reservas (Inventario)

La disponibilidad debe protegerse en el límite que serializa la competencia por las unidades. Una reserva agrupa las cantidades solicitadas por un pedido y se acepta completa o se rechaza completa. El control de concurrencia pertenece a la persistencia/invariante de Inventario; cargar una cantidad disponible y luego restarla sin control atómico no evita que dos pedidos reserven las mismas últimas unidades.

Para este proyecto, una reserva de pedido con varios SKU es una sola operación todo-o-nada en Inventario: se reservan todas las cantidades solicitadas o no se reserva ninguna. No se permite un resultado parcial.

La reserva debe protegerse como una transacción en el límite de Inventario. La estrategia concreta se elegirá con el esquema relacional y se demostrará bajo concurrencia; las opciones que compararemos incluyen actualización condicional de stock, bloqueo de filas y control optimista. Para pedidos con varios SKU también estudiaremos cómo mantener un orden estable al adquirir bloqueos y cómo tratar conflictos/reintentos sin duplicar la reserva. No asumiremos que una transacción por sí sola evita sobreventa si la lectura y la escritura no están protegidas correctamente.

### `Payment` / autorización (Pagos)

El módulo de pagos simulado recibe una solicitud identificable y produce un resultado. Una misma clave de autorización no puede generar múltiples autorizaciones por reentrega. El resultado se comunica; el módulo no modifica el agregado `Order` directamente.

## Flujo de mensajes propuesto

```text
Cliente
  │ PlaceOrder
  ▼
Pedidos ── OrderPlaced ──> Proyección de lectura
  │
  └── ReserveInventory (dirigido a Inventario)
          ├── InventoryReserved ──> Pedidos
          │      └── AuthorizePayment (dirigido a Pagos)
          │              ├── PaymentAuthorized ──> Pedidos ── OrderConfirmed
          │              └── PaymentAuthorizationRejected ──> Pedidos
          │                        └── ReleaseInventory (dirigido a Inventario)
          │                                  └── InventoryReservationReleased
          │                                            └── OrderCancelled
          └── InventoryReservationRejected ──> Pedidos ── OrderRejected
```

Las flechas etiquetadas como **comando** solicitan a un módulo que intente algo. Los eventos son resultados que el emisor puede afirmar que ocurrieron. El flujo no depende de una llamada directa a la base de datos interna de otro módulo.

## Comandos y resultados

| Comando | Módulo que lo maneja | Resultado posible |
| --- | --- | --- |
| `PlaceOrder` | Pedidos | `OrderPlaced` o rechazo de validación antes de aceptar el comando. |
| `ReserveInventory` | Inventario | `InventoryReserved` / `InventoryReservationRejected`. |
| `AuthorizePayment` | Pagos | `PaymentAuthorized` / `PaymentAuthorizationRejected`. |
| `ReleaseInventory` | Inventario | `InventoryReservationReleased` o resultado/error recuperable. |

Un resultado inválido de negocio (por ejemplo, inventario insuficiente) no es lo mismo que un fallo técnico (base no disponible). El primero puede producir un evento de rechazo; el segundo puede requerir reintento y no debería fingirse como falta de inventario.

## Catálogo inicial de eventos

| Evento | Emisor | Significado |
| --- | --- | --- |
| `OrderPlaced` | Pedidos | El pedido quedó aceptado por el módulo de Pedidos. |
| `InventoryReserved` | Inventario | Todas las unidades requeridas para ese pedido quedaron reservadas. |
| `InventoryReservationRejected` | Inventario | No fue posible reservar la solicitud completa; no se descontaron unidades. |
| `PaymentAuthorized` | Pagos | La autorización simulada fue aprobada para esa operación. |
| `PaymentAuthorizationRejected` | Pagos | La autorización simulada fue rechazada. |
| `InventoryReservationReleased` | Inventario | La reserva de ese pedido fue liberada. |
| `OrderRejected` | Pedidos | El pedido no puede continuar por rechazo de inventario. |
| `OrderCancellationRequested` | Pedidos | Pedidos inició la compensación tras un fallo de pago. |
| `OrderCancelled` | Pedidos | El pedido terminó cancelado luego de liberar la reserva. |
| `OrderConfirmed` | Pedidos | Se cumplieron las condiciones para confirmar el pedido. |

El evento de dominio debe expresar un hecho en pasado. No se llamará `PaymentShouldBeAuthorized` a un evento; eso sería una instrucción/comando.

## Estados y transiciones

Propuesta del agregado `Order`:

| Estado actual | Evidencia recibida | Nuevo estado | Acción que provoca |
| --- | --- | --- | --- |
| inexistente | solicitud válida | `PENDING_INVENTORY` | Registrar `OrderPlaced`; solicitar reserva. |
| `PENDING_INVENTORY` | reserva aceptada | `PENDING_PAYMENT` | Registrar aceptación; solicitar autorización. |
| `PENDING_INVENTORY` | reserva rechazada | `REJECTED` | Registrar `OrderRejected`; no solicitar pago. |
| `PENDING_PAYMENT` | pago autorizado | `CONFIRMED` | Registrar `OrderConfirmed`. |
| `PENDING_PAYMENT` | pago rechazado | `CANCELLATION_PENDING` | Registrar solicitud de cancelación; pedir liberar reserva. |
| `CANCELLATION_PENDING` | reserva liberada | `CANCELLED` | Registrar `OrderCancelled`. |

Las transiciones fuera de esta tabla se rechazan como inválidas o duplicadas, según el caso. Una entrega duplicada del mismo evento no debería crear otro cambio; un resultado contradictorio o fuera de orden merece registro y tratamiento explícito, no una transición silenciosa.

## Correlación, causalidad e idempotencia

Los mensajes del flujo necesitarán campos de metadatos además de datos de negocio:

- `messageId`: identifica una entrega/mensaje para deduplicar en el consumidor.
- `correlationId`: enlaza todo el flujo iniciado por una solicitud del cliente.
- `causationId`: identifica el mensaje que causó este comando/evento.
- `orderId`: relaciona el trabajo con el pedido.
- `occurredAt`: instante del hecho; no sustituye la secuencia del agregado para ordenar eventos.

La identidad de la solicitud de pago y de la reserva debe ser estable a través de reintentos. El diseño de persistencia precisará dónde se guarda la deduplicación y cómo se hace atómica con el efecto aplicado.

## Qué queda fuera del agregado

- Proyecciones de consulta: se actualizan por consumidores y se pueden reconstruir.
- Transporte, reintentos, outbox y registro de mensajes procesados: pertenecen a aplicación/infraestructura.
- Reglas de stock y bloqueo de inventario: pertenecen al módulo Inventario, no al agregado Order.
- La decisión simulada del proveedor de pagos: pertenece al módulo Pagos.
- Efectos secundarios durante replay: al reconstruir `Order`, solo se aplica el estado histórico; no se vuelven a solicitar pagos ni reservas.

## Preguntas de revisión antes de implementar

1. ¿Te parece correcto que `OrderPlaced` signifique “Pedidos aceptó la solicitud”, aunque el inventario aún no esté reservado?
2. ¿La vista pública debería distinguir `PENDING_INVENTORY`, `PENDING_PAYMENT` y `CANCELLATION_PENDING`, o mostrar un estado más simple?
3. La decisión de dominio es que una reserva multi-SKU sea todo-o-nada. ¿Qué estrategia de concurrencia quieres estudiar primero en la base de datos: actualización condicional, bloqueo pesimista o control optimista?
4. ¿Quieres persistir Event Sourcing para Pedidos desde la primera versión, manteniendo Inventario y Pagos como módulos con almacenamiento relacional convencional hasta estudiar sus garantías?
|
Estas decisiones determinan límites y contratos. No conviene resolverlas accidentalmente dentro de los handlers.

## Escenario de concurrencia que validaremos

Inventario tiene, por ejemplo, una unidad de `SKU-A` y dos unidades de `SKU-B`. Dos pedidos concurrentes solicitan ambos SKU. Cada pedido debe reservar todas sus unidades o ninguna. El resultado válido es que como máximo uno obtenga una reserva completa; el otro debe rechazarse sin dejar unidades parcialmente retenidas. Repetiremos la misma solicitud para comprobar que los reintentos y mensajes duplicados no cambian ese resultado.

La validación observará tanto la respuesta de cada pedido como el stock disponible y las reservas persistidas. Compararemos las estrategias con evidencia bajo solicitudes simultáneas y explicaremos sus costes: contención, conflictos, bloqueos, orden de adquisición y recuperación ante errores. El objetivo es comprender qué garantía ofrece la implementación elegida, no afirmar que una técnica sea universalmente mejor.
