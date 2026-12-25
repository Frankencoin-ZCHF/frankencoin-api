import { Global, Logger, Module } from '@nestjs/common';
import { CacheDatabase } from './cache.database';
import { NotificationsDatabase } from './notifications.database';

if (process.env.DATABASE_URL && !process.env.CACHE_DATABASE_URL && !process.env.NOTIFICATIONS_DATABASE_URL) {
	new Logger('DatabaseModule').warn('DATABASE_URL is not used anymore, set CACHE_DATABASE_URL and NOTIFICATIONS_DATABASE_URL');
}

/**
 * The databases, available in all modules. Each one is optional: without `CACHE_DATABASE_URL` prices are held in memory
 * only, without `NOTIFICATIONS_DATABASE_URL` the Telegram bot is off. `DISABLE_DATABASE=true` turns off both.
 */
@Global()
@Module({
	providers: [CacheDatabase, NotificationsDatabase],
	exports: [CacheDatabase, NotificationsDatabase],
})
export class DatabaseModule {}
