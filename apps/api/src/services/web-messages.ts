import config from '../config/env';
import {
  completeWebMessage,
  expireWebMessages,
  failWebMessage,
  getWidget,
  markGatewayEventProcessing,
  nextWebMessages,
  recoverWebMessages,
  type QueuedGatewayEvent,
} from '../storage';
import { answerMessage } from './reply';
import logger from '../utils/logger';

const concurrency = 4;
const pendingLifetime = 10 * 60 * 1000;
const active = new Set<string>();
let started = false;
let pumping = false;
let again = false;
let timer: NodeJS.Timeout | undefined;

// A message that stays in `processing` would block its conversation until restart.
async function fail(id: string): Promise<void> {
  try {
    await failWebMessage(id);
  } catch {
    logger.error(`Could not release web message (event ${id})`);
    setTimeout(() => void fail(id).then(wakeWebWorker), 60_000).unref();
  }
}

async function handle(event: QueuedGatewayEvent): Promise<void> {
  try {
    const widget = await getWidget(event.connection_id);
    if (!widget?.enabled || widget.tenant_id !== event.tenant_id) {
      await fail(event.id);
      return;
    }
    await answerMessage(event, (reply) => completeWebMessage(event.id, reply), 'web');
  } catch {
    // No automatic retry: the model may already have booked an appointment.
    logger.error(`Web message processing failed (event ${event.id})`);
    await fail(event.id);
  }
}

async function pump(): Promise<void> {
  if (!started) return;
  if (pumping) {
    again = true;
    return;
  }
  pumping = true;
  try {
    do {
      again = false;
      await expireWebMessages(Date.now() - pendingLifetime);
      if (active.size >= concurrency) continue;
      for (const event of await nextWebMessages(concurrency - active.size)) {
        if (!(await markGatewayEventProcessing(event.id))) continue;
        active.add(event.id);
        void handle(event).finally(() => {
          active.delete(event.id);
          wakeWebWorker();
        });
      }
    } while (again);
  } catch {
    logger.error('Web message worker failed');
    if (timer) clearTimeout(timer);
    timer = setTimeout(wakeWebWorker, 60_000);
    timer.unref();
  } finally {
    pumping = false;
  }
}

// Runs on demand only: new messages and finished jobs wake it.
export function wakeWebWorker(): void {
  void pump();
}

export async function startWebWorker(): Promise<void> {
  if (started || !config.openai.apiKey) return;
  await recoverWebMessages();
  started = true;
  await pump();
}
