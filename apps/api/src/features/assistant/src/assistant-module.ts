import { Module } from '@nestjs/common';
import { AssistantAiService } from './assistant-ai-service.ts';
import { AssistantController } from './assistant-controller.ts';
import { AssistantSettingsService } from './assistant-settings-service.ts';

@Module({ controllers: [AssistantController], providers: [AssistantSettingsService, AssistantAiService] })
export class AssistantModule {}
