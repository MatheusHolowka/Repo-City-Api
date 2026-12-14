import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CityModule } from '../city/city.module.js';
import { GithubModule } from '../github/github.module.js';
import { CityStreamController } from './city-stream.controller.js';
import { CityStreamService } from './city-stream.service.js';
import { RepoMonitorService } from './repo-monitor.service.js';

@Module({
  imports: [AuthModule, CityModule, GithubModule],
  controllers: [CityStreamController],
  providers: [CityStreamService, RepoMonitorService],
  exports: [RepoMonitorService, CityStreamService],
})
export class RealtimeModule {}
