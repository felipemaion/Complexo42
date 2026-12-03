// O único dado que o servidor manda para a página de erro em produção é o `digest` (#429). Quando a falha é o limite de
// tempo do banco, o servidor o escreve com este prefixo; qualquer outro é o código opaco do Next.
export const TIMEOUT_DIGEST_PREFIX = "tempo-";

export const isTimeoutDigest = (digest: string | undefined): boolean => digest?.startsWith(TIMEOUT_DIGEST_PREFIX) ?? false;
