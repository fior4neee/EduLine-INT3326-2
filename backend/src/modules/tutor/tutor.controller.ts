import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { seconds, SkipThrottle, Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { InternalTokenGuard } from '../../common/guards/internal-token.guard';
import { TutorIndexService } from './tutor-index.service';
import { MAX_QUESTION_LENGTH, TutorService } from './tutor.service';

class AskTutorDto {
  @IsString()
  @Length(1, MAX_QUESTION_LENGTH)
  question!: string;

  // The course page the student is on ("crs_12", "12" or its slug), for "this course".
  @IsOptional()
  @IsString()
  @MaxLength(200)
  course?: string;
}

@ApiTags('tutor')
@ApiBearerAuth()
@Controller()
export class TutorController {
  constructor(
    private readonly tutor: TutorService,
    private readonly index: TutorIndexService,
  ) {}

  // Logged-in users only (the global JwtAuthGuard). 10 questions a minute per
  // user, plus TUTOR_DAILY_LIMIT a day.
  @Throttle({ default: { limit: 10, ttl: seconds(60) } })
  @Post('tutor/ask')
  @HttpCode(200)
  ask(@CurrentUser() user: AuthUser, @Body() dto: AskTutorDto) {
    return this.tutor.ask(user, dto.question, dto.course);
  }

  // Rebuild the tutor's knowledge now (it also runs every TUTOR_REINDEX_INTERVAL_MS).
  @Roles('Admin')
  @Post('admin/tutor/reindex')
  @HttpCode(200)
  reindex() {
    return this.index.reindex();
  }

  // Same, for Cloud Scheduler (X-Internal-Token).
  @ApiExcludeEndpoint()
  @Public()
  @SkipThrottle()
  @UseGuards(InternalTokenGuard)
  @Post('internal/jobs/tutor-reindex')
  @HttpCode(200)
  reindexInternal() {
    return this.index.reindex();
  }
}
