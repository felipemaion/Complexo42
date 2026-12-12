export type Geometry = { type: "Polygon" | "MultiPolygon"; coordinates: unknown };
export type Feature<P = Record<string, unknown>> = { properties: P; geometry: { type: string; coordinates: unknown } };
export type SvgPath = { code: number | string; d: string };

export function rmspCodesFromMigration(sql: string): number[];
export function stateMunicipalityCodesFromMigration(sql: string, stateCode: string): number[];
export const UF_BY_IBGE_CODE: Readonly<Record<number, string>>;
export function ufOfIbgeCode(code: number): string;
export function rings(geometry: { type: string; coordinates: unknown }): number[][][];
export function toSvgPaths<P>(features: Feature<P>[], options: { width?: number; codeOf: (feature: Feature<P>) => number }): { viewBox: string; paths: SvgPath[] };
export function moduleSource(input: { name: string; source: string; viewBox: string; paths: SvgPath[] }): string;
