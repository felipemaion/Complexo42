// Caracteres que não se veem e enganam quem lê um nome ou um texto público: controle, soft hyphen, zero-width,
// marcas de direção e isolates. O mesmo conjunto de `create_team`.
export const HIDDEN_CHARS = /[\p{Cc}­​-‏‪-‮⁠-⁤⁦-⁩﻿]/u;
