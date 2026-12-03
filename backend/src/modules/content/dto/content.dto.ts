import { ApiProperty } from '@nestjs/swagger';
import { ArrayMinSize, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { PublicIdArray } from '../../../common/ids/public-id.pipes';
import { Trim } from '../../../common/validation/transforms';

export class CreateModuleDto {
  @Trim()
  @IsString()
  @Length(1, 200)
  title: string;
}

export class UpdateModuleDto {
  @Trim()
  @IsString()
  @Length(1, 200)
  title: string;
}

// Every field is optional; omitted fields keep their value. The slug never
// changes, so links to the lesson keep working after a rename.
export class UpdateLessonDto {
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 200)
  title?: string;

  // Text lessons only. null empties the lesson.
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(50_000)
  textContent?: string | null;

  // null = unknown.
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(1000)
  estimatedDurationMinutes?: number | null;

  @IsOptional()
  @IsBoolean()
  isPreview?: boolean;

  // Move the lesson to another module of the same course (placed last there).
  @IsOptional()
  @IsString()
  @MaxLength(40)
  moduleId?: string;
}

// The new order: every module of the course (or every lesson of the module),
// each exactly once, first to last.
export class ReorderModulesDto {
  @PublicIdArray('module', 500)
  @ArrayMinSize(1)
  orderedIds: number[];
}

export class ReorderLessonsDto {
  @PublicIdArray('lesson', 500)
  @ArrayMinSize(1)
  orderedIds: number[];
}

// Quiz and Assignment lessons are created with their quiz/assignment (week 6).
// Video and Document files are uploaded separately (week 4, signed URLs).
export const CREATABLE_LESSON_TYPES = ['Text', 'Video', 'Document'] as const;

export class CreateLessonDto {
  @Trim()
  @IsString()
  @Length(1, 200)
  title: string;

  @ApiProperty({ enum: CREATABLE_LESSON_TYPES })
  @IsIn(CREATABLE_LESSON_TYPES)
  type: (typeof CREATABLE_LESSON_TYPES)[number];

  // Body of a Text lesson (plain text or Markdown).
  @IsOptional()
  @IsString()
  @MaxLength(50_000)
  textContent?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  estimatedDurationMinutes?: number;

  // Free preview: visible without enrolling.
  @IsOptional()
  @IsBoolean()
  isPreview?: boolean;
}

// What a lesson file is: the lesson's video, or a downloadable resource (PDF).
export const LESSON_FILE_KINDS = ['video', 'resource'] as const;
export type LessonFileKind = (typeof LESSON_FILE_KINDS)[number];

export class LessonUploadUrlDto {
  @ApiProperty({ enum: LESSON_FILE_KINDS })
  @IsIn(LESSON_FILE_KINDS)
  kind: LessonFileKind;

  // video: video/mp4 or video/webm. resource: application/pdf.
  @IsString()
  @MaxLength(100)
  contentType: string;

  @IsInt()
  @Min(1)
  sizeBytes: number;
}

export class LessonUploadCompleteDto {
  @ApiProperty({ enum: LESSON_FILE_KINDS })
  @IsIn(LESSON_FILE_KINDS)
  kind: LessonFileKind;

  // The key returned by upload-url.
  @IsString()
  @Length(1, 300)
  key: string;
}
