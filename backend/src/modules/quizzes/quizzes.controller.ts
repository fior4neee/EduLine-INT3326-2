import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMinSize, IsArray, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { IdParam } from '../../common/ids/public-id.pipes';
import { QuizzesService } from './quizzes.service';

class FinalQuestionDto {
  @IsString() @MinLength(1) @MaxLength(2000) questionText!: string;
  @IsArray() @IsString({ each: true }) @MinLength(1, { each: true }) @MaxLength(500, { each: true }) options!: string[];
  @IsInt() @Min(0) correctOptionIndex!: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000) points?: number;
}

class SaveFinalQuizDto {
  @IsString() @MinLength(1) @MaxLength(200) title!: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) passingScorePercentage?: number;
  @IsOptional() @IsInt() @Min(1) @Max(600) timeLimitMinutes?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(100) maxAttempts?: number | null;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => FinalQuestionDto) questions!: FinalQuestionDto[];
}

class SubmitFinalQuizDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => FinalAnswerDto) answers!: FinalAnswerDto[];
}

class FinalAnswerDto {
  @IsString() questionId!: string;
  @IsOptional() @IsInt() @Min(0) selectedOptionIndex!: number | null;
}

@ApiTags('quizzes')
@ApiBearerAuth()
@Controller()
export class QuizzesController {
  constructor(private readonly quizzes: QuizzesService) {}

  @Roles('Instructor', 'Admin')
  @Get('instructor/courses/:id/final-quiz')
  getForEditor(@CurrentUser() user: AuthUser, @IdParam('id', 'course') courseId: number) {
    return this.quizzes.getForEditor(user, courseId);
  }

  @Roles('Instructor', 'Admin')
  @Put('instructor/courses/:id/final-quiz')
  save(@CurrentUser() user: AuthUser, @IdParam('id', 'course') courseId: number, @Body() dto: SaveFinalQuizDto) {
    return this.quizzes.save(user, courseId, dto);
  }

  @Roles('Student')
  @Get('courses/:id/final-quiz')
  getForStudent(@CurrentUser() user: AuthUser, @IdParam('id', 'course') courseId: number) {
    return this.quizzes.getForStudent(user, courseId);
  }

  @Roles('Student')
  @Post('courses/:id/final-quiz/attempts')
  start(@CurrentUser() user: AuthUser, @IdParam('id', 'course') courseId: number) {
    return this.quizzes.start(user, courseId);
  }

  @Roles('Student')
  @Post('final-quiz/attempts/:id/submit')
  submit(@CurrentUser() user: AuthUser, @IdParam('id', 'attempt') attemptId: number, @Body() dto: SubmitFinalQuizDto) {
    return this.quizzes.submit(user, attemptId, dto);
  }

  @Roles('Student')
  @Put('final-quiz/attempts/:id/answers')
  saveAnswers(@CurrentUser() user: AuthUser, @IdParam('id', 'attempt') attemptId: number, @Body() dto: SubmitFinalQuizDto) {
    return this.quizzes.saveAnswers(user, attemptId, dto);
  }
}
