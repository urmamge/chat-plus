/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "stream" for Stream Manager; unset for Chat+. */
  readonly VITE_EDITION?: string;
}
