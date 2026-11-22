import { Module } from '@nestjs/common';
import { CoursesModule } from '../courses/courses.module';
import { ScoringModule } from '../scoring/scoring.module';
import { QuizzesController } from './quizzes.controller';
import { QuizzesService } from './quizzes.service';

@Module({
  imports: [CoursesModule, ScoringModule],
  controllers: [QuizzesController],
  providers: [QuizzesService],
})
export class QuizzesModule {}
