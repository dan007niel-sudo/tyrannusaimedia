/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Adresse der API, wenn das Frontend getrennt (statisch) ausgeliefert wird. Leer = gleicher Ursprung. */
  readonly VITE_API_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
