/** Clase base para los errores propios del dominio de pedidos. */
export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** Indica que los datos de un comando sobre el pedido no son válidos. */
export class InvalidOrderError extends DomainError {}

/** Indica que los eventos persistidos no permiten reconstruir un pedido válido. */
export class InvalidOrderHistoryError extends DomainError {}

/** Indica que el pedido no puede pasar al estado pedido desde su estado actual. */
export class InvalidOrderTransitionError extends DomainError {}

/** Representa un producto y la cantidad solicitada en un pedido. */
export type OrderItem = Readonly<{
  sku: string;
  quantity: number;
}>;

/** Estados del ciclo de vida cubiertos por el modelo actual de eventos. */
export type OrderStatus =
  | 'PENDING_INVENTORY'
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'REJECTED'
  | 'CANCELLATION_PENDING'
  | 'CANCELLED';

/** Motivos de negocio por los que Inventario puede rechazar una reserva. */
export type InventoryRejectionCode = 'INSUFFICIENT_STOCK' | 'UNKNOWN_SKU';

const inventoryRejectionCodes = new Set<InventoryRejectionCode>([
  'INSUFFICIENT_STOCK',
  'UNKNOWN_SKU',
]);

/** Motivos de negocio por los que Pagos puede rechazar la autorización simulada. */
export type PaymentRejectionCode = 'INSUFFICIENT_FUNDS' | 'PAYMENT_DECLINED';

const paymentRejectionCodes = new Set<PaymentRejectionCode>([
  'INSUFFICIENT_FUNDS',
  'PAYMENT_DECLINED',
]);

/** Metadatos que comparten todos los eventos del pedido. */
type EventMetadata = Readonly<{
  eventId: string;
  orderId: string;
  version: number;
  occurredAt: string;
}>;

/**
 * Registra que el módulo de Pedidos aceptó la solicitud de creación.
 *
 * @remarks
 * Este evento no implica que el inventario esté reservado ni que el pago esté
 * autorizado; ambos son pasos posteriores e independientes.
 */
export type OrderPlaced = Readonly<
  EventMetadata & {
    type: 'OrderPlaced';
    customerId: string;
    items: readonly OrderItem[];
  }
>;

/** Registra que Inventario reservó todas las unidades solicitadas. */
export type InventoryReserved = Readonly<
  EventMetadata & {
    type: 'InventoryReserved';
    reservationId: string;
  }
>;

/**
 * Registra que Inventario rechazó la reserva completa.
 *
 * @remarks
 * En este caso no debe haber quedado reservado parcialmente ningún SKU.
 */
export type InventoryReservationRejected = Readonly<
  EventMetadata & {
    type: 'InventoryReservationRejected';
    reasonCode: InventoryRejectionCode;
  }
>;

/**
 * Registra que Pagos autorizó el pago simulado del pedido.
 *
 * @remarks
 * Con la reserva ya aceptada, este hecho basta para confirmar el pedido.
 */
export type PaymentAuthorized = Readonly<
  EventMetadata & {
    type: 'PaymentAuthorized';
    authorizationId: string;
  }
>;

/**
 * Registra que Pagos rechazó la autorización simulada del pedido.
 *
 * @remarks
 * La reserva de inventario sigue vigente: el pedido queda pendiente de que
 * Inventario la libere antes de considerarse cancelado.
 */
export type PaymentAuthorizationRejected = Readonly<
  EventMetadata & {
    type: 'PaymentAuthorizationRejected';
    reasonCode: PaymentRejectionCode;
  }
>;

/**
 * Registra que Inventario liberó la reserva del pedido.
 *
 * @remarks
 * Cierra la compensación iniciada por el rechazo del pago: la reserva no se
 * borra del historial, se registra un hecho posterior que la revierte.
 */
export type InventoryReservationReleased = Readonly<
  EventMetadata & {
    type: 'InventoryReservationReleased';
    reservationId: string;
  }
>;

/** Eventos de dominio que el agregado de Pedido soporta actualmente. */
export type OrderEvent =
  | OrderPlaced
  | InventoryReserved
  | InventoryReservationRejected
  | PaymentAuthorized
  | PaymentAuthorizationRejected
  | InventoryReservationReleased;

/**
 * Aplica `Omit` a cada miembro de la unión por separado.
 *
 * @remarks
 * Un `Omit` normal sobre una unión conserva solo las propiedades comunes y
 * pierde las propias de cada evento, como `customerId` o `reservationId`.
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

/** Evento tal como lo construye un comando, antes de recibir sus metadatos. */
type NewOrderEvent = DistributiveOmit<OrderEvent, keyof EventMetadata>;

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

/** Estado interno del pedido, derivado exclusivamente de sus eventos. */
type OrderState = Readonly<{
  customerId: string;
  items: readonly OrderItem[];
  status: OrderStatus;
  reservationId: string | null;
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
 *
 * Los comandos validan las reglas de negocio, `apply` solo muta el estado y
 * `fromHistory` valida que el historial persistido esté bien formado.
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
   *
   * @remarks
   * Aquí verifico la integridad del historial, no las reglas de negocio: un
   * evento guardado es un hecho ocurrido y siempre debe poder reaplicarse.
   */
  static fromHistory(
    id: string,
    history: readonly OrderEvent[],
  ): OrderAggregate {
    const orderId = id.trim();

    if (!orderId) {
      throw new InvalidOrderHistoryError('Order ID is required');
    }

    if (history[0]?.type !== 'OrderPlaced') {
      throw new InvalidOrderHistoryError(
        'Order history must begin with OrderPlaced',
      );
    }

    const order = new OrderAggregate(orderId);

    for (const event of history) {
      if (event.orderId !== orderId) {
        throw new InvalidOrderHistoryError(
          `Event order ID ${event.orderId} does not match ${orderId}`,
        );
      }

      if (event.version !== order.currentVersion + 1) {
        throw new InvalidOrderHistoryError(
          `Expected event version ${order.currentVersion + 1}, received ${event.version}`,
        );
      }

      if (event.type === 'OrderPlaced' && order.currentVersion !== 0) {
        throw new InvalidOrderHistoryError('OrderPlaced can only appear once');
      }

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

  /** Identificador de la reserva aceptada, o `null` si aún no hay una. */
  get reservationId(): string | null {
    return this.requireState().reservationId;
  }

  /**
   * Registro en el pedido que Inventario reservó todas las unidades.
   *
   * @param reservationId - Identificador de la reserva creada por Inventario.
   * @param dependencies - Reloj y generador de identificadores proporcionados por la aplicación.
   * @throws {InvalidOrderTransitionError} Si el pedido no espera respuesta de Inventario.
   * @throws {InvalidOrderError} Si el identificador de la reserva está vacío.
   */
  registerInventoryReserved(
    reservationId: string,
    dependencies: OrderDependencies,
  ): void {
    this.ensureStatus('PENDING_INVENTORY');

    if (!reservationId.trim()) {
      throw new InvalidOrderError('Reservation ID is required');
    }

    this.record(
      {
        type: 'InventoryReserved',
        reservationId: reservationId.trim(),
      },
      dependencies,
    );
  }

  /**
   * Registro en el pedido que Inventario rechazó la reserva completa.
   *
   * @param reasonCode - Motivo de negocio devuelto por Inventario.
   * @param dependencies - Reloj y generador de identificadores proporcionados por la aplicación.
   * @throws {InvalidOrderTransitionError} Si el pedido no espera respuesta de Inventario.
   */
  registerInventoryRejected(
    reasonCode: InventoryRejectionCode,
    dependencies: OrderDependencies,
  ): void {
    this.ensureStatus('PENDING_INVENTORY');

    this.record(
      {
        type: 'InventoryReservationRejected',
        reasonCode,
      },
      dependencies,
    );
  }

  /**
   * Registro en el pedido que Pagos autorizó el pago y lo confirmo.
   *
   * @param authorizationId - Identificador de la autorización emitida por Pagos.
   * @param dependencies - Reloj y generador de identificadores proporcionados por la aplicación.
   * @throws {InvalidOrderTransitionError} Si el pedido no espera respuesta de Pagos.
   * @throws {InvalidOrderError} Si el identificador de la autorización está vacío.
   */
  registerPaymentAuthorized(
    authorizationId: string,
    dependencies: OrderDependencies,
  ): void {
    this.ensureStatus('PENDING_PAYMENT');

    if (!authorizationId.trim()) {
      throw new InvalidOrderError('Authorization ID is required');
    }

    this.record(
      {
        type: 'PaymentAuthorized',
        authorizationId: authorizationId.trim(),
      },
      dependencies,
    );
  }

  /**
   * Registro en el pedido que Pagos rechazó la autorización e inicio la cancelación.
   *
   * @param reasonCode - Motivo de negocio devuelto por Pagos.
   * @param dependencies - Reloj y generador de identificadores proporcionados por la aplicación.
   * @throws {InvalidOrderTransitionError} Si el pedido no espera respuesta de Pagos.
   * @throws {InvalidOrderError} Si el motivo no es uno de los códigos conocidos.
   *
   * @remarks
   * El pedido conserva su `reservationId`: la aplicación lo necesita para
   * pedir a Inventario que libere la reserva (compensación).
   */
  registerPaymentRejected(
    reasonCode: PaymentRejectionCode,
    dependencies: OrderDependencies,
  ): void {
    this.ensureStatus('PENDING_PAYMENT');

    if (!paymentRejectionCodes.has(reasonCode)) {
      throw new InvalidOrderError('Unknown payment rejection reason code');
    }

    this.record(
      {
        type: 'PaymentAuthorizationRejected',
        reasonCode,
      },
      dependencies,
    );
  }

  /**
   * Registro que Inventario liberó la reserva y cancelo el pedido.
   *
   * @param reservationId - Identificador de la reserva liberada por Inventario.
   * @param dependencies - Reloj y generador de identificadores proporcionados por la aplicación.
   * @throws {InvalidOrderTransitionError} Si el pedido no espera la liberación de su reserva.
   * @throws {InvalidOrderError} Si la reserva liberada no es la que tiene el pedido.
   */
  registerInventoryReleased(
    reservationId: string,
    dependencies: OrderDependencies,
  ): void {
    this.ensureStatus('CANCELLATION_PENDING');

    const releasedReservationId = reservationId.trim();

    if (releasedReservationId !== this.reservationId) {
      throw new InvalidOrderError(
        `Released reservation ${releasedReservationId} does not match ${this.reservationId}`,
      );
    }

    this.record(
      {
        type: 'InventoryReservationReleased',
        reservationId: releasedReservationId,
      },
      dependencies,
    );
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

  /** Impide ejecutar una transición si el pedido no está en el estado esperado. */
  private ensureStatus(expected: OrderStatus): void {
    const state = this.requireState();

    if (state.status !== expected) {
      throw new InvalidOrderTransitionError(
        `Expected order status ${expected}, received ${state.status}`,
      );
    }
  }

  /** Completa los metadatos del evento, lo aplica y lo deja pendiente de guardar. */
  private record(
    event: NewOrderEvent,
    dependencies: OrderDependencies,
  ): void {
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

  /**
   * Cambia el estado del agregado según el evento recibido.
   *
   * @remarks
   * No valido reglas de negocio aquí, porque este método también reconstruye
   * eventos históricos que ya ocurrieron.
   */
  private apply(event: OrderEvent): void {
    switch (event.type) {
      case 'OrderPlaced': {
        if (this.state !== null || event.version !== 1) {
          throw new InvalidOrderHistoryError(
            'OrderPlaced must be the first and only placement event',
          );
        }

        this.state = {
          customerId: event.customerId,
          items: normalizeItems(event.items),
          status: 'PENDING_INVENTORY',
          reservationId: null,
        };
        break;
      }

      case 'InventoryReserved': {
        const state = this.state;

        if (state === null) {
          throw new InvalidOrderHistoryError(
            'Order history must begin with OrderPlaced',
          );
        }

        if (state.status !== 'PENDING_INVENTORY') {
          throw new InvalidOrderHistoryError(
            'Inventory can only be reserved while the order awaits inventory',
          );
        }

        if (!event.reservationId.trim()) {
          throw new InvalidOrderHistoryError(
            'InventoryReserved requires a reservation ID',
          );
        }

        this.state = {
          ...state,
          status: 'PENDING_PAYMENT',
          reservationId: event.reservationId.trim(),
        };
        break;
      }

      case 'InventoryReservationRejected': {
        const state = this.state;

        if (state === null) {
          throw new InvalidOrderHistoryError(
            'Order history must begin with OrderPlaced',
          );
        }

        if (state.status !== 'PENDING_INVENTORY') {
          throw new InvalidOrderHistoryError(
            'Inventory can only be rejected while the order awaits inventory',
          );
        }

        if (!inventoryRejectionCodes.has(event.reasonCode)) {
          throw new InvalidOrderHistoryError(
            'Inventory rejection event has an unknown reason code',
          );
        }

        this.state = {
          ...state,
          status: 'REJECTED',
        };
        break;
      }

      case 'PaymentAuthorized': {
        const state = this.state;

        if (state === null) {
          throw new InvalidOrderHistoryError(
            'Order history must begin with OrderPlaced',
          );
        }

        if (state.status !== 'PENDING_PAYMENT') {
          throw new InvalidOrderHistoryError(
            'Payment can only be authorized while the order awaits payment',
          );
        }

        if (!event.authorizationId.trim()) {
          throw new InvalidOrderHistoryError(
            'PaymentAuthorized requires an authorization ID',
          );
        }

        this.state = {
          ...state,
          status: 'CONFIRMED',
        };
        break;
      }

      case 'PaymentAuthorizationRejected': {
        const state = this.state;

        if (state === null) {
          throw new InvalidOrderHistoryError(
            'Order history must begin with OrderPlaced',
          );
        }

        if (state.status !== 'PENDING_PAYMENT') {
          throw new InvalidOrderHistoryError(
            'Payment can only be rejected while the order awaits payment',
          );
        }

        if (!paymentRejectionCodes.has(event.reasonCode)) {
          throw new InvalidOrderHistoryError(
            'Payment rejection event has an unknown reason code',
          );
        }

        this.state = {
          ...state,
          status: 'CANCELLATION_PENDING',
        };
        break;
      }

      case 'InventoryReservationReleased': {
        const state = this.state;

        if (state === null) {
          throw new InvalidOrderHistoryError(
            'Order history must begin with OrderPlaced',
          );
        }

        if (state.status !== 'CANCELLATION_PENDING') {
          throw new InvalidOrderHistoryError(
            'Inventory can only be released while the order awaits cancellation',
          );
        }

        if (event.reservationId.trim() !== state.reservationId) {
          throw new InvalidOrderHistoryError(
            'Released reservation does not match the reserved one',
          );
        }

        this.state = {
          ...state,
          status: 'CANCELLED',
        };
        break;
      }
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
