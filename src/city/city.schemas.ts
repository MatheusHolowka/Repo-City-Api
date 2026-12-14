import { z } from 'zod';

export const plotIdSchema = z.coerce.number().int().positive();

/** `owner/name`, as GitHub allows them. */
export const createPlotSchema = z.strictObject({
  fullName: z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/,
      'expected "owner/repository"',
    ),
});
export type CreatePlot = z.infer<typeof createPlotSchema>;

export const eventsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  /** Cursor: events older than this id. */
  before: z.coerce.number().int().positive().optional(),
  plotId: z.coerce.number().int().positive().optional(),
});
export type EventsQuery = z.infer<typeof eventsQuerySchema>;
