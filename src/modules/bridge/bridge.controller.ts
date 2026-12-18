import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { BridgeService } from './bridge.service';
import { ApiCCIPChain, ApiCCIPProposal } from './bridge.types';

function chain(value?: string): number | undefined {
	if (value === undefined || value === '') return undefined;
	if (!/^\d+$/.test(value)) throw new BadRequestException('Invalid chainId');
	return Number(value);
}

@ApiTags('Bridge Controller')
@Controller('bridge')
export class BridgeController {
	constructor(private readonly bridge: BridgeService) {}

	@Get('proposals')
	@ApiOperation({
		summary: 'CCIP Admin proposals of all chains, newest first',
		description:
			'Every proposal has a veto window before it can be enacted. `status=Pending` lists the ones still open to a veto. ' +
			'`details` is a JSON encoded struct with the data of the proposal type.',
	})
	@ApiQuery({ name: 'status', required: false, enum: ['Pending', 'Denied', 'Enacted'] })
	@ApiQuery({ name: 'type', required: false, enum: ['AddChain', 'RemoveChain', 'RemotePoolUpdate', 'AdminTransfer'] })
	@ApiQuery({ name: 'chainId', required: false })
	getProposals(@Query('status') status?: string, @Query('type') type?: string, @Query('chainId') chainId?: string): ApiCCIPProposal[] {
		const id = chain(chainId);
		return this.bridge
			.getProposals()
			.filter((p) => (!status || p.status === status) && (!type || p.type === type) && (id === undefined || p.chainId === id));
	}

	@Get('chains')
	@ApiOperation({
		summary: 'Remote chains registered in each CCIPAdmin contract',
		description: 'With the rate limits (wei and wei per second) of inbound and outbound transfers.',
	})
	@ApiQuery({ name: 'chainId', required: false, description: 'Local chain' })
	@ApiQuery({ name: 'active', required: false, enum: ['true', 'false'] })
	getChains(@Query('chainId') chainId?: string, @Query('active') active?: string): ApiCCIPChain[] {
		if (active && active !== 'true' && active !== 'false') throw new BadRequestException('Invalid active');
		const id = chain(chainId);
		return this.bridge
			.getChains()
			.filter((c) => (id === undefined || c.chainId === id) && (!active || c.active === (active === 'true')));
	}
}
