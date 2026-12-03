import { Module } from '@nestjs/common';
import { CoursesModule } from '../courses/courses.module';
import { ProgressModule } from '../progress/progress.module';
import { ScoringModule } from '../scoring/scoring.module';
import { LessonQuizEditorService } from './lesson-quiz-editor.service';
import { LessonQuizzesController } from './lesson-quizzes.controller';
import { LessonQuizzesService } from './lesson-quizzes.service';
import { QuizzesController } from './quizzes.controller';
import { QuizzesService } from './quizzes.service';

@Module({
  imports: [CoursesModule, ScoringModule, ProgressModule],
  controllers: [QuizzesController, LessonQuizzesController],
  providers: [QuizzesService, LessonQuizzesService, LessonQuizEditorService],
})
export class QuizzesModule {}
