/** The UI languages. Lives in its own module, with zero dependencies, so the
 *  Cloudflare Worker's type program can reach it without pulling in i18n.ts —
 *  a type-only import still drags the whole target file into tsc's program,
 *  React and DOM globals included. */
export type Lang = 'en' | 'ru'
