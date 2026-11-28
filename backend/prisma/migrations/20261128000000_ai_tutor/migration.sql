-- AI tutor (docs/ai-tutor.md): public catalog chunks with embeddings, and a
-- per-user daily question counter.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE "tutor_chunks" (
    "id" SERIAL NOT NULL,
    "source_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "course_id" INTEGER,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "embedding" vector(1024),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tutor_chunks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tutor_chunks_source_key_key" ON "tutor_chunks"("source_key");
CREATE INDEX "tutor_chunks_course_id_idx" ON "tutor_chunks"("course_id");

CREATE TABLE "tutor_usage" (
    "user_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "tutor_usage_pkey" PRIMARY KEY ("user_id","day")
);

ALTER TABLE "tutor_usage" ADD CONSTRAINT "tutor_usage_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
