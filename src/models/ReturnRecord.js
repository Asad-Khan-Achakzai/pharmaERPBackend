const mongoose = require('mongoose');
const { softDeletePlugin } = require('../plugins/softDelete');

const returnItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    quantity: { type: Number, required: true },
    /** Bonus-First (v1): paid packs reversed for AR money. */
    paidDelta: { type: Number, default: 0 },
    /** Bonus-First (v1): bonus packs reversed first. */
    bonusDelta: { type: Number, default: 0 },
    allocationPolicy: { type: String, default: 'BONUS_FIRST' },
    avgCostAtTime: { type: Number },
    /** Historical paid-unit pharmacy net from delivery snapshot. */
    finalSellingPrice: { type: Number },
    lineCreditAmount: { type: Number },
    /** Company P&L revenue reversed from paidDelta × historical company share */
    companyShare: { type: Number },
    distributorShare: { type: Number },
    profitPerUnit: { type: Number },
    totalProfit: { type: Number },
    reason: { type: String },
    /** TP × physical qty at write time (transparent Sales Movement). */
    tpAmount: { type: Number },
    /** Delivery credited by qty-credit (reporting snapshot). */
    sourceDeliveryId: { type: mongoose.Schema.Types.ObjectId, ref: 'DeliveryRecord' },
    sourceDeliveredAt: { type: Date },
    /** Company-TZ YYYY-MM of sourceDeliveredAt at write time. */
    sourceDeliveryYm: { type: String },
    sourceInvoiceNumber: { type: String },
    /** Frozen from the source delivery's targetPolicy. Missing → fall back to that delivery, then enabled. */
    sourceIncludeDiscountsInTargets: { type: Boolean }
  },
  { _id: false }
);

/** Invoice application SoT for returns (mirrors Collection.allocations). */
const returnAllocationSchema = new mongoose.Schema(
  {
    deliveryId: { type: mongoose.Schema.Types.ObjectId, ref: 'DeliveryRecord', required: true },
    amount: { type: Number, required: true }
  },
  { _id: false }
);

const returnRecordSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    items: [returnItemSchema],
    totalAmount: { type: Number },
    totalCost: { type: Number },
    totalProfit: { type: Number },
    /** Authoritative application of this return credit to order deliveries */
    allocations: [returnAllocationSchema],
    returnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    returnedAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

returnRecordSchema.index({ companyId: 1, orderId: 1 });
returnRecordSchema.index({ companyId: 1, 'allocations.deliveryId': 1 });
returnRecordSchema.index({ companyId: 1, returnedAt: -1 });
returnRecordSchema.index({ companyId: 1, 'items.sourceDeliveryYm': 1, returnedAt: -1 });

returnRecordSchema.plugin(softDeletePlugin);

module.exports = mongoose.model('ReturnRecord', returnRecordSchema);
