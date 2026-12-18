export function quotaFields(headers) {
  const fields = Object.fromEntries((headers.get('x-quotum-quota') || '').split(';').map((part) => part.trim().split('=')));
  return fields.model && /^\d+$/.test(fields.limit) && /^\d+$/.test(fields.left) && /^\d{4}-\d\d-\d\dT/.test(fields.reset) && Number.isFinite(Date.parse(fields.reset)) ? fields : null;
}
