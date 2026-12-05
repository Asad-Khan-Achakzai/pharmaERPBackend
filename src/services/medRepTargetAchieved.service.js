const mongoose = require('mongoose');
const { DateTime } = require('luxon');
const MedRepTarget = require('../models/MedRepTarget');
const { requireCompanyIanaZone, coalesceBusinessDateRangeFromYmd } = require('../utils/businessTime');
const { computeQualifyingForRep } = require('./medRepTargetQualifying.service');

const toOid = (id) => new mongoose.Types.ObjectId(String(id));

/**
 * Net packs = deliveries − returns − amendments (no clamp; negatives allowed).
 * Shared by sync, breakdown, and repair so list progress matches the drawer.
 */
const netAchievedPacksFromTotals = ({ delivered = 0, returned = 0, amended = 0 } = {}) =>
  (Number(delivered) || 0) - (Number(returned) || 0) - (Number(amended) || 0);

/**
 * UTC range for a calendar month in company TZ (aligned with MRep month keys / dashboard).
 */
const monthCalendarUtcRange = (yyyyMm, tz) => {
  const zone = requireCompanyIanaZone(tz);
  const startLocal = DateTime.fromISO(`${yyyyMm}-01`, { zone }).startOf('month');
  const endLocal = startLocal.endOf('month');
  const fromYmd = startLocal.toFormat('yyyy-MM-dd');
  const toYmd = endLocal.toFormat('yyyy-MM-dd');
  return coalesceBusinessDateRangeFromYmd(fromYmd, toYmd, zone);
};

/**
 * Per-product pack events for a rep/month (company TZ calendar window).
 * Quantities follow each event's frozen target policy (paid-only when disabled).
 */
const aggregatePackEventsByProduct = async (companyId, repId, yyyyMm, tz) => {
  const range = monthCalendarUtcRange(yyyyMm, tz);
  const scored = await computeQualifyingForRep(toOid(companyId), range, toOid(repId));
  return {
    deliveredByProduct: scored.deliveredByProduct,
    returnedByProduct: scored.returnedByProduct,
    amendedByProduct: scored.amendedByProduct,
    totals: scored.totals
  };
};

const computeAchievedTpForRepMonth = async (companyId, repId, yyyyMm, tz) => {
  const range = monthCalendarUtcRange(yyyyMm, tz);
  const scored = await computeQualifyingForRep(toOid(companyId), range, toOid(repId));
  return scored.sales;
};

const syncAchievedSalesTpForRepMonth = async (companyId, repId, yyyyMm, tz) => {
  const achieved = await computeAchievedTpForRepMonth(companyId, repId, yyyyMm, tz);
  await MedRepTarget.updateOne(
    {
      companyId: toOid(companyId),
      medicalRepId: toOid(repId),
      month: yyyyMm,
      isDeleted: { $ne: true }
    },
    { $set: { achievedSales: achieved } }
  );
  return achieved;
};

const computeAchievedPacksForRepMonth = async (companyId, repId, yyyyMm, tz) => {
  const { totals } = await aggregatePackEventsByProduct(companyId, repId, yyyyMm, tz);
  return totals.net;
};

const syncAchievedPacksForRepMonth = async (companyId, repId, yyyyMm, tz) => {
  const achieved = await computeAchievedPacksForRepMonth(companyId, repId, yyyyMm, tz);
  await MedRepTarget.updateOne(
    {
      companyId: toOid(companyId),
      medicalRepId: toOid(repId),
      month: yyyyMm,
      isDeleted: { $ne: true }
    },
    { $set: { achievedPacks: achieved } }
  );
  return achieved;
};

/** Recompute both sales and packs for a rep/month from frozen delivery policies (idempotent). */
const syncAchievedForRepMonth = async (companyId, repId, yyyyMm, tz) => {
  const range = monthCalendarUtcRange(yyyyMm, tz);
  const scored = await computeQualifyingForRep(toOid(companyId), range, toOid(repId));
  const achievedSales = scored.sales;
  const achievedPacks = scored.totals.net;
  await MedRepTarget.updateOne(
    {
      companyId: toOid(companyId),
      medicalRepId: toOid(repId),
      month: yyyyMm,
      isDeleted: { $ne: true }
    },
    { $set: { achievedSales, achievedPacks } }
  );
  return { achievedSales, achievedPacks };
};

module.exports = {
  monthCalendarUtcRange,
  netAchievedPacksFromTotals,
  aggregatePackEventsByProduct,
  computeAchievedTpForRepMonth,
  syncAchievedSalesTpForRepMonth,
  computeAchievedPacksForRepMonth,
  syncAchievedPacksForRepMonth,
  syncAchievedForRepMonth
};
