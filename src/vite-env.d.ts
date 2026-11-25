/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "stream" for Stream Manager; unset for Chat+. */
  readonly VITE_EDITION?: string;
}

/** package.json's version, filled in at build time. */
declare const __APP_VERSION__: string;
