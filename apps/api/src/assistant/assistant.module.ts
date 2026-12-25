import { Module } from "@nestjs/common";
import { AssistantController } from "./assistant.controller";
import { AssistantService } from "./assistant.service";
import { EndpointReader } from "./endpoint-reader";
import { GeminiLlm, geminiConfig } from "./llm/gemini";
import { Llm } from "./llm/llm";

@Module({
  controllers: [AssistantController],
  providers: [AssistantService, EndpointReader, { provide: Llm, useFactory: () => new GeminiLlm(geminiConfig()) }],
})
export class AssistantModule {}
