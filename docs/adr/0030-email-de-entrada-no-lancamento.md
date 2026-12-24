# ADR 0030: E-mail de entrada no lançamento

- **Status:** Aceito (decisões do gestor de 16/12 e 24/12/2026).
- **Data:** 2026-12-24
- **Refs:** issues #73 e #87; ADR 0009 §5 (relay de e-mail); ADR 0018 (senha opcional).

## Contexto

No lançamento, o convite chega a toda a base por WhatsApp. O Auth é o GoTrue v2.198 auto-hospedado
(o envio embutido do Supabase não se aplica) e a porta 25 é bloqueada: o e-mail sai por um relay,
o Resend, cujo plano grátis dá cerca de 100 e-mails por dia e 3.000 por mês.

## Decisão

1. **Plano grátis**, sem custo. O Google é o caminho principal; o link por e-mail e a senha
   (ADR 0018) são as alternativas.
2. **Convites em lotes de cerca de 80 por dia** para quem entra por e-mail. A folga fica para
   recuperação de senha, troca de e-mail e pedidos repetidos.
3. **Cadastro fechado até o lançamento** (`DISABLE_SIGNUP`, padrão `true`). No piloto, as contas
   são criadas antes.
4. **Limites do Auth:** 40 e-mails por hora (um lote em 2 h), 100 conferências de link e 30 pedidos
   de link por IP a cada 5 minutos, um e-mail por endereço a cada 60 s.

Os limites **por IP** só valem para pedido que traz o `CF-Connecting-IP`. A ida ao Google passa pela
Cloudflare e o traz; o pedido de link, a conferência do link, a senha e a troca do código do Google
saem do app, que só repassa o cabeçalho com `TRUST_CF_CONNECTING_IP=true` (desligado por padrão). Sem
isso, os limites de pedidos e de conferências por IP não são aplicados. O de e-mails por hora e o
intervalo por endereço valem sempre.

## Quantos entram

| Caminho | Por dia | Por hora |
|---|---|---|
| Google | sem cota de e-mail | sem cota de e-mail |
| Link por e-mail | cerca de 80 convites | até 40 |

Com 200 a 500 cadastros na primeira hora, quem usa o Google entra; por e-mail, cerca de 40. Se mil
pessoas dependerem de e-mail, os lotes levam cerca de 13 dias.

Quando a cota estoura, a tela responde o mesmo (para não revelar quem tem conta) e o e-mail não
chega. Por isso a tela do link pedido diz: "Não chegou em 5 minutos? Entre com o Google ou peça outro
link mais tarde".

## Alternativas

- **Plano pago no mês do lançamento** (US$ 20, sem teto diário): recusado, sai do custo zero.
- **Outro relay grátis com cota maior:** não cobre o pico de 500 e exige refazer domínio e DKIM.

## Consequências

- O convite precisa pedir para entrar com o Google, e o cliente Google da produção precisa estar
  publicado antes.
- Falta conferir se staging e produção dividem a conta do relay (e, com ela, a cota do dia).
- Falta o alerta perto de 80% da cota (#361).
- Se o convite virar um disparo único por e-mail, esta decisão precisa ser revista.
