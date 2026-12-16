export { AccountNav, PageTrail } from "./components/account-nav";
export { CoordinationScopeNav } from "./components/scope-nav";
export { parentPath } from "./domain/parent-path";
export {
  coordinationEntry,
  isScopeScreenPath,
  screenAt,
  screenCommands,
  screenScopes,
  type CoordinationCommand,
  type CoordinationEntry,
} from "./domain/coordination-screens";
export { pendingCards, pendingQueueKeys, type PendingCard, type PendingQueue } from "./domain/pending-queues";
export { SCOPE_PARAM, scopedHref, scopeForPath, scopeFromParam, scopeHrefFromParam, scopeParam } from "./domain/scope-param";
export { ScopeAllLink } from "./components/scope-all-link";
export { commandGroupKeys, groupCommands, type CommandGroup, type CommandGroupKey } from "./domain/command-groups";
export { hasCoordinationTab, tabKeys, visibleTabs, type Tab, type TabKey } from "./domain/tabs";
export {
  coordinationScopeKinds,
  type CoordinationScope,
  type CoordinationScopeKind,
} from "./domain/coordination-scopes";
// A leitura dos escopos (server-only) sai por `@/modules/navigation/server`.
