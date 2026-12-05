const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  includesDiscountsInTargetsLive,
  resolveEventPolicy,
  deliveryIncludesDiscounts
} = require('../utils/companyTargetConfig');
const {
  qualifyingSalesForDeliveryLine,
  qualifyingPacksForDeliveryLine,
  qualifyingSalesForCredit,
  qualifyingPacksForCredit,
  scoreTargetEvents
} = require('./medRepTargetQualifying.service');

const orderItem = { productId: 'p1', tpAtTime: 10000, clinicDiscount: 10, deliveredQty: 12 };
const line = {
  productId: 'p1',
  quantity: 12,
  paidQuantity: 10,
  bonusQuantity: 2,
  linePharmacyNet: 90000,
  tpLineTotal: 120000
};

describe('company target policy', () => {
  it('treats a missing company field as enabled', () => {
    assert.equal(includesDiscountsInTargetsLive(undefined), true);
    assert.equal(includesDiscountsInTargetsLive({}), true);
    assert.equal(includesDiscountsInTargetsLive({ includeDiscountsInTargets: false }), false);
  });

  it('lets a credit snapshot beat the linked delivery and ignores any live flag', () => {
    const delivery = { targetPolicy: { includeDiscountsInTargets: true } };
    assert.equal(resolveEventPolicy({ item: { sourceIncludeDiscountsInTargets: false }, delivery }), false);
    assert.equal(resolveEventPolicy({ item: {}, delivery }), true);
    assert.equal(resolveEventPolicy({ item: {} }), true);
    assert.equal(deliveryIncludesDiscounts({}), true);
  });
});

describe('qualifying delivery lines', () => {
  it('keeps gross TP and physical packs when enabled', () => {
    assert.equal(qualifyingSalesForDeliveryLine(orderItem, line, true), 120000);
    assert.equal(qualifyingPacksForDeliveryLine(line, true), 12);
  });

  it('uses this batch pharmacy net and paid packs when disabled', () => {
    assert.equal(qualifyingSalesForDeliveryLine(orderItem, line, false), 90000);
    assert.equal(qualifyingPacksForDeliveryLine(line, false), 10);
  });

  it('sums partial batches without double-counting the order line', () => {
    const batchA = { quantity: 6, paidQuantity: 6, bonusQuantity: 0, linePharmacyNet: 54000 };
    const batchB = { quantity: 6, paidQuantity: 4, bonusQuantity: 2, linePharmacyNet: 36000 };
    const sum =
      qualifyingSalesForDeliveryLine(orderItem, batchA, false) +
      qualifyingSalesForDeliveryLine(orderItem, batchB, false);
    assert.equal(sum, 90000);
    assert.notEqual(sum, 180000);
  });

  it('scores a legacy delivery without a policy as enabled', () => {
    const order = { medicalRepId: 'rep', status: 'DELIVERED', items: [orderItem] };
    const scored = scoreTargetEvents({
      deliveries: [{ orderId: order, items: [line] }]
    });
    assert.equal(scored.sales, 120000);
    assert.equal(scored.totals.delivered, 12);
  });
});

describe('qualifying returns and amendments', () => {
  it('reverses physical TP and packs for an enabled bonus-only return', () => {
    const item = { productId: 'p1', quantity: 2, paidDelta: 0, bonusDelta: 2, tpAmount: 20000, lineCreditAmount: 0 };
    assert.equal(qualifyingSalesForCredit(orderItem, item, true, 'return'), 20000);
    assert.equal(qualifyingPacksForCredit(item, true, 'return'), 2);
  });

  it('contributes zero sales and packs for a disabled bonus-only return', () => {
    const item = { productId: 'p1', quantity: 2, paidDelta: 0, bonusDelta: 2, tpAmount: 20000, lineCreditAmount: 0 };
    assert.equal(qualifyingSalesForCredit(orderItem, item, false, 'return'), 0);
    assert.equal(qualifyingPacksForCredit(item, false, 'return'), 0);
  });

  it('reverses paid net only for a disabled partial paid return', () => {
    const item = { quantity: 1, paidDelta: 1, bonusDelta: 0, tpAmount: 10000, lineCreditAmount: 9000 };
    assert.equal(qualifyingSalesForCredit(orderItem, item, false, 'return'), 9000);
    assert.equal(qualifyingPacksForCredit(item, false, 'return'), 1);
  });

  it('reverses enabled physical amounts after the company setting would have changed', () => {
    const order = { medicalRepId: 'rep', status: 'DELIVERED', items: [orderItem] };
    const scored = scoreTargetEvents({
      deliveries: [
        {
          orderId: order,
          targetPolicy: { includeDiscountsInTargets: true },
          items: [line]
        }
      ],
      returns: [
        {
          orderId: order,
          items: [
            {
              productId: 'p1',
              quantity: 12,
              paidDelta: 10,
              bonusDelta: 2,
              tpAmount: 120000,
              lineCreditAmount: 90000,
              sourceIncludeDiscountsInTargets: true
            }
          ]
        }
      ]
    });
    assert.equal(scored.sales, 0);
    assert.equal(scored.totals.net, 0);
  });

  it('reverses disabled paid amounts even if a later delivery policy is enabled', () => {
    const order = { medicalRepId: 'rep', status: 'DELIVERED', items: [orderItem] };
    const scored = scoreTargetEvents({
      deliveries: [
        {
          orderId: order,
          targetPolicy: { includeDiscountsInTargets: false },
          items: [line]
        }
      ],
      returns: [
        {
          orderId: order,
          items: [
            {
              productId: 'p1',
              quantity: 12,
              paidDelta: 10,
              bonusDelta: 2,
              tpAmount: 120000,
              lineCreditAmount: 90000,
              sourceIncludeDiscountsInTargets: false
            }
          ]
        }
      ]
    });
    assert.equal(scored.sales, 0);
    assert.equal(scored.totals.net, 0);
  });

  it('scores a credit with no snapshot and no source delivery as enabled', () => {
    const order = { medicalRepId: 'rep', status: 'DELIVERED', items: [orderItem] };
    const scored = scoreTargetEvents({
      returns: [
        {
          orderId: order,
          items: [{ productId: 'p1', quantity: 2, tpAmount: 20000 }]
        }
      ]
    });
    assert.equal(scored.sales, -20000);
    assert.equal(scored.totals.returned, 2);
  });

  it('uses the source delivery freeze for a quantity-reduction amendment', () => {
    const order = { medicalRepId: 'rep', status: 'DELIVERED', items: [orderItem] };
    const bonusOnly = scoreTargetEvents({
      amendments: [
        {
          orderId: order,
          items: [
            {
              productId: 'p1',
              deltaQty: 2,
              paidDelta: 0,
              bonusDelta: 2,
              tpDelta: 20000,
              lineCreditAmount: 0,
              sourceIncludeDiscountsInTargets: false
            }
          ]
        }
      ]
    });
    assert.equal(bonusOnly.sales, 0);
    assert.equal(bonusOnly.totals.amended, 0);

    const enabled = scoreTargetEvents({
      amendments: [
        {
          orderId: order,
          items: [
            {
              productId: 'p1',
              deltaQty: 2,
              paidDelta: 0,
              bonusDelta: 2,
              tpDelta: 20000,
              sourceIncludeDiscountsInTargets: true
            }
          ]
        }
      ]
    });
    assert.equal(enabled.sales, -20000);
    assert.equal(enabled.totals.amended, 2);
  });
});
