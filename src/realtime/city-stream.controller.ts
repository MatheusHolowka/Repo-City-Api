import { Controller, Sse, type MessageEvent } from '@nestjs/common';
import {
  Authenticate,
  CurrentSession,
  CurrentUser,
} from '@nestjs/authentication';
import type { SessionRecord } from '@nestjs/authentication';
import type { Observable } from 'rxjs';
import type { AppUser } from '../auth/auth.types.js';
import { CityStreamService } from './city-stream.service.js';

@Controller('city')
export class CityStreamController {
  constructor(private readonly streams: CityStreamService) {}

  /** Server-Sent Events: everything that happens in the city, live, for occupants and visitors. */
  @Authenticate({ optional: true })
  @Sse('stream')
  stream(
    @CurrentUser() user: AppUser | null,
    @CurrentSession() session: SessionRecord | undefined,
  ): Observable<MessageEvent> {
    return this.streams.stream({
      userId: user?.id ?? null,
      sessionId: session?.id,
    });
  }
}
