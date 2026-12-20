import { describe, expect, it } from 'vitest';
import {
  InvalidOrderError,
  InvalidOrderHistoryError,
  InvalidOrderTransitionError,
  InventoryReservationRejected,
  InventoryReservationReleased,
  InventoryReserved,
  OrderAggregate,
  OrderPlaced,
  OrderDependencies,
  PaymentAuthorizationRejected,
  PaymentRejectionCode,
  PlaceOrderCommand,
} from '../../src/orders/domain/order.aggregate.js';

const fixedTime = new Date('2026-12-11T15:00:00.000Z');

function createDependencies(): OrderDependencies {
  let eventNumber = 0;

  return {
    now: () => fixedTime,
    newId: () => `event-${++eventNumber}`,
  };
}

function createPlaceOrderCommand(): PlaceOrderCommand {
  return {
    orderId: 'order-1',
    customerId: 'customer-1',
    items: [
      { sku: 'SKU-1', quantity: 2 },
      { sku: 'SKU-2', quantity: 1 },
    ],
  };
}

function createOrder(dependencies: OrderDependencies): OrderAggregate {
  return OrderAggregate.place(createPlaceOrderCommand(), dependencies);
}

function createOrderAwaitingCancellation(
  dependencies: OrderDependencies,
): OrderAggregate {
  const order = createOrder(dependencies);
  order.registerInventoryReserved('reservation-1', dependencies);
  order.registerPaymentRejected('INSUFFICIENT_FUNDS', dependencies);
  return order;
}

describe('OrderAggregate', () => {
  it('places an order and records the first event', () => {
    const order = createOrder(createDependencies());

    expect(order.id).toBe('order-1');
    expect(order.customerId).toBe('customer-1');
    expect(order.status).toBe('PENDING_INVENTORY');
    expect(order.version).toBe(1);
    expect(order.items).toEqual([
      { sku: 'SKU-1', quantity: 2 },
      { sku: 'SKU-2', quantity: 1 },
    ]);

    expect(order.pullEvents()).toMatchObject([
      {
        type: 'OrderPlaced',
        eventId: 'event-1',
        orderId: 'order-1',
        version: 1,
        customerId: 'customer-1',
      },
    ]);
    expect(order.pullEvents()).toEqual([]);
  });

  it('moves to pending payment when inventory accepts the reservation', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);

    order.registerInventoryReserved('reservation-1', dependencies);

    expect(order.status).toBe('PENDING_PAYMENT');
    expect(order.reservationId).toBe('reservation-1');
    expect(order.version).toBe(2);
    expect(order.pullEvents().map((event) => event.type)).toEqual([
      'OrderPlaced',
      'InventoryReserved',
    ]);
  });

  it('rejects the order when inventory rejects the reservation', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);

    order.registerInventoryRejected('INSUFFICIENT_STOCK', dependencies);

    expect(order.status).toBe('REJECTED');
    expect(order.reservationId).toBeNull();
    expect(order.version).toBe(2);
    expect(order.pullEvents().map((event) => event.type)).toEqual([
      'OrderPlaced',
      'InventoryReservationRejected',
    ]);
  });

  it('does not accept a second inventory result after the order is rejected', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);

    order.registerInventoryRejected('INSUFFICIENT_STOCK', dependencies);

    expect(() =>
      order.registerInventoryReserved('reservation-1', dependencies),
    ).toThrow(InvalidOrderTransitionError);
  });

  it('confirms the order when payment is authorized after the reservation', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);
    order.registerInventoryReserved('reservation-1', dependencies);

    order.registerPaymentAuthorized('authorization-1', dependencies);

    expect(order.status).toBe('CONFIRMED');
    expect(order.version).toBe(3);
    expect(order.pullEvents().map((event) => event.type)).toEqual([
      'OrderPlaced',
      'InventoryReserved',
      'PaymentAuthorized',
    ]);
  });

  it('does not authorize payment while the order awaits inventory', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);

    expect(() =>
      order.registerPaymentAuthorized('authorization-1', dependencies),
    ).toThrow(InvalidOrderTransitionError);
    expect(order.status).toBe('PENDING_INVENTORY');
  });

  it('does not confirm an order that inventory already rejected', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);
    order.registerInventoryRejected('INSUFFICIENT_STOCK', dependencies);

    expect(() =>
      order.registerPaymentAuthorized('authorization-1', dependencies),
    ).toThrow(InvalidOrderTransitionError);
    expect(order.status).toBe('REJECTED');
  });

  it('rebuilds a confirmed order from its event history', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);
    order.registerInventoryReserved('reservation-1', dependencies);
    order.registerPaymentAuthorized('authorization-1', dependencies);
    const history = order.pullEvents();

    const rebuiltOrder = OrderAggregate.fromHistory('order-1', history);

    expect(history.map((event) => event.type)).toEqual([
      'OrderPlaced',
      'InventoryReserved',
      'PaymentAuthorized',
    ]);
    expect(rebuiltOrder.status).toBe('CONFIRMED');
    expect(rebuiltOrder.reservationId).toBe('reservation-1');
    expect(rebuiltOrder.version).toBe(3);
    expect(rebuiltOrder.pullEvents()).toEqual([]);
  });

  it('starts the cancellation when payment is rejected after the reservation', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);
    order.registerInventoryReserved('reservation-1', dependencies);

    order.registerPaymentRejected('INSUFFICIENT_FUNDS', dependencies);

    expect(order.status).toBe('CANCELLATION_PENDING');
    expect(order.version).toBe(3);
    expect(order.reservationId).toBe('reservation-1');
    expect(order.pullEvents().map((event) => event.type)).toEqual([
      'OrderPlaced',
      'InventoryReserved',
      'PaymentAuthorizationRejected',
    ]);
  });

  it('does not reject payment while the order awaits inventory', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);

    expect(() =>
      order.registerPaymentRejected('PAYMENT_DECLINED', dependencies),
    ).toThrow(InvalidOrderTransitionError);
    expect(order.status).toBe('PENDING_INVENTORY');
  });

  it('does not reject payment for an order that is already confirmed', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);
    order.registerInventoryReserved('reservation-1', dependencies);
    order.registerPaymentAuthorized('authorization-1', dependencies);

    expect(() =>
      order.registerPaymentRejected('PAYMENT_DECLINED', dependencies),
    ).toThrow(InvalidOrderTransitionError);
    expect(order.status).toBe('CONFIRMED');
  });

  it('rebuilds an order awaiting cancellation from its event history', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);
    order.registerInventoryReserved('reservation-1', dependencies);
    order.registerPaymentRejected('INSUFFICIENT_FUNDS', dependencies);
    const history = order.pullEvents();

    const rebuiltOrder = OrderAggregate.fromHistory('order-1', history);

    expect(rebuiltOrder.status).toBe('CANCELLATION_PENDING');
    expect(rebuiltOrder.reservationId).toBe('reservation-1');
    expect(rebuiltOrder.version).toBe(3);
    expect(rebuiltOrder.pullEvents()).toEqual([]);
  });

  it('rejects a history with an unknown payment rejection reason code', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);
    order.registerInventoryReserved('reservation-1', dependencies);
    const corruptedEvent: PaymentAuthorizationRejected = {
      type: 'PaymentAuthorizationRejected',
      eventId: 'event-3',
      orderId: 'order-1',
      version: 3,
      occurredAt: fixedTime.toISOString(),
      reasonCode: 'CARD_EXPLODED' as PaymentRejectionCode,
    };

    expect(() =>
      OrderAggregate.fromHistory('order-1', [
        ...order.pullEvents(),
        corruptedEvent,
      ]),
    ).toThrow(InvalidOrderHistoryError);
  });

  it('cancels the order when inventory releases the reservation', () => {
    const dependencies = createDependencies();
    const order = createOrderAwaitingCancellation(dependencies);

    order.registerInventoryReleased('reservation-1', dependencies);

    expect(order.status).toBe('CANCELLED');
    expect(order.version).toBe(4);
    expect(order.pullEvents().map((event) => event.type)).toEqual([
      'OrderPlaced',
      'InventoryReserved',
      'PaymentAuthorizationRejected',
      'InventoryReservationReleased',
    ]);
  });

  it('does not release the reservation while the order awaits payment', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);
    order.registerInventoryReserved('reservation-1', dependencies);

    expect(() =>
      order.registerInventoryReleased('reservation-1', dependencies),
    ).toThrow(InvalidOrderTransitionError);
    expect(order.status).toBe('PENDING_PAYMENT');
  });

  it('does not release a reservation different from the reserved one', () => {
    const dependencies = createDependencies();
    const order = createOrderAwaitingCancellation(dependencies);

    expect(() =>
      order.registerInventoryReleased('reservation-2', dependencies),
    ).toThrow(InvalidOrderError);
    expect(order.status).toBe('CANCELLATION_PENDING');
  });

  it('does not confirm or release again an order that is already cancelled', () => {
    const dependencies = createDependencies();
    const order = createOrderAwaitingCancellation(dependencies);
    order.registerInventoryReleased('reservation-1', dependencies);

    expect(() =>
      order.registerPaymentAuthorized('authorization-1', dependencies),
    ).toThrow(InvalidOrderTransitionError);
    expect(() =>
      order.registerInventoryReleased('reservation-1', dependencies),
    ).toThrow(InvalidOrderTransitionError);
    expect(order.status).toBe('CANCELLED');
    expect(order.version).toBe(4);
  });

  it('rebuilds a cancelled order from its event history', () => {
    const dependencies = createDependencies();
    const order = createOrderAwaitingCancellation(dependencies);
    order.registerInventoryReleased('reservation-1', dependencies);
    const history = order.pullEvents();

    const rebuiltOrder = OrderAggregate.fromHistory('order-1', history);

    expect(history).toHaveLength(4);
    expect(rebuiltOrder.status).toBe('CANCELLED');
    expect(rebuiltOrder.reservationId).toBe('reservation-1');
    expect(rebuiltOrder.version).toBe(4);
    expect(rebuiltOrder.pullEvents()).toEqual([]);
  });

  it('rejects a history that releases a different reservation', () => {
    const dependencies = createDependencies();
    const order = createOrderAwaitingCancellation(dependencies);
    const mismatchedRelease: InventoryReservationReleased = {
      type: 'InventoryReservationReleased',
      eventId: 'event-4',
      orderId: 'order-1',
      version: 4,
      occurredAt: fixedTime.toISOString(),
      reservationId: 'reservation-2',
    };

    expect(() =>
      OrderAggregate.fromHistory('order-1', [
        ...order.pullEvents(),
        mismatchedRelease,
      ]),
    ).toThrow(InvalidOrderHistoryError);
  });

  it('rebuilds the current state from a valid event history', () => {
    const dependencies = createDependencies();
    const order = createOrder(dependencies);
    order.registerInventoryReserved('reservation-1', dependencies);
    const history = order.pullEvents();

    const rebuiltOrder = OrderAggregate.fromHistory('order-1', history);

    expect(rebuiltOrder.status).toBe('PENDING_PAYMENT');
    expect(rebuiltOrder.reservationId).toBe('reservation-1');
    expect(rebuiltOrder.version).toBe(2);
    expect(rebuiltOrder.pullEvents()).toEqual([]);
  });

  it('rejects a history with contradictory inventory outcomes', () => {
    const placedEvent: OrderPlaced = {
      type: 'OrderPlaced',
      eventId: 'event-1',
      orderId: 'order-1',
      version: 1,
      occurredAt: fixedTime.toISOString(),
      customerId: 'customer-1',
      items: [{ sku: 'SKU-1', quantity: 2 }],
    };
    const reservedEvent: InventoryReserved = {
      type: 'InventoryReserved',
      eventId: 'event-2',
      orderId: 'order-1',
      version: 2,
      occurredAt: fixedTime.toISOString(),
      reservationId: 'reservation-1',
    };
    const rejectedEvent: InventoryReservationRejected = {
      type: 'InventoryReservationRejected',
      eventId: 'event-3',
      orderId: 'order-1',
      version: 3,
      occurredAt: fixedTime.toISOString(),
      reasonCode: 'INSUFFICIENT_STOCK',
    };

    expect(() =>
      OrderAggregate.fromHistory('order-1', [
        placedEvent,
        reservedEvent,
        rejectedEvent,
      ]),
    ).toThrow(InvalidOrderHistoryError);
  });

  it('rejects an order with a non-positive item quantity', () => {
    const command: PlaceOrderCommand = {
      ...createPlaceOrderCommand(),
      items: [{ sku: 'SKU-1', quantity: 0 }],
    };

    expect(() =>
      OrderAggregate.place(command, createDependencies()),
    ).toThrow(InvalidOrderError);
  });
});
