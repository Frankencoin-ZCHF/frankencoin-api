import { BadRequestException, Controller, Get, Query, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { gql } from '@apollo/client/core';
import { ADDRESS } from '@frankencoin/zchf';
import { erc20Abi } from 'viem';
import { StablecoinBridgeV1ABI } from '@frankencoin/zchf';
import { VIEM_CONFIG, PONDER_CLIENT } from 'app.config';

const deployments = {
 CHFAU: {bridge:ADDRESS[1].stablecoinBridgeCHFAU,token:ADDRESS[1].chfauToken},
 XCHF: {bridge:ADDRESS[1].stablecoinBridgeXCHF,token:ADDRESS[1].xchfToken},
 VCHF: {bridge:ADDRESS[1].stablecoinBridgeVCHF,token:ADDRESS[1].vchfToken},
};
function selectBridge(value: unknown = 'CHFAU') {
 if(typeof value!=='string'||!Object.prototype.hasOwnProperty.call(deployments,value)) throw new BadRequestException('Unknown stablecoin');
 const symbol=value as keyof typeof deployments;
 return {symbol,...deployments[symbol],bridge:deployments[symbol].bridge.toLowerCase() as `0x${string}`};
}
const kinds = ['Mint', 'Burn', 'Credit', 'Payout'];
const addressPattern = /^0x[0-9a-f]{40}$/i;
const hashPattern = /^0x[0-9a-f]{64}$/i;
const unsigned = /^\d+$/;
const signed = /^-?\d+$/;

export function parseBridgeFilters(q: Record<string, unknown>) {
 const integer = (key: string, fallback?: number) => {
  const value = q[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d{1,10}$/.test(value)) throw new BadRequestException('Invalid '+key);
  return Number(value);
 };
 const {bridge,symbol}=selectBridge(q.bridge);
 const limit = integer('limit', 50);
 const from = integer('from');
 const to = integer('to');
 if (limit < 1 || limit > 100 || (from !== undefined && to !== undefined && from >= to)) throw new BadRequestException('Invalid window or limit');
 const kind = q.kind;
 if (kind !== undefined && (typeof kind !== 'string' || !kinds.includes(kind))) throw new BadRequestException('Invalid event kind');
 const account = q.account;
 if (account !== undefined && (typeof account !== 'string' || !addressPattern.test(account))) throw new BadRequestException('Invalid account');
 const after = q.after;
 if (after !== undefined && (typeof after !== 'string' || !after.length || after.length > 2000)) throw new BadRequestException('Invalid cursor');
 // Only validated scalars are interpolated; opaque cursors use GraphQL variables.
 const where = ['bridge: '+JSON.stringify(bridge)];
 if (kind !== undefined) where.push('kind: '+JSON.stringify(kind));
 if (typeof account === 'string') where.push('account: '+JSON.stringify(account.toLowerCase()));
 if (from !== undefined) where.push('created_gte: '+JSON.stringify(String(from)));
 if (to !== undefined) where.push('created_lt: '+JSON.stringify(String(to)));
 return {limit, after, bridge,symbol,where:where.join(', ')};
}

export function projectBridgeEvent(row: any, bridge=selectBridge().bridge, symbol='CHFAU') {
 if (!row || typeof row.id !== 'string' || row.bridge?.toLowerCase() !== bridge || row.chainId !== 1 ||
 !kinds.includes(row.kind) || !addressPattern.test(row.account) || !addressPattern.test(row.sender) ||
 !hashPattern.test(row.txHash) || !hashPattern.test(row.blockHash) ||
 !unsigned.test(row.amount) || !signed.test(row.issuanceDelta) || !unsigned.test(row.created) ||
 !unsigned.test(row.blockNumber) || !Number.isSafeInteger(row.logIndex) || row.logIndex < 0)
  throw new ServiceUnavailableException('Invalid indexed bridge event');
 const issuance = row.kind === 'Mint' || row.kind === 'Burn';
 const amount = BigInt(row.amount);
 const expected = row.kind === 'Mint' ? amount : row.kind === 'Burn' ? -amount : 0n;
 if ((!Number.isInteger(row.decimals)||row.decimals<0||row.decimals>18||(issuance&&row.decimals!==18)) || BigInt(row.issuanceDelta) !== expected)
  throw new ServiceUnavailableException('Invalid bridge accounting');
 return {id:row.id, chainId:1, bridge, kind:row.kind, account:row.account, sender:row.sender,
  amountRaw:String(amount), asset:issuance?'ZCHF':symbol, decimals:row.decimals,
  issuanceDeltaRaw:String(expected), timestamp:String(row.created), blockNumber:String(row.blockNumber),
  blockHash:row.blockHash, txHash:row.txHash, logIndex:row.logIndex};
}

@ApiTags('Stablecoin Bridge')
@Controller('ecosystem/stablecoin-bridge')
export class EcosystemStablecoinBridgeController {
 @Get('events')
 @ApiOperation({summary:'Indexed CHFAU bridge events, newest first',description:'Mint/Burn amounts use 18 decimals; Credit/Payout use 6. Continue with nextCursor and identical filters. Indexed data may lag chain head.'})
 @ApiQuery({name:'bridge',required:false,enum:Object.keys(deployments)})
 @ApiQuery({name:'kind',required:false,enum:kinds})
 @ApiQuery({name:'account',required:false})
 @ApiQuery({name:'from',required:false,description:'Inclusive Unix seconds'})
 @ApiQuery({name:'to',required:false,description:'Exclusive Unix seconds'})
 @ApiQuery({name:'limit',required:false,type:Number})
 @ApiQuery({name:'after',required:false})
 async events(@Query() q: Record<string,unknown>) {
  const {limit,after,where,bridge,symbol}=parseBridgeFilters(q);
  try {
   const result=await PONDER_CLIENT.query({fetchPolicy:'no-cache',query:gql(`query($after:String){stablecoinBridgeEvents(where:{${where}},orderBy:"created",orderDirection:"desc",limit:${limit},after:$after){items{id chainId bridge kind account sender amount decimals issuanceDelta created blockNumber blockHash txHash logIndex} pageInfo{hasNextPage endCursor}}}`),variables:{after:after??null}});
   const page=result.data?.stablecoinBridgeEvents;
   if (!Array.isArray(page?.items) || page.items.length>limit || typeof page.pageInfo?.hasNextPage!=='boolean') throw new Error('Invalid page');
   const next=page.pageInfo.hasNextPage?page.pageInfo.endCursor:null;
   if(page.pageInfo.hasNextPage && (typeof next!=='string'||!next.length||next.length>2000||next===after)) throw new Error('Invalid cursor');
   const events=page.items.map(row=>projectBridgeEvent(row,bridge,symbol));
   if(new Set(events.map(e=>e.id)).size!==events.length) throw new Error('Duplicate events');
   return {chainId:1,bridge,source:'Ponder',retrievedAt:new Date().toISOString(),events,nextCursor:next,scope:'Indexed event page; not a completeness or finality guarantee.'};
  } catch { throw new ServiceUnavailableException('Stablecoin bridge index unavailable'); }
 }

 @Get('list')
 @ApiOperation({summary:'Stablecoin bridge deployments and historical coverage'})
 list() { return Object.keys(deployments).map(symbol=>({...selectBridge(symbol),historicalCoverage:'native_events_only; legacy conversions may be absent'})); }

 @Get('overview')
 @ApiQuery({name:'bridge',required:false,enum:Object.keys(deployments)})
 @ApiOperation({summary:'Current on-chain bridge state at a common block'})
 async overview(@Query('bridge') selection?: string) {
  const {bridge,token,symbol}=selectBridge(selection);
  try {
   const client=VIEM_CONFIG[1];
   const block=await client.getBlock({blockTag:'finalized'});
   const blockNumber=block.number;
   const [minted,limit,horizon,balance,decimals,actualToken]=await Promise.all([
    client.readContract({address:bridge,abi:StablecoinBridgeV1ABI,functionName:'minted',blockNumber}),
    client.readContract({address:bridge,abi:StablecoinBridgeV1ABI,functionName:'limit',blockNumber}),
    client.readContract({address:bridge,abi:StablecoinBridgeV1ABI,functionName:'horizon',blockNumber}),
    client.readContract({address:token,abi:erc20Abi,functionName:'balanceOf',args:[bridge],blockNumber}),
    client.readContract({address:token,abi:erc20Abi,functionName:'decimals',blockNumber}),
    client.readContract({address:bridge,abi:StablecoinBridgeV1ABI,functionName:'chf',blockNumber}),
   ]);
   if(actualToken.toLowerCase()!==token.toLowerCase()) throw new Error('Token mismatch');
   const expired=block.timestamp>horizon;
   return {chainId:1,bridge,token,symbol,blockNumber:String(blockNumber),blockHash:block.hash,timestamp:String(block.timestamp),mintedRaw:String(minted),limitRaw:String(limit),horizon:String(horizon),expired,remainingCapacityRaw:String(expired||minted>=limit?0n:limit-minted),collateralBalanceRaw:String(balance),collateralDecimals:decimals,zchfDecimals:18,source:'Ethereum finalized block',retrievedAt:new Date().toISOString()};
  } catch {throw new ServiceUnavailableException('Bridge state unavailable');}
 }

 @Get('state')
 @ApiOperation({summary:'Cumulative indexed CHFAU bridge issuance',description:'Raw integer strings; ZCHF 18 decimals, CHFAU 6 decimals. Last event block is not the indexer head.'})
 @ApiQuery({name:'bridge',required:false,enum:Object.keys(deployments)})
 async state(@Query('bridge') selection?: string) {
  const {bridge,symbol}=selectBridge(selection);
  try {
   const result=await PONDER_CLIENT.query({fetchPolicy:'no-cache',query:gql(`{stablecoinBridgeStates(where:{bridge:"${bridge}"},limit:1){items{bridge minted grossMinted grossBurned credited paidOut count blockNumber created}}}`)});
   const rows=result.data?.stablecoinBridgeStates?.items;
   if(!Array.isArray(rows)||rows.length!==1) throw new Error('Missing indexed state');
   const s=rows[0];
   if(s.bridge?.toLowerCase()!==bridge || !['minted','grossMinted','grossBurned','credited','paidOut','count','blockNumber','created'].every(k=>unsigned.test(s[k])) || BigInt(s.grossMinted)-BigInt(s.grossBurned)!==BigInt(s.minted)) throw new Error('Invalid indexed state');
   return {chainId:1,bridge,source:'Ponder',retrievedAt:new Date().toISOString(),mintedRaw:String(s.minted),grossMintedRaw:String(s.grossMinted),grossBurnedRaw:String(s.grossBurned),creditedRaw:String(s.credited),paidOutRaw:String(s.paidOut),eventCount:String(s.count),lastEventBlock:String(s.blockNumber),lastEventTimestamp:String(s.created),zchfDecimals:18,settlementAsset:symbol,scope:'Cumulative indexed state; not independently reconciled or a sync watermark.'};
  } catch { throw new ServiceUnavailableException('Stablecoin bridge state unavailable'); }
 }
}
