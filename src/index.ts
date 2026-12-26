export { type Resolution, resolveTarget } from './dns.ts';
export { isBlockedAddress } from './ip-ranges.ts';
export { type AnsweringLayer, answeringLayer } from './layers.ts';
export {
  type FailedFetch,
  type FetchedPage,
  type FetchFailure,
  type FetchOutcome,
  type FetchPlan,
  type Hop,
  MAX_REDIRECTS,
  REQUEST_TIMEOUT_MS,
  type SafeFetchDeps,
  SHOWN_HEADERS,
  safeFetch,
} from './safe-fetch.ts';
export { checkTarget, type GuardConfig, type TargetCheck, type TargetRefusal } from './url-guard.ts';
