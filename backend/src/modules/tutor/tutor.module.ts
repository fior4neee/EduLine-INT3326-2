import { Module } from '@nestjs/common';
import { ChatModel, DeepSeekChatModel, EmbeddingClient, HfEmbeddingClient } from './ai-clients';
import { TutorIndexService } from './tutor-index.service';
import { TutorController } from './tutor.controller';
import { TutorService } from './tutor.service';

// AI tutor (docs/ai-tutor.md): answers from the public catalog and the lessons the
// student may open.
@Module({
  controllers: [TutorController],
  providers: [
    TutorService,
    TutorIndexService,
    { provide: EmbeddingClient, useClass: HfEmbeddingClient },
    { provide: ChatModel, useClass: DeepSeekChatModel },
  ],
})
export class TutorModule {}
