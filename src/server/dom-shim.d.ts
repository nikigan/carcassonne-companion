// `src/server/voice.ts` calls into `src/voice/*`, which (for `Lang`)
// type-imports from `src/i18n.ts`. Even a type-only import still pulls the
// WHOLE target file into tsc's program and checks it under this project's
// `lib` — so `i18n.ts`'s browser-only `LanguageProvider` code (localStorage,
// document.documentElement) ends up type-checked here too, even though
// nothing under `src/server` ever runs it: `verbatimModuleSyntax` erases the
// type-only imports, so none of this reaches the actual Worker bundle. This
// file exists only to give the checker the two globals `i18n.ts` needs, since
// this project deliberately omits the DOM lib (see tsconfig.worker.json) —
// it does not mean either global is available at runtime in the Worker.
declare const localStorage: {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}
declare const document: { documentElement: { lang: string } }
