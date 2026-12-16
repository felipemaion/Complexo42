export type VolumeArgs = { count: number; seed: number; clean: boolean; simLocal: boolean; db: string };
export type VolumeCatalog = {
  municipalities: { code: number }[];
  skillIds: string[];
  houseKeys: string[];
  teamUnitIds: string[];
  /** Distritos por município (só onde há mais de um); sem a chave, o distrito fica nulo. */
  districts?: Record<number, number[]>;
  /** Anos das turmas; sem a chave, ninguém declara turma. */
  academyYears?: number[];
};
export type VolumePerson = {
  index: number;
  id: string;
  email: string;
  name: string;
  whatsapp: string;
  municipalityCode: number;
  skillIds: string[];
  districtCode: number | null;
  houseKey: string | null;
  teamUnitId: string | null;
  academy: { year: number; state: "approved" | "pending" | "refused" }[];
};
export type VolumeCrypto = {
  encrypt(plain: string, context: { table: string; column: string; rowId: string }): Promise<string>;
  blindIndex(whatsapp: string): Promise<string>;
  academyYearIndex(profileId: string, year: number): Promise<string>;
};
export const volumeSizes: readonly number[];
export const volumeEmailDomain: string;
export const defaultVolumeDb: string;
export function parseVolumeArgs(argv: readonly string[]): VolumeArgs;
export function readDbPort(configToml: string): number;
export function psqlInContainer(configToml: string, dbUrl: string): string[];
export function assertLocalTarget(input: { dbUrl: string; localPort: number; simLocal: boolean; nodeEnv?: string }): void;
export function isFictionalEmail(email: string): boolean;
export function volumeId(index: number): string;
export function volumeEmail(index: number): string;
export function volumePhone(index: number): string;
export function volumeName(index: number): string;
export function buildVolumePerson(index: number, catalog: VolumeCatalog, seed?: number): VolumePerson;
export function readCohortYears(source: string): number[];
export function batchRanges(count: number, size?: number): [number, number][];
export function copyField(value: string | number | null): string;
export function buildBatchSql(people: readonly VolumePerson[], options: { crypto: VolumeCrypto; consentVersion: string }): Promise<string>;
export function cleanSql(): string;
export function teamWorkSql(): string;
export function activitiesSql(): string;
export function nonFictionalAccountsSql(): string;
export const catalogSql: { municipalities: string; skills: string; houses: string; teams: string; districts: string };
