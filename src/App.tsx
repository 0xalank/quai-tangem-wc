import { useMemo, useState } from 'react';
import EthereumProvider from '@walletconnect/ethereum-provider';
import type { Eip1193Provider } from 'quais';
import { CHAIN_ID, CHAIN_NAME, GAS_MULTIPLIER, TANGEM_WALLET_ID, config } from './config';
import {
  gasFromOutgoing,
  previewGas,
  runReproduction,
  type PreviewResult,
  type RunResult,
} from './reproduction';

const HISTORICAL_FAILURES = [
  {
    hash: '0x0053003159aa4ad59b15ba92189901d0f9d97c49f0ec78b5041aba408ed82490',
    gas: '216,600',
  },
  {
    hash: '0x005400455070bda8e237cbb50fdfedd48b5b8186507507cbfabc78c12b3ea5da',
    gas: '212,277',
  },
  {
    hash: '0x005f0022bb226ad705e277621f60ccade7531d2d215f87b1e546ebb67d938b5d',
    gas: '212,277',
  },
] as const;

type Phase = 'idle' | 'connecting' | 'previewing' | 'ready' | 'sending' | 'complete';

function short(value: string, left = 8, right = 6) {
  return `${value.slice(0, left)}…${value.slice(-right)}`;
}

function gas(value: bigint | null | undefined) {
  return value == null ? '—' : value.toLocaleString('en-US');
}

function errorMessage(cause: unknown) {
  if (cause instanceof Error) return cause.message;
  return String(cause);
}

function verdict(result: RunResult | null) {
  if (!result) return null;
  const outboundGas = gasFromOutgoing(result.outgoing);
  const replaced =
    result.signedGas !== null &&
    result.signedGas < result.requestedGas &&
    result.signedGas <= result.rawEstimate + 1n;
  const exhausted =
    result.status === 0 &&
    result.gasUsed !== null &&
    result.signedGas !== null &&
    result.gasUsed === result.signedGas;

  if (replaced && exhausted) {
    return {
      tone: 'bad',
      label: 'BUG REPRODUCED',
      detail: `The dApp sent ${gas(outboundGas)} gas, but Tangem signed ${gas(result.signedGas)}. The failed call consumed that entire limit.`,
    };
  }
  if (replaced) {
    return {
      tone: 'bad',
      label: 'LIMIT REPLACED',
      detail: `The dApp sent ${gas(outboundGas)} gas, but the signed transaction contains ${gas(result.signedGas)}.`,
    };
  }
  if (result.signedGas === result.requestedGas && result.status === 1) {
    return {
      tone: 'good',
      label: 'LIMIT HONORED',
      detail: 'Tangem preserved the dApp-provided gas limit and the contract call succeeded.',
    };
  }
  return {
    tone: 'neutral',
    label: 'REVIEW RESULT',
    detail: 'The result did not match either known signature. Compare the three gas values below.',
  };
}

export default function App() {
  const [wallet, setWallet] = useState<EthereumProvider | null>(null);
  const [account, setAccount] = useState('');
  const [amount, setAmount] = useState('0.01');
  const [acknowledged, setAcknowledged] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [progress, setProgress] = useState('Connect Tangem to begin.');
  const [error, setError] = useState('');

  const projectConfigured = Boolean(config.projectId);
  const currentVerdict = useMemo(() => verdict(result), [result]);

  async function connect() {
    if (!projectConfigured) {
      setError('Add VITE_WALLETCONNECT_PROJECT_ID to .env before connecting.');
      return;
    }
    setPhase('connecting');
    setError('');
    setProgress('Opening WalletConnect. Choose Tangem or scan the QR code.');
    try {
      const provider = await EthereumProvider.init({
        projectId: config.projectId,
        chains: [CHAIN_ID],
        methods: ['eth_sendTransaction', 'personal_sign'],
        optionalMethods: ['eth_signTransaction'],
        events: ['accountsChanged', 'chainChanged'],
        showQrModal: true,
        rpcMap: { [CHAIN_ID]: config.rpcUrl },
        metadata: {
          name: 'Quai × Tangem Gas Reproduction',
          description: 'Reproduces a WalletConnect gas-limit replacement on Quai.',
          url: window.location.origin,
          icons: [`${window.location.origin}/favicon.ico`],
        },
        qrModalOptions: {
          explorerRecommendedWalletIds: [TANGEM_WALLET_ID],
        },
      });
      await provider.connect();
      const nextAccount = provider.accounts[0] ?? '';
      if (!nextAccount) throw new Error('Tangem connected without returning a Quai account.');
      if (!nextAccount.toLowerCase().startsWith('0x00')) {
        throw new Error(`Expected a Cyprus-1 Quai account (0x00…), received ${nextAccount}.`);
      }
      provider.on('accountsChanged', (accounts) => {
        const next = Array.isArray(accounts) ? String(accounts[0] ?? '') : '';
        setAccount(next);
        setPreview(null);
        setResult(null);
      });
      provider.on('disconnect', () => {
        setWallet(null);
        setAccount('');
        setPreview(null);
        setResult(null);
        setPhase('idle');
        setProgress('WalletConnect session closed.');
      });
      setWallet(provider);
      setAccount(nextAccount);
      setPhase('idle');
      setProgress('Tangem connected. Preview the transaction before signing.');
    } catch (cause) {
      setPhase('idle');
      setError(errorMessage(cause));
      setProgress('Connection did not complete.');
    }
  }

  async function disconnect() {
    try {
      await wallet?.disconnect();
    } finally {
      setWallet(null);
      setAccount('');
      setPreview(null);
      setResult(null);
      setPhase('idle');
      setProgress('WalletConnect session closed.');
    }
  }

  async function makePreview() {
    if (!wallet || !account) return;
    setPhase('previewing');
    setError('');
    setResult(null);
    setProgress('Estimating the same router call twice: raw and with 1.5× padding.');
    try {
      const next = await previewGas(wallet as unknown as Eip1193Provider, account, amount);
      setPreview(next);
      setPhase('ready');
      setProgress('Preview complete. No signing request has been sent yet.');
    } catch (cause) {
      setPhase('idle');
      setError(errorMessage(cause));
      setProgress('The preview failed before any signing request.');
    }
  }

  async function send() {
    if (!wallet || !account || !preview || !acknowledged) return;
    setPhase('sending');
    setError('');
    setProgress('Preparing the WalletConnect request…');
    try {
      const next = await runReproduction(
        wallet as unknown as Eip1193Provider,
        account,
        preview,
        setProgress,
      );
      setResult(next);
      setPhase('complete');
      setProgress('Receipt found. The signed gas limit is ready to compare.');
    } catch (cause) {
      setPhase('ready');
      setError(errorMessage(cause));
      setProgress('The send did not complete. If a hash exists, inspect it on Quaiscan.');
    }
  }

  const busy = phase === 'connecting' || phase === 'previewing' || phase === 'sending';
  const outboundGas = gasFromOutgoing(result?.outgoing ?? null);

  return (
    <main>
      <header className="masthead">
        <div className="wordmark">QUAI / TANGEM</div>
        <div className="network"><span /> {CHAIN_NAME}</div>
      </header>

      <section className="hero">
        <p className="eyebrow">WalletConnect gas diagnostic · case 01</p>
        <h1>The limit shown is not<br />the limit signed.</h1>
        <p className="lede">
          A one-call reproduction for Tangem engineering. It records the raw Quai estimate,
          the buffered limit sent by the dApp, and the limit that lands on-chain.
        </p>
      </section>

      <div className="rule" />

      <section className="workspace">
        <aside className="method">
          <p className="section-label">Method</p>
          <ol>
            <li><span>01</span><div><strong>Connect Tangem</strong><p>WalletConnect session requests <code>eip155:9</code>.</p></div></li>
            <li><span>02</span><div><strong>Preview gas</strong><p>Quai RPC estimate, then SDK padding at {GAS_MULTIPLIER}×.</p></div></li>
            <li><span>03</span><div><strong>Send one swap</strong><p>Small QUAI → {config.outputSymbol} call through the current router.</p></div></li>
            <li><span>04</span><div><strong>Compare receipt</strong><p>Requested gas versus the signed transaction.</p></div></li>
          </ol>
        </aside>

        <section className="console" aria-labelledby="console-title">
          <div className="console-heading">
            <div>
              <p className="section-label">Live test</p>
              <h2 id="console-title">Gas handoff</h2>
            </div>
            {account ? (
              <button className="text-button" onClick={disconnect}>Disconnect {short(account)}</button>
            ) : null}
          </div>

          {!projectConfigured && (
            <div className="notice bad-notice">
              Missing <code>VITE_WALLETCONNECT_PROJECT_ID</code>. Copy <code>.env.example</code> to <code>.env</code> and add a Reown project ID.
            </div>
          )}

          <div className="connection-row">
            <div>
              <span className="field-label">Wallet</span>
              <strong>{account ? short(account, 12, 8) : 'Not connected'}</strong>
            </div>
            <button className="primary" onClick={connect} disabled={busy || Boolean(account)}>
              {phase === 'connecting' ? 'Waiting for Tangem…' : account ? 'Tangem connected' : 'Connect Tangem'}
            </button>
          </div>

          <label className="amount-field">
            <span className="field-label">Mainnet test amount</span>
            <div><input value={amount} onChange={(event) => { setAmount(event.target.value); setPreview(null); setResult(null); }} inputMode="decimal" disabled={busy} /><span>QUAI</span></div>
          </label>

          <div className="actions">
            <button className="secondary" onClick={makePreview} disabled={!account || busy}>
              {phase === 'previewing' ? 'Estimating…' : '1. Preview gas'}
            </button>
            <button className="primary danger" onClick={send} disabled={!preview || !acknowledged || busy}>
              {phase === 'sending' ? 'Waiting for receipt…' : '2. Send contract call'}
            </button>
          </div>

          <label className="acknowledge">
            <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
            <span>This sends real QUAI on mainnet. The output token may be worth less than the input.</span>
          </label>

          <div className="status-line" aria-live="polite"><span className={busy ? 'pulse' : ''} />{progress}</div>
          {error && <div className="notice bad-notice">{error}</div>}

          <div className="measurement-grid">
            <div><span>RPC estimate</span><strong>{gas(preview?.rawEstimate)}</strong><small>unbuffered</small></div>
            <div><span>dApp request</span><strong>{gas(preview?.requestedGas)}</strong><small>{GAS_MULTIPLIER}× buffer</small></div>
            <div><span>WC payload</span><strong>{gas(outboundGas)}</strong><small><code>eth_sendTransaction.gas</code></small></div>
            <div className={currentVerdict?.tone === 'bad' ? 'failed' : ''}><span>Signed on-chain</span><strong>{gas(result?.signedGas)}</strong><small>{result ? `used ${gas(result.gasUsed)}` : 'awaiting send'}</small></div>
          </div>

          {currentVerdict && (
            <div className={`verdict ${currentVerdict.tone}`}>
              <span>{currentVerdict.label}</span>
              <p>{currentVerdict.detail}</p>
              {result?.hash && <a href={`https://quaiscan.io/tx/${result.hash}`} target="_blank" rel="noreferrer">Open transaction ↗</a>}
            </div>
          )}
        </section>
      </section>

      <section className="evidence">
        <div className="evidence-title">
          <p className="section-label">Known evidence</p>
          <h2>Three mainnet failures.</h2>
          <p>Each receipt has <strong>status 0</strong> and <strong>gasUsed = gasLimit</strong>, the on-chain signature of gas exhaustion.</p>
        </div>
        <div className="failure-list">
          {HISTORICAL_FAILURES.map((item, index) => (
            <a key={item.hash} href={`https://quaiscan.io/tx/${item.hash}`} target="_blank" rel="noreferrer">
              <span>0{index + 1}</span><code>{short(item.hash, 14, 12)}</code><strong>{item.gas} / {item.gas}</strong><em>FAILED ↗</em>
            </a>
          ))}
        </div>
      </section>

      <footer>
        <p>Expected fix: preserve the dApp gas limit, or apply a wallet-side safety multiplier before signing.</p>
        <code>quais.js walletconnect @ 4b72d913</code>
      </footer>
    </main>
  );
}
