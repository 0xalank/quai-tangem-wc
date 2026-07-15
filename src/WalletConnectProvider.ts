/**
 * Standalone copy of the WalletConnect provider added on the quais.js
 * `walletconnect` branch in commit 4b72d913. It lives here intentionally so
 * this reproduction only needs one repository while the SDK change is
 * unreleased.
 */
import { quais } from 'quais';
import type {
  Eip1193Provider,
  JsonRpcError,
  JsonRpcPayload,
  JsonRpcResult,
  JsonRpcSigner,
  Networkish,
  Shard,
} from 'quais';

type RpcParams = unknown[] | Record<string, unknown>;

export interface QuaiReadTransport {
  send(method: string, params: RpcParams, shard?: Shard): Promise<unknown>;
}

export interface WalletConnectProviderOptions {
  gasMultiplier?: number;
  account?: string;
}

const WALLET_METHOD_MAP: Readonly<Record<string, string>> = {
  quai_accounts: 'eth_accounts',
  quai_requestAccounts: 'eth_requestAccounts',
  quai_sendTransaction: 'eth_sendTransaction',
  quai_signTransaction: 'eth_signTransaction',
  quai_sign: 'eth_sign',
  quai_signTypedData_v4: 'eth_signTypedData_v4',
  personal_sign: 'personal_sign',
};

const GAS_SCALE = 1_000;

/**
 * Routes Quai reads to a Quai RPC and wallet-controlled methods to an EIP-1193
 * WalletConnect session under their `eth_*` names.
 */
export class WalletConnectProvider extends quais.JsonRpcApiProvider {
  readonly #wallet: Eip1193Provider;
  readonly #rpc: string | QuaiReadTransport;
  readonly #account?: string;
  readonly #gasScale: bigint;
  #readId = 1;

  constructor(
    wallet: Eip1193Provider,
    rpc: string | QuaiReadTransport,
    network?: Networkish,
    options: WalletConnectProviderOptions = {},
  ) {
    super(
      network,
      network == null
        ? { batchMaxCount: 1 }
        : { batchMaxCount: 1, staticNetwork: true },
    );

    if (!rpc || (typeof rpc !== 'string' && typeof rpc.send !== 'function')) {
      throw new Error('A Quai RPC URL or read transport is required');
    }
    const gasMultiplier = options.gasMultiplier ?? 1;
    if (!Number.isFinite(gasMultiplier) || gasMultiplier <= 0) {
      throw new Error('gasMultiplier must be a positive finite number');
    }

    if (this.initResolvePromise) this.initResolvePromise();
    this.#wallet = wallet;
    this.#rpc = rpc;
    this.#account = options.account?.toLowerCase();
    this.#gasScale = BigInt(Math.round(gasMultiplier * GAS_SCALE));
  }

  async hasSigner(address: number | string): Promise<boolean> {
    const accounts = (await this.send('quai_accounts', [])) as string[];
    if (typeof address === 'number') return accounts.length > address;
    return accounts.some((account) => account.toLowerCase() === address.toLowerCase());
  }

  override async send(method: string, params: RpcParams, shard?: Shard): Promise<unknown> {
    await this._start();
    return super.send(method, params, shard);
  }

  override async getSigner(address: number | string = 0): Promise<JsonRpcSigner> {
    if (!(await this.hasSigner(address))) {
      await this.send('quai_requestAccounts', []);
    }
    return super.getSigner(address);
  }

  override async _send(
    payload: JsonRpcPayload | JsonRpcPayload[],
    shard?: Shard,
  ): Promise<Array<JsonRpcResult | JsonRpcError>> {
    if (Array.isArray(payload)) {
      throw new Error('WalletConnect does not support batched wallet requests');
    }

    try {
      const walletMethod = WALLET_METHOD_MAP[payload.method];
      let result: unknown;
      if (walletMethod) {
        this.#assertSigningAccount(walletMethod, payload.params ?? []);
        result = await this.#wallet.request({
          method: walletMethod,
          params: payload.params ?? [],
        });
      } else {
        result = await this.#read(payload.method, payload.params ?? [], shard);
        if (payload.method === 'quai_estimateGas') result = this.#padGas(result);
      }
      return [{ id: payload.id, result }];
    } catch (cause) {
      const error = cause as Error & { code?: number; data?: unknown };
      return [
        {
          id: payload.id,
          error: {
            code: error.code ?? -32603,
            data: error.data,
            message: error.message || 'WalletConnect request failed',
            shard: shard || undefined,
          },
        },
      ];
    }
  }

  #assertSigningAccount(method: string, params: RpcParams): void {
    if (!this.#account || !Array.isArray(params)) return;

    let signer: string | undefined;
    const first = params[0];
    if (
      (method === 'eth_sendTransaction' || method === 'eth_signTransaction') &&
      first &&
      typeof first === 'object' &&
      'from' in first &&
      typeof first.from === 'string'
    ) {
      signer = first.from;
    } else if (
      (method === 'eth_sign' || method === 'eth_signTypedData_v4') &&
      typeof first === 'string'
    ) {
      signer = first;
    } else if (method === 'personal_sign' && typeof params[1] === 'string') {
      signer = params[1];
    }

    if (signer && signer.toLowerCase() !== this.#account) {
      throw new Error(`Wallet is signing for ${signer}, but ${this.#account} is connected`);
    }
  }

  async #read(method: string, params: RpcParams, shard?: Shard): Promise<unknown> {
    if (typeof this.#rpc !== 'string') return this.#rpc.send(method, params, shard);

    const response = await fetch(this.#rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: this.#readId++, method, params }),
    });
    if (!response.ok) {
      throw new Error(`Quai RPC ${method} failed with HTTP ${response.status}`);
    }
    const body = (await response.json()) as {
      result?: unknown;
      error?: { code?: number; data?: unknown; message?: string };
    };
    if (body.error) {
      const error = new Error(body.error.message || `Quai RPC ${method} failed`) as Error & {
        code?: number;
        data?: unknown;
      };
      error.code = body.error.code;
      error.data = body.error.data;
      throw error;
    }
    return body.result;
  }

  #padGas(result: unknown): unknown {
    if (this.#gasScale === BigInt(GAS_SCALE) || typeof result !== 'string') return result;
    try {
      return `0x${((BigInt(result) * this.#gasScale) / BigInt(GAS_SCALE)).toString(16)}`;
    } catch {
      return result;
    }
  }
}
