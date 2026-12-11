export { AccountNav } from "./components/account-nav";
export { parentPath } from "./domain/parent-path";
export {
  coordinationScopeKinds,
  type CoordinationScope,
  type CoordinationScopeKind,
} from "./domain/coordination-scopes";
// Só no servidor (server-only): lê os papéis e as delegações com o cliente da sessão.
export { readCoordinationScopes, type ScopesClient } from "./server/coordination-scopes";
