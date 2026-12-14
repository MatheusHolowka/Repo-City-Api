import {
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type MessageEvent,
} from '@nestjs/common';
import { AuthenticationEvents } from '@nestjs/authentication';
import { OnEvent } from '@nestjs/event-emitter';
import {
  EMPTY,
  filter,
  finalize,
  interval,
  map,
  merge,
  mergeMap,
  of,
  Subject,
  takeUntil,
  type Observable,
} from 'rxjs';
import {
  CityBusEvent,
  type ActivityPayload,
  type PlotRemovedPayload,
  type PlotUpsertedPayload,
} from '../city/city-events.js';
import { toPlotDto } from '../city/city.dto.js';

/** Keeps proxies and the browser from closing an idle stream. */
export const HEARTBEAT_MS = 25_000;

type BusMessage =
  | { kind: 'upserted'; payload: PlotUpsertedPayload }
  | { kind: 'removed'; payload: PlotRemovedPayload }
  | { kind: 'activity'; payload: ActivityPayload };

export interface StreamViewer {
  /** Null for a visitor who is only peeking. */
  userId: number | null;
  /** The session the stream was opened with: signing it out ends the stream. */
  sessionId?: string;
}

/**
 * Fans the city's in-process events out to every open SSE connection.
 * One process: with several instances, relay the bus over Redis pub/sub.
 *
 * Messages (`event:` names):
 * - `ready`        once, on connect: re-fetch `/api/city` to close any gap.
 * - `plot`         `{ reason: 'created' | 'synced', plot: PlotDto }`
 * - `plot_removed` `{ plotId, ruin }`
 * - `activity`     `CityEventDto` (commit_burst, tier_upgraded, …)
 * - `ping`         heartbeat.
 */
@Injectable()
export class CityStreamService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(CityStreamService.name);
  private readonly bus = new Subject<BusMessage>();
  private readonly shutdown = new Subject<void>();
  private open = 0;

  constructor(private readonly authEvents: AuthenticationEvents) {}

  get connections(): number {
    return this.open;
  }

  @OnEvent(CityBusEvent.PlotUpserted)
  onUpserted(payload: PlotUpsertedPayload): void {
    this.bus.next({ kind: 'upserted', payload });
  }

  @OnEvent(CityBusEvent.PlotRemoved)
  onRemoved(payload: PlotRemovedPayload): void {
    this.bus.next({ kind: 'removed', payload });
  }

  @OnEvent(CityBusEvent.Activity)
  onActivity(payload: ActivityPayload): void {
    this.bus.next({ kind: 'activity', payload });
  }

  stream(
    viewer: StreamViewer,
    heartbeatMs = HEARTBEAT_MS,
  ): Observable<MessageEvent> {
    const who = viewer.userId === null ? 'a visitor' : `user ${viewer.userId}`;
    this.open++;
    this.logger.debug(`stream opened (${who}, ${this.open} open)`);

    const signedOut = this.authEvents.events$.pipe(
      filter(
        (e) =>
          viewer.userId !== null &&
          e.type === 'sign-out' &&
          e.userId === String(viewer.userId) &&
          (e.everywhere === true ||
            (viewer.sessionId !== undefined &&
              e.sessionId === viewer.sessionId)),
      ),
    );

    return merge(
      of<MessageEvent>({
        type: 'ready',
        data: { at: new Date().toISOString() },
      }),
      this.bus.pipe(
        // A message that fails to map is dropped, never the connection.
        mergeMap((message) => {
          try {
            return of(toMessageEvent(message, viewer.userId));
          } catch (error) {
            this.logger.error(
              `Dropped a ${message.kind} message: ${error instanceof Error ? error.message : String(error)}`,
            );
            return EMPTY;
          }
        }),
      ),
      interval(heartbeatMs).pipe(
        map((): MessageEvent => ({
          type: 'ping',
          data: { at: new Date().toISOString() },
        })),
      ),
    ).pipe(
      takeUntil(merge(signedOut, this.shutdown)),
      finalize(() => {
        this.open--;
        this.logger.debug(`stream closed (${who}, ${this.open} open)`);
      }),
    );
  }

  /** Completes every stream, so the HTTP server can close and the app exits at once. */
  beforeApplicationShutdown(): void {
    this.shutdown.next();
    this.shutdown.complete();
    this.bus.complete();
  }
}

function toMessageEvent(
  message: BusMessage,
  viewerId: number | null,
): MessageEvent {
  switch (message.kind) {
    case 'upserted': {
      const { plot, owner, reason } = message.payload;
      return {
        type: 'plot',
        data: { reason, plot: toPlotDto(plot, owner, viewerId) },
      };
    }
    case 'removed':
      return {
        type: 'plot_removed',
        data: { plotId: message.payload.plotId, ruin: message.payload.ruin },
      };
    case 'activity':
      return { type: 'activity', data: message.payload.event };
  }
}
