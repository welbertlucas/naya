# Banco de modalidades: textos para revisão do dono (fatia 2 do Pacote B)

**Status: rascunho para revisão do dono, 26/10/2026. Nada foi implementado com estes textos.** Eles só entram no sistema depois da sua aprovação, e cada academia ainda pode editar a descrição da sua modalidade antes de salvar (`docs/DESENHO_PACOTE_B_DADOS_VIVOS.md`, 4.4 e decisão D3).

## Como revisar
Para cada modalidade, três textos: **O que é**, **Para que serve** e **Benefícios**. Responda por número, por exemplo: "1 a 20 ok; 7 trocar 'relaxamento' por 'respiração'; 25 cortar". O que for aprovado vira o banco fixo do sistema (`src/lib/modalities.ts`).

## Regras que usei (confira se concordam)
1. **Sem promessa de resultado**: nada de "emagrece", "cura", "garantido", "queima X calorias". Uso "costuma", "pode ajudar", "trabalha".
2. **Sem afirmação de saúde ou tratamento**: nada de "trata dor", "previne doença", "indicado para lesão". Onde há cuidado especial (idosos, gestantes, recuperação), o texto manda procurar orientação profissional.
3. **Sem dado pessoal, sem preço, sem horário**: isso é da grade de aulas e dos planos.
4. **Linguagem curta e neutra**, que a Naya possa repetir a um cliente no WhatsApp.
5. **Nomes de marca**: CrossFit, Zumba e HYROX são marcas ou formatos registrados de terceiros. No banco uso o nome genérico em primeiro lugar ("Cross training", "Dança"); o nome de marca só aparece como apelido de busca e a academia decide se o usa. Vale confirmar o uso desses nomes com quem cuida da parte jurídica da academia. Isto não é parecer jurídico.

## As 32 modalidades
A numeração abaixo é nossa (agrupada por tipo) e não segue a ordem da lista que você enviou; as 32 modalidades são as mesmas.

### Musculação e força
**1. Musculação**
- **O que é:** treino com pesos, máquinas e equipamentos de resistência, feito em sala própria, com séries e repetições.
- **Para que serve:** trabalhar força e musculatura de forma progressiva, com carga ajustada a cada pessoa.
- **Benefícios:** costuma ajudar no condicionamento, na postura e na autonomia no dia a dia, e permite montar um treino sob medida com orientação de um profissional.

**2. Treinamento funcional**
- **O que é:** exercícios que imitam movimentos do cotidiano (agachar, empurrar, puxar, girar), com peso do corpo e acessórios como elásticos, cordas e bolas.
- **Para que serve:** trabalhar o corpo todo de forma integrada, com ênfase em coordenação e equilíbrio.
- **Benefícios:** pode ajudar na mobilidade, no equilíbrio e no condicionamento geral, em aulas variadas e dinâmicas.

**3. Cross training**
- **O que é:** treino de alta intensidade que mistura levantamento de peso, ginástica e exercícios cardiovasculares, em aulas orientadas.
- **Para que serve:** desenvolver força, resistência e condicionamento de forma combinada, com movimentos variados.
- **Benefícios:** costuma estimular o condicionamento físico e a disciplina, com adaptação da carga ao nível de cada aluno.
- *Observação: "CrossFit" é marca de terceiro; ver regra 5.*

**4. HIIT**
- **O que é:** treino intervalado de alta intensidade, com períodos curtos de esforço intenso alternados com pausas.
- **Para que serve:** trabalhar o condicionamento cardiovascular em aulas curtas e dinâmicas.
- **Benefícios:** pode ajudar na resistência e no ritmo de treino, em sessões objetivas. Recomenda-se avaliação e orientação profissional antes de começar.

**5. Circuito funcional**
- **O que é:** sequência de estações com exercícios diferentes, executadas em rodízio, em tempo marcado.
- **Para que serve:** trabalhar vários grupos musculares e o condicionamento na mesma aula, com variedade.
- **Benefícios:** aulas movimentadas, que costumam combinar força e resistência e se adaptam a diferentes níveis.

**6. HYROX**
- **O que é:** treino inspirado em um formato de competição que combina corridas curtas com estações de exercícios funcionais, repetidas em sequência.
- **Para que serve:** preparar o corpo para esforços longos que alternam corrida e força.
- **Benefícios:** costuma trabalhar resistência e força em conjunto, com metas claras de treino.
- *Observação: "HYROX" é marca de terceiro; ver regra 5.*

**7. Treinamento de corrida**
- **O que é:** treino orientado para quem corre ou quer começar a correr, com técnica, ritmos e planilha de evolução.
- **Para que serve:** melhorar a técnica, o ritmo e a resistência na corrida, em grupo e com acompanhamento.
- **Benefícios:** pode ajudar a correr com mais segurança e constância, com a motivação do grupo.

### Corpo e mente
**8. Pilates**
- **O que é:** método de exercícios de baixo impacto, feito em solo ou com aparelhos, com foco em controle do movimento, respiração e postura.
- **Para que serve:** trabalhar o centro do corpo (abdômen, lombar e quadril), a flexibilidade e a consciência corporal.
- **Benefícios:** costuma contribuir para a postura, a mobilidade e o equilíbrio, em ritmo adaptável a diferentes níveis.

**9. Yoga**
- **O que é:** prática que combina posturas, respiração e atenção ao momento presente.
- **Para que serve:** trabalhar flexibilidade, equilíbrio e a calma durante a aula.
- **Benefícios:** pode ajudar na mobilidade, na respiração e na sensação de bem-estar, para diferentes níveis.

**10. Alongamento**
- **O que é:** aula de exercícios para estender os músculos de forma lenta e controlada.
- **Para que serve:** trabalhar a flexibilidade e a amplitude dos movimentos.
- **Benefícios:** costuma ajudar na sensação de soltura muscular e na mobilidade, em aula leve e acessível.

**11. Treinamento de mobilidade**
- **O que é:** exercícios que trabalham a amplitude de movimento das articulações com controle e força.
- **Para que serve:** melhorar a liberdade de movimento para o treino e para o dia a dia.
- **Benefícios:** pode ajudar a executar os exercícios com mais qualidade e a manter o corpo ativo.

**12. Recovery (recuperação física)**
- **O que é:** sessão voltada ao pós-treino, com técnicas leves como alongamento, liberação miofascial com rolos e respiração.
- **Para que serve:** apoiar o descanso ativo entre os dias de treino.
- **Benefícios:** costuma proporcionar sensação de relaxamento e de recuperação. Não substitui avaliação nem tratamento de profissional de saúde.

### Aulas coletivas de ginástica
**13. Ginástica localizada**
- **O que é:** aula coletiva com exercícios de resistência para grupos musculares específicos, com peso do corpo e acessórios leves.
- **Para que serve:** trabalhar a musculatura de regiões como pernas, glúteos, braços e abdômen.
- **Benefícios:** costuma ajudar na resistência muscular e na tonicidade, em aula guiada e motivadora.

**14. Ginástica coletiva**
- **O que é:** aulas em grupo com coreografias e exercícios aeróbicos e de força, conduzidas por um professor.
- **Para que serve:** trabalhar o condicionamento físico em ambiente de grupo.
- **Benefícios:** pode ajudar na disposição e na constância, com a energia da turma.

**15. GAP (glúteos, abdômen e pernas)**
- **O que é:** aula coletiva focada nos músculos de glúteos, abdômen e pernas.
- **Para que serve:** trabalhar a força e a resistência dessas regiões.
- **Benefícios:** costuma contribuir para a resistência muscular da parte inferior do corpo, em aula objetiva.

**16. Abdominal**
- **O que é:** aula curta voltada aos músculos do abdômen e da região central do corpo.
- **Para que serve:** fortalecer o centro do corpo, que sustenta a postura e os movimentos.
- **Benefícios:** pode ajudar na estabilidade do tronco e na postura.

**17. Step**
- **O que é:** aula aeróbica com uma plataforma baixa, em que se sobe e desce acompanhando coreografias e música.
- **Para que serve:** trabalhar o condicionamento cardiovascular e a coordenação.
- **Benefícios:** costuma estimular o ritmo, a coordenação e a resistência, em clima animado.

**18. Jump**
- **O que é:** aula coletiva de saltos em mini cama elástica, ao ritmo da música.
- **Para que serve:** trabalhar o condicionamento cardiovascular com movimento de impacto reduzido pelo equipamento.
- **Benefícios:** costuma ser uma aula divertida e dinâmica, que trabalha coordenação e resistência.

**19. Spinning / ciclismo indoor**
- **O que é:** aula coletiva em bicicletas ergométricas, com trilha sonora e variações de ritmo e carga.
- **Para que serve:** trabalhar o condicionamento cardiovascular e a resistência das pernas.
- **Benefícios:** pode ajudar na resistência, em aula de baixo impacto para as articulações, com intensidade ajustável por cada aluno.

### Dança
**20. FitDance**
- **O que é:** aula que mistura exercícios físicos com coreografias de ritmos populares.
- **Para que serve:** trabalhar o condicionamento e a coordenação de um jeito leve e divertido.
- **Benefícios:** costuma estimular o ritmo e a disposição, sem exigir experiência anterior com dança.

**21. Dança**
- **O que é:** aulas de dança em ritmos variados, com coreografias ensinadas passo a passo. Pode incluir formatos de dança fitness conhecidos no mercado.
- **Para que serve:** trabalhar o movimento, a coordenação e o condicionamento com música.
- **Benefícios:** costuma ser uma atividade animada e social, aberta a diferentes idades e níveis.
- *Observação: "Zumba" é marca de terceiro; ver regra 5.*

**22. Ballet fitness**
- **O que é:** aula inspirada no ballet clássico, com posturas, alongamentos e exercícios de força, em ritmo adaptado.
- **Para que serve:** trabalhar postura, equilíbrio, flexibilidade e consciência corporal.
- **Benefícios:** costuma contribuir para a postura e a elegância nos movimentos, sem exigir experiência com ballet.

### Lutas e artes marciais
**23. Boxe**
- **O que é:** treino com golpes de punho, esquiva e movimentação de pernas, com saco de pancada e luvas, com ou sem contato.
- **Para que serve:** trabalhar o condicionamento, a coordenação e a agilidade.
- **Benefícios:** costuma estimular a resistência e a coordenação, com treino técnico e orientado.

**24. Muay Thai**
- **O que é:** arte marcial de origem tailandesa que usa socos, chutes, joelhadas e cotoveladas.
- **Para que serve:** trabalhar o condicionamento físico e a técnica de golpes, no ritmo de cada aluno.
- **Benefícios:** costuma desenvolver coordenação, resistência e disciplina, com aulas técnicas e orientadas.

**25. Kickboxing**
- **O que é:** modalidade que combina golpes de boxe com chutes, em treino técnico e aeróbico.
- **Para que serve:** trabalhar o condicionamento, a coordenação e a agilidade.
- **Benefícios:** pode ajudar na resistência e na coordenação, em aulas energéticas.

**26. Jiu-jítsu**
- **O que é:** arte marcial de luta no solo, baseada em técnicas de alavanca, controle e finalização.
- **Para que serve:** aprender técnicas de combate e trabalhar a estratégia e o condicionamento.
- **Benefícios:** costuma desenvolver coordenação, disciplina e raciocínio, em ambiente de respeito e com progressão por níveis.

**27. Judô**
- **O que é:** arte marcial de origem japonesa baseada em projeções, quedas controladas e imobilizações.
- **Para que serve:** aprender técnicas de combate e trabalhar a coordenação e o equilíbrio.
- **Benefícios:** costuma desenvolver disciplina, respeito e consciência corporal, com ensino progressivo.

**28. Capoeira**
- **O que é:** manifestação cultural brasileira que une luta, dança, música e jogo.
- **Para que serve:** trabalhar coordenação, ritmo, flexibilidade e cultura em roda.
- **Benefícios:** costuma estimular a coordenação, a expressão e o convívio em grupo.

### Aquáticas
**29. Natação**
- **O que é:** aulas ou treinos de nado em piscina, com técnica dos estilos e acompanhamento do professor.
- **Para que serve:** aprender ou aperfeiçoar o nado e trabalhar o condicionamento.
- **Benefícios:** costuma ser uma atividade de baixo impacto para as articulações, que trabalha o corpo todo e a respiração.

**30. Hidroginástica**
- **O que é:** aula de exercícios em piscina rasa, aproveitando a resistência da água.
- **Para que serve:** trabalhar força e condicionamento com baixo impacto nas articulações.
- **Benefícios:** costuma ser uma aula confortável, aberta a vários perfis e idades, com intensidade ajustável.

### Públicos e contextos específicos
**31. Treinamento para idosos**
- **O que é:** aulas adaptadas para pessoas mais velhas, com exercícios de força, equilíbrio, coordenação e mobilidade, em ritmo seguro.
- **Para que serve:** manter o corpo ativo e a autonomia nas tarefas do dia a dia.
- **Benefícios:** pode ajudar na força, no equilíbrio e na socialização, com acompanhamento próximo. Recomenda-se liberação ou orientação de profissional de saúde.

**32. Ginástica laboral**
- **O que é:** exercícios curtos de alongamento e fortalecimento feitos no local de trabalho, em horários da jornada.
- **Para que serve:** pausar a rotina com movimento leve, para quem passa muito tempo na mesma posição.
- **Benefícios:** costuma proporcionar sensação de soltura e pausa ativa durante o expediente. É um serviço normalmente contratado por empresas.

## Pontos que vale você decidir ao revisar
1. **Quantas e quais entram:** as 32 acima, ou cortar as que a academia piloto não oferece? (Cada academia só marca as que oferece; o banco serve para todas.)
2. **Marcas de terceiros** (CrossFit, Zumba, HYROX): manter o nome genérico como padrão, como está?
3. **Observações de cuidado** (HIIT, Recovery, idosos): o texto de orientação profissional está bom, ou prefere outro?
4. **Tom:** os textos usam "costuma" e "pode ajudar". Prefere mais direto, ou mais cauteloso ainda?
5. **Modalidades que faltam:** alguma que a rede oferece e não está na lista (por exemplo, lutas infantis, dança para crianças, fisioterapia)?
