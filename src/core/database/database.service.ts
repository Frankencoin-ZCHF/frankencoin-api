import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

const RETRY_DELAY = 60_000;
const TABLES_LOCK = 20251225; // any number, the same for all instances

/**
 * A database with its own connection. Its tables are created when they do not exist.
 * Prisma generates one client for all tables, use only those of the respective database.
 */
export abstract class DatabaseService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
	protected readonly logger = new Logger(this.constructor.name);
	private readonly enabled: boolean;
	private preparing: Promise<boolean> | undefined;
	private retryAt = 0;

	protected constructor(
		private readonly variable: string,
		private readonly tables: readonly string[]
	) {
		const url = process.env[variable];
		const enabled = !!url && process.env.DISABLE_DATABASE !== 'true';
		super(enabled ? { datasourceUrl: url, log: ['error', 'warn'], errorFormat: 'minimal' } : undefined);
		this.enabled = enabled;
	}

	async onModuleInit() {
		if (this.enabled) await this.ready();
		else
			this.logger.warn(
				`Not used: ${process.env.DISABLE_DATABASE === 'true' ? 'DISABLE_DATABASE is set' : `${this.variable} is not set`}`
			);
	}

	async onModuleDestroy() {
		if (this.enabled) await this.$disconnect();
	}

	/** Whether the database is configured */
	isEnabled(): boolean {
		return this.enabled;
	}

	/** True once connected and all tables exist. A failed attempt is repeated after a minute at the earliest. */
	ready(): Promise<boolean> {
		if (!this.enabled || Date.now() < this.retryAt) return Promise.resolve(false);

		this.preparing ??= this.prepare().catch((error) => {
			this.logger.error(`Database is not available: ${error?.message ?? error}`);
			this.preparing = undefined;
			this.retryAt = Date.now() + RETRY_DELAY;
			return false;
		});
		return this.preparing;
	}

	/** Result of the operation, null if the database is not available or the operation failed */
	async safeExecute<T>(operation: () => Promise<T>): Promise<T | null> {
		if (!(await this.ready())) return null;

		try {
			return await operation();
		} catch (error) {
			this.logger.error('Database operation failed', error);
			return null;
		}
	}

	private async prepare(): Promise<boolean> {
		await this.$connect();
		// The lock lets several instances start at the same time
		const statements = [`SELECT pg_advisory_xact_lock(${TABLES_LOCK})`, ...this.tables];
		await this.$transaction(statements.map((statement) => this.$executeRawUnsafe(statement)));
		this.logger.log('Database connected');
		return true;
	}
}
