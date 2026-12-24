import config from '../config/env';
import {
  delayGatewayEvent,
  markGatewayEventDone,
  markGatewayEventFailed,
  markGatewayEventProcessing,
  markGatewayEventUncertain,
  nextGatewayEvent,
  nextGatewayRetry,
  recoverGatewayEvents,
  saveGatewayReply,
} from '../storage';
import { GatewayError, getGateway } from './gateway.service';
import { getConversations } from './conversation.service';
import { getAI } from './ai.service';
import logger from '../utils/logger';

let timer: NodeJS.Timeout | undefined;
let running = false;
const delay = (attempts: number) => Math.min(5 * 60_000, 1000 * 2 ** Math.min(attempts, 8));

// A single worker preserves arrival order. Starting a model operation is persisted
// first because the model may already have performed an appointment side effect.
export async function processOneGatewayEvent(): Promise<boolean> {
  const event = await nextGatewayEvent();
  if (!event) return false;
  const gateway = getGateway(event.tenant_id);
  try {
    if (!(await gateway.assertActiveConnection(event.connection_id, event.occurred_at))) {
      await markGatewayEventFailed(event.id);
      logger.warn(
        `Gateway message rejected because the connection no longer matches (event ${event.id})`,
      );
      return true;
    }
  } catch {
    if (event.attempts >= 9) await markGatewayEventFailed(event.id);
    else await delayGatewayEvent(event.id, Date.now() + delay(event.attempts));
    return true;
  }
  // The gateway only sends free-form replies within the service window.
  // Avoid executing model actions if the incoming message can no longer be answered.
  if (Date.now() - Date.parse(event.occurred_at) >= 24 * 60 * 60 * 1000) {
    await markGatewayEventFailed(event.id);
    logger.warn(`Gateway message discarded because the reply window expired (event ${event.id})`);
    return true;
  }
  let reply = event.reply;
  const conversationId = `${event.connection_id}:${event.sender}`;
  if (event.status === 'pending') {
    if (!(await markGatewayEventProcessing(event.id))) return true;
    try {
      const conversations = getConversations(event.tenant_id);
      const context = conversations.addUserMessage(conversationId, event.text);
      const response = await getAI(event.tenant_id).processMessage(context);
      if (!response.content || Array.from(response.content).length > 4096)
        throw new Error('Invalid response');
      reply = response.content;
      if (!(await saveGatewayReply(event.id, reply))) throw new Error('Could not save response');
      conversations.addAssistantMessage(conversationId, reply, response.intent);
    } catch {
      await markGatewayEventUncertain(event.id);
      logger.error(`Gateway message processing requires review (event ${event.id})`);
      return true;
    }
  }
  if (reply === null) {
    await markGatewayEventUncertain(event.id);
    return true;
  }
  try {
    await gateway.sendReply(event.id, event.connection_id, event.message_id, event.sender, reply);
    await markGatewayEventDone(event.id);
  } catch (error) {
    // A provider-unknown response is not safely repeatable. Other transport failures
    // reuse the same persisted reply and idempotency key.
    if (error instanceof GatewayError && error.code === 'provider_outcome_unknown') {
      await markGatewayEventUncertain(event.id);
      logger.error(`Gateway reply requires review (event ${event.id})`);
    } else if (
      error instanceof GatewayError &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 429 &&
      !(error.status === 409 && error.code === 'operation_in_progress')
    ) {
      await markGatewayEventFailed(event.id);
      logger.error(`Gateway reply rejected (event ${event.id})`);
    } else if (event.attempts >= 9) {
      await markGatewayEventUncertain(event.id);
      logger.error(`Gateway reply requires review after retries (event ${event.id})`);
    } else {
      await delayGatewayEvent(event.id, Date.now() + delay(event.attempts));
    }
  }
  return true;
}

let initialized = false;
let initializing = false;
let wakePending = false;

function scheduleRetry(delayMs: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(
    () => {
      timer = undefined;
      wakeGatewayWorker();
    },
    Math.max(50, Math.min(delayMs, 2_147_483_647)),
  );
  timer.unref();
}

async function tick(): Promise<void> {
  if (!initialized || running) {
    if (running) wakePending = true;
    return;
  }
  if (timer) clearTimeout(timer);
  timer = undefined;
  running = true;
  try {
    do {
      wakePending = false;
      let count = 0;
      while (count++ < 20 && (await processOneGatewayEvent())) {}
      if (count > 20) wakePending = true;
    } while (wakePending);

    // Do not poll while the queue is empty. A signed incoming webhook wakes the
    // worker directly, while this timer handles the earliest eligible retry.
    const next = await nextGatewayRetry();
    if (next !== undefined) scheduleRetry(next - Date.now());
  } catch {
    logger.error('Gateway worker failed');
    // A database outage needs a later retry even without another inbound webhook.
    scheduleRetry(60_000);
  } finally {
    running = false;
    if (wakePending) {
      wakePending = false;
      void tick();
    }
  }
}

export function wakeGatewayWorker(): void {
  void tick();
}

export async function startGatewayWorker(): Promise<void> {
  if (
    initialized ||
    initializing ||
    !config.gateway.webhookSecret ||
    !config.gateway.apiKey ||
    !config.gateway.url ||
    !config.openai.apiKey
  )
    return;
  initializing = true;
  try {
    await recoverGatewayEvents();
    initialized = true;
    await tick();
  } finally {
    initializing = false;
  }
}
