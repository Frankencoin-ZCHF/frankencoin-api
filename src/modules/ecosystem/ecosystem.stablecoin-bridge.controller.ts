import { BadRequestException, Controller, Get, Query, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { gql } from '@apollo/client/core';
import { ADDRESS } from '@frankencoin/zchf';
import { PONDER_CLIENT } from 'app.config';

const bridge = ADDRESS[1].stablecoinBridgeCHFAU.toLowerCase();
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
 return {limit, after, where:where.join(', ')};
}

export function projectBridgeEvent(row: any) {
 if (!row || typeof row.id !== 'string' || row.bridge?.toLowerCase() !== bridge || row.chainId !== 1 ||
 !kinds.includes(row.kind) || !addressPattern.test(row.account) || !addressPattern.test(row.sender) ||
 !hashPattern.test(row.txHash) || !hashPattern.test(row.blockHash) ||
 !unsigned.test(row.amount) || !signed.test(row.issuanceDelta) || !unsigned.test(row.created) ||
 !unsigned.test(row.blockNumber) || !Number.isSafeInteger(row.logIndex) || row.logIndex < 0)
  throw new ServiceUnavailableException('Invalid indexed bridge event');
 const issuance = row.kind === 'Mint' || row.kind === 'Burn';
 const amount = BigInt(row.amount);
 const expected = row.kind === 'Mint' ? amount : row.kind === 'Burn' ? -amount : 0n;
 if (row.decimals !== (issuance ? 18 : 6) || BigInt(row.issuanceDelta) !== expected)
  throw new ServiceUnavailableException('Invalid bridge accounting');
 return {id:row.id, chainId:1, bridge, kind:row.kind, account:row.account, sender:row.sender,
  amountRaw:String(amount), asset:issuance?'ZCHF':'CHFAU', decimals:row.decimals,
  issuanceDeltaRaw:String(expected), timestamp:String(row.created), blockNumber:String(row.blockNumber),
  blockHash:row.blockHash, txHash:row.txHash, logIndex:row.logIndex};
}

@ApiTags('Stablecoin Bridge')
@Controller('ecosystem/stablecoin-bridge')
export class EcosystemStablecoinBridgeController {
 @Get('events')
 @ApiOperation({summary:'Indexed CHFAU bridge events, newest first',description:'Mint/Burn amounts use 18 decimals; Credit/Payout use 6. Continue with nextCursor and identical filters. Indexed data may lag chain head.'})
 @ApiQuery({name:'kind',required:false,enum:kinds})
 @ApiQuery({name:'account',required:false})
 @ApiQuery({name:'from',required:false,description:'Inclusive Unix seconds'})
 @ApiQuery({name:'to',required:false,description:'Exclusive Unix seconds'})
 @ApiQuery({name:'limit',required:false,type:Number})
 @ApiQuery({name:'after',required:false})
 async events(@Query() q: Record<string,unknown>) {
  const {limit,after,where}=parseBridgeFilters(q);
  try {
   const result=await PONDER_CLIENT.query({fetchPolicy:'no-cache',query:gql(`query($after:String){stablecoinBridgeEvents(where:{${where}},orderBy:"created",orderDirection:"desc",limit:${limit},after:$after){items{id chainId bridge kind account sender amount decimals issuanceDelta created blockNumber blockHash txHash logIndex} pageInfo{hasNextPage endCursor}}}`),variables:{after:after??null}});
   const page=result.data?.stablecoinBridgeEvents;
   if (!Array.isArray(page?.items) || page.items.length>limit || typeof page.pageInfo?.hasNextPage!=='boolean') throw new Error('Invalid page');
   const next=page.pageInfo.hasNextPage?page.pageInfo.endCursor:null;
   if(page.pageInfo.hasNextPage && (typeof next!=='string'||!next.length||next.length>2000||next===after)) throw new Error('Invalid cursor');
   const events=page.items.map(projectBridgeEvent);
   if(new Set(events.map(e=>e.id)).size!==events.length) throw new Error('Duplicate events');
   return {chainId:1,bridge,source:'Ponder',retrievedAt:new Date().toISOString(),events,nextCursor:next,scope:'Indexed event page; not a completeness or finality guarantee.'};
  } catch { throw new ServiceUnavailableException('Stablecoin bridge index unavailable'); }
 }

 @Get('state')
 @ApiOperation({summary:'Cumulative indexed CHFAU bridge issuance',description:'Raw integer strings; ZCHF 18 decimals, CHFAU 6 decimals. Last event block is not the indexer head.'})
 async state() {
  try {
   const result=await PONDER_CLIENT.query({fetchPolicy:'no-cache',query:gql(`{stablecoinBridgeStates(where:{bridge:"${bridge}"},limit:1){items{bridge minted grossMinted grossBurned credited paidOut count blockNumber created}}}`)});
   const rows=result.data?.stablecoinBridgeStates?.items;
   if(!Array.isArray(rows)||rows.length!==1) throw new Error('Missing indexed state');
   const s=rows[0];
   if(s.bridge?.toLowerCase()!==bridge || !['minted','grossMinted','grossBurned','credited','paidOut','count','blockNumber','created'].every(k=>unsigned.test(s[k])) || BigInt(s.grossMinted)-BigInt(s.grossBurned)!==BigInt(s.minted)) throw new Error('Invalid indexed state');
   return {chainId:1,bridge,source:'Ponder',retrievedAt:new Date().toISOString(),mintedRaw:String(s.minted),grossMintedRaw:String(s.grossMinted),grossBurnedRaw:String(s.grossBurned),creditedRaw:String(s.credited),paidOutRaw:String(s.paidOut),eventCount:String(s.count),lastEventBlock:String(s.blockNumber),lastEventTimestamp:String(s.created),zchfDecimals:18,chfauDecimals:6,scope:'Cumulative indexed state; not independently reconciled or a sync watermark.'};
  } catch { throw new ServiceUnavailableException('Stablecoin bridge state unavailable'); }
 }
}
