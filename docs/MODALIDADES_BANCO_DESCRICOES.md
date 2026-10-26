# Banco de modalidades: textos para revisão do dono (fatia 2 do Pacote B)

**Status: rascunho para revisão do dono, 26/10/2026 (versão 2, após o seu retorno).** Nada foi implementado com estes textos. Eles só entram no sistema depois da sua aprovação, e cada academia ainda pode editar a descrição da sua modalidade antes de salvar (`docs/DESENHO_PACOTE_B_DADOS_VIVOS.md`, 4.4 e decisão D3).

## O que mudou nesta versão (seu retorno)
1. **Os nomes são exatamente os da sua lista, na ordem e com a numeração da sua lista** (1 a 32). Na versão anterior eu tinha encurtado "Cross training / CrossFit" para "Cross training" e "Dança / Zumba" para "Dança", e reagrupado a ordem; por isso você não encontrava os nomes. Agora o nome completo aparece, e **quem digitar "CrossFit" ou "Zumba" na busca encontra a modalidade**.
2. **Marcas mantidas**, como você disse (a academia tem autorização de uso). Tirei a regra e as observações sobre marcas.
3. **HIIT (5), Treinamento para idosos (15) e Recovery / Recuperação física (31)** agora têm uma linha própria, **"Cuidado (a Naya segue)"**, bem visível. Antes o cuidado estava só no fim do texto de benefícios, e por isso você não o viu. Essa linha também vira regra de comportamento da Naya: ela não indica o treino a quem relata problema de saúde e encaminha para a equipe.
4. **As 32 são sugestões, não o limite.** A academia pode **cadastrar outras modalidades** com nome e descrição próprios (e a Naya passa a usá-las igual às do banco). Quando você me pedir para incluir um nome como sugestão, ele entra no banco com o nome exatamente como você escreveu.

## Como revisar
Responda por número, por exemplo: "1 a 20 ok; 7 trocar 'relaxamento' por 'respiração'; 25 cortar". O que for aprovado vira o banco fixo do sistema (`src/lib/modalities.ts`).

## Regras que usei (confira se concordam)
1. **Sem promessa de resultado**: nada de "emagrece", "cura", "garantido", "queima X calorias". Uso "costuma", "pode ajudar", "trabalha".
2. **Sem afirmação de saúde ou tratamento**: nada de "trata dor", "previne doença", "indicado para lesão". Onde há cuidado especial, aparece a linha **Cuidado**.
3. **Sem dado pessoal, sem preço, sem horário**: isso é da grade de aulas e dos planos.
4. **Linguagem curta e neutra**, que a Naya possa repetir a um cliente no WhatsApp.

## As 32 modalidades (numeração e nomes da sua lista)

**1. Musculação**
- **O que é:** treino com pesos, máquinas e equipamentos de resistência, feito em sala própria, com séries e repetições.
- **Para que serve:** trabalhar força e musculatura de forma progressiva, com carga ajustada a cada pessoa.
- **Benefícios:** costuma ajudar no condicionamento, na postura e na autonomia no dia a dia, e permite montar um treino sob medida com orientação de um profissional.

**2. Treinamento funcional**
- **O que é:** exercícios que imitam movimentos do cotidiano (agachar, empurrar, puxar, girar), com peso do corpo e acessórios como elásticos, cordas e bolas.
- **Para que serve:** trabalhar o corpo todo de forma integrada, com ênfase em coordenação e equilíbrio.
- **Benefícios:** pode ajudar na mobilidade, no equilíbrio e no condicionamento geral, em aulas variadas e dinâmicas.

**3. Pilates**
- **O que é:** método de exercícios de baixo impacto, feito em solo ou com aparelhos, com foco em controle do movimento, respiração e postura.
- **Para que serve:** trabalhar o centro do corpo (abdômen, lombar e quadril), a flexibilidade e a consciência corporal.
- **Benefícios:** costuma contribuir para a postura, a mobilidade e o equilíbrio, em ritmo adaptável a diferentes níveis.

**4. Cross training / CrossFit**
- **O que é:** treino de alta intensidade, como o praticado no CrossFit, que mistura levantamento de peso, ginástica e exercícios cardiovasculares, em aulas orientadas.
- **Para que serve:** desenvolver força, resistência e condicionamento de forma combinada, com movimentos variados.
- **Benefícios:** costuma estimular o condicionamento físico e a disciplina, com adaptação da carga ao nível de cada aluno.

**5. HIIT**
- **O que é:** treino intervalado de alta intensidade, com períodos curtos de esforço intenso alternados com pausas.
- **Para que serve:** trabalhar o condicionamento cardiovascular em aulas curtas e dinâmicas.
- **Benefícios:** pode ajudar na resistência e no ritmo de treino, em sessões objetivas.
- **Cuidado (a Naya segue):** treino de alta intensidade. Recomenda-se avaliação e liberação de profissional de saúde antes de começar, com a carga adaptada a cada pessoa. A Naya não indica este treino a quem relata problema de saúde: encaminha para a equipe.

**6. Alongamento**
- **O que é:** aula de exercícios para estender os músculos de forma lenta e controlada.
- **Para que serve:** trabalhar a flexibilidade e a amplitude dos movimentos.
- **Benefícios:** costuma ajudar na sensação de soltura muscular e na mobilidade, em aula leve e acessível.

**7. Yoga**
- **O que é:** prática que combina posturas, respiração e atenção ao momento presente.
- **Para que serve:** trabalhar flexibilidade, equilíbrio e a calma durante a aula.
- **Benefícios:** pode ajudar na mobilidade, na respiração e na sensação de bem-estar, para diferentes níveis.

**8. Ginástica localizada**
- **O que é:** aula coletiva com exercícios de resistência para grupos musculares específicos, com peso do corpo e acessórios leves.
- **Para que serve:** trabalhar a musculatura de regiões como pernas, glúteos, braços e abdômen.
- **Benefícios:** costuma ajudar na resistência muscular e na tonicidade, em aula guiada e motivadora.

**9. Ginástica coletiva**
- **O que é:** aulas em grupo com coreografias e exercícios aeróbicos e de força, conduzidas por um professor.
- **Para que serve:** trabalhar o condicionamento físico em ambiente de grupo.
- **Benefícios:** pode ajudar na disposição e na constância, com a energia da turma.

**10. GAP**
- **O que é:** aula coletiva focada nos músculos de glúteos, abdômen e pernas.
- **Para que serve:** trabalhar a força e a resistência dessas regiões.
- **Benefícios:** costuma contribuir para a resistência muscular da parte inferior do corpo, em aula objetiva.

**11. Abdominal**
- **O que é:** aula curta voltada aos músculos do abdômen e da região central do corpo.
- **Para que serve:** fortalecer o centro do corpo, que sustenta a postura e os movimentos.
- **Benefícios:** pode ajudar na estabilidade do tronco e na postura.

**12. Circuito funcional**
- **O que é:** sequência de estações com exercícios diferentes, executadas em rodízio, em tempo marcado.
- **Para que serve:** trabalhar vários grupos musculares e o condicionamento na mesma aula, com variedade.
- **Benefícios:** aulas movimentadas, que costumam combinar força e resistência e se adaptam a diferentes níveis.

**13. Treinamento de mobilidade**
- **O que é:** exercícios que trabalham a amplitude de movimento das articulações com controle e força.
- **Para que serve:** melhorar a liberdade de movimento para o treino e para o dia a dia.
- **Benefícios:** pode ajudar a executar os exercícios com mais qualidade e a manter o corpo ativo.

**14. Treinamento de corrida**
- **O que é:** treino orientado para quem corre ou quer começar a correr, com técnica, ritmos e planilha de evolução.
- **Para que serve:** melhorar a técnica, o ritmo e a resistência na corrida, em grupo e com acompanhamento.
- **Benefícios:** pode ajudar a correr com mais segurança e constância, com a motivação do grupo.

**15. Treinamento para idosos**
- **O que é:** aulas adaptadas para pessoas mais velhas, com exercícios de força, equilíbrio, coordenação e mobilidade, em ritmo seguro.
- **Para que serve:** manter o corpo ativo e a autonomia nas tarefas do dia a dia.
- **Benefícios:** pode ajudar na força, no equilíbrio e na socialização, com acompanhamento próximo.
- **Cuidado (a Naya segue):** recomenda-se liberação ou orientação de profissional de saúde e acompanhamento próximo. A Naya não indica exercícios para condição de saúde específica: encaminha para a equipe.

**16. Spinning / Ciclismo indoor**
- **O que é:** aula coletiva em bicicletas ergométricas, com trilha sonora e variações de ritmo e carga.
- **Para que serve:** trabalhar o condicionamento cardiovascular e a resistência das pernas.
- **Benefícios:** pode ajudar na resistência, em aula de baixo impacto para as articulações, com intensidade ajustável por cada aluno.

**17. Jump**
- **O que é:** aula coletiva de saltos em mini cama elástica, ao ritmo da música.
- **Para que serve:** trabalhar o condicionamento cardiovascular com movimento de impacto reduzido pelo equipamento.
- **Benefícios:** costuma ser uma aula divertida e dinâmica, que trabalha coordenação e resistência.

**18. Step**
- **O que é:** aula aeróbica com uma plataforma baixa, em que se sobe e desce acompanhando coreografias e música.
- **Para que serve:** trabalhar o condicionamento cardiovascular e a coordenação.
- **Benefícios:** costuma estimular o ritmo, a coordenação e a resistência, em clima animado.

**19. FitDance**
- **O que é:** aula que mistura exercícios físicos com coreografias de ritmos populares.
- **Para que serve:** trabalhar o condicionamento e a coordenação de um jeito leve e divertido.
- **Benefícios:** costuma estimular o ritmo e a disposição, sem exigir experiência anterior com dança.

**20. Dança / Zumba**
- **O que é:** aulas de dança em ritmos variados, com coreografias ensinadas passo a passo. Inclui formatos de dança fitness como a Zumba.
- **Para que serve:** trabalhar o movimento, a coordenação e o condicionamento com música.
- **Benefícios:** costuma ser uma atividade animada e social, aberta a diferentes idades e níveis.

**21. Ballet fitness**
- **O que é:** aula inspirada no ballet clássico, com posturas, alongamentos e exercícios de força, em ritmo adaptado.
- **Para que serve:** trabalhar postura, equilíbrio, flexibilidade e consciência corporal.
- **Benefícios:** costuma contribuir para a postura e a elegância nos movimentos, sem exigir experiência com ballet.

**22. Boxe**
- **O que é:** treino com golpes de punho, esquiva e movimentação de pernas, com saco de pancada e luvas, com ou sem contato.
- **Para que serve:** trabalhar o condicionamento, a coordenação e a agilidade.
- **Benefícios:** costuma estimular a resistência e a coordenação, com treino técnico e orientado.

**23. Muay Thai**
- **O que é:** arte marcial de origem tailandesa que usa socos, chutes, joelhadas e cotoveladas.
- **Para que serve:** trabalhar o condicionamento físico e a técnica de golpes, no ritmo de cada aluno.
- **Benefícios:** costuma desenvolver coordenação, resistência e disciplina, com aulas técnicas e orientadas.

**24. Jiu-jítsu**
- **O que é:** arte marcial de luta no solo, baseada em técnicas de alavanca, controle e finalização.
- **Para que serve:** aprender técnicas de combate e trabalhar a estratégia e o condicionamento.
- **Benefícios:** costuma desenvolver coordenação, disciplina e raciocínio, em ambiente de respeito e com progressão por níveis.

**25. Kickboxing**
- **O que é:** modalidade que combina golpes de boxe com chutes, em treino técnico e aeróbico.
- **Para que serve:** trabalhar o condicionamento, a coordenação e a agilidade.
- **Benefícios:** pode ajudar na resistência e na coordenação, em aulas energéticas.

**26. Judô**
- **O que é:** arte marcial de origem japonesa baseada em projeções, quedas controladas e imobilizações.
- **Para que serve:** aprender técnicas de combate e trabalhar a coordenação e o equilíbrio.
- **Benefícios:** costuma desenvolver disciplina, respeito e consciência corporal, com ensino progressivo.

**27. Capoeira**
- **O que é:** manifestação cultural brasileira que une luta, dança, música e jogo.
- **Para que serve:** trabalhar coordenação, ritmo, flexibilidade e cultura em roda.
- **Benefícios:** costuma estimular a coordenação, a expressão e o convívio em grupo.

**28. Natação**
- **O que é:** aulas ou treinos de nado em piscina, com técnica dos estilos e acompanhamento do professor.
- **Para que serve:** aprender ou aperfeiçoar o nado e trabalhar o condicionamento.
- **Benefícios:** costuma ser uma atividade de baixo impacto para as articulações, que trabalha o corpo todo e a respiração.

**29. Hidroginástica**
- **O que é:** aula de exercícios em piscina rasa, aproveitando a resistência da água.
- **Para que serve:** trabalhar força e condicionamento com baixo impacto nas articulações.
- **Benefícios:** costuma ser uma aula confortável, aberta a vários perfis e idades, com intensidade ajustável.

**30. Ginástica laboral**
- **O que é:** exercícios curtos de alongamento e fortalecimento feitos no local de trabalho, em horários da jornada.
- **Para que serve:** pausar a rotina com movimento leve, para quem passa muito tempo na mesma posição.
- **Benefícios:** costuma proporcionar sensação de soltura e pausa ativa durante o expediente. É um serviço normalmente contratado por empresas.

**31. Recovery / Recuperação física**
- **O que é:** sessão voltada ao pós-treino, com técnicas leves como alongamento, liberação miofascial com rolos e respiração.
- **Para que serve:** apoiar o descanso ativo entre os dias de treino.
- **Benefícios:** costuma proporcionar sensação de relaxamento e de recuperação.
- **Cuidado (a Naya segue):** não substitui avaliação nem tratamento de fisioterapeuta ou médico. A Naya não promete alívio de dor nem recuperação de lesão: encaminha para a equipe.

**32. HYROX**
- **O que é:** treino inspirado em um formato de competição que combina corridas curtas com estações de exercícios funcionais, repetidas em sequência.
- **Para que serve:** preparar o corpo para esforços longos que alternam corrida e força.
- **Benefícios:** costuma trabalhar resistência e força em conjunto, com metas claras de treino.

## Pontos que vale você decidir ao revisar
1. **Quais das 32 entram** como sugestão (cada academia só marca as que oferece).
2. **Linhas de Cuidado** (5, 15 e 31): estão como você quer? Quer o mesmo cuidado em outras (por exemplo, Cross training, Boxe, Muay Thai, Jiu-jítsu, Judô)?
3. **Tom:** os textos usam "costuma" e "pode ajudar". Prefere mais direto, ou ainda mais cauteloso?
4. **Modalidades que faltam** na sugestão (por exemplo, lutas infantis, dança para crianças)? Lembrando que a academia pode cadastrar as próprias.
