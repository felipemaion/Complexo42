#!/usr/bin/env bash
# Filtro dos logs que o staging de mentira despeja na falha (#457): o log do Actions é público. Tira link
# mágico e tudo que dá acesso (token, token_hash, code, JWT, refresh, otp, apikey, Bearer e o token de depuração que o Kong
# imprime ao subir) e o e-mail completo
# (fica só o domínio). Pega as variações (#458): maiúsculas, URL-encoded e duplamente codificado (%3F, %3D,
# %26, %40 e %25..), &amp;, início de linha, corpo de formulário, JSON (também escapado e com aspas simples) e
# Authorization Bearer ou Basic. Linha a linha, sem juntar nem apagar linhas: o resto, que diz a causa,
# fica. O "code" de erro do GoTrue (otp_expired, validation_failed) fica: só some o code com cara de credencial.
# perl, e não sed: o sed do macOS não tem a flag I.
exec perl -pe '
  BEGIN {
    $chave = qr/(?:token|token_hash|code|access_token|refresh_token|provider_token|provider_refresh_token|otp|apikey|api_key|confirmation_token|recovery_token)/i;
    sub mascara { my ($k, $v) = @_; return $v if lc($k) eq "code" && $v =~ /^[a-z]+(?:_[a-z]+)+$/; return "***"; }
  }
  s/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?/***jwt/g;
  s/(token for request debugging:\s*)[^\s"\x27,;]+/$1***/gi;
  s/(bearer\s+)[^\s"\x27,;]+/$1***/gi;
  s/((?i:basic)\s+)(?=[a-z]*[A-Z0-9+\/])[A-Za-z0-9+\/]{8,}={0,2}/$1***/g;
  s/((?:^|[?&;\s"\x27]|%(?:25)?3F|%(?:25)?26)($chave)(?:=|%(?:25)?3D))((?:%(?!(?:25)?26)|[^&;\s"\x27%])+)/$1 . mascara($2, $3)/gie;
  s/(\\?["\x27]($chave)\\?["\x27]\s*:\s*\\?["\x27])((?:(?!\\?["\x27]).)*)/$1 . mascara($2, $3)/gie;
  s/[A-Za-z0-9._+-]+(@|%(?:25)?40)([A-Za-z0-9-]+\.[A-Za-z0-9.-]+)/***$1$2/gi;
'
