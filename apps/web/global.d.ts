import type en from './messages/en.json';

// Type-check message keys against the English catalog:
// `t('Home.titel')` is a compile error.
type Messages = typeof en;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-empty-interface
  interface IntlMessages extends Messages {}
}
