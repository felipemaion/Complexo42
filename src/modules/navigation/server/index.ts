// Entrada do servidor do módulo (`@/modules/navigation/server`): só no servidor (server-only). Fica fora
// do index.ts para que uma página ou componente do navegador que importe o módulo não puxe esta leitura.
export { readCoordinationScopes, type ScopesClient } from "./coordination-scopes";
export { trailLabels } from "./trail-labels";
export { readPending } from "./pending";
export { readSubtreeUnitIds } from "./screen-scope";
