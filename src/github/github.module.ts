import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { GithubApiClient } from './github-api.client.js';
import { GithubController } from './github.controller.js';
import { GithubMetricsService } from './github-metrics.service.js';

@Module({
  imports: [AuthModule],
  controllers: [GithubController],
  providers: [GithubApiClient, GithubMetricsService],
  exports: [GithubApiClient, GithubMetricsService],
})
export class GithubModule {}
