/** Clase base para los errores propios del dominio de pedidos. */
export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** Indica que los datos del comando para crear un pedido no son válidos. */
export class InvalidOrderError extends DomainError {}

/** Indica que los eventos persistidos no permiten reconstruir un pedido válido. */
export class InvalidOrderHistoryError extends DomainError {}

/** Representa un producto y la cantidad solicitada en un pedido. */
export type OrderItem = Readonly<{
  sku: string;
  quantity: number;
}>;

/** Estado del ciclo de vida cubierto por el modelo actual de eventos. */
export type OrderStatus = 'PENDING_INVENTORY';

/**
 * Registra que el módulo de Pedidos aceptó la solicitud de creación.
 *
 * @remarks
 * Este evento no implica que el inventario esté reservado ni que el pago esté
 * autorizado; ambos son pasos posteriores e independientes.
 */
export type OrderPlaced = Readonly<{
  type: 'OrderPlaced';
  eventId: string;
  orderId: string;
  version: number;
  occurredAt: string;
  customerId: string;
  items: readonly OrderItem[];
}>;

/** Eventos de dominio que el agregado de Pedido soporta actualmente. */
export type OrderEvent = OrderPlaced;

type EventMetadataKeys = 'eventId' | 'orderId' | 'version' | 'occurredAt';
type NewOrderEvent = Omit<OrderEvent, EventMetadataKeys>;

/** Dependencias que la aplicación proporciona para mantener determinista el dominio. */
export type OrderDependencies = Readonly<{
  now: () => Date;
  newId: () => string;
}>;

/** Datos necesarios para solicitar la creación de un pedido. */
export type PlaceOrderCommand = Readonly<{
  orderId: string;
  customerId: string;
  items: readonly OrderItem[];
}>;

type OrderState = Readonly<{
  customerId: string;
  items: readonly OrderItem[];
  status: OrderStatus;
}>;

function assertValidPlaceOrder(command: PlaceOrderCommand): void {
  if (!command.orderId.trim()) {
    throw new InvalidOrderError('Order ID is required');
  }

  if (!command.customerId.trim()) {
    throw new InvalidOrderError('Customer ID is required');
  }

  if (command.items.length === 0) {
    throw new InvalidOrderError('At least one item is required');
  }

  const seenSkus = new Set<string>();

  for (const item of command.items) {
    const sku = item.sku.trim();

    if (!sku) {
      throw new InvalidOrderError('Item SKU is required');
    }

    if (seenSkus.has(sku)) {
      throw new InvalidOrderError('Duplicate item SKU found');
    }

    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new InvalidOrderError(
        'Item quantity must be a positive integer',
      );
    }

    seenSkus.add(sku);
  }
}

function normalizeItems(items: readonly OrderItem[]): readonly OrderItem[] {
  return Object.freeze(
    items.map((item) =>
      Object.freeze({
        sku: item.sku.trim(),
        quantity: item.quantity,
      }),
    ),
  );
}

/**
 * Reconstruye y valida el estado del pedido aplicando sus eventos de dominio.
 *
 * @remarks
 * Mantengo este agregado independiente de persistencia y transporte para que
 * sus reglas se puedan entender y ejecutar sin infraestructura. Los eventos
 * nuevos quedan pendientes hasta que la capa de aplicación los guarde.
 */
export class OrderAggregate {
  private state: OrderState | null = null;
  private currentVersion = 0;
  private pendingEvents: OrderEvent[] = [];

  private constructor(public readonly id: string) {}

  /**
   * Aquí valido la solicitud y registro `OrderPlaced` como evento pendiente.
   *
   * @param command - Identificador del pedido, cliente e ítems solicitados.
   * @param dependencies - Reloj y generador de identificadores proporcionados por la aplicación.
   * @returns El agregado nuevo con su primer evento pendiente.
   * @throws {InvalidOrderError} Si el comando incumple las reglas de entrada.
   */
  static place(
    command: PlaceOrderCommand,
    dependencies: OrderDependencies,
  ): OrderAggregate {
    assertValidPlaceOrder(command);

    const orderId = command.orderId.trim();
    const order = new OrderAggregate(orderId);

    order.record(
      {
        type: 'OrderPlaced',
        customerId: command.customerId.trim(),
        items: normalizeItems(command.items),
      },
      dependencies,
    );

    return order;
  }

  /**
   * Uso el historial persistido para reconstruir el estado del pedido en orden.
   *
   * @param id - Identificador del pedido que se va a reconstruir.
   * @param history - Eventos persistidos y ordenados por versión del agregado.
   * @returns El agregado reconstruido, sin eventos pendientes.
   * @throws {InvalidOrderHistoryError} Si el identificador o la secuencia no son válidos.
   */
  static fromHistory(
    id: string,
    history: readonly OrderEvent[],
  ): OrderAggregate {
    const orderId = id.trim();

    if (!orderId) {
      throw new InvalidOrderHistoryError('Order ID is required');
    }

    if (history.length === 0) {
      throw new InvalidOrderHistoryError('Order history cannot be empty');
    }

    const order = new OrderAggregate(orderId);

    for (const event of history) {
      order.apply(event);
    }

    return order;
  }

  /** Versión actual, derivada del último evento aplicado. */
  get version(): number {
    return this.currentVersion;
  }

  /** Estado actual del pedido, derivado de su historial de eventos. */
  get status(): OrderStatus {
    return this.requireState().status;
  }

  /** Identificador del cliente que realizó el pedido. */
  get customerId(): string {
    return this.requireState().customerId;
  }

  /** Ítems solicitados al crear el pedido. */
  get items(): readonly OrderItem[] {
    return this.requireState().items;
  }

  /**
   * Devuelve y limpia los eventos generados desde la creación o llamada anterior.
   *
   * @remarks
   * Al extraerlos, limpio la lista pendiente en memoria; no los persisto aquí.
   * Dejo esa responsabilidad en las capas de aplicación e infraestructura.
   */
  pullEvents(): readonly OrderEvent[] {
    const events = Object.freeze([...this.pendingEvents]);
    this.pendingEvents = [];
    return events;
  }

  private record(event: NewOrderEvent, dependencies: OrderDependencies): void {
    const fullEvent: OrderEvent = {
      ...event,
      eventId: dependencies.newId(),
      orderId: this.id,
      version: this.currentVersion + 1,
      occurredAt: dependencies.now().toISOString(),
    };

    this.apply(fullEvent);
    this.pendingEvents.push(fullEvent);
  }

  private apply(event: OrderEvent): void {
    if (event.orderId !== this.id) {
      throw new InvalidOrderHistoryError(
        `Event order ID ${event.orderId} does not match aggregate ID ${this.id}`,
      );
    }

    if (event.version !== this.currentVersion + 1) {
      throw new InvalidOrderHistoryError(
        `Expected event version ${this.currentVersion + 1}, received ${event.version}`,
      );
    }

    switch (event.type) {
      case 'OrderPlaced':
        if (this.state !== null) {
          throw new InvalidOrderHistoryError(
            'OrderPlaced can only be applied once',
          );
        }

        this.state = {
          customerId: event.customerId,
          items: normalizeItems(event.items),
          status: 'PENDING_INVENTORY',
        };
        break;
    }

    this.currentVersion = event.version;
  }

  private requireState(): OrderState {
    if (this.state === null) {
      throw new Error('Order state is not initialized');
    }

    return this.state;
  }
}
