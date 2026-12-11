# Brief de aprendizaje: pedidos con EDA, CQRS y Event Sourcing

## Propósito

Construir desde cero una aplicación modular en NestJS que modele el flujo de pedidos de una tienda en línea. El objetivo principal es comprender cómo se aplican en un sistema real la arquitectura dirigida por eventos (EDA), CQRS y Event Sourcing, incluyendo sus garantías, límites y costes operativos.

El proyecto es educativo: inventario y pagos serán módulos simulados, sin cargos ni integraciones externas reales. Se priorizará entender y justificar cada decisión antes de añadir infraestructura.

## Objetivos de aprendizaje

- Distinguir EDA, CQRS y Event Sourcing y entender qué problema resuelve cada uno.
- Diseñar límites de módulos, comandos, eventos, agregados e invariantes.
- Separar el modelo de escritura de las proyecciones de lectura.
- Comprender consistencia eventual, orden de eventos y fallos parciales.
- Implementar persistencia de eventos y reconstrucción del estado.
- Tratar entregas repetidas con idempotencia y publicación confiable con outbox.
- Modelar el dominio con DDD táctico en la medida necesaria para proteger reglas de negocio.
- Comprender consistencia eventual y controlar concurrencia en reservas de inventario.
- Añadir observabilidad básica con métricas de latencia y procesamiento.
- Evaluar cuándo estos patrones ayudan y cuándo añaden complejidad innecesaria.

## Escenario

Un cliente crea un pedido con uno o más productos. El sistema intenta reservar el inventario; si la reserva se acepta, solicita el pago simulado. Si el pago se autoriza, el pedido se confirma. Si la reserva o el pago fallan, el pedido se rechaza o cancela y se libera el inventario cuando corresponda.

El estado actual del pedido y su historial se consultan desde vistas proyectadas a partir de eventos.

## Alcance funcional inicial

1. Crear un pedido con cliente e ítems (producto y cantidad).
2. Validar que el pedido tenga ítems y cantidades válidas.
3. Solicitar la reserva de inventario y recibir aceptación o rechazo simulado.
4. Solicitar autorización de pago y recibir éxito o fallo simulado.
5. Confirmar o cancelar el pedido según el resultado del flujo.
6. Liberar la reserva si el pago falla después de reservar.
7. Consultar el pedido y su estado actual.
8. Consultar el historial de eventos de un pedido.

## Reglas e invariantes iniciales

- Un pedido debe contener al menos un ítem y cada cantidad debe ser mayor que cero.
- Una reserva de inventario para varios SKU se confirma completa o no se confirma; no se permiten reservas parciales.
- Un pedido solo se confirma después de reservar inventario y autorizar el pago.
- Un pedido cancelado no puede confirmarse posteriormente.
- Una reserva liberada no debe liberarse dos veces como efecto de una misma operación.
- La repetición de un mensaje no debe duplicar efectos de negocio.
- Las vistas de lectura pueden actualizarse después de que el evento se haya aceptado; esa demora se hará visible y medible.

Los detalles de precios, moneda, expiración de reservas y política de reembolsos se mantendrán simples en la primera iteración y se decidirán al diseñar los casos de uso.

## Diseño de aprendizaje

El sistema empezará como un monolito modular NestJS. Los módulos de pedidos, inventario y pagos se comunicarán mediante eventos y puertos bien definidos. Inicialmente se usará transporte local para aprender el flujo; luego se podrá sustituir por un broker sin cambiar las reglas de dominio. No se asumirá que un EventEmitter en memoria proporciona durabilidad o entrega confiable.

La persistencia se introducirá por etapas: primero el flujo y el modelo; luego un event store relacional y proyecciones. La fuente de verdad del pedido será su secuencia de eventos. Las tablas de consulta serán modelos derivados reconstruibles. CQRS no exige separar físicamente las bases de datos, así que el primer diseño puede usar una sola base relacional.

Aplicaremos DDD de forma pragmática: lenguaje del dominio, límites entre módulos, agregados e invariantes que el flujo necesite. No añadiremos capas, patrones tácticos ni abstracciones solo por seguir una receta.

La observabilidad empezará dentro del monolito modular. Correlacionaremos una solicitud con los comandos, eventos y proyecciones que provoca mediante un identificador de correlación y logs estructurados. Mediremos latencia de operaciones y demora de proyección. Las trazas distribuidas quedan como extensión si el sistema llega a cruzar procesos.

El aprendizaje será deliberadamente manual: primero se describen los escenarios y se intenta diseñar o implementar una pieza pequeña; la asistencia se usará para explicar, revisar y desbloquear dudas, no para generar el proyecto completo. Cada decisión tendrá una razón y cada mecanismo nuevo responderá a un fallo o necesidad identificable.

## Fases propuestas

### 1. Brief de dominio y escenarios

Definir actores, comandos, respuestas, eventos, invariantes y escenarios felices y fallidos. Dibujar el flujo antes de implementar.

### 2. Modelo de dominio

Implementar el agregado de pedido, transiciones permitidas y pruebas del dominio, todavía sin broker ni base de datos.

### 3. EDA y módulos NestJS

Separar pedidos, inventario y pagos simulados. Trazar quién publica y quién consume cada evento y distinguir comandos dirigidos de eventos que expresan hechos ocurridos.

### 4. CQRS y proyecciones

Separar handlers de comandos y consultas. Construir vistas de pedido e historial y observar la consistencia eventual.

### 5. Event Sourcing persistente

Persistir eventos con identidad, versión, agregado, secuencia y fecha. Reconstruir el agregado desde su historial y proteger escrituras concurrentes.

### 6. Fiabilidad

Introducir outbox, consumidores idempotentes, reintentos, manejo de mensajes fallidos y reconstrucción de proyecciones. Simular caídas en cada frontera del flujo.

### 7. Concurrencia y observabilidad

Simular dos pedidos que compiten por las últimas unidades y aplicar control de concurrencia en inventario. Añadir métricas básicas de latencia y demora de proyección, además de correlación en logs. Definir objetivos de servicio como ejercicio a partir de mediciones y necesidades del sistema, no como umbrales universales.

### 8. Evaluación de arquitectura

Documentar decisiones, compromisos y qué cambiaría para migrar a un broker distribuido. Evitar microservicios y despliegue distribuido hasta que el aprendizaje de consistencia y fallos esté consolidado.

## Criterios de éxito

- Se puede explicar con un ejemplo concreto la diferencia entre EDA, CQRS y Event Sourcing.
- El estado de un pedido se reconstruye reproduciendo sus eventos.
- Las reglas impiden transiciones de negocio inválidas.
- Los escenarios de reserva rechazada, pago fallido, mensaje duplicado y proyector detenido tienen comportamiento definido y recuperable.
- Las vistas de lectura se pueden borrar y reconstruir desde el historial.
- Se conocen las limitaciones de la solución local y qué garantías requieren almacenamiento y transporte durables.
- Una prueba de concurrencia demuestra que no se sobrevende inventario.
- Una prueba de reserva multi-SKU demuestra que una operación concurrente rechazada no deja stock parcialmente reservado.
- Métricas básicas permiten observar latencia de comandos/consultas y retraso de proyecciones; cualquier SLO queda justificado por el escenario y la línea base medida.
- Cada fase deja una decisión arquitectónica comprensible, no solo código funcional.

## Fuera de alcance inicial

Pagos reales, interfaz de usuario, catálogo completo, autenticación, Kafka/RabbitMQ desde el primer día, microservicios desplegados, Kubernetes y optimización de alto volumen. Se pueden agregar como extensiones cuando exista una pregunta de aprendizaje concreta.

## Forma de trabajo

Avanzaremos una fase a la vez. Antes de cada implementación aclararemos el concepto y el escenario que la motiva; después implementarás una pieza pequeña y revisaremos juntos sus garantías y fallos. Se preferirá que escribas el código y tomes las decisiones con guía, preguntas y revisión; la generación automática de código se limitará a ejemplos pequeños cuando ayuden a explicar una idea. El repo de tareas servirá como referencia para comparar ideas, no como plantilla que debamos replicar literalmente.

## Tono y presentación pública

Aunque el proyecto sirve para aprender, su documentación pública —en especial el README de GitHub— debe tener un tono profesional, directo y técnicamente preciso. Explicará qué resuelve el sistema, qué está implementado y qué sigue en progreso. Evitará tono académico, promesas de producción no demostradas, afirmaciones grandilocuentes y listas de tecnologías añadidas solo para impresionar. Las notas pedagógicas pueden vivir en `docs/`, con explicaciones concretas y útiles para quien lea el código.

## Alcance protegido

La primera versión es un monolito modular con pedidos, inventario y pago simulado, una base relacional y transporte local. Métricas simples, logs y escenarios reproducibles bastan inicialmente. No se implementarán al mismo tiempo un broker, microservicios, tracing distribuido, múltiples bases de datos ni una plataforma de observabilidad. Cada extensión requerirá una motivación de aprendizaje concreta y podrá quedar como fase opcional.
