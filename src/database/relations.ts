import { defineRelations } from 'drizzle-orm';
import * as schema from './schema.js';

export const relations = defineRelations(schema, (r) => ({
  users: { plots: r.many.cityPlots() },
  cityPlots: {
    owner: r.one.users({
      from: r.cityPlots.userId,
      to: r.users.id,
      optional: false,
    }),
    events: r.many.cityEvents(),
  },
  cityEvents: {
    plot: r.one.cityPlots({
      from: r.cityEvents.plotId,
      to: r.cityPlots.id,
      optional: false,
    }),
  },
}));
