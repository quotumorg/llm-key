import { MODELS } from './models.mjs';

export const IMAGE_NOTE = '[image left out · the model reads text only]';
export const SHOWN = '[the image is in the next message]';
const ODD = '[image left out · not a png, jpeg, webp or gif under 3.7 mb]';
const OLD = '[image left out · only the last four go to the model]';

export const sees = id => !!MODELS.find(m => m.id === id)?.vision;
export const picture = url => /^data:image\/(png|jpeg|webp|gif);base64,/.test(url || '') && url.length <= 5_000_000 ? { type: 'image_url', image_url: { url } } : { type: 'text', text: ODD };
export const joined = parts => parts.some(p => p.type === 'image_url') ? parts : parts.map(p => p.text).join('\n\n');

// the gateway takes four pictures a call. the newest stay
export function lastFour(messages) {
  let left = 4;
  for (const message of messages.toReversed()) {
    if (Array.isArray(message.content)) message.content = joined(message.content.toReversed().map(p => p.type !== 'image_url' || left-- > 0 ? p : { type: 'text', text: OLD }).toReversed());
  }
  return messages;
}
