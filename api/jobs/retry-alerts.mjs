import { metric } from '@vercel/functions';
import { handleSchedule } from '@vercel/schedules';
import {
  BOOKINGS_PREFIX,
  OUTBOX_PREFIX,
  bookingMessage,
  sendWhatsApp
} from '../_lib/booking.mjs';
import { deletePaths, listPrefix, readJson, writeJson } from '../_lib/store.mjs';

export const POST = handleSchedule(async metadata => {
  const startedAt = performance.now();
  let delivered = 0;
  let failed = 0;
  try {
    const items = await listPrefix(OUTBOX_PREFIX);
    for (const item of items) {
      const id = item.pathname.slice(OUTBOX_PREFIX.length).replace(/\.json$/, '');
      const b = await readJson(BOOKINGS_PREFIX + id + '.json', null);
      if (!b) {
        await deletePaths(item.pathname);
        continue;
      }
      try {
        await sendWhatsApp(bookingMessage(b));
        b.notified = true;
        await writeJson(BOOKINGS_PREFIX + b.id + '.json', b);
        await deletePaths(item.pathname);
        delivered++;
      } catch (e) {
        failed++;
        console.error('Scheduled alert retry failed for ' + id + ' (run ' + metadata.executionId + '):', e.message);
        break;
      }
    }
  } finally {
    metric('alerts.retry_delivered', delivered);
    metric('alerts.retry_failed', failed);
    metric('alerts.retry_duration_ms', performance.now() - startedAt);
  }
});
