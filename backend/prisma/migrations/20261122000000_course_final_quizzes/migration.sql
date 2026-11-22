ALTER TABLE "quizzes" ALTER COLUMN "lesson_id" DROP NOT NULL;
ALTER TABLE "quizzes" ADD COLUMN "final_course_id" INTEGER;

ALTER TABLE "quizzes"
  ADD CONSTRAINT "quizzes_final_course_id_fkey"
  FOREIGN KEY ("final_course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "quizzes_final_course_id_key" ON "quizzes"("final_course_id");
ALTER TABLE "quizzes"
  ADD CONSTRAINT "quizzes_context_check"
  CHECK (("lesson_id" IS NOT NULL AND "final_course_id" IS NULL) OR
         ("lesson_id" IS NULL AND "final_course_id" = "course_id"));
