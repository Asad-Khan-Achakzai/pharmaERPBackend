/**
 * Live company flag. Missing / undefined counts as enabled (legacy documents).
 * Only delivery posting should read this. Returns and amendments use the frozen delivery policy.
 */
const includesDiscountsInTargetsLive = (company) => company?.includeDiscountsInTargets !== false;

/**
 * Policy frozen on a delivery. Missing snapshot = enabled (legacy).
 */
const deliveryIncludesDiscounts = (delivery) => {
  const frozen = delivery?.targetPolicy?.includeDiscountsInTargets;
  return typeof frozen === 'boolean' ? frozen : true;
};

/**
 * Credit line policy. Item snapshot wins, then linked delivery, then enabled.
 * Never consults the live company flag.
 */
const resolveEventPolicy = ({ item, delivery } = {}) => {
  if (typeof item?.sourceIncludeDiscountsInTargets === 'boolean') {
    return item.sourceIncludeDiscountsInTargets;
  }
  if (delivery) return deliveryIncludesDiscounts(delivery);
  return true;
};

/** Copy onto a return/amendment line from the delivery it credits. */
const sourceIncludeFromDelivery = (delivery) => deliveryIncludesDiscounts(delivery);

module.exports = {
  includesDiscountsInTargetsLive,
  deliveryIncludesDiscounts,
  resolveEventPolicy,
  sourceIncludeFromDelivery
};
