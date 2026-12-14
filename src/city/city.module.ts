import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { GithubModule } from '../github/github.module.js';
import { CityScoringService } from './city-scoring.service.js';
import { CityController } from './city.controller.js';
import { CityRepository } from './city.repository.js';
import { CityService } from './city.service.js';

@Module({
  imports: [AuthModule, GithubModule],
  controllers: [CityController],
  providers: [CityService, CityRepository, CityScoringService],
  exports: [CityService, CityRepository],
})
export class CityModule {}
