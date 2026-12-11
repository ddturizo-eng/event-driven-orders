# Flujo del dominio: pedidos, inventario y pago

> Documento de aprendizaje. Describe el problema de negocio antes de elegir framework, broker o esquema de base de datos. Las decisiones marcadas como **por decidir** se revisarán al modelar el dominio.

## Propósito

Modelar un flujo pequeño de comercio electrónico que permita estudiar DDD, arquitectura dirigida por eventos (EDA), CQRS y Event Sourcing con situaciones que también aparecen en sistemas reales: pasos asíncronos, fallos parciales, concurrencia, mensajes repetidos y vistas de lectura que se actualizan con demora.

El sistema será educativo y local. El pago se simula; no se cobran fondos ni se llama a proveedores externos. En la primera versión los módulos serán parte de un monolito NestJS, aunque sus límites se diseñarán para que el flujo entre módulos sea visible.

## Lenguaje del dominio

- **Pedido:** intención del cliente de comprar uno o más productos.
- **Ítem de pedido:** producto y cantidad solicitada. El alcance inicial no incluye catálogo ni cálculo avanzado de precios.
- **Reserva de inventario:** retención temporal de cantidades para un pedido; no equivale a una venta definitiva.
- **Autorización de pago:** resultado simulado de comprobar/aprobar el pago; no representa liquidación real.
- **Proyección:** modelo de lectura construido consumiendo eventos. Se puede reconstruir desde el historial.
- **Comando:** petición para que el sistema intente realizar una acción.
- **Evento:** hecho que ya ocurrió y que otros componentes pueden consumir.

Usaremos estos términos de forma consistente en el código y en la documentación. Si el análisis revela que una palabra significa algo distinto, se corregirá aquí primero.

## Actores y responsabilidades iniciales

| Actor/módulo | Responsabilidad en este ejercicio |
| --- | --- |
| Cliente | Solicita un pedido y consulta su estado. |
| Pedidos | Valida y coordina el ciclo de vida del pedido; conserva su historial. |
| Inventario | Decide si puede reservar unidades y registra reservas/liberaciones. |
| Pagos | Devuelve un resultado de autorización simulado e idempotente. |
| Proyecciones | Mantienen vistas consultables del pedido e historial a partir de eventos. |

Estos son límites de aprendizaje, no una afirmación de que cada módulo deba convertirse en un microservicio.

## Flujo principal: pedido completado

1. El cliente envía una solicitud de creación con identificador de cliente e ítems.
2. Pedidos valida forma y reglas básicas: existe al menos un ítem y las cantidades son positivas.
3. Pedidos registra el hecho de que el pedido fue recibido y solicita reservar inventario.
4. Inventario intenta reservar todas las unidades necesarias como una operación indivisible. Si puede hacerlo, comunica que la reserva fue aceptada.
5. Pedidos registra la aceptación de la reserva y solicita autorizar el pago.
6. Pagos simula la autorización y comunica el resultado.
7. Si el pago se autoriza, Pedidos registra la autorización y confirma el pedido.
8. Las proyecciones consumen los hechos y actualizan el estado de lectura. Una consulta puede reflejar el cambio un poco después.

La respuesta inicial al cliente y el significado de “aceptar el pedido” se definirán al diseñar la API. La hipótesis de trabajo es que la solicitud se acepta para procesamiento y devuelve un identificador, aunque el resultado final todavía esté pendiente.

## Flujo alternativo: inventario insuficiente

1. Inventario no reserva ninguna unidad si no puede satisfacer toda la solicitud.
2. Inventario comunica el rechazo de la reserva.
3. Pedidos registra que no pudo completarse por falta de inventario y deja el pedido en estado terminal de rechazo.
4. La proyección acaba mostrando ese resultado; no se solicita el pago.

La regla de “todo o nada” evita que el primer corte tenga que modelar pedidos parcialmente reservados.

## Flujo alternativo: pago rechazado

1. Inventario ya aceptó la reserva.
2. Pagos rechaza la autorización simulada.
3. Pedidos registra el fallo de pago y decide cancelar el pedido.
4. Pedidos solicita liberar la reserva.
5. Inventario libera la reserva de forma idempotente y comunica el resultado.
6. La vista de pedido muestra la cancelación y el historial conserva los hechos relevantes.

Este flujo ilustra una **compensación**: no se borra el hecho de que hubo una reserva; se registra una acción posterior que la revierte en términos de negocio. En la primera implementación no usaremos un framework de saga; modelaremos explícitamente este flujo pequeño.

## Estados de pedido (propuesta inicial)

```text
RECIBIDO
  ├── reserva aceptada ──> ESPERANDO_PAGO
  │                          ├── pago autorizado ──> CONFIRMADO
  │                          └── pago rechazado ───> CANCELANDO
  │                                                    └── reserva liberada ──> CANCELADO
  └── reserva rechazada ──> RECHAZADO
```

Los nombres y si `CANCELANDO` necesita ser visible son decisiones pendientes. Se incluye para hacer explícito que liberar inventario también puede tardar o fallar; si la primera implementación mantiene el flujo síncrono, podemos simplificar la vista y conservar el evento de liberación.

## Reglas e invariantes

1. Un pedido contiene al menos un ítem; la cantidad de cada ítem es un entero positivo.
2. La reserva de inventario para un pedido es completa o no se realiza.
3. No se solicita autorización de pago hasta que la reserva se haya aceptado.
4. Un pedido solo se confirma después de que se autorice el pago.
5. Un pedido rechazado o cancelado no puede confirmarse después.
6. Un fallo de pago después de reservar requiere liberar la reserva.
7. Repetir la misma solicitud/mensaje no debe duplicar el efecto de negocio.
8. Dos pedidos concurrentes no pueden reservar más unidades que las disponibles.
9. Una vista de lectura puede ir temporalmente detrás del historial aceptado, pero debe poder ponerse al día y reconstruirse.

Las reglas 7–9 requieren mecanismos técnicos específicos; no quedan garantizadas por usar EDA o Event Sourcing por sí solos.

## Primera lista de comandos y eventos (borrador)

Los nombres son ilustrativos y se afinarán en el diseño. Los comandos expresan intención; los eventos expresan resultados ocurridos.

| Comandos (intención) | Eventos (hecho) |
| --- | --- |
| `PlaceOrder` | `OrderPlaced` |
| `ReserveInventory` | `InventoryReserved` o `InventoryReservationRejected` |
| `AuthorizePayment` | `PaymentAuthorized` o `PaymentAuthorizationRejected` |
| `CancelOrder` / solicitud de cancelación interna | `OrderCancellationRequested` |
| `ReleaseInventory` | `InventoryReservationReleased` |
| — | `OrderConfirmed`, `OrderRejected`, `OrderCancelled` |

Un evento no es una instrucción para el consumidor. Por ejemplo, `InventoryReserved` cuenta algo que Inventario ya consiguió; `ReserveInventory` pide que Inventario intente hacerlo.

## Qué significa consistencia eventual aquí

La aceptación de un comando y la actualización de una proyección son pasos distintos. Por eso, justo después de crear un pedido, una consulta puede devolver el estado anterior o indicar que aún no está disponible. El diseño de la API decidirá cómo comunicar ese estado (por ejemplo, `202 Accepted` con un ID de pedido y una consulta posterior).

Mediremos el tiempo desde que se registra/publica un evento hasta que la proyección correspondiente queda actualizada. El objetivo inicial es observar y explicar la demora, no prometer un umbral universal antes de medir.

## Duplicados y concurrencia

- Cada solicitud que pueda repetirse tendrá una clave de idempotencia o identidad equivalente.
- Cada consumidor recordará qué mensajes ya aplicó, de forma que repetirlos no duplique una reserva, liberación o actualización de vista.
- La disponibilidad de inventario se actualizará con control de concurrencia en el almacenamiento. Una comprobación previa seguida de una escritura sin protección no basta: dos solicitudes simultáneas podrían observar las mismas unidades.
- La implementación elegida (bloqueo, actualización condicional o control optimista) se decidirá al diseñar la persistencia, y se justificará con una prueba reproducible.

## Fallos que debe cubrir el aprendizaje

1. La solicitud es inválida: se rechaza sin crear pedido.
2. No hay unidades suficientes: el pedido termina rechazado y no se solicita pago.
3. El pago falla: se solicita y completa la liberación de inventario.
4. Un evento se entrega dos veces: el efecto se aplica una sola vez.
5. Dos pedidos compiten por las últimas unidades: como máximo uno obtiene la reserva disponible.
6. La proyección se detiene temporalmente: la escritura no se pierde y la proyección puede reanudar/reconstruirse.
7. El proceso falla entre guardar un evento y notificarlo: la estrategia de publicación debe evitar perder trabajo (se estudiará outbox cuando el flujo base esté claro).

## Decisiones diferidas a propósito

- Si el cliente ve inmediatamente `RECIBIDO` o espera una respuesta final.
- Cómo se simula la aprobación/rechazo de pagos y qué dispara cada resultado.
- Si los pedidos guardan un precio fijo por ítem; no habrá cálculo/promociones en el primer corte.
- Cuánto tiempo dura una reserva y si hay expiración automática.
- Si el flujo de cancelación tiene un estado intermedio expuesto.
- Tecnología de base de datos, broker y librerías de métricas, salvo los mínimos necesarios para implementar y comparar.
- Umbrales de latencia/SLO: se proponen después de obtener una línea base representativa.

## Guía de lectura y discusión

Al revisar este documento, validar especialmente:

1. ¿El negocio considera que un pedido rechazado por falta de inventario es un pedido creado o una solicitud que nunca se convirtió en pedido?
2. ¿Qué debe devolver la API antes de terminar la reserva y el pago?
3. ¿La reserva debe expirar? Si sí, ¿qué evento de negocio expresa la expiración?
4. ¿Qué datos mínimos se necesitan para que un evento tenga sentido dentro de meses y permita reconstrucción?
5. ¿Qué operaciones deben ser atómicas dentro de Inventario y cuáles pertenecen a pasos separados del flujo?

Estas preguntas se resolverán antes de implementar el agregado y el contrato de eventos.
