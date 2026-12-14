import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import type { AppUser } from '../auth/auth.types.js';
import { CityScoringService } from './city-scoring.service.js';
import { CityService } from './city.service.js';
import {
  createPlotSchema,
  eventsQuerySchema,
  plotIdSchema,
  type CreatePlot,
  type EventsQuery,
} from './city.schemas.js';

@Controller('city')
export class CityController {
  constructor(
    private readonly city: CityService,
    private readonly scoring: CityScoringService,
  ) {}

  /**
   * The whole shared city: every occupant's plots, plus the census. Reading
   * is open to visitors who only want a peek; building needs a session.
   */
  @Authenticate({ optional: true })
  @Get()
  snapshot(@CurrentUser() user: AppUser | null) {
    return this.city.snapshot(user);
  }

  @Authenticate({ optional: true })
  @Get('census')
  census() {
    return this.city.census();
  }

  /** Weights and tier floors of the cityScore formula. */
  @Authenticate({ optional: true })
  @Get('scoring')
  formula() {
    return this.scoring.formula();
  }

  @Authenticate({ optional: true })
  @Get('events')
  events(@Query({ schema: eventsQuerySchema }) query: EventsQuery) {
    return this.city.events(query);
  }

  @Post('plots')
  create(
    @CurrentUser() user: AppUser,
    @Body({ schema: createPlotSchema }) body: CreatePlot,
  ) {
    return this.city.createPlot(user, body.fullName);
  }

  @Authenticate({ optional: true })
  @Get('plots/:id')
  plot(
    @CurrentUser() user: AppUser | null,
    @Param('id', { schema: plotIdSchema }) id: number,
  ) {
    return this.city.plotDetail(id, user);
  }

  @Post('plots/:id/sync')
  @HttpCode(200)
  sync(
    @CurrentUser() user: AppUser,
    @Param('id', { schema: plotIdSchema }) id: number,
  ) {
    return this.city.syncPlot(id, user);
  }

  @Delete('plots/:id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: AppUser,
    @Param('id', { schema: plotIdSchema }) id: number,
  ): Promise<void> {
    await this.city.deletePlot(id, user);
  }
}
