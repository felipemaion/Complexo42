-- Ninguém grava `units` direto pela API (MODELO_DADOS, "Equipes" #28: só as funções escrevem). O grant de UPDATE em
-- `name` e a política `units_update`, anteriores às funções de equipe, deixavam monitor e gestor renomear unidades do
-- escopo sem função nem trilha. O app não usa esse caminho. A política sai junto: sem o grant, ela não vale para nada.
revoke update (name) on public.units from authenticated;
drop policy units_update on public.units;
