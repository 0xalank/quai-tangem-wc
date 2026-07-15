/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_WALLETCONNECT_PROJECT_ID?: string;
  readonly VITE_QUAI_RPC_URL?: string;
  readonly VITE_ROUTER_ADDRESS?: string;
  readonly VITE_WQUAI_ADDRESS?: string;
  readonly VITE_OUTPUT_TOKEN_ADDRESS?: string;
  readonly VITE_OUTPUT_TOKEN_SYMBOL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
