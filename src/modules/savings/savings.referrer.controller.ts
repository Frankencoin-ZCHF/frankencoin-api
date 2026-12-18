import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { address } from './savings.query';
import { SavingsReferrerService } from './savings.referrer.service';
import { SavingsReferrerAccount, SavingsReferrerEarning } from './savings.referrer.types';

@ApiTags('Savings Controller')
@Controller('savings/referrer')
export class SavingsReferrerController {
	constructor(private readonly referrer: SavingsReferrerService) {}

	@Get(':referrer/accounts')
	@ApiOperation({ summary: 'Savings accounts that use this referrer' })
	getAccounts(@Param('referrer') referrer: string): Promise<SavingsReferrerAccount[]> {
		return this.referrer.getAccounts(address('referrer', referrer));
	}

	@Get(':referrer/earnings')
	@ApiOperation({ summary: 'Referrer fees earned, per account' })
	getEarnings(@Param('referrer') referrer: string): Promise<SavingsReferrerEarning[]> {
		return this.referrer.getEarnings(address('referrer', referrer));
	}
}
