import { Injectable } from '@nestjs/common';
import { DatabaseService } from './database.service';

// Same as prisma/schema/price.prisma
export const CACHE_TABLES = [
	`CREATE TABLE IF NOT EXISTS "price_cache" (
		"address" TEXT NOT NULL,
		"data" JSONB NOT NULL,
		"updatedAt" TIMESTAMP(3) NOT NULL,
		CONSTRAINT "price_cache_pkey" PRIMARY KEY ("address")
	)`,
	`CREATE TABLE IF NOT EXISTS "price_history" (
		"timestamp" BIGINT NOT NULL,
		"prices" JSONB NOT NULL,
		"updatedAt" TIMESTAMP(3) NOT NULL,
		CONSTRAINT "price_history_pkey" PRIMARY KEY ("timestamp")
	)`,
	`CREATE TABLE IF NOT EXISTS "price_history_ratio" (
		"timestamp" BIGINT NOT NULL,
		"collateralRatioByFreeFloat" DOUBLE PRECISION NOT NULL,
		"collateralRatioBySupply" DOUBLE PRECISION NOT NULL,
		"updatedAt" TIMESTAMP(3) NOT NULL,
		CONSTRAINT "price_history_ratio_pkey" PRIMARY KEY ("timestamp")
	)`,
];

/** Current prices and their history. Can be emptied at any time, the API fills it again. */
@Injectable()
export class CacheDatabase extends DatabaseService {
	constructor() {
		super('CACHE_DATABASE_URL', CACHE_TABLES);
	}
}
