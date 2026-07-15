# Quai × Tangem WalletConnect gas reproduction

This is a minimal mainnet dApp for reproducing a suspected gas-limit bug in Tangem's Quai support over WalletConnect.

It makes one small Quainance `swapExactETHForTokens` call and records four values:

1. The raw `quai_estimateGas` result from a Cyprus-1 RPC.
2. The 1.5× gas limit calculated by the dApp.
3. The `gas` value delivered to Tangem in `eth_sendTransaction`.
4. The gas limit in the transaction Tangem actually signed and broadcast.

The suspected bug is reproduced when Tangem receives the buffered value in step 3 but the signed transaction in step 4 contains the raw estimate instead. If the receipt also has `status = 0` and `gasUsed = gasLimit`, the call exhausted the limit.

## Run it

Requirements: Node.js 20.19+ (or 22.12+) and a Reown project ID.

```bash
cp .env.example .env
# Add VITE_WALLETCONNECT_PROJECT_ID to .env
npm install
npm run dev
```

Open the displayed local URL. On desktop, click **Connect Tangem** and scan the WalletConnect QR code from Tangem. On a phone, choose Tangem from the WalletConnect wallet list.

The test runs on **Quai mainnet / Cyprus-1** and spends the entered amount of real QUAI. Previewing gas is read-only. Sending requires an explicit confirmation checkbox and Tangem approval.

## Configuration

The checked-in defaults match the current Quainance mainnet configuration:

| Setting | Default |
| --- | --- |
| Chain | `eip155:9` |
| RPC | `https://rpc.quai.network/cyprus1` |
| Router | `0x000d6795e06eA4F460CA9572a51741342156305A` |
| WQUAI | `0x006C3e2AaAE5DB1bCd11A1a097cE572312EADdBB` |
| Output token | `0x0049F7cbCa3556C2DfaE62Aafa7015F99de1b8f5` (USDT) |
| Gas multiplier | `1.5×` |

All addresses and the RPC can be overridden in `.env`. The connected account must be a Cyprus-1 Quai address (`0x00…`) because the configured contracts are in Cyprus-1.

## Why the provider is local

The WalletConnect provider is implemented in [`src/WalletConnectProvider.ts`](src/WalletConnectProvider.ts). It mirrors the provider added to the `walletconnect` branch of `quais.js` in commit `4b72d913`:

- wallet-controlled `quai_*` calls are translated to WalletConnect `eth_*` methods;
- read calls remain on the Quai RPC;
- `quai_estimateGas` can be padded before signing;
- signing is restricted to the connected account.

That SDK change is not in the published `quais@1.0.0-alpha.54`, so the small provider is included here to keep this reproduction self-contained. Once a released `quais` package exports `WalletConnectProvider`, replace the local import and delete that file.

## Existing failed transactions

These three mainnet calls all failed with `gasUsed == gasLimit`:

- [`0x0053003159aa4ad59b15ba92189901d0f9d97c49f0ec78b5041aba408ed82490`](https://quaiscan.io/tx/0x0053003159aa4ad59b15ba92189901d0f9d97c49f0ec78b5041aba408ed82490): 216,600 / 216,600
- [`0x005400455070bda8e237cbb50fdfedd48b5b8186507507cbfabc78c12b3ea5da`](https://quaiscan.io/tx/0x005400455070bda8e237cbb50fdfedd48b5b8186507507cbfabc78c12b3ea5da): 212,277 / 212,277
- [`0x005f0022bb226ad705e277621f60ccade7531d2d215f87b1e546ebb67d938b5d`](https://quaiscan.io/tx/0x005f0022bb226ad705e277621f60ccade7531d2d215f87b1e546ebb67d938b5d): 212,277 / 212,277

## Expected wallet behavior

Either behavior fixes the issue:

1. Honor the `gas` value already present in the dApp's `eth_sendTransaction` request.
2. If Tangem re-estimates, apply a wallet-side safety multiplier before signing.

## Verify locally

```bash
npm test
npm run typecheck
npm run build
```
