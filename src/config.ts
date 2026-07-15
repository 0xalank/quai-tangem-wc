export const CHAIN_ID = 9;
export const CHAIN_NAME = 'Quai Mainnet · Cyprus-1';
export const GAS_MULTIPLIER = 1.5;
export const TANGEM_WALLET_ID =
  '21030f20fba1a77115858ee3a8bc5841c739ab4537441316e2f4b1d0a8d218af';

export const config = {
  projectId: import.meta.env.VITE_WALLETCONNECT_PROJECT_ID?.trim() ?? '',
  rpcUrl:
    import.meta.env.VITE_QUAI_RPC_URL?.trim() || 'https://rpc.quai.network/cyprus1',
  router:
    import.meta.env.VITE_ROUTER_ADDRESS?.trim() ||
    '0x000d6795e06eA4F460CA9572a51741342156305A',
  wquai:
    import.meta.env.VITE_WQUAI_ADDRESS?.trim() ||
    '0x006C3e2AaAE5DB1bCd11A1a097cE572312EADdBB',
  outputToken:
    import.meta.env.VITE_OUTPUT_TOKEN_ADDRESS?.trim() ||
    '0x0049F7cbCa3556C2DfaE62Aafa7015F99de1b8f5',
  outputSymbol: import.meta.env.VITE_OUTPUT_TOKEN_SYMBOL?.trim() || 'USDT',
} as const;
