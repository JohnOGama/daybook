import { Body, Controller, Get, Inject, Post, Put, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { parseOrThrow } from '../../../shared/utils/parse-or-throw.ts';
import { AuthGuard, UserId } from '../../auth/index.ts';
import { AssistantAiService } from './assistant-ai-service.ts';
import { chatSchema, liveTokenSchema, settingsSchema } from './assistant-schemas.ts';
import { AssistantSettingsService } from './assistant-settings-service.ts';

@UseGuards(AuthGuard)
@Controller('assistant')
export class AssistantController {
  constructor(
    @Inject(AssistantSettingsService) private readonly settings: AssistantSettingsService,
    @Inject(AssistantAiService) private readonly ai: AssistantAiService,
  ) {}

  @Get('settings')
  async getSettings(@UserId() userId: string) {
    return { offTools: await this.settings.offTools(userId) };
  }

  @Put('settings')
  async saveSettings(@UserId() userId: string, @Body() body: unknown) {
    const { offTools } = parseOrThrow(settingsSchema, body);
    await this.settings.save(userId, offTools);
    return { offTools: await this.settings.offTools(userId) };
  }

  // Streams the reply as NDJSON, one ChatEvent per line. Errors before the first event (bad body, AI off) stay
  // normal JSON responses; a failure after that becomes a final `error` line.
  @Post('chat')
  async chat(@UserId() userId: string, @Body() body: unknown, @Res() res: Response) {
    const input = parseOrThrow(chatSchema, body);
    const events = this.ai.chat({ ...input, offTools: await this.settings.offTools(userId) });
    const first = await events.next();
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    try {
      if (!first.done) res.write(`${JSON.stringify(first.value)}\n`);
      for await (const event of events) res.write(`${JSON.stringify(event)}\n`);
    } catch (error) {
      console.error('Assistant chat failed', error);
      res.write(`${JSON.stringify({ type: 'error', message: "The assistant couldn't answer just now." })}\n`);
    } finally {
      res.end();
    }
  }

  @Post('live-token')
  async liveToken(@UserId() userId: string, @Body() body: unknown) {
    const input = parseOrThrow(liveTokenSchema, body);
    return this.ai.liveToken({ ...input, offTools: await this.settings.offTools(userId) });
  }
}
