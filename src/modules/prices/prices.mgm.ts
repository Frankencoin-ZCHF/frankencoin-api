import { ChainMain } from '@frankencoin/zchf';
import { ERC20Info } from './prices.types';
import { Address } from 'viem';
import { normalizeAddress } from 'utils/format';

export const ContractBlacklist: Address[] = [
	'0x5601b88A3F6700dd5cc9B94941431c6BfC077163',
	'0x691b4bAcBfE0e3bea191420e96ef41aA76729889',
	'0xCAf237F016CbA0E41b271E88e9088c09d495ee05',
	'0x372B2dC06478AA2c8182EeE0f12eA0e9A15E2913',
	'0xBA0D8F05700466d48A7464Ea27AA316875871A29',
	'0x64E0c986DfE96a8A22dfDFCDe1B08f953aC3Cb7d',
	'0xc040EaAA8187276278CAc428149e83Ce6271eFFF',
	'0x8dFDDfF2826a2bd362093DB50c0C6d2F37106abb',
	'0x0b4E3C402F6e2Af1A13a7e6bc14b75Fa4C4F5296',
	'0xb60a6Ed280d87c5B1bc9D1b7bd77d79792f33a03',
	'0xC83D68d4f7fb5A641923dA13bD005e437Db972d3',
	'0xBC6dc8C0DBf5d80D180167Cb12266e062199965B',
	'0xd503b7E9f38510fC86e9880268A3372520493C0B',
	'0x6538aFa226e2c2840E32B009FA02468aB3921ac6',
].map((i) => normalizeAddress(i));

export const ContractWhitelist: ERC20Info[] = [
	{
		chainId: ChainMain.mainnet.id,
		address: '0x79d4f0232A66c4c91b89c76362016A1707CFBF4f',
		name: 'VNX Franc',
		symbol: 'VCHF',
		decimals: 18,
	},
	{
		chainId: ChainMain.mainnet.id,
		address: '0xBD4DfC058eb95b8De5ceAF39966A1a70F5556F78',
		name: 'AllUnity CHF',
		symbol: 'CHFAU',
		decimals: 6,
	},
];
