import { MODELS } from './models.mjs';
import { ERRORS } from './errors.mjs';

export function usdNano(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,9})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 1000000000n + BigInt(fraction.padEnd(9, '0'));
}

export function capTracker({ cap, models = MODELS, out, err }) {
  let remaining = null, previous = null, skipped = false, switched = false;
  const free = models.filter((model) => model.officina);
  return {
    select(id) {
      if (cap === undefined || skipped || remaining === null || (!switched && remaining >= cap)) return id;
      const model = free.find((model) => model.id === id) || free[0];
      if (!model) {
        skipped = true;
        err(`cap skipped · ${ERRORS.noOfficina}`);
        return id;
      }
      if (!switched) { out(`cap reached · switched to ${model.name}`); switched = true; }
      return model.id;
    },
    observe(headers) {
      if (cap === undefined || skipped) return;
      const current = usdNano(headers.get('x-quota-remaining-usd'));
      if (current === null) {
        skipped = true;
        err(`cap skipped · ${ERRORS.quotaUnavailable}`);
        return;
      }
      if (previous === null) remaining = current;
      else remaining -= previous - current;
      previous = current;
    },
  };
}
