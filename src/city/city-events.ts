import type { PlotRow } from '../database/schema.js';
import type { CityEventDto, PlotOwnerDto, RuinDto } from './city.dto.js';

/** In-process events (@nestjs/event-emitter) that the live stream relays to every connected occupant. */
export const CityBusEvent = {
  PlotUpserted: 'city.plot.upserted',
  PlotRemoved: 'city.plot.removed',
  Activity: 'city.activity',
} as const;

/** A plot was built or changed. Carries the row: each stream maps it for its own viewer (`isMine`). */
export interface PlotUpsertedPayload {
  plot: PlotRow;
  owner: PlotOwnerDto;
  /** What triggered it: the UI animates a build, a renovation or an upgrade accordingly. */
  reason: 'created' | 'synced';
}

export interface PlotRemovedPayload {
  plotId: number;
  ownerId: number;
  /** The crater left on its cell. */
  ruin: RuinDto;
}

export interface ActivityPayload {
  event: CityEventDto;
}
