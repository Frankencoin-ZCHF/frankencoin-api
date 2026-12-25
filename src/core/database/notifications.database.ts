import { Injectable } from '@nestjs/common';
import { DatabaseService } from './database.service';

// Same as prisma/schema/telegram.prisma
export const NOTIFICATIONS_TABLES = [
	`CREATE TABLE IF NOT EXISTS "telegram_groups" (
		"chatId" TEXT NOT NULL,
		"subscriptions" JSONB,
		"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
		"updatedAt" TIMESTAMP(3) NOT NULL,
		CONSTRAINT "telegram_groups_pkey" PRIMARY KEY ("chatId")
	)`,
	`CREATE TABLE IF NOT EXISTS "telegram_user_alerts" (
		"id" TEXT NOT NULL,
		"telegramId" TEXT NOT NULL,
		"type" TEXT NOT NULL,
		"address" TEXT NOT NULL,
		"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
		CONSTRAINT "telegram_user_alerts_pkey" PRIMARY KEY ("id")
	)`,
	`CREATE UNIQUE INDEX IF NOT EXISTS "telegram_user_alerts_telegramId_type_address_key"
		ON "telegram_user_alerts"("telegramId", "type", "address")`,
	`CREATE TABLE IF NOT EXISTS "telegram_state" (
		"key" TEXT NOT NULL,
		"data" JSONB NOT NULL,
		"updatedAt" TIMESTAMP(3) NOT NULL,
		CONSTRAINT "telegram_state_pkey" PRIMARY KEY ("key")
	)`,
];

/** Telegram subscriptions and what was already sent. Exists nowhere else: needs backups. */
@Injectable()
export class NotificationsDatabase extends DatabaseService {
	constructor() {
		super('NOTIFICATIONS_DATABASE_URL', NOTIFICATIONS_TABLES);
	}

	/** Without its subscriptions the bot would silently lose alerts, so do not start without them */
	async onModuleInit() {
		await super.onModuleInit();
		if (this.isEnabled() && !(await this.ready())) throw new Error('The notifications database is not available');
	}
}
