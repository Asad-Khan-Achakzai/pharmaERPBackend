/**
 * Employee target achievement only.
 * Does not feed dashboard Gross TP (`computeDashboardNetGrossSalesTp`).
 * Each delivery/return/amendment is scored from the policy frozen on that delivery.
 */
const DeliveryRecord = require('../models/DeliveryRecord');
const ReturnRecord = require('../models/ReturnRecord');
const OrderAmendment = require('../models/OrderAmendment');
const { roundPKR } = require('../utils/currency');
const { isOrderFullyCredited, grossTpForDeliveryLine } = require('./tpSalesRollup.service');
const { deliveryIncludesDiscounts, resolveEventPolicy } = require('../utils/companyTargetConfig');

const nd = { $ne: true };

const orderItemFor = (order, productId) =>
  (order?.items || []).find((i) => String(i.productId) === String(productId));

const qualifyingSalesForDeliveryLine = (orderItem, line, includeDiscounts) => {
  if (includeDiscounts !== false) return grossTpForDeliveryLine(orderItem, line);
  if (line?.linePharmacyNet != null && Number.isFinite(Number(line.linePharmacyNet))) {
    return roundPKR(Number(line.linePharmacyNet));
  }
  const paidQty =
    line?.paidQuantity != null ? Number(line.paidQuantity) || 0 : Number(line?.quantity) || 0;
  const tp = Number(orderItem?.tpAtTime);
  const clinic = Number(orderItem?.clinicDiscount) || 0;
  if (Number.isFinite(tp) && tp >= 0) return roundPKR(tp * paidQty * (1 - clinic / 100));
  return 0;
};

const qualifyingPacksForDeliveryLine = (line, includeDiscounts) => {
  const physical = Number(line?.quantity) || 0;
  if (includeDiscounts !== false) return physical;
  if (line?.paidQuantity != null) return Number(line.paidQuantity) || 0;
  return physical;
};

const qualifyingSalesForCredit = (orderItem, item, includeDiscounts, kind) => {
  if (includeDiscounts !== false) {
    if (kind === 'amendment') {
      if (item?.tpDelta != null && Number.isFinite(Number(item.tpDelta))) return roundPKR(Number(item.tpDelta));
      const tp = Number(orderItem?.tpAtTime) || 0;
      return roundPKR(tp * (Number(item?.deltaQty) || 0));
    }
    if (item?.tpAmount != null && Number.isFinite(Number(item.tpAmount))) return roundPKR(Number(item.tpAmount));
    const tp = Number(orderItem?.tpAtTime) || 0;
    return roundPKR(tp * (Number(item?.quantity) || 0));
  }
  const hasSplit = item?.paidDelta != null || item?.bonusDelta != null;
  const paidDelta = Number(item?.paidDelta) || 0;
  if (hasSplit && paidDelta === 0) return 0;
  if (item?.lineCreditAmount != null && Number.isFinite(Number(item.lineCreditAmount))) {
    return roundPKR(Number(item.lineCreditAmount));
  }
  const paidUnit = Number(item?.finalSellingPrice);
  if (paidDelta > 0 && Number.isFinite(paidUnit)) return roundPKR(paidUnit * paidDelta);
  return 0;
};

const qualifyingPacksForCredit = (item, includeDiscounts, kind) => {
  if (includeDiscounts !== false) {
    return kind === 'amendment' ? Number(item?.deltaQty) || 0 : Number(item?.quantity) || 0;
  }
  if (item?.paidDelta != null || item?.bonusDelta != null) return Number(item?.paidDelta) || 0;
  return kind === 'amendment' ? Number(item?.deltaQty) || 0 : Number(item?.quantity) || 0;
};

const addQty = (map, productId, qty) => {
  if (!productId || !qty) return;
  const key = String(productId);
  map.set(key, (map.get(key) || 0) + qty);
};

const orderOf = (doc) => (doc?.orderId && typeof doc.orderId === 'object' ? doc.orderId : null);

const matchesRep = (order, repIdStr) => {
  if (!order) return false;
  if (!repIdStr) return true;
  return String(order.medicalRepId) === repIdStr;
};

/**
 * Score already-loaded events. `sourceDeliveriesById` is used when a credit line
 * has no `sourceIncludeDiscountsInTargets`.
 */
const scoreTargetEvents = ({
  deliveries = [],
  returns = [],
  amendments = [],
  sourceDeliveriesById = new Map(),
  repId = null
} = {}) => {
  const repIdStr = repId ? String(repId) : null;
  const deliveredByProduct = new Map();
  const returnedByProduct = new Map();
  const amendedByProduct = new Map();
  let sales = 0;

  for (const d of deliveries) {
    const order = orderOf(d);
    if (!matchesRep(order, repIdStr)) continue;
    if (isOrderFullyCredited(order)) continue;
    const include = deliveryIncludesDiscounts(d);
    for (const line of d.items || []) {
      sales += qualifyingSalesForDeliveryLine(orderItemFor(order, line.productId), line, include);
      addQty(deliveredByProduct, line.productId, qualifyingPacksForDeliveryLine(line, include));
    }
  }

  for (const ret of returns) {
    const order = orderOf(ret);
    if (!matchesRep(order, repIdStr)) continue;
    if (isOrderFullyCredited(order)) continue;
    for (const item of ret.items || []) {
      const source = sourceDeliveriesById.get(String(item.sourceDeliveryId || '')) || null;
      const include = resolveEventPolicy({ item, delivery: source });
      sales -= qualifyingSalesForCredit(orderItemFor(order, item.productId), item, include, 'return');
      addQty(returnedByProduct, item.productId, qualifyingPacksForCredit(item, include, 'return'));
    }
  }

  for (const amd of amendments) {
    const order = orderOf(amd);
    if (!matchesRep(order, repIdStr)) continue;
    if (isOrderFullyCredited(order)) continue;
    for (const item of amd.items || []) {
      const sourceId = item.sourceDeliveryId || item.deliveryId;
      const source = sourceDeliveriesById.get(String(sourceId || '')) || null;
      const include = resolveEventPolicy({ item, delivery: source });
      sales -= qualifyingSalesForCredit(orderItemFor(order, item.productId), item, include, 'amendment');
      addQty(amendedByProduct, item.productId, qualifyingPacksForCredit(item, include, 'amendment'));
    }
  }

  let delivered = 0;
  let returned = 0;
  let amended = 0;
  for (const q of deliveredByProduct.values()) delivered += q;
  for (const q of returnedByProduct.values()) returned += q;
  for (const q of amendedByProduct.values()) amended += q;

  return {
    sales: roundPKR(sales),
    deliveredByProduct,
    returnedByProduct,
    amendedByProduct,
    totals: {
      delivered,
      returned,
      amended,
      net: delivered - returned - amended
    }
  };
};

const computeQualifyingForRep = async (cid, dateRange, medicalRepOid = null) => {
  const deliveryFilter = { companyId: cid, isDeleted: nd };
  if (dateRange) deliveryFilter.deliveredAt = dateRange;
  const returnFilter = { companyId: cid, isDeleted: nd };
  if (dateRange) returnFilter.returnedAt = dateRange;
  const amendmentFilter = { companyId: cid, isDeleted: nd };
  if (dateRange) amendmentFilter.amendedAt = dateRange;

  const orderSelect = 'items status medicalRepId';
  const [deliveries, returns, amendments] = await Promise.all([
    DeliveryRecord.find(deliveryFilter).populate({ path: 'orderId', select: orderSelect }).lean(),
    ReturnRecord.find(returnFilter).populate({ path: 'orderId', select: orderSelect }).lean(),
    OrderAmendment.find(amendmentFilter).populate({ path: 'orderId', select: orderSelect }).lean()
  ]);

  const sourceIds = new Set();
  for (const ret of returns) {
    for (const item of ret.items || []) {
      if (item.sourceDeliveryId && typeof item.sourceIncludeDiscountsInTargets !== 'boolean') {
        sourceIds.add(String(item.sourceDeliveryId));
      }
    }
  }
  for (const amd of amendments) {
    for (const item of amd.items || []) {
      const id = item.sourceDeliveryId || item.deliveryId;
      if (id && typeof item.sourceIncludeDiscountsInTargets !== 'boolean') sourceIds.add(String(id));
    }
  }

  const sourceDeliveriesById = new Map();
  if (sourceIds.size) {
    const rows = await DeliveryRecord.find({
      _id: { $in: [...sourceIds] },
      companyId: cid,
      isDeleted: nd
    })
      .select('targetPolicy')
      .lean();
    for (const row of rows) sourceDeliveriesById.set(String(row._id), row);
  }

  return scoreTargetEvents({
    deliveries,
    returns,
    amendments,
    sourceDeliveriesById,
    repId: medicalRepOid
  });
};

module.exports = {
  qualifyingSalesForDeliveryLine,
  qualifyingPacksForDeliveryLine,
  qualifyingSalesForCredit,
  qualifyingPacksForCredit,
  scoreTargetEvents,
  computeQualifyingForRep
};
