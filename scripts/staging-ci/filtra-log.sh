#!/usr/bin/env bash
# Filtro dos logs que o staging de mentira despeja na falha (#457): o log do Actions é público. Tira link
# mágico e tudo que dá acesso (token, token_hash, code, JWT, refresh, otp, apikey, Bearer) e o e-mail
# completo (fica só o domínio). Linha a linha, sem juntar nem apagar linhas: o resto, que diz a causa, fica.
LC_ALL=C exec sed -E \
  -e 's/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]*)?/***jwt/g' \
  -e 's/([Bb]earer )[^ ",]+/\1***/g' \
  -e 's/([?&](token|token_hash|code|access_token|refresh_token|otp|apikey|confirmation_token|recovery_token)=)[^&" ]+/\1***/g' \
  -e 's/("(token|token_hash|code|access_token|refresh_token|otp|apikey|confirmation_token|recovery_token|provider_token)" *: *")[^"]*"/\1***"/g' \
  -e 's/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.[A-Za-z0-9.-]+)/***@\1/g'
