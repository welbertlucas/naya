# Plano de aplicação em produção: condições do EVO no Radar e no público das campanhas (migration `20261214000024_evo_condicoes_radar.sql`)

Fatia 2 das próximas fatias do conector EVO (`docs/DESENHO_CONECTOR_EVO.md`, decisões H1 e H2, aprovadas em 27/10/2026). Nada disto foi aplicado: tudo aqui precisa da autorização do dono.

## 1. O que muda
**Banco (migration):**
- A view `public.contact_crm` ganha quatro colunas, no fim da lista (depois de `created_at`): `evo_ativo`, `evo_dias_contrato`, `evo_dias_sem_passagem` e `evo_devendo`. Nenhuma outra coluna muda de nome, de posição ou de tipo. `security_invoker = true` continua valendo e as permissões da view (postgres, authenticated, service_role) são mantidas (`create or replace`).
- O **aniversário** (`days_to_birthday`) passa a usar também a data do EVO: o aniversário do próprio contato continua valendo; se não houver, usa o mês e o dia do EVO, com a mesma conta.
- Duas "portarias" no schema `private` (como a D2, `20261214000012`; o schema não está exposto na API):
  - `private.evo_members_gate`: situação, contrato, última passagem e aniversário. Quem vê: servidor, equipe Naya e quem tem **radar, clientes ou campanhas** na empresa.
  - `private.evo_debtors_gate`: dívida (contato na lista de Cobranças aberta, por aviso de uma integração do tipo EVO). Quem vê: servidor, equipe Naya e quem tem **campanhas** (o dono tem todas). Quem só tem radar vê as outras condições, mas a de dívida nunca casa com ninguém (H2).
- `evo_members` continua legível só por quem tem `configuracoes` (E12): a portaria devolve só 7 colunas, sem nome de plano, status do contrato nem termos.

**Código:**
- **Radar:** quatro condições novas nos filtros, só nas empresas que têm conector EVO: situação (ativo/inativo), contrato vence em até N dias, sem passagem na catraca há N dias ou mais e "Devendo no EVO" (esta só para quem tem campanhas; o servidor confere a permissão antes de gravar, mesmo que o formulário traga o campo).
- **Campanhas:** o filtro salvo com essas condições já serve de público (R1). **Exceção deliberada (G4):** filtro com "Devendo no EVO" não pode ser público de campanha nem de máquina de e-mail: a cobrança sai só pela tela de Cobranças, com a aprovação do dono. A trava está em três pontos (escolher o público, disparar, salvar a máquina de e-mail).

## 2. Estado de produção (leitura de 28/10/2026, somente leitura)
Conferir na pré-validação: 31 colunas em `contact_crm` (a última é `created_at`), 0 conectores EVO, 0 linhas em `evo_members`, 121 migrations, 206 policies, 103 tabelas, schema `private` existente com `agenda_appointments`.

## 3. Ordem
1. Aplicar a migration **antes** de mesclar o PR: o código novo só lê as colunas `evo_*` quando uma condição do EVO é usada (e a tela só mostra os campos em empresa com conector), então a ordem inversa não quebra nada hoje; a ordem acima é a segura.
2. Mesclar o PR.

## 4. Antes de aplicar (somente leitura)
- Contagens da seção 2.
- `md5` da definição atual da view (`pg_get_viewdef('public.contact_crm'::regclass, true)`): deve ser o da 0022 (o texto da view na migration `20261214000022` mais o `created_at`). Se mudou, parar e refazer a migration a partir da definição nova.
- Contagem de linhas de `contact_crm` por empresa, para comparar depois.

## 5. Depois de aplicar (somente leitura)
- 35 colunas em `contact_crm`, as quatro últimas `evo_ativo`, `evo_dias_contrato`, `evo_dias_sem_passagem`, `evo_devendo`; `reloptions` com `security_invoker=true`; permissões iguais.
- As duas views em `private` existem e são do dono (`security_invoker = false`); as duas funções `private.evo_member_clients` e `private.evo_debt_clients` existem.
- A contagem de linhas de `contact_crm` por empresa é a mesma de antes, e `days_to_birthday` não mudou para os contatos existentes (hoje não há dados do EVO).
- Contagem de policies (206) e de tabelas (103) iguais: nenhuma policy nem tabela nova.
- **Simulação em transação com rollback:** com um conector, um aluno no espelho e uma dívida, conferir como `authenticated` com radar, com campanhas e com os dois que a dívida só aparece para campanhas (o teste de integração faz isso em PGlite).

## 6. Quando a academia piloto for configurada
Depois que o conector estiver ligado e o espelho rodar (`docs/PLANO_APLICACAO_EVO_MAQUINA_COBRANCA.md`, seção 6): em Radar › Criar um filtro próprio aparece "Alunos do EVO"; criar "Contrato vence em até 7 dias" e conferir a contagem com uma consulta no EVO; usar o filtro como público de uma campanha pequena.

## 7. Rollback
- **Primeiro**, reverter o código (reverter o PR): ele filtra pelas colunas `evo_*` quando uma condição do EVO é usada.
- **Depois**, aplicar `supabase/rollbacks/20261214000024_evo_condicoes_radar.down.sql`: derruba a view e a recria como estava (com `created_at`, sem as colunas do EVO e com o aniversário só do contato), com `grant all` para `authenticated` e `service_role`, e remove as duas portarias e as duas funções. Nenhum dado é apagado.
- **Ordem entre rollbacks:** esta descida vem **antes** da do M2 (`...0022`) e da do D2 (`...0012`), porque a view tem de perder primeiro as colunas mais novas, e também **antes** das descidas dos avisos (`...0018`), da lista de Cobranças (`...0019`) e do conector EVO (`...0020`), porque as portarias leem as tabelas delas (os testes de rollback dessas migrations já fazem nessa ordem).
- Filtros salvos que já usem as condições do EVO deixam de funcionar até a volta.

## 8. Riscos e limites
- **A view central mudou de novo.** É a que o Radar, o Funil e as campanhas leem. Ganhou dois acessos por contato (a portaria de membros, por `contact_id` com índice, e a de dívida). Com os volumes de hoje (dezenas de contatos) não pesa; com milhares de contatos e o conector ligado, vale conferir o tempo da lista do Radar na pré-produção.
- **"Devendo no EVO" mostra o que a Cobrança já mostra**, só para quem já pode ver a lista de Cobranças. Não há dívida fora da lista aberta: quem foi tirado da lista pelo dono ou pagou deixa de aparecer.
- **Campanha com dívida:** recusada de propósito (G4). Se o dono quiser uma campanha para quem deve, é decisão nova.
- **Aluno sem celular** não vira contato (H3) e por isso não aparece nas condições.
- **Ativo/inativo** vem do campo `active` do espelho; contato que não é aluno fica com a condição vazia (não casa com "inativo").
- Telas não conferidas logado no navegador.

## 9. O que precisa da sua autorização
1. Aplicar a migration em produção, com a pré e a pós-validação.
2. Mesclar o PR.
