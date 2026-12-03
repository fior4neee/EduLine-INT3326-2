import { Body, Controller, Get, HttpCode, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Trim } from '../../common/validation/transforms';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { IdParam } from '../../common/ids/public-id.pipes';
import { LessonQuizEditorService } from './lesson-quiz-editor.service';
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

class QuestionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  questionText!: string;

  // 2–8 options (checked by the service, with a clear error code).
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(500, { each: true })
  options!: string[];

  @IsInt()
  @Min(0)
  @Max(7)
  correctOptionIndex!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  points?: number;
}

class CreateLessonQuizDto {
  @Trim()
  @IsString()
  @Length(1, 200)
  title!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  passingScorePercentage?: number;

  // null = untimed.
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(600)
  timeLimitMinutes?: number | null;

  // null = unlimited.
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(100)
  maxAttempts?: number | null;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(1000)
  estimatedDurationMinutes?: number | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => QuestionDto)
  questions!: QuestionDto[];
}

// Omitted fields keep their value.
class UpdateLessonQuizDto {
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 200)
  title?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  passingScorePercentage?: number;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(600)
  timeLimitMinutes?: number | null;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(100)
  maxAttempts?: number | null;

  // Replaces all questions. 409 QUIZ_ALREADY_ATTEMPTED once a student has started.
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => QuestionDto)
  questions?: QuestionDto[];
}

// Quizzes in Quiz lessons (docs/quiz-submission-design.md §3). The lesson's
// quizId comes from GET /lessons/{id}.
@ApiTags('quizzes')
@ApiBearerAuth()
@Controller()
export class LessonQuizzesController {
  constructor(
    private readonly quizzes: LessonQuizzesService,
    private readonly editor: LessonQuizEditorService,
  ) {}

  // Course staff: adds a Quiz lesson with its quiz at the end of the module.
  @Roles('Instructor', 'Admin')
  @Post('modules/:id/quizzes')
  create(@CurrentUser() user: AuthUser, @IdParam('id', 'module') moduleId: number, @Body() dto: CreateLessonQuizDto) {
    return this.editor.create(user, moduleId, dto);
  }

  // Course staff: settings and, until a student starts, the questions.
  @Roles('Instructor', 'Admin')
  @Patch('quizzes/:id')
  update(@CurrentUser() user: AuthUser, @IdParam('id', 'quiz') id: number, @Body() dto: UpdateLessonQuizDto) {
    return this.editor.update(user, id, dto);
  }

  // Course staff: every student's attempts, newest first.
  @Roles('Instructor', 'Admin')
  @Get('quizzes/:id/attempts')
  listAttempts(@CurrentUser() user: AuthUser, @IdParam('id', 'quiz') id: number) {
    return this.editor.listAttempts(user, id);
  }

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
