/**
 * Dispatch the canonical Baileys group-participants.update event to plugin
 * handlers. Snapshot the registry so a plugin reload during dispatch cannot
 * mutate the current iteration or make one event hit a newly registered
 * handler twice.
 */
export async function dispatchGroupParticipantsUpdate(sock, event, handlers) {
  if (!event || !String(event.id || '').endsWith('@g.us')) return 0;
  const registered = Array.isArray(handlers) ? [...handlers] : [];
  let dispatched = 0;
  for (const handler of registered) {
    if (typeof handler !== 'function') continue;
    try {
      await handler(sock, event);
    } catch (error) {
      console.error('[GROUP EV ERROR]', error?.message || error);
    }
    dispatched++;
  }
  return dispatched;
}
