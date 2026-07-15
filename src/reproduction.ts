import { quais } from 'quais';
import type { Eip1193Provider, TransactionReceipt, TransactionRequest } from 'quais';
import { CHAIN_ID, GAS_MULTIPLIER, config } from './config';
import { WalletConnectProvider } from './WalletConnectProvider';

const ROUTER_ABI = [
  'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
] as const;

export type OutgoingTransaction = Record<string, unknown> & {
  gas?: string;
  gasLimit?: string;
};

export interface PreviewResult {
  rawEstimate: bigint;
  requestedGas: bigint;
  transaction: TransactionRequest;
}

export interface RunResult extends PreviewResult {
  hash: string;
  outgoing: OutgoingTransaction | null;
  signedGas: bigint | null;
  gasUsed: bigint | null;
  status: number | null;
}

export function createObservedWallet(
  wallet: Eip1193Provider,
  onTransaction: (transaction: OutgoingTransaction) => void,
): Eip1193Provider {
  return {
    async request(args) {
      if (
        (args.method === 'eth_sendTransaction' || args.method === 'eth_signTransaction') &&
        Array.isArray(args.params) &&
        args.params[0] &&
        typeof args.params[0] === 'object'
      ) {
        onTransaction(args.params[0] as OutgoingTransaction);
      }
      return wallet.request(args);
    },
  };
}

export function buildSwapTransaction(account: string, amount: string): TransactionRequest {
  const parsedAmount = quais.parseQuai(amount);
  if (parsedAmount <= 0n) throw new Error('Enter an amount greater than zero.');

  const deadline = BigInt(Math.floor(Date.now() / 1_000) + 20 * 60);
  const iface = new quais.Interface(ROUTER_ABI);
  const data = iface.encodeFunctionData('swapExactETHForTokens', [
    0n,
    [config.wquai, config.outputToken],
    account,
    deadline,
  ]);

  return {
    from: account,
    to: config.router,
    data,
    value: parsedAmount,
  };
}

function makeProvider(wallet: Eip1193Provider, account: string, gasMultiplier: number) {
  return new WalletConnectProvider(wallet, config.rpcUrl, CHAIN_ID, {
    account,
    gasMultiplier,
  });
}

export async function previewGas(
  wallet: Eip1193Provider,
  account: string,
  amount: string,
): Promise<PreviewResult> {
  const transaction = buildSwapTransaction(account, amount);
  const rawProvider = makeProvider(wallet, account, 1);
  const paddedProvider = makeProvider(wallet, account, GAS_MULTIPLIER);

  const [rawEstimate, requestedGas] = await Promise.all([
    rawProvider.estimateGas(transaction),
    paddedProvider.estimateGas(transaction),
  ]);

  return { rawEstimate, requestedGas, transaction };
}

async function pollForReceipt(
  provider: WalletConnectProvider,
  hash: string,
  onPoll?: (message: string) => void,
): Promise<TransactionReceipt> {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const receipt = await provider.getTransactionReceipt(hash);
    if (receipt) return receipt;
    onPoll?.('Broadcast accepted. Waiting for the Cyprus-1 receipt…');
    await new Promise((resolve) => window.setTimeout(resolve, 3_000));
  }
  throw new Error(`Timed out waiting for receipt. Check ${hash} on Quaiscan.`);
}

export async function runReproduction(
  wallet: Eip1193Provider,
  account: string,
  preview: PreviewResult,
  onProgress?: (message: string) => void,
): Promise<RunResult> {
  let outgoing: OutgoingTransaction | null = null;
  const observedWallet = createObservedWallet(wallet, (transaction) => {
    outgoing = transaction;
    onProgress?.('The 1.5× gas limit was sent to Tangem. Approve on-device.');
  });
  const provider = makeProvider(observedWallet, account, GAS_MULTIPLIER);
  const signer = await provider.getSigner(account);
  const response = await signer.sendTransaction({
    ...preview.transaction,
    gasLimit: preview.requestedGas,
  });

  onProgress?.('Transaction hash received. Reading the signed transaction…');
  const receipt = await pollForReceipt(provider, response.hash, onProgress);
  const signedTransaction = await provider.getTransaction(response.hash);
  const signedGas =
    signedTransaction &&
    'gasLimit' in signedTransaction &&
    typeof signedTransaction.gasLimit === 'bigint'
      ? signedTransaction.gasLimit
      : null;

  return {
    ...preview,
    hash: response.hash,
    outgoing,
    signedGas,
    gasUsed: receipt.gasUsed,
    status: receipt.status,
  };
}

export function gasFromOutgoing(transaction: OutgoingTransaction | null): bigint | null {
  if (!transaction) return null;
  const value = transaction.gas ?? transaction.gasLimit;
  if (typeof value !== 'string') return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}
