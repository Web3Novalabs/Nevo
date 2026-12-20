import {
  Account,
  Address,
  Keypair,
  Networks,
  Transaction,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import type { Repository } from 'typeorm';
import { ContractService } from '../contract/contract.service';
import type { StellarConfig } from '../contract/stellar.config';
import { Pool } from './pool.entity';
import { PoolsService } from './pools.service';
import { PoolsController } from './pools.controller';

const wallet = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1)).publicKey();
const creator = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 2)).publicKey();
const address = (byte: number) =>
  Address.fromScAddress(
    xdr.ScAddress.scAddressTypeContract(Buffer.alloc(32, byte)),
  ).toString();
const defaultToken = address(3);
const poolToken = address(4);
const contractAddress = address(5);

describe('pool token XDR builders (offline)', () => {
  let pools: PoolsService;
  let contract: ContractService;

  beforeEach(() => {
    jest
      .spyOn(rpc.Server.prototype, 'getAccount')
      .mockImplementation((source) =>
        Promise.resolve(new Account(source, '7')),
      );
    jest
      .spyOn(rpc.Server.prototype, 'prepareTransaction')
      .mockImplementation((tx) => Promise.resolve(tx));
    const config = {
      rpcUrl: 'https://rpc.example.invalid',
      contractId: contractAddress,
      network: 'testnet',
      networkPassphrase: Networks.TESTNET,
      tokenAddress: defaultToken,
    } as StellarConfig;
    contract = new ContractService(config);
    pools = new PoolsService({} as Repository<Pool>, contract, config);
  });

  afterEach(() => jest.restoreAllMocks());

  function decode(unsignedXdr: string) {
    const tx = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET);
    if (!(tx instanceof Transaction))
      throw new Error('Expected a standard transaction');
    const [op] = tx.operations;
    if (op.type !== 'invokeHostFunction')
      throw new Error('Expected an invocation');
    const call = op.func.invokeContract();
    return {
      source: tx.source,
      signatures: tx.signatures.length,
      method: call.functionName().toString(),
      args: call.args().map((arg) => scValToNative(arg)),
    };
  }

  it.each([
    ['stored', poolToken, poolToken],
    ['legacy', null, defaultToken],
  ])(
    'uses the %s pool token for donate, withdraw, and refund',
    async (_case, tokenAddress, expected) => {
      const pool = {
        contractPoolId: '42',
        creatorWallet: creator,
        tokenAddress,
      } as Pool;
      const [donate, withdraw, refund] = await Promise.all([
        pools.buildDonateTx(pool, wallet, '1500'),
        pools.buildWithdrawTx(pool),
        pools.buildRefundTx(pool, wallet),
      ]);
      expect(decode(donate.unsignedXdr)).toEqual({
        source: wallet,
        signatures: 0,
        method: 'donate_with_token',
        args: [42, wallet, expected, 1500n],
      });
      expect(decode(withdraw.unsignedXdr)).toEqual({
        source: creator,
        signatures: 0,
        method: 'withdraw_unallocated_funds',
        args: [42, expected],
      });
      expect(decode(refund.unsignedXdr)).toEqual({
        source: wallet,
        signatures: 0,
        method: 'refund_donation',
        args: [42, wallet, expected],
      });
    },
  );

  it('uses only the authenticated donor when building a refund', async () => {
    const found = {
      contractPoolId: '42',
      creatorWallet: creator,
      tokenAddress: poolToken,
    } as Pool;
    jest.spyOn(pools, 'findByContractId').mockResolvedValue(found);
    const controller = new PoolsController(pools, contract);
    const result = await controller.refund(42, {
      user: { publicKey: wallet, sub: wallet },
    } as Parameters<PoolsController['refund']>[1]);
    expect(decode(result.unsignedXdr)).toMatchObject({
      source: wallet,
      args: [42, wallet, poolToken],
    });
  });

  it('updates only the indexed address and rejects a non-contract address', async () => {
    const update = jest.fn().mockResolvedValue({ affected: 1 });
    const config = { tokenAddress: defaultToken } as StellarConfig;
    const service = new PoolsService(
      { update } as unknown as Repository<Pool>,
      contract,
      config,
    );
    await service.setTokenFromChain('42', poolToken);
    expect(update).toHaveBeenCalledWith(
      { contractPoolId: '42' },
      { tokenAddress: poolToken },
    );
    await expect(service.setTokenFromChain('42', wallet)).rejects.toThrow(
      'Invalid indexed pool token address',
    );
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('distinguishes unconfigured pool tokens from RPC outages', async () => {
    const simulate = jest.spyOn(rpc.Server.prototype, 'simulateTransaction');
    simulate.mockResolvedValueOnce({
      error: 'HostError: Error(Contract, #1)',
    } as Awaited<ReturnType<typeof simulate>>);
    simulate.mockRejectedValueOnce(new Error('RPC unavailable'));
    await expect(contract.fetchPoolTokenOnChain(42)).resolves.toBeNull();
    await expect(contract.fetchPoolTokenOnChain(42)).rejects.toThrow(
      'RPC unavailable',
    );
  });
});
