import type { MessageEvent } from '@nestjs/common';
import type {
  AuthenticationEvent,
  AuthenticationEvents,
} from '@nestjs/authentication';
import { Subject } from 'rxjs';
import type { PlotOwnerDto, RuinDto } from '../city/city.dto.js';
import type { PlotRow } from '../database/schema.js';
import { CityStreamService } from './city-stream.service.js';

const owner: PlotOwnerDto = { id: 1, username: 'alice', avatarUrl: null };
const ruin: RuinDto = {
  id: 1,
  fullName: 'alice/old-repo',
  builderUsername: 'alice',
  primaryLanguage: 'Go',
  primaryLanguageColor: '#00ADD8',
  tier: 'small_house',
  grid: { x: 1, y: 0 },
  demolishedAt: '2026-12-14T12:00:00.000Z',
};
const plot = {
  id: 5,
  userId: 1,
  cityScore: 0,
  tier: 'tiny_house',
  gridX: 0,
  gridY: 0,
  topContributorsJson: '[]',
  createdAt: new Date('2026-12-01T00:00:00Z'),
  lastSyncedAt: null,
} as unknown as PlotRow;

function setup() {
  const auth = new Subject<AuthenticationEvent>();
  const service = new CityStreamService({
    events$: auth,
  } as unknown as AuthenticationEvents);
  return { service, auth };
}

function collect(
  service: CityStreamService,
  userId: number,
  sessionId?: string,
) {
  const received: MessageEvent[] = [];
  let completed = false;
  service.stream({ userId, sessionId }, 60_000).subscribe({
    next: (m) => received.push(m),
    complete: () => (completed = true),
  });
  return { received, isCompleted: () => completed };
}

describe('CityStreamService', () => {
  it('says ready on connect', () => {
    const { service } = setup();
    const { received } = collect(service, 1);
    expect(received[0].type).toBe('ready');
  });

  it('sends every change to every occupant, marking whose plot it is', () => {
    const { service } = setup();
    const alice = collect(service, 1);
    const bob = collect(service, 2);

    service.onUpserted({ plot: plot, owner, reason: 'created' });
    expect(alice.received.at(-1)).toMatchObject({
      type: 'plot',
      data: { reason: 'created', plot: { id: 5, isMine: true } },
    });
    expect(bob.received.at(-1)).toMatchObject({
      type: 'plot',
      data: { plot: { id: 5, isMine: false } },
    });

    service.onRemoved({ plotId: 5, ownerId: 1, ruin });
    expect(bob.received.at(-1)).toEqual({
      type: 'plot_removed',
      data: { plotId: 5, ruin },
    });
    expect(service.connections).toBe(2);
  });

  it('ends the stream when its own session signs out, not another one', () => {
    const { service, auth } = setup();
    const mine = collect(service, 1, 'session-a');
    const other = collect(service, 1, 'session-b');

    auth.next({ type: 'sign-out', userId: '1', sessionId: 'session-a' });
    expect(mine.isCompleted()).toBe(true);
    expect(other.isCompleted()).toBe(false);
    expect(service.connections).toBe(1);
  });

  it('ends every stream of a user signed out everywhere', () => {
    const { service, auth } = setup();
    const a = collect(service, 1, 'session-a');
    const b = collect(service, 1, 'session-b');
    const bob = collect(service, 2, 'session-c');

    auth.next({ type: 'sign-out', userId: '1', everywhere: true });
    expect([a.isCompleted(), b.isCompleted(), bob.isCompleted()]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('drops a message it cannot map but keeps the connection', () => {
    const { service } = setup();
    const stream = collect(service, 1);
    service.onUpserted({
      plot: { id: 9 } as unknown as PlotRow,
      owner,
      reason: 'synced',
    });
    service.onRemoved({ plotId: 9, ownerId: 1, ruin });
    expect(stream.isCompleted()).toBe(false);
    expect(stream.received.at(-1)).toEqual({
      type: 'plot_removed',
      data: { plotId: 9, ruin },
    });
  });

  it('completes every stream on shutdown', () => {
    const { service } = setup();
    const stream = collect(service, 1);
    service.beforeApplicationShutdown();
    expect(stream.isCompleted()).toBe(true);
    expect(service.connections).toBe(0);
  });
});
