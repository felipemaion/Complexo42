// E-mails e telefones fictícios dos E2E. Tudo aleatório: derivado do relógio, o valor se repetia entre workers e
// tentativas. `tests/e2e-unique-email.test.ts` recusa e-mail ou telefone montado fora daqui.
import { randomInt, randomUUID } from "node:crypto";

/** Domínio reservado (RFC 2606): nunca entrega a ninguém, o mesmo do seed em volume. */
export const testEmailDomain = "exemplo.invalid";

/** Como o cabeçalho mascara o domínio acima (`e***.invalid`). */
export const maskedDomain = `${testEmailDomain[0]}***.${testEmailDomain.split(".").pop()}`;

/** E-mail fixo, para quando o teste não cria conta. */
export const exampleEmail = (local: string): string => `${local}@${testEmailDomain}`;

/** E-mail que não colide entre workers, projetos ou execuções. */
export const uniqueEmail = (prefix: string): string => exampleEmail(`${prefix}.${randomUUID().slice(0, 8)}`);

/** `length` dígitos aleatórios (até 14), com zeros à esquerda. */
export const uniqueDigits = (length: number): string => String(randomInt(10 ** length)).padStart(length, "0");

/** `length` letras minúsculas aleatórias. Para nome que o teste busca junto com um número: em algarismos, o próprio carimbo casaria. */
export const uniqueLetters = (length: number): string => Array.from({ length }, () => String.fromCharCode(97 + randomInt(26))).join("");

/** Celular na faixa dos E2E, +5511900700000 a +5511900999999 (docs/MODELO_DADOS.md): não toca as dos seeds nem a do staging. */
export const uniquePhone = (): string => `11 900${randomInt(700_000, 1_000_000)}`;
