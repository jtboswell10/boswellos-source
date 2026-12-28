// BoswellOS connectors (AGPL-3.0). Who is making the current HTTP request, and
// whether they came in with a bot (API) key. The change interceptor sets it
// around each authenticated request, so code the request triggers deep inside
// (the page-created event) can tell a bot's write from a person's without
// guessing. Outside a request there is no store, and callers fall back to the
// "owns a live API key" lookup.
import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestActor {
  userId: string;
  isBot: boolean;
}

const als = new AsyncLocalStorage<RequestActor>();

export const runAsRequestActor = <T>(actor: RequestActor, fn: () => T): T => als.run(actor, fn);
export const currentRequestActor = (): RequestActor | undefined => als.getStore();
