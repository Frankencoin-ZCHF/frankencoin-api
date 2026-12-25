import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression, Interval } from '@nestjs/schedule';
import TelegramBot from 'node-telegram-bot-api';
import { NotificationsDatabase } from 'core/database/notifications.database';
import { IndexerStore } from 'core/indexer/indexer.store';
import { AnalyticsService } from 'modules/analytics/analytics.service';
import { BridgeService } from 'modules/bridge/bridge.service';
import { ChallengesService } from 'modules/challenges/challenges.service';
import { EcosystemFpsService } from 'modules/ecosystem/ecosystem.fps.service';
import { EcosystemFrankencoinService } from 'modules/ecosystem/ecosystem.frankencoin.service';
import { EcosystemMinterService } from 'modules/ecosystem/ecosystem.minter.service';
import { PositionsService } from 'modules/positions/positions.service';
import { PricesService } from 'modules/prices/prices.service';
import { SavingsLeadrateService } from 'modules/savings/savings.leadrate.service';
import { normalizeAddress } from 'utils/format';
import { AlertLedger, LedgerState, LOOKBACK_SECONDS } from './alert.ledger';
import { StatusMessage } from './messages/Status.message';
import { WeeklyInfosMessage } from './messages/WeeklyInfos.message';
import { WelcomeGroupMessage } from './messages/WelcomeGroup.message';
import { priceAlert } from './price.alerts';
import {
	Audience,
	ccipAlerts,
	challengeAlerts,
	equityAlerts,
	leadrateAlerts,
	minterAlerts,
	mintingAlerts,
	positionAlerts,
	TelegramAlert,
} from './telegram.alerts';
import { PositionPriceAlertState } from './telegram.types';

const ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

@Injectable()
export class TelegramService implements OnModuleInit {
	private readonly startUpTime = Date.now();
	private readonly logger = new Logger(this.constructor.name);
	private readonly bot: TelegramBot | null;
	private ledger: AlertLedger | undefined;
	private priceStates = new Map<string, PositionPriceAlertState>();
	private primingPrices = true;
	private updating = false;

	constructor(
		private readonly prisma: NotificationsDatabase,
		private readonly store: IndexerStore,
		private readonly frankencoin: EcosystemFrankencoinService,
		private readonly minter: EcosystemMinterService,
		private readonly fps: EcosystemFpsService,
		private readonly leadrate: SavingsLeadrateService,
		private readonly position: PositionsService,
		private readonly prices: PricesService,
		private readonly challenge: ChallengesService,
		private readonly analytics: AnalyticsService,
		private readonly bridge: BridgeService
	) {
		const token = process.env.TELEGRAM_BOT_TOKEN;
		this.bot = token && this.prisma.isEnabled() ? new TelegramBot(token, { polling: true }) : null;
	}

	async onModuleInit() {
		if (!this.bot) {
			this.logger.warn('Telegram is disabled, it needs TELEGRAM_BOT_TOKEN and NOTIFICATIONS_DATABASE_URL');
			return;
		}

		await this.restoreState();
		this.store.onChange(() => this.updateTelegram());
		void this.applyListener();
	}

	// ─── Sending ─────────────────────────────────────────────────────────────────

	async sendMessageAll(message: string) {
		const groups = await this.prisma.safeExecute(() => this.prisma.telegramGroup.findMany());
		if (!groups?.length) return;
		for (const group of groups) {
			await this.sendMessage(group.chatId, message);
		}
	}

	async sendMessageGroup(groups: string[], message: string) {
		if (groups.length == 0) return;
		for (const group of groups) {
			await this.sendMessage(group, message);
		}
	}

	async sendMessage(group: string | number, message: string) {
		try {
			this.logger.log(`Sending message to group id: ${group}`);
			await this.bot.sendMessage(group.toString(), message, { parse_mode: 'Markdown', disable_web_page_preview: true });
		} catch (error) {
			const msg = {
				notFound: 'chat not found',
				deleted: 'the group chat was deleted',
				blocked: 'bot was blocked by the user',
				parseEntities: 'parse entities',
			};

			if (typeof error === 'object') {
				if (error?.message.includes(msg.parseEntities)) {
					this.logger.warn(`Markdown parse error for group ${group}, retrying as plain text`);
					try {
						await this.bot.sendMessage(group.toString(), message, { disable_web_page_preview: true });
					} catch (e2) {
						this.logger.warn(`Plain text fallback also failed for group ${group}: ${e2?.message}`);
					}
				} else if (error?.message.includes(msg.deleted)) {
					this.logger.warn(msg.deleted + `: ${group}`);
					this.removeTelegramGroup(group);
				} else if (error?.message.includes(msg.notFound)) {
					this.logger.warn(msg.notFound + `: ${group}`);
					this.removeTelegramGroup(group);
				} else if (error?.message.includes(msg.blocked)) {
					this.logger.warn(msg.blocked + `: ${group}`);
					this.removeTelegramGroup(group);
				} else {
					this.logger.warn(error?.message);
				}
			} else {
				this.logger.warn(error);
			}
		}
	}

	// ─── Group management ─────────────────────────────────────────────────────

	async upsertTelegramGroup(id: number | string): Promise<boolean> {
		if (!id) return false;
		const chatId = id.toString();

		const existing = await this.prisma.safeExecute(() => this.prisma.telegramGroup.findUnique({ where: { chatId } }));
		if (existing) return false;

		try {
			await this.prisma.telegramGroup.create({ data: { chatId } });
		} catch (e: any) {
			return false;
		}

		this.logger.log(`Registered Telegram Group: ${id}`);
		await this.sendMessage(id, WelcomeGroupMessage(id));

		await this.addAlert(id, 'governance', '');
		await this.addAlert(id, 'allPositions', '');
		await this.sendMessage(chatId, '✅ Subscribed to *Governance* and *All Positions* alerts.');
		return true;
	}

	async removeTelegramGroup(id: number | string): Promise<boolean> {
		if (!id) return false;
		const chatId = id.toString();
		const result = await this.prisma.safeExecute(() => this.prisma.telegramGroup.deleteMany({ where: { chatId } }));
		const removed = (result?.count ?? 0) > 0;
		if (removed) {
			this.logger.log(`Removed Telegram Group: ${id}`);
			await this.prisma.safeExecute(() => this.prisma.telegramUserAlert.deleteMany({ where: { telegramId: chatId } }));
		}
		return removed;
	}

	// ─── Alert management ─────────────────────────────────────────────────────

	private async addAlert(telegramId: string | number, type: string, address: string): Promise<void> {
		telegramId = telegramId.toString();
		await this.prisma.safeExecute(() =>
			this.prisma.telegramUserAlert.upsert({
				where: { telegramId_type_address: { telegramId, type, address } },
				create: { telegramId, type, address },
				update: {},
			})
		);
	}

	private async removeAlert(telegramId: string, type: string, address: string): Promise<void> {
		await this.prisma.safeExecute(() => this.prisma.telegramUserAlert.deleteMany({ where: { telegramId, type, address } }));
	}

	// ─── Recipient resolution ─────────────────────────────────────────────────

	private async getGovernanceRecipients(): Promise<string[]> {
		const alerts = await this.prisma.safeExecute(() =>
			this.prisma.telegramUserAlert.findMany({ where: { type: 'governance', address: '' } })
		);
		return alerts?.map((a) => a.telegramId) ?? [];
	}

	private async getRecipients(audience: Audience): Promise<string[]> {
		if (audience.to === 'governance') return this.getGovernanceRecipients();

		// whoever watches all positions or this owner
		const alerts = await this.prisma.safeExecute(() =>
			this.prisma.telegramUserAlert.findMany({
				where: {
					OR: [
						{ type: 'allPositions', address: '' },
						{ type: 'owner', address: normalizeAddress(audience.owner) },
					],
				},
			})
		);
		const watchers = (alerts ?? []).map((a) => a.telegramId);
		const extra = audience.to === 'both' ? await this.getGovernanceRecipients() : [];
		return this.mergeRecipients(watchers, extra);
	}

	// Deduplicates and merges any number of recipient lists into one.
	private mergeRecipients(...lists: string[][]): string[] {
		return [...new Set(lists.flat())];
	}

	// ─── Alerts ────────────────────────────────────────────────────────────────

	/** After indexer changes and once a minute, for what depends on the clock and on market prices. Never runs twice at once. */
	@Interval(60_000)
	async updateTelegram(): Promise<void> {
		if (!this.bot || !this.ledger || this.updating) return;
		this.updating = true;

		try {
			await this.sendEventAlerts();
			await this.sendPriceAlerts();
		} catch (error) {
			this.logger.error(`Telegram update failed: ${error?.message ?? error}`);
		} finally {
			this.updating = false;
		}
	}

	private async sendEventAlerts() {
		const now = Math.floor(Date.now() / 1000);
		const since = now - LOOKBACK_SECONDS;

		// a source that is not loaded yet is tried again with the next run
		const sources: Record<string, () => TelegramAlert[] | Promise<TelegramAlert[]>> = {
			minters: () => minterAlerts(this.minter.getMinters()),
			leadrate: () => leadrateAlerts(this.leadrate.getModules(), this.leadrate.getRates()),
			positions: () => positionAlerts(this.position.getPositions(), now),
			minting: () =>
				mintingAlerts(
					this.position.getMintingUpdates({}, 200).items,
					this.position.getOpenPositions(),
					this.prices.getPricesMapping()
				),
			challenges: () =>
				challengeAlerts(this.challenge.getChallenges(), this.challenge.getBids({}, 200).items, this.position.getPositions()),
			ccip: () => ccipAlerts(this.bridge.getProposals(), this.bridge.getChains()),
			equity: async () => {
				const supply = this.fps.getEcosystemFpsInfo()?.token.totalSupply;
				if (supply === undefined) return [];
				return equityAlerts(await this.analytics.getEquityTrades(since, 'Invested'), supply);
			},
		};

		const alerts: TelegramAlert[] = [];
		for (const [name, collect] of Object.entries(sources)) {
			try {
				alerts.push(...(await collect()));
			} catch (error) {
				this.logger.debug(`No ${name} alerts: ${error?.message ?? error}`);
			}
		}

		const due = this.ledger.claim(alerts, now);
		await this.saveState('alerts', this.ledger.takeChanges(now));

		for (const alert of due) {
			try {
				await this.sendMessageGroup(await this.getRecipients(alert.audience), alert.message());
			} catch (error) {
				this.logger.error(`Alert ${alert.id} failed: ${error?.message ?? error}`);
			}
		}
	}

	private async sendPriceAlerts() {
		if (!this.position.isLoaded()) return;

		const prices = this.prices.getPricesMapping();
		const challenges = this.challenge.getChallenges({ status: 'Active' });
		let changed = false;

		for (const p of this.position.getOpenPositions()) {
			const price = prices[normalizeAddress(p.collateral)];
			if (!price || price.timestamp === 0) continue;

			const recipients = await this.getRecipients({ to: 'position', owner: p.owner });
			if (!recipients.length) continue;

			const key = `${p.chainId}:${p.position}`;
			const challenged = challenges
				.filter((c) => c.chainId === p.chainId && c.position === p.position)
				.reduce((sum, c) => sum + BigInt(c.size) - BigInt(c.filledSize), 0n);
			const balance = BigInt(p.collateralBalance);
			const challengedPct = balance > 0n ? Number((challenged * 10000n) / balance) / 100 : 0;

			const previous = this.priceStates.get(key);
			const { state, alert } = priceAlert(p, price, challengedPct, previous, Date.now());
			if (JSON.stringify(state) === JSON.stringify(previous)) continue;

			this.priceStates.set(key, state);
			changed = true;

			// without a stored state nobody knows what was already sent: only record the first pass
			if (alert && !this.primingPrices) {
				const to = alert.governance ? this.mergeRecipients(recipients, await this.getRecipients({ to: 'governance' })) : recipients;
				await this.sendMessageGroup(to, alert.message);
			}
		}

		// prices need a moment to be fetched after a start
		if (this.primingPrices && Date.now() > this.startUpTime + 3 * 60 * 1000) this.primingPrices = false;
		if (changed) await this.saveState('priceAlerts', Object.fromEntries(this.priceStates));
	}

	// ─── Stored state ──────────────────────────────────────────────────────────

	private async restoreState() {
		const load = (key: string) => this.prisma.safeExecute(() => this.prisma.telegramState.findUnique({ where: { key } }));
		const [alerts, priceAlerts] = await Promise.all([load('alerts'), load('priceAlerts')]);

		this.ledger = new AlertLedger(Math.floor(Date.now() / 1000), alerts?.data as unknown as LedgerState | undefined);
		this.priceStates = new Map(Object.entries((priceAlerts?.data ?? {}) as Record<string, PositionPriceAlertState>));
		this.primingPrices = !priceAlerts;
	}

	private async saveState(key: string, data: object | undefined) {
		if (!data) return;
		await this.prisma.safeExecute(() => this.prisma.telegramState.upsert({ where: { key }, create: { key, data }, update: { data } }));
	}

	// ─── Command handlers ─────────────────────────────────────────────────────

	private async handleStart(chatId: number | string, id: string, param: string): Promise<void> {
		if (param === '') {
			await this.addAlert(id, 'governance', '');
			await this.addAlert(id, 'allPositions', '');
			await this.sendMessage(chatId, '✅ Subscribed to *Governance* and *All Positions* alerts.');
		} else if (param.toUpperCase() === 'GOV') {
			await this.addAlert(id, 'governance', '');
			await this.sendMessage(chatId, '✅ Subscribed to *Governance* alerts.');
		} else if (param.toUpperCase() === 'ALL') {
			await this.addAlert(id, 'allPositions', '');
			await this.sendMessage(chatId, '✅ Subscribed to *All Positions* alerts.');
		} else if (ADDRESS_REGEX.test(param)) {
			const addr = normalizeAddress(param);
			await this.addAlert(id, 'owner', addr);
			await this.sendMessage(chatId, `✅ Subscribed to owner \`${addr}\`.`);
		} else {
			await this.sendMessage(
				chatId,
				`⚠️ Unknown parameter: \`${param}\`\n\nUsage: /start · /start GOV · /start ALL · /start <owner address>`
			);
		}
	}

	private async handleStop(chatId: number | string, id: string, param: string): Promise<void> {
		if (param === '') {
			await this.sendMessage(chatId, `ℹ️ Specify what to stop:\n/stop GOV · /stop ALL · /stop <owner address>`);
		} else if (param.toUpperCase() === 'GOV') {
			await this.removeAlert(id, 'governance', '');
			await this.sendMessage(chatId, '✅ Governance alerts removed.');
		} else if (param.toUpperCase() === 'ALL') {
			await this.removeAlert(id, 'allPositions', '');
			await this.sendMessage(chatId, '✅ All Positions alerts removed.');
		} else if (ADDRESS_REGEX.test(param)) {
			const addr = normalizeAddress(param);
			await this.removeAlert(id, 'owner', addr);
			await this.sendMessage(chatId, `✅ Stopped tracking \`${addr}\`.`);
		} else {
			await this.sendMessage(chatId, `⚠️ Unknown parameter: \`${param}\`\n\nUsage: /stop GOV · /stop ALL · /stop <owner address>`);
		}
	}

	private async handleStatus(chatId: number | string, id: string): Promise<void> {
		const alerts = await this.prisma.safeExecute(() => this.prisma.telegramUserAlert.findMany({ where: { telegramId: id } }));
		const governance = alerts?.some((a) => a.type === 'governance') ?? false;
		const allPositions = alerts?.some((a) => a.type === 'allPositions') ?? false;
		const owners = alerts?.filter((a) => a.type === 'owner').map((a) => a.address) ?? [];
		await this.sendMessage(chatId, StatusMessage(chatId, governance, allPositions, owners));
	}

	// ─── Bot listener ─────────────────────────────────────────────────────────

	async applyListener() {
		try {
			await this.bot.setMyCommands([
				{ command: 'start', description: 'Subscribe to alerts (GOV, ALL, or owner address)' },
				{ command: 'stop', description: 'Unsubscribe (GOV, ALL, or owner address)' },
				{ command: 'status', description: 'Show your active subscriptions' },
				{ command: 'help', description: 'Show available commands' },
			]);
			this.logger.log('Bot command menu registered');
		} catch (e) {
			this.logger.warn(`Failed to set bot commands: ${e.message}`);
		}

		this.bot.on('message', async (m) => {
			await this.upsertTelegramGroup(m.chat.id);

			const text = m.text?.replace(/^(\/\w+)@\w+/, '$1');
			if (!text) return;

			const id = m.chat.id.toString();

			if (text.startsWith('/start')) {
				const param = text.slice(6).trim();
				await this.handleStart(m.chat.id, id, param);
			} else if (text.startsWith('/stop')) {
				const param = text.slice(5).trim();
				await this.handleStop(m.chat.id, id, param);
			} else if (text === '/status') {
				await this.handleStatus(m.chat.id, id);
			} else if (text === '/help') {
				await this.sendMessage(m.chat.id, WelcomeGroupMessage(m.chat.id));
			}
		});
	}

	// ─── Scheduled jobs ───────────────────────────────────────────────────────

	@Cron(CronExpression.EVERY_WEEK)
	async scheduleWeeklyInfos() {
		if (!this.bot) return;

		// two full 30d windows are needed for the rolling average comparison
		const infos = this.analytics.getDailyLog(Math.floor(Date.now() / 1000) - 60 * 86400);
		if (infos.length === 0) {
			this.logger.warn('scheduleWeeklyInfos: no analytics data available, skipping');
			return;
		}

		const groups = await this.getGovernanceRecipients();
		await this.sendMessageGroup(groups, WeeklyInfosMessage(infos, this.frankencoin.getTotalSupply()));
	}
}
