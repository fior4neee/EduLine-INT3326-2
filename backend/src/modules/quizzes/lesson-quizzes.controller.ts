import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, Max, Min, ValidateNested } from 'class-validator';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { IdParam } from '../../common/ids/public-id.pipes';
import { LessonQuizzesService } from './lesson-quizzes.service';

class AttemptAnswerDto {
  // "qst_101" or "101"
  @IsString()
  questionId!: string;

  // 0-based index into the question's options; null clears the answer.
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  selectedOptionIndex?: number | null;
}

class AttemptAnswersDto {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AttemptAnswerDto)
  answers!: AttemptAnswerDto[];
}

class SubmitAttemptDto {
  // Optional last answers, saved before submitting. Omit to submit what is saved.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AttemptAnswerDto)
  answers?: AttemptAnswerDto[];
}

// Quizzes in Quiz lessons (docs/quiz-submission-design.md §3). The lesson's
// quizId comes from GET /lessons/{id}.
@ApiTags('quizzes')
@ApiBearerAuth()
@Controller()
export class LessonQuizzesController {
  constructor(private readonly quizzes: LessonQuizzesService) {}

  // Students: summary + own attempts (questions only inside an attempt).
  // Course staff: the full quiz with correct answers.
  @Get('quizzes/:id')
  get(@CurrentUser() user: AuthUser, @IdParam('id', 'quiz') id: number) {
    return this.quizzes.get(user, id);
  }

  // Start or resume. Returns the attempt with its questions.
  @Roles('Student')
  @Post('quizzes/:id/attempts')
  @HttpCode(200)
  start(@CurrentUser() user: AuthUser, @IdParam('id', 'quiz') id: number) {
    return this.quizzes.start(user, id);
  }

  @Roles('Student')
  @Put('attempts/:id/answers')
  saveAnswers(@CurrentUser() user: AuthUser, @IdParam('id', 'attempt') id: number, @Body() dto: AttemptAnswersDto) {
    return this.quizzes.saveAnswers(user, id, dto.answers);
  }

  // Idempotent: submitting again returns the same result.
  @Roles('Student')
  @Post('attempts/:id/submit')
  @HttpCode(200)
  submit(@CurrentUser() user: AuthUser, @IdParam('id', 'attempt') id: number, @Body() dto: SubmitAttemptDto) {
    return this.quizzes.submit(user, id, dto.answers ?? []);
  }

  // The caller's own attempt, or any attempt for course staff.
  @Get('attempts/:id')
  getAttempt(@CurrentUser() user: AuthUser, @IdParam('id', 'attempt') id: number) {
    return this.quizzes.getAttempt(user, id);
  }
}
