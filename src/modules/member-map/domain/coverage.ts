// Os mapas desenham a RMSP e os distritos da capital (#24): só recortam o país ou o que está em SP (#661).
export function mapCovers(unitPath: string): boolean {
  const [, state] = unitPath.split(".");
  return state === undefined || state === "sp";
}
