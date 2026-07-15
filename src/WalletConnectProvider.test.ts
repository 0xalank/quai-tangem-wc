import { describe, expect, it, vi } from 'vitest';
import type { Eip1193Provider } from 'quais';
import { WalletConnectProvider } from './WalletConnectProvider';
import {
  createObservedWallet,
  gasFromOutgoing,
  type OutgoingTransaction,
} from './reproduction';

function setup(gasMultiplier = 1.5, account = '0x00355735090c014693ba0808e931473e981c791d') {
  const wallet = {
    request: vi.fn(async ({ method }: { method: string }) => {
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [account];
      if (method === 'eth_sendTransaction') return `0x${'ab'.repeat(32)}`;
      return null;
    }),
  } as Eip1193Provider;
  const read = {
    send: vi.fn(async (method: string) =>
      method === 'quai_estimateGas' ? '0x33d35' : `rpc:${method}`,
    ),
  };
  const provider = new WalletConnectProvider(wallet, read, 9, {
    gasMultiplier,
    account,
  });
  return { wallet, read, provider, account };
}

describe('WalletConnectProvider', () => {
  it('translates the Quai send method to eth_sendTransaction', async () => {
    const { provider, wallet, account } = setup();
    await provider.send('quai_sendTransaction', [{ from: account, gas: '0x4dbcF' }]);
    expect(wallet.request).toHaveBeenCalledWith({
      method: 'eth_sendTransaction',
      params: [{ from: account, gas: '0x4dbcF' }],
    });
  });

  it('routes reads to the Quai RPC and pads estimates by 1.5x', async () => {
    const { provider, read } = setup();
    await expect(provider.send('quai_chainId', [])).resolves.toBe('rpc:quai_chainId');
    await expect(provider.send('quai_estimateGas', [{}])).resolves.toBe('0x4dbcf');
    expect(read.send).toHaveBeenCalledTimes(2);
  });

  it('rejects a stale-session account mismatch before opening the wallet', async () => {
    const { provider, wallet } = setup();
    await expect(
      provider.send('quai_sendTransaction', [
        { from: '0x0011111111111111111111111111111111111111' },
      ]),
    ).rejects.toThrow('Wallet is signing for');
    expect(wallet.request).not.toHaveBeenCalled();
  });

  it('observes the exact gas field handed to the wallet', async () => {
    const { wallet, account } = setup();
    let observed: OutgoingTransaction | null = null;
    const wrapped = createObservedWallet(wallet, (transaction) => {
      observed = transaction;
    });
    await wrapped.request({
      method: 'eth_sendTransaction',
      params: [{ from: account, gas: '0x4dbcf' }],
    });
    expect(gasFromOutgoing(observed)).toBe(318415n);
  });
});
