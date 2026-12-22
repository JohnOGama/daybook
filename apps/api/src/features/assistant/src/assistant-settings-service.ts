import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '../../../shared/db/create-db.ts';
import { assistantSettings } from '../../../shared/db/schema.ts';
import type { AssistantTool } from './assistant-schemas.ts';

@Injectable()
export class AssistantSettingsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async offTools(userId: string): Promise<AssistantTool[]> {
    const [row] = await this.db.select({ offTools: assistantSettings.offTools }).from(assistantSettings).where(eq(assistantSettings.userId, userId));
    return (row?.offTools ?? []) as AssistantTool[];
  }

  async save(userId: string, offTools: AssistantTool[]): Promise<void> {
    const unique = [...new Set(offTools)];
    await this.db
      .insert(assistantSettings)
      .values({ userId, offTools: unique })
      .onConflictDoUpdate({ target: assistantSettings.userId, set: { offTools: unique, updatedAt: new Date() } });
  }
}
