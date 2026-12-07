import "server-only";
import { randomUUID } from "node:crypto";
import { resolveContact } from "@/lib/contact-resolve";
import { chat, transcribe } from "@/lib/ai";
import { type AiProvider, buildInstructions, pickContext } from "@/lib/ai-prompt";
import type { ChannelAdapter, ChannelAuth, Inbound, Outbound, SendResult } from "@/lib/channels/adapter";
import { ADAPTERS } from "@/lib/channels/registry";
import { decideWindowSend, replyWindowState } from "@/lib/channels/reply-window";
import { CHANNEL_LABEL } from "@/lib/channels";
import { AI_FAILED_REPLY, audioHandoff, replyNotDeliveredSummary, type DeliveryStatus, INBOUND_FAILED_SUMMARY, deliveryBlockReason, handoffSummary, type HandoffReason, summaryInstructions, isOptOut, nextDeliveryStatus, NOT_TEXT_REPLY, OPT_OUT_REPLY, privacyNotice, rateLimited, inboundBody, toTurns, wantsVoiceReply } from "@/lib/core-rules";
import { bestItemOf, type BrainHit, embeddingsConfigured, embedPendingChunks, searchBrain, semanticOf } from "@/lib/brain-search";
import { refreshContactPhoto } from "@/lib/contact-photo";
import { bookingChat } from "@/lib/booking-chat";
import { type PresenceHandle, startPresence } from "@/lib/presence";
import { checkPrices, PRICE_GUARD_REPLY } from "@/lib/price-guard";
import { ACTION_GUARD_REPLY, actionClaims, toldTeamDone } from "@/lib/action-guard";
import { isPaced, JOIN_WAIT_MS, pacingClock, REPLY_CAP_PER_MINUTE, remainingDelayMs, waitForReplySlot } from "@/lib/reply-pacing";
import { type BookingAsk, isConfirm, isDecline, readBookingAsk } from "@/lib/booking-chat-rules";
import { type ConfirmacaoAsk, confirmedReply, numberedChoice, readConfirmacaoAsk } from "@/lib/confirmacao-chat-rules";
import { confirmAppointment, confirmWhileHuman } from "@/lib/confirmacao-chat";
import { declineAppointment, rescheduleAppointment, rescheduleChat } from "@/lib/reschedule-chat";
import { type RescheduleAsk, readRescheduleAsk, wantsRescheduleFlow } from "@/lib/reschedule-chat-rules";
import { parkInbound } from "@/lib/inbound-failures";
import { askedTimes, conversationStartedByUs, loadEmailRequestText, loadLeadSettings, loadPerson, saveLead } from "@/lib/lead";
import { ASK_EMAIL_AGAIN, EMAIL_REQUEST_AGAIN, EMAIL_REQUEST_HANDOFF, EMAIL_REQUEST_MAX_ASKS, EMAIL_REQUEST_REFUSED, emailRequestHandoffSummary, renderEmailRequest, ASK_NAME, ASK_NAME_AGAIN, ASK_PHONE_AGAIN, askEmail, askNameFor, askPhone, EMAIL_REFUSED, EMAIL_THANKS, emailFrom, greetName, hasRealName, interestsIn, interestTag, looksLikeName, MAX_ASKS, nameFrom, needsLeadFor, lastOutIsOurInitiative, ourInitiativeNote, phoneAskAllowed, PHONE_REFUSED, PHONE_THANKS, phoneFrom, readAsk, refusesEmail, refusesPhone } from "@/lib/lead-rules";
import { learnFromAi } from "@/lib/learning";
import { aiDidntKnow, aiPromisedTeam } from "@/lib/learning-rules";
import { MEMORY_EVERY, MEMORY_MAX_FACTS, memoryContext, memoryInstructions, parseFacts } from "@/lib/memory-rules";
import { decideReply, detectLanguage, knownLanguage, type Reply, type ReplyLayer, wantsSemantic } from "@/lib/reply";
import { aiRuntime, loadReplyContext } from "@/lib/reply-data";
import { decrypt, UndecryptableSecretError } from "@/lib/secrets";
import { recognize, speechConfigured, synthesize } from "@/lib/speech";
import { translatorConfigured, translatorFor } from "@/lib/translate";
import { replyWithTranslation } from "@/lib/translated-reply";
import { decideOutbound, needsHandoffAfterSend, sendReply, sendReplyWithRetry, tagged } from "@/lib/reply-send";
import { isDirectTransactionalClient, testModeFromEnv } from "@/lib/test-mode";
import { createAdminClient } from "@/lib/supabase/admin";
import type { createClient } from "@/lib/supabase/server";
import { moduleAllowed } from "@/lib/module-access-data";
import { instagramToWhatsapp, instagramToWhatsappText } from "@/lib/instagram-whatsapp";
import { loadCompanyWhatsappLink } from "@/lib/instagram-whatsapp-data";

// Núcleo da Naya, independente de canal: recebe a mensagem no formato único, encontra (ou cria) o contato e a conversa,
// grava sem repetir, decide a resposta (Cérebro → IA → menu, igual ao simulador) e responde pelo adaptador do canal.
// Roda sem ninguém logado: usa o acesso do servidor, sempre filtrando pela empresa do canal.

type Db = Awaited<ReturnType<typeof createClient>>;
export type Channel = { id: string; client_id: string; kind: string; external_id: string | null; settings?: unknown };

// Token do canal (criptografado no banco) + a conta no canal (no WhatsApp, o Phone Number ID).
// Três estados, que não são equivalentes: "missing" (canal sem credencial gravada), "unreadable" (existe, mas este ambiente não consegue abrir:
// outra NAYA_SECRET, texto adulterado, versão ou chave desconhecida) e "ok". Nunca devolve credencial para o que não autenticou.
export type ChannelCredential = { status: "ok"; auth: ChannelAuth } | { status: "missing" } | { status: "unreadable" };

export async function channelCredential(channel: { id: string; external_id: string | null }): Promise<ChannelCredential> {
  const { data } = await createAdminClient().from("secrets").select("value_enc")
    .eq("owner_kind", "channel").eq("owner_id", channel.id).eq("name", "bot_token").maybeSingle();
  const sealed = data?.value_enc;
  if (!sealed) return { status: "missing" };
  let token: string | null;
  try {
    token = decrypt(sealed);
  } catch (e) {
    // Registra só o id do canal: nada de texto cifrado, chave ou token. Falta de NAYA_SECRET (erro de configuração) segue lançando.
    if (e instanceof UndecryptableSecretError) { console.error("canal: credencial ilegível", channel.id); return { status: "unreadable" }; }
    throw e;
  }
  if (token === null) { console.error("canal: credencial ilegível", channel.id); return { status: "unreadable" }; } // versão desconhecida
  return token ? { status: "ok", auth: { token, account: channel.external_id } } : { status: "missing" };
}

// Para quem só precisa saber se há credencial utilizável (envio, ingestão, ensaio): ausente e ilegível dão null, como antes.
export async function channelAuth(channel: { id: string; external_id: string | null }): Promise<ChannelAuth | null> {
  const c = await channelCredential(channel);
  return c.status === "ok" ? c.auth : null;
}

export async function findContact(db: ReturnType<typeof createAdminClient>, clientId: string, kind: string, msg: Inbound) {
  const find = () => db.from("contact_identities").select("contact_id").eq("client_id", clientId).eq("channel_kind", kind).eq("external_id", msg.from.id).maybeSingle();
  const { data: found } = await find();
  if (found) return { id: found.contact_id as string, isNew: false };
  // Identidade nova neste canal: a resolução de contato decide (telefone/e-mail iguais = mesmo cliente, que ganha só a identidade nova; senão cria).
  // O nome de perfil do canal só vale se parecer um nome de verdade: emoji, frase ou expressão religiosa/motivacional
  // ("Filha de Deus 🙏") não conta, e a Naya pergunta o nome de verdade mais adiante.
  const name = looksLikeName(msg.from.name) ? msg.from.name!.trim() : null;
  const r = await resolveContact(db, clientId, { name, phone: msg.from.phone ?? null, channel: { kind, id: msg.from.id }, source: "organico", consent: { channel: kind } }, { origin: "canal", onStrong: "reutilizar" });
  if (!r.contact) throw new Error("não foi possível criar o contato");
  // Primeira conversa neste canal: recebe o aviso de privacidade.
  return { id: r.contact.id, isNew: r.contact.isNew || r.contact.identityAttached };
}

// Guarda o áudio do cliente na pasta PRIVADA da empresa (bucket "conversas", caminho começa pelo client_id; a equipe ouve no painel). Devolve o caminho, ou null se falhar.
export async function storeInboundAudio(db: ReturnType<typeof createAdminClient>, clientId: string, conversationId: string, audio: { data: Uint8Array; mime: string }): Promise<string | null> {
  const path = `${clientId}/${conversationId}/${randomUUID()}.${audio.mime.includes("mpeg") ? "mp3" : audio.mime.includes("mp4") ? "m4a" : "ogg"}`;
  const { error } = await db.storage.from("conversas").upload(path, audio.data, { contentType: audio.mime });
  return error ? null : path;
}

// Rastro de uma mensagem em processamento: diz se ela já foi gravada e se o cliente já recebeu alguma resposta.
type InboundTrace = { conversationId: string | null; answered: boolean; presence?: PresenceHandle | null };

// Se o processamento falhar depois de a mensagem do cliente já estar gravada, a conversa vai para a equipe (humano, com aviso no
// resumo) em vez de ficar sem resposta e sem ninguém saber. Não há reprocessamento automático: a mensagem continua na conversa.
// Só escala quando o cliente ainda não recebeu resposta nenhuma (uma falha depois da resposta, como a memória, não tira a conversa da IA).
// O erro original sempre sobe, para quem chamou registrar.
export async function handleInbound(channel: Channel, adapter: ChannelAdapter, auth: ChannelAuth, msg: Inbound): Promise<string> {
  const trace: InboundTrace = { conversationId: null, answered: false };
  try {
    const result = await processInbound(channel, adapter, auth, msg, trace);
    // O insert da mensagem de entrada falhou (não a duplicada): nada foi gravado, então a mensagem vai para a fila de reprocesso em vez de se perder.
    if (result.startsWith("erro ao gravar")) await parkInbound(channel, msg, result);
    return result;
  } catch (e) {
    if (trace.conversationId && !trace.answered) await escalateFailedInbound(channel.client_id, trace.conversationId).catch(() => undefined);
    // Falhou ANTES de gravar a mensagem de entrada (contato, conversa, mídia...): sem conversa para a equipe assumir, então a fila de reprocesso é a rede de segurança.
    if (!trace.conversationId) await parkInbound(channel, msg, e);
    throw e;
  } finally {
    trace.presence?.stop(trace.answered); // erro, sem resposta ou resposta enviada: o indicador nunca sobrevive ao processamento
  }
}

// A resposta da Naya não saiu (falha definitiva ou temporária do canal) ou não se sabe se saiu (uncertain): a conversa vai para a equipe, uma vez só
// (.eq("status", "ia") evita transferir de novo) e sem reenvio automático. Devolve o resumo gravado, ou null se a conversa já não estava com a IA.
export async function escalateUndeliveredReply(clientId: string, conversationId: string, reason?: "window" | "transient" | "uncertain") {
  const summary = replyNotDeliveredSummary(reason);
  const { data } = await createAdminClient().from("conversations")
    .update({ status: "humano", handoff_at: new Date().toISOString(), summary })
    .eq("id", conversationId).eq("client_id", clientId).eq("status", "ia").select("id");
  return (data ?? []).length > 0 ? summary : null;
}

export async function escalateFailedInbound(clientId: string, conversationId: string) {
  await createAdminClient().from("conversations")
    .update({ status: "humano", handoff_at: new Date().toISOString(), summary: INBOUND_FAILED_SUMMARY })
    .eq("id", conversationId).eq("client_id", clientId).eq("status", "ia");
}

async function processInbound(channel: Channel, adapter: ChannelAdapter, auth: ChannelAuth, msg: Inbound, trace: InboundTrace): Promise<string> {
  const db = createAdminClient();
  const { data: client } = await db.from("clients").select("id, slug, name").eq("id", channel.client_id).single();
  if (!client) return "empresa não encontrada";
  const contact = await findContact(db, client.id, adapter.kind, msg);
  // Foto de perfil do cliente (só quando o canal entrega e já passou o prazo): no máximo 3 s, nunca atrasa nem derruba a resposta.
  if (adapter.profilePhoto) await Promise.race([refreshContactPhoto(db, client.id, contact.id, adapter, auth, msg.from.id).catch(() => undefined), new Promise((r) => setTimeout(r, 3000))]);

  let { data: conv } = await db.from("conversations").select("id, status").eq("client_id", client.id).eq("contact_id", contact.id).eq("channel_id", channel.id)
    .neq("status", "encerrada").order("last_message_at", { ascending: false }).limit(1).maybeSingle();
  conv ??= (await db.from("conversations").insert({ client_id: client.id, contact_id: contact.id, channel_id: channel.id, status: "ia" }).select("id, status").single()).data;
  if (!conv) return "sem conversa";

  // Áudio do cliente: baixa do canal e guarda na pasta privada da empresa (a equipe ouve no painel).
  let audio: { data: Uint8Array; mime: string } | null = null, mediaPath: string | null = null;
  if (msg.kind === "audio" && msg.media && adapter.download) {
    audio = await adapter.download(auth, msg.media.fileId, msg.media).catch(() => null); // falha do download não derruba: cai no repasse à equipe
    if (audio) mediaPath = await storeInboundAudio(db, client.id, conv.id, audio);
  }
  const now = new Date().toISOString();
  const secs = msg.media?.seconds;
  const body = inboundBody(msg.text, msg.kind, secs);
  const { error: dup } = await db.from("messages").insert({
    client_id: client.id, conversation_id: conv.id, channel_id: channel.id, direction: "in", author: "contato", kind: msg.kind, body, media_path: mediaPath, external_id: msg.externalId, created_at: now,
  });
  if (dup) return dup.code === "23505" ? "repetida" : `erro ao gravar: ${dup.message}`;
  trace.conversationId = conv.id;
  await Promise.all([
    db.from("conversations").update({ last_message_at: now }).eq("id", conv.id),
    db.from("contacts").update({ last_message_at: now }).eq("id", contact.id),
  ]);

  // "voice": só quando a mensagem ATUAL pede resposta em áudio (wantsVoiceReply) e a empresa liberou voz: vai mensagem de voz com o texto na legenda.
  // Receber áudio não liga a voz, e o pedido não persiste para as próximas mensagens.
  let deliveryNote: string | null = null; // resumo da falha de entrega, para o resumo do repasse à equipe mais abaixo não apagá-lo
  // Ritmo das respostas no WhatsApp por QR (reply-pacing.ts): a primeira resposta desta mensagem espera o atraso variável e a vez no teto do número.
  const paced = isPaced(channel.kind);
  const pace = { start: pacingClock.now(), done: false };
  const reply = async (text: string, extra: { layer?: ReplyLayer; menu?: unknown; language?: string; source?: string; lang_code?: string; ask?: "nome" | "telefone" | "email"; pending?: string; booking?: BookingAsk; reschedule?: RescheduleAsk } = {}, translation: string | null = null,
    voice: { lang: string | null; gender: string } | null = null) => {
    const out = contact.isNew ? `${privacyNotice(client.name)}\n\n${text}` : text;
    const spoken = voice ? await synthesize({ clientId: client.id, text, lang: voice.lang, gender: voice.gender, conversationId: conv!.id }) : null;
    let mediaPath: string | null = null;
    if (spoken) {
      const path = `${client.id}/${conv!.id}/${randomUUID()}.ogg`;
      if (!(await db.storage.from("conversas").upload(path, spoken, { contentType: "audio/ogg" })).error) mediaPath = path;
    }
    // Resposta a quem acabou de escrever (decisão do dono de 11/10/2026, que substitui o F17): volta ao remetente da mensagem recebida, pelo mesmo canal, sem modo teste
    // e sem destino fixo. O modo teste continua valendo para todo envio proativo (deliverToChannel). O destino é sempre o chatId da mensagem recebida, nunca do navegador.
    if (paced && !pace.done) {
      pace.done = true;
      const wait = remainingDelayMs(pacingClock.random(), pacingClock.now() - pace.start);
      if (wait) await pacingClock.sleep(wait);
      const slot = await waitForReplySlot(async () => {
        const { data, error } = await db.rpc("reserve_reply_slot", { p_client: client.id, p_channel: channel.id, p_limit: REPLY_CAP_PER_MINUTE });
        return error || typeof data !== "boolean" ? null : data;
      });
      if (slot === "sem_vez") console.warn("respostas: teto por minuto do número QR cheio; a resposta saiu assim mesmo", channel.id); // só o id do canal
    }
    const sent = await sendReplyWithRetry(() => sendReply(db, adapter, auth, null,
      { clientId: client.id, conversationId: conv!.id, channel: { id: channel.id, kind: channel.kind }, to: msg.chatId, reactive: true },
      out, spoken ? { data: spoken, mime: "audio/ogg", filename: "naya.ogg" } : null, out.length <= 1024)); // falha temporária: até 2 novas tentativas (reply-send.ts)
    await db.from("messages").insert({
      client_id: client.id, conversation_id: conv!.id, channel_id: channel.id, direction: "out", author: "ia", body: out,
      ...(spoken ? { kind: "audio", media_path: mediaPath, transcript: out } : {}),
      payload: extra, translation, external_id: sent.ok ? sent.externalId : null, delivery_status: sent.ok ? "enviada" : "falhou",
    });
    await db.from("conversations").update({ last_message_at: new Date().toISOString() }).eq("id", conv!.id);
    if (sent.ok) trace.answered = true;
    // Envio que falhou (não o bloqueio de propósito do modo teste) e o cliente ainda sem nenhuma resposta nesta mensagem: a equipe assume.
    else if (needsHandoffAfterSend(sent, trace.answered)) deliveryNote = await escalateUndeliveredReply(client.id, conv!.id, "reason" in sent ? sent.reason : undefined) ?? deliveryNote;
  };

  if (isOptOut(body)) {
    await db.from("contacts").update({ opted_out_at: now }).eq("id", contact.id);
    await reply(OPT_OUT_REPLY);
    return "saiu";
  }
  if (conv.status === "humano") {
    // A equipe está atendendo: a Naya não responde, não chama a IA e não muda o status. Única exceção, sem mensagem: o "confirmo" curto à pergunta de confirmação do agendador.
    if (msg.kind === "texto" && (await confirmWhileHuman(db, { clientId: client.id, conversationId: conv.id, contactId: contact.id, text: body }).catch(() => false))) return "com a equipe: presença confirmada";
    return "com a equipe";
  }
  // Juntar mensagens seguidas no WhatsApp por QR: espera um pouco; se a pessoa mandou outra nesse tempo, quem responde é o processamento da última
  // (a IA lê esta no histórico). Se a equipe assumiu durante a espera, a Naya não responde. Falha na conferência nunca impede a resposta.
  if (paced) {
    await pacingClock.sleep(JOIN_WAIT_MS);
    try {
      const [{ data: newer, error: newerError }, { data: still }] = await Promise.all([
        db.from("messages").select("id").eq("conversation_id", conv.id).eq("direction", "in").gt("created_at", now).limit(1),
        db.from("conversations").select("status").eq("id", conv.id).eq("client_id", client.id).maybeSingle(),
      ]);
      if (!newerError && Array.isArray(newer) && newer.length > 0) return "juntada com a próxima mensagem";
      if ((still as { status?: string } | null)?.status === "humano") return "com a equipe";
    } catch { /* segue para a resposta */ }
    pace.start = pacingClock.now();
  }
  const { count } = await db.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conv.id).eq("direction", "in").gte("created_at", new Date(Date.now() - 60000).toISOString());
  if (rateLimited(count ?? 0)) return "limite por minuto";
  if (msg.kind !== "texto" && msg.kind !== "audio") { await reply(NOT_TEXT_REPLY); return "não é texto"; }

  await adapter.typing(auth, msg.chatId);
  const [ctx, ai, { data: rows }] = await Promise.all([
    loadReplyContext(client, db as unknown as Db),
    aiRuntime(client.id, db as unknown as Db),
    db.from("messages").select("direction, body, payload, author").eq("conversation_id", conv.id).order("created_at", { ascending: false }).limit(13),
  ]);
  // Áudio: primeiro o Azure Speech (sem IA, cota grátis própria, no idioma da conversa); se falhar e a IA estiver ligada,
  // o Gemini. Sem nenhum dos dois, pede para escrever.
  let said = body;
  if (msg.kind === "audio") {
    const prevLang = ([...(rows ?? [])].find((m) => m.direction === "out")?.payload as { lang_code?: string; language?: string } | null)?.lang_code
      ?? ([...(rows ?? [])].find((m) => m.direction === "out")?.payload as { language?: string } | null)?.language ?? null;
    const heard = !audio ? null
      : (await recognize({ clientId: client.id, audio: audio.data, mime: audio.mime, lang: prevLang, conversationId: conv.id }))
        ?? (ai.chain.length > 0 && ai.underBudget ? await transcribe({ clientId: client.id, audio: audio.data, mime: audio.mime, conversationId: conv.id }) : null);
    if (!heard) {
      // Nunca deixa o áudio sem destino: avisa o cliente e entrega a conversa à equipe, dizendo por quê.
      const h = audioHandoff({ downloaded: !!audio, stored: !!mediaPath });
      await reply(h.reply);
      await db.from("conversations").update({ status: "humano", handoff_at: new Date().toISOString(), summary: deliveryNote ? `${deliveryNote} ${h.summary}` : h.summary }).eq("id", conv.id).eq("client_id", client.id);
      return audio ? "áudio sem transcrição" : "áudio não baixado";
    }
    said = heard;
    await db.from("messages").update({ transcript: heard }).eq("channel_id", channel.id).eq("external_id", msg.externalId);
  }
  const askedForVoice = wantsVoiceReply(said); // o pedido de áudio vale para esta mensagem, digitada ou falada
  // "Digitando" / "gravando áudio" (WhatsApp, quando o canal está configurado): daqui em diante a Naya vai preparar a resposta (conversa fora do atendimento humano, mensagem aceita).
  // "Gravando" só com voz liberada na empresa E síntese configurada no servidor (speechConfigured, a mesma checagem do synthesize). O que só se sabe depois de gerar o texto e sintetizar
  // (texto acima de SPEECH_MAX_CHARS, teto mensal, idioma sem voz) continua podendo levar a uma resposta em texto depois de "gravando": limite conhecido, sem antecipar essas regras aqui.
  trace.presence = startPresence({ adapter, auth, chatId: msg.chatId, messageId: msg.externalId, settings: channel.settings, replyIsVoice: askedForVoice && ai.voiceReply && speechConfigured() });
  const ordered = (rows ?? []).reverse().slice(0, -1); // sem a mensagem que acabou de chegar
  const history = toTurns(ordered);

  // Cadastro do cliente pela conversa (sem IA): guarda nome, WhatsApp, e-mail e serviço de interesse ditos na mensagem.
  // Quando a Naya pede um dado, a pergunta do cliente fica guardada e é respondida assim que ele informa.
  const lead = await loadLeadSettings(db, client.id);
  const lastOutPayload = [...ordered].reverse().find((m) => m.direction === "out")?.payload;
  const ask = readAsk(lastOutPayload);
  let bookingPending = ask ? null : readBookingAsk(lastOutPayload); // nunca os três ao mesmo tempo
  let reschedulePending = ask || bookingPending ? null : readRescheduleAsk(lastOutPayload);
  const confirmacaoPending: ConfirmacaoAsk | null = ask || bookingPending || reschedulePending ? null : readConfirmacaoAsk(lastOutPayload);
  const got = {
    name: nameFrom(said, ask?.ask === "nome"), phone: phoneFrom(said), email: emailFrom(said),
    tags: interestsIn(said, ctx.knowledge.offerings.map((o) => o.name)).map(interestTag),
  };
  const person = await loadPerson(db, client.id, contact.id);
  const saved = person ? await saveLead(db, client.id, person, got) : null;
  if (saved) contact.id = saved.id; // o telefone ou o e-mail era de um cliente já conhecido: os dois cadastros viraram um
  const named = hasRealName(saved?.name), phoned = !!saved?.phone, emailed = !!saved?.email;
  const gates = detectLanguage(said) === "pt"; // os pedidos de cadastro são em português
  const leadAsk = (text: string, what: "nome" | "telefone" | "email", pending: string) =>
    reply(text, { layer: "dados", source: "Cadastro do cliente", ask: what, pending: pending.slice(0, 500) });
  // No máximo 2 pedidos de cada dado (o inicial + uma insistência) na conversa inteira: depois disso a Naya desiste
  // e segue o atendimento, mesmo que o cliente peça para agendar ou falar com a equipe de novo (fica "cadastro incompleto").
  const canAsk = async (what: "nome" | "telefone" | "email") => (await askedTimes(db, conv.id, what)) < MAX_ASKS;
  // E-mail cedo e bloqueante: só para quem ainda não tem e-mail, com o pedido ligado e sem a regra de pedir só na hora de agendar (lead.emailRequired).
  const earlyEmailBlocks = gates && lead.emailEnabled && !lead.emailRequired;
  let prefix = "";
  if (ask && ((ask.ask === "nome" && got.name) || (ask.ask === "telefone" && got.phone) || (ask.ask === "email" && got.email))) {
    prefix = ask.ask === "nome" ? greetName(got.name!) : ask.ask === "telefone" ? PHONE_THANKS : EMAIL_THANKS;
    if (!ask.pending.trim()) { await reply(`${prefix} Como posso te ajudar?`, { layer: "dados", source: "Cadastro do cliente" }); return "cadastro"; }
    said = ask.pending;
  } else if (ask?.ask === "telefone" && !phoned && refusesPhone(said)) {
    await reply(PHONE_REFUSED, { layer: "dados", source: "Cadastro do cliente" });
    return "sem telefone";
  } else if (ask?.ask === "email" && !emailed && lead.emailRequired && refusesEmail(said)) {
    await reply(EMAIL_REFUSED, { layer: "dados", source: "Cadastro do cliente" });
    return "sem e-mail";
  } else if (ask?.ask === "email" && !emailed && earlyEmailBlocks) {
    // Pedido de e-mail cedo na conversa: sem um e-mail válido o atendimento não segue (a mensagem pedida explica isso). A pergunta original do cliente fica guardada
    // e é respondida assim que o e-mail chega. Depois de EMAIL_REQUEST_MAX_ASKS pedidos sem e-mail válido, a conversa vai para a equipe (nunca fica presa).
    if ((await askedTimes(db, conv.id, "email")) >= EMAIL_REQUEST_MAX_ASKS) {
      await reply(EMAIL_REQUEST_HANDOFF, { layer: "equipe", source: "Cadastro do cliente" });
      await db.from("conversations").update({ status: "humano", handoff_at: new Date().toISOString(), summary: emailRequestHandoffSummary(ask.pending) }).eq("id", conv.id);
      return "e-mail inválido: com a equipe";
    }
    await leadAsk(refusesEmail(said) ? EMAIL_REQUEST_REFUSED : EMAIL_REQUEST_AGAIN, "email", ask.pending);
    return "e-mail inválido: pedindo de novo";
  } else if (ask?.ask === "nome" && !named && gates && (await canAsk("nome"))) {
    await leadAsk(ASK_NAME_AGAIN, "nome", said.includes("?") ? said : ask.pending);
    return "pediu o nome";
  } else if (ask?.ask === "telefone" && !phoned && /\d{4}/.test(said) && (await canAsk("telefone"))) {
    await leadAsk(ASK_PHONE_AGAIN, "telefone", ask.pending);
    return "pediu o telefone";
  } else if (ask?.ask === "email" && !emailed && lead.emailRequired && said.includes("@") && (await canAsk("email"))) {
    await leadAsk(ASK_EMAIL_AGAIN, "email", ask.pending);
    return "pediu o e-mail";
  } else if (ask?.ask === "email" && !emailed) {
    // E-mail opcional (ou já sem mais tentativas): não insiste nem trata como recusa, só retoma o que a pessoa tinha perguntado.
    said = ask.pending || said;
  }
  // Continua um agendamento em andamento (o cliente respondeu ao número da lista ou à confirmação). Nome e telefone
  // já foram resolvidos antes de a Naya começar a mostrar horários, então não precisa checar de novo aqui.
  if (bookingPending && gates) {
    const cancelPolicy = ctx.knowledge.topics.cancelamento?.trim() || null;
    const res = await bookingChat(client.id, client.slug, said, bookingPending, contact.id, conv.id, cancelPolicy);
    if (res) {
      await reply(res.text, { layer: "dados", source: "Agenda", ...(res.booking ? { booking: res.booking } : {}) });
      return res.ok ? "agendado" : "agenda: seguindo";
    }
    bookingPending = null; // não deu para continuar: trata a mensagem como uma pergunta nova, a seguir
  }
  // Cancelar ou remarcar pela conversa: o cliente já tem um horário marcado. Detecta o pedido direto (sem precisar
  // que a política de cancelamento esteja escrita no Cérebro) e age (mostra o agendamento, cancela ou remarca),
  // sempre com confirmação antes de mexer de verdade. "Cancela" no meio de um agendamento novo já foi tratado acima.
  if (gates && (reschedulePending || wantsRescheduleFlow(said))) {
    const cancelPolicy = ctx.knowledge.topics.cancelamento?.trim() || null;
    const res = await rescheduleChat(client.id, client.slug, contact.id, said, reschedulePending, cancelPolicy);
    if (res) {
      await reply(res.text, { layer: "dados", source: "Cancelamento e remarcação", ...(res.reschedule ? { reschedule: res.reschedule } : {}) });
      return res.ok ? "remarcado ou cancelado" : "cancelamento: seguindo";
    }
    reschedulePending = null; // não deu para continuar (ou o agendamento online está desligado): segue como pergunta nova
  }
  // Resposta à pergunta de confirmação que o agendador mandou (automations.ts, kind='confirmacao'): confirma ou
  // encaminha pro fluxo de cancelar/remarcar já existente — nunca os dois ao mesmo tempo, e qualquer outra coisa
  // (resposta ambígua) segue o fluxo normal da conversa sem assumir confirmação nem recusa (sem "return" aqui).
  // Agenda como módulo comercial: com o módulo desligado a pergunta de confirmação que ainda estava na conversa não vale mais (a mensagem segue o fluxo normal).
  // Só consulta o módulo quando há uma confirmação pendente.
  if (gates && confirmacaoPending && (await moduleAllowed(client.id, "agenda", "chat:confirmacao"))) {
    // 1/2/3 (confirmar, reagendar, cancelar) só valem se a pergunta enviada mostrava essas opções (payload.numbered) e é a ÚLTIMA mensagem enviada na conversa; reaproveitam
    // exatamente os caminhos de "confirmo", "remarcar" e "não vou": confirmar é a mesma função, reagendar e cancelar seguem pedindo as confirmações deles.
    const choice = confirmacaoPending.numbered ? numberedChoice(said) : null;
    if (choice === 2) {
      const res = await rescheduleAppointment(client.id, client.slug, contact.id, confirmacaoPending.appointmentId);
      await reply(res?.text ?? "Para remarcar, fale direto com a equipe por aqui. 😊", { layer: "dados", source: "Confirmação de agendamento", ...(res?.reschedule ? { reschedule: res.reschedule } : {}) });
      return res ? "reagendar: seguindo" : "reagendar: com a equipe";
    }
    if (choice === 1 || isConfirm(said)) {
      const done = await confirmAppointment(db, client.id, contact.id, confirmacaoPending.appointmentId);
      if (done) {
        await reply(confirmedReply({ name: saved?.name ?? person?.name, service: done.service, startsAt: done.startsAt, timezone: done.timezone }), { layer: "dados", source: "Confirmação de agendamento" });
        return "confirmou presença";
      }
      await reply("Não achei mais esse agendamento ativo. Posso ajudar com outra coisa?", { layer: "dados", source: "Confirmação de agendamento" });
      return "confirmação: agendamento não encontrado";
    }
    if (choice === 3 || isDecline(said)) {
      const res = await declineAppointment(client.id, client.slug, contact.id, confirmacaoPending.appointmentId);
      if (res) {
        await reply(res.text, { layer: "dados", source: "Confirmação de agendamento", ...(res.reschedule ? { reschedule: res.reschedule } : {}) });
        return res.ok ? "recusou presença" : "recusa: seguindo";
      }
      if (choice === 3) { // "3" nunca vira pergunta nova para a IA: sem agendamento online (ou agendamento que não é mais deste cliente), a equipe cuida
        await reply("Para cancelar, fale direto com a equipe por aqui. 😊", { layer: "dados", source: "Confirmação de agendamento" });
        return "cancelar: com a equipe";
      }
      // Agendamento online desligado ou agendamento não encontrado: segue como pergunta nova, abaixo.
    }
  }
  const inCount = ordered.filter((m) => m.direction === "in").length + 1;
  const from = lead.nameAt === "primeira" ? 1 : 2;
  // Conversa que começou com mensagem nossa (máquina ou equipe): o contato não chegou como lead, então nada de pedir nome, telefone ou e-mail.
  const lastOut = [...ordered].reverse().find((m) => m.direction === "out") as { author?: string; payload?: { origem?: unknown } | null } | undefined;
  const ourNote = ourInitiativeNote(lastOut);
  const weStarted = (await conversationStartedByUs(db, conv.id)) || lastOutIsOurInitiative(lastOut);
  if (gates && !weStarted && !named && lead.nameAt !== "nunca" && inCount >= from && (await canAsk("nome"))) {
    await leadAsk(ASK_NAME, "nome", said);
    return "pediu o nome";
  }
  if (gates && !weStarted && phoneAskAllowed(channel.kind) && !phoned && lead.phoneAt === "sempre" && inCount >= from && (await canAsk("telefone"))) {
    await leadAsk(`${prefix ? `${prefix} ` : ""}${askPhone("cadastro")}`, "telefone", said);
    return "pediu o telefone";
  }
  // E-mail cedo na conversa (só para quem ainda não tem): uma mensagem com o nome, o pedido e o aviso de que o e-mail precisa ser válido para o atendimento seguir.
  if (earlyEmailBlocks && !weStarted && !emailed && inCount >= from && (await canAsk("email"))) {
    const text = renderEmailRequest(await loadEmailRequestText(db, client.id), { name: named ? saved?.name ?? null : null, company: client.name });
    await leadAsk(text, "email", said); // sem o "prefix" (ex.: "Prazer, Ana!"): a própria mensagem já chama o contato pelo nome
    return "pediu o e-mail";
  }
  const settings = { ...ctx.settings, aiAvailable: ctx.settings.aiAvailable && ai.chain.length > 0 };
  // Busca no Cérebro só quando precisa (confirmar uma resposta direta ou dar trechos à IA): economiza a cota de vetores.
  let hits: BrainHit[] | null = null;
  const brainHits = async () => (hits ??= await searchBrain(client.id, said));
  let r: Reply & { langCode?: string; ptQuestion?: string; ptAnswer?: string } = decideReply(said, history, ctx.knowledge, settings);
  // Nível 1 só com muita certeza: a resposta direta achada por palavras precisa concordar com a busca por significado.
  if (r.layer === "cerebro" && embeddingsConfigured()) {
    ctx.knowledge.semantic = semanticOf(await brainHits());
    if (ctx.knowledge.semantic) r = decideReply(said, history, ctx.knowledge, settings);
  }
  // As palavras não acharam: tenta a resposta direta por significado (sem IA), antes do menu ou da IA.
  if ((r.layer === "menu" || r.layer === "ia" || (r.layer === "equipe" && r.unanswered)) && wantsSemantic(said) && embeddingsConfigured()) {
    const found = await brainHits();
    ctx.knowledge.semanticBest = bestItemOf(found, ctx.knowledge.instructionItems);
    ctx.knowledge.semantic ??= semanticOf(found);
    const b = ctx.knowledge.semanticBest;
    if (b) console.info("naya: significado", JSON.stringify({ client: client.id, item: b.title, sim: Number(b.similarity.toFixed(3)), margin: Number(b.margin.toFixed(3)) }));
    const again = decideReply(said, history, ctx.knowledge, settings);
    if (again.layer === "cerebro") r = again;
  }
  // Outro idioma: traduz a pergunta, responde pelo Cérebro e traduz de volta (sem IA), quando o tradutor está ligado.
  if (translatorConfigured()) {
    const prev = [...ordered].reverse().find((m) => m.direction === "out")?.payload as { lang_code?: string; language?: string } | null | undefined;
    const t = await replyWithTranslation(said, history, ctx.knowledge, settings, translatorFor(client.id, conv.id), prev?.lang_code ?? prev?.language ?? null);
    if (t) r = t;
    // A versão em português da pergunta fica guardada para a equipe entender a conversa.
    if (t?.ptQuestion) await db.from("messages").update({ translation: t.ptQuestion }).eq("channel_id", channel.id).eq("external_id", msg.externalId);
  }

  // Agendar ou falar com a equipe exige nome e telefone (quando a empresa quer), nome primeiro: assim a Naya já sabe
  // com quem fala antes de mostrar o link da agenda ou chamar a equipe, mesmo na primeira mensagem da conversa.
  // O e-mail só entra nessa trava se a empresa marcar como obrigatório; senão ele é pedido antes, sem travar nada.
  const why = gates ? needsLeadFor(r) : null;
  // Instagram leva para o WhatsApp: pedido de equipe (ou de horário, que hoje é a equipe quem combina) no Instagram responde com o link do
  // WhatsApp do negócio, sem pedir telefone nem passar a conversa. Sem WhatsApp conectado, segue o fluxo de sempre.
  if (instagramToWhatsapp(channel.kind, r)) {
    const link = await loadCompanyWhatsappLink(db, client.id);
    if (link) {
      await reply(`${prefix ? `${prefix} ` : ""}${instagramToWhatsappText(link)}`, { layer: "dados", source: "WhatsApp da empresa" });
      return "instagram: levou para o WhatsApp";
    }
  }
  if (why) {
    if (!named && lead.nameAt !== "nunca" && (await canAsk("nome"))) {
      await leadAsk(`${prefix ? `${prefix} ` : ""}${askNameFor(why)}`, "nome", said);
      return "pediu o nome";
    }
    if (!phoned && lead.phoneAt !== "nunca" && (await canAsk("telefone"))) {
      await leadAsk(`${prefix ? `${prefix} ` : ""}${askPhone(why)}`, "telefone", said);
      return "pediu o telefone";
    }
    if (!emailed && lead.emailEnabled && lead.emailRequired && (await canAsk("email"))) {
      await leadAsk(`${prefix ? `${prefix} ` : ""}${askEmail(why)}`, "email", said);
      return "pediu o e-mail";
    }
  }

  // Pedido de agenda, com nome e telefone (e e-mail, se obrigatório) já resolvidos: tenta agendar direto na conversa
  // (horários de verdade, confirmação obrigatória) em vez de só mandar o link. Sem entender o pedido (ou com o
  // agendamento online desligado), cai no link de sempre, que já está em r.text.
  if (why === "agendar" && gates && !bookingPending) {
    const cancelPolicy = ctx.knowledge.topics.cancelamento?.trim() || null;
    const res = await bookingChat(client.id, client.slug, said, null, contact.id, conv.id, cancelPolicy);
    if (res) {
      await reply(res.text, { layer: "dados", source: "Agenda", ...(res.booking ? { booking: res.booking } : {}) });
      return res.ok ? "agendado" : "agenda: seguindo";
    }
  }

  let text = r.text, layer: ReplyLayer = r.layer, handoff = !!r.handoff, unanswered = !!r.unanswered, aiFailed = false;
  let teamPromised = false; // a IA disse ao cliente que a equipe vai cuidar do assunto
  let priceProblems: string[] | null = null; // F62: valores que a IA ia citar e não estão no que ela recebeu
  let actionClaimed = false; // F78: a IA ia dizer que agendou, cancelou ou enviou algo sem o sistema ter feito
  // Ordem da IA: idioma da MENSAGEM atual (tradutor, ou palavras típicas de pt/en/es); null = a IA acompanha o cliente. NÃO herda o idioma da conversa:
  // r.language pode vir da última resposta da Naya (regra de "3", "ok" em decideReply), e uma frase em francês depois de respostas em inglês não é inglês.
  const onlyPt = !settings.languages?.some((l) => l !== "pt"); // só português marcado em Idiomas: mensagem sem pista de idioma ("Em áudio") nunca puxa a IA para outro idioma
  const msgLang = r.langCode ?? knownLanguage(said) ?? (onlyPt ? "pt" : null);
  // Voz: segue a conversa (r.language herdado vale para "ok", "3"); sem nada, a detecção de sempre.
  const voiceLang = r.langCode ?? r.language ?? detectLanguage(said);
  if (r.layer === "ia") {
    const brainCtx = pickContext(ctx.chunks, said, 14000, docHits(await brainHits()));
    const instructions = buildInstructions(ctx.knowledge, msgLang, [brainCtx, memoryContext(await contactFacts(db, client.id, contact.id)), ourNote].filter(Boolean).join("\n\n"));
    const turns = history.slice(-6);
    const res = await chat({
      clientId: client.id, chain: ai.chain, conversationId: conv.id, instructions,
      messages: [...turns.map((h) => ({ role: h.from === "naya" ? "assistant" as const : "user" as const, content: h.text })), { role: "user", content: said }],
    });
    // F62: preço, desconto ou "grátis" só se estiver no que a empresa informou (instruções com o Cérebro, catálogo e respostas anteriores da Naya).
    // Sem a memória do contato: ela vem do que o cliente disse, e valor dito pelo cliente não vale como fonte.
    const companyOnly = buildInstructions(ctx.knowledge, msgLang, [brainCtx, ourNote].filter(Boolean).join("\n\n"));
    const check = res.ok && res.text ? checkPrices(res.text, [companyOnly, ...ctx.knowledge.offerings.map((o) => `${o.name}: ${o.price}`), ...turns.filter((h) => h.from === "naya").map((h) => h.text)]) : null;
    const claims = res.ok && res.text ? actionClaims(res.text) : [];
    if (check && !check.ok) {
      priceProblems = check.problems;
      text = PRICE_GUARD_REPLY; layer = "equipe"; handoff = true;
      console.warn("ia: resposta segurada por valor fora do catálogo", { cliente: client.id, conversa: conv.id, quantos: check.problems.length }); // sem texto nem valores
    } else if (claims.length) {
      // F78: na camada da IA nada foi agendado, cancelado nem enviado (quem faz é o código, com as próprias mensagens). A afirmação seria falsa.
      actionClaimed = true;
      text = ACTION_GUARD_REPLY; layer = "equipe"; handoff = true;
      console.warn("ia: resposta segurada por ação não feita", { cliente: client.id, conversa: conv.id, tipos: claims.join(",") }); // sem texto
    } else if (res.ok && res.text && aiDidntKnow(res.text)) {
      // A IA disse que vai confirmar com a equipe: sem isso ninguém era avisado e o cliente ficava esperando (06/12/2026).
      // A conversa vai para a equipe e a pergunta vira "sem resposta" no Cérebro (abaixo, por unanswered); não vira sugestão.
      text = res.text; handoff = true; unanswered = true;
    } else if (res.ok && res.text) {
      text = res.text;
      if (aiPromisedTeam(res.text) || toldTeamDone(res.text)) { handoff = true; teamPromised = true; } // "vou avisar a equipe": a equipe precisa saber
      await learnFromAi({ clientId: client.id, question: said, answer: text, faqs: ctx.knowledge.faqs, conversationId: conv.id });
    } else { text = AI_FAILED_REPLY; layer = "equipe"; handoff = true; unanswered = true; aiFailed = true; }
  }
  const voice = askedForVoice && ai.voiceReply ? { lang: voiceLang, gender: ai.voiceGender } : null;
  await reply(prefix ? `${prefix}\n\n${text}` : text, { layer, menu: r.menu, language: r.language, source: r.source, ...(r.langCode ? { lang_code: r.langCode } : {}) }, layer === "ia" ? null : r.ptAnswer ?? null, voice);
  if (handoff) {
    // Nível 3: vai para a equipe com um resumo (pela IA quando disponível; senão, as últimas mensagens do cliente).
    const reason: HandoffReason = aiFailed ? "ia_falhou" : priceProblems ? "valor_fora" : actionClaimed ? "acao_inventada" : unanswered ? "sem_resposta" : teamPromised ? "equipe_prometida" : "pedido";
    const clientSaid = [...ordered.filter((m) => m.direction === "in").map((m) => m.body), said];
    let summary = handoffSummary(reason, clientSaid);
    if (priceProblems) summary = `${summary.trim()} Valores que a IA ia citar: ${priceProblems.join(", ")}.`;
    if (ai.chain.length && ai.underBudget && !aiFailed) {
      const res = await chat({
        clientId: client.id, chain: ai.chain, task: "summary", conversationId: conv.id, instructions: summaryInstructions(client.name),
        messages: [{ role: "user", content: [...ordered.map((m) => `${m.direction === "in" ? "Cliente" : "Naya"}: ${m.body}`), `Cliente: ${said}`].join("\n").slice(-6000) }],
      });
      if (res.ok && res.text.trim()) summary = `${handoffSummary(reason, []).trim()}${priceProblems ? ` Valores que a IA ia citar: ${priceProblems.join(", ")}.` : ""} ${res.text.trim().slice(0, 600)}`;
    }
    await db.from("conversations").update({ status: "humano", handoff_at: new Date().toISOString(), summary: deliveryNote ? `${deliveryNote} ${summary}` : summary }).eq("id", conv.id);
  }
  if (unanswered) await db.from("brain_pending").insert({ client_id: client.id, kind: "sem_resposta", question: said.slice(0, 500), conversation_id: conv.id });
  await embedPendingChunks(client.id, 16); // trechos ainda sem vetor (ex.: antes da chave existir), aos poucos
  await rememberContact(db, client, contact.id, conv.id, ai);
  return `respondeu (${layer})`;
}

// Memória do cliente: fatos úteis para o próximo atendimento (nunca saúde; o dono vê e apaga no contato).
async function contactFacts(db: ReturnType<typeof createAdminClient>, clientId: string, contactId: string) {
  const { data } = await db.from("contact_memory").select("fact").eq("client_id", clientId).eq("contact_id", contactId).order("created_at", { ascending: false }).limit(10);
  return (data ?? []).map((m) => m.fact as string);
}
async function rememberContact(db: ReturnType<typeof createAdminClient>, client: { id: string; name: string }, contactId: string, conversationId: string,
  ai: { chain: { provider: AiProvider; model: string }[]; underBudget: boolean }) {
  if (!ai.chain.length || !ai.underBudget) return;
  const { count } = await db.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conversationId).eq("direction", "in");
  if (!count || count % MEMORY_EVERY !== 0) return;
  const [{ data: rows }, { data: saved }] = await Promise.all([
    db.from("messages").select("direction, body").eq("conversation_id", conversationId).order("created_at", { ascending: false }).limit(12),
    db.from("contact_memory").select("fact").eq("client_id", client.id).eq("contact_id", contactId),
  ]);
  if ((saved ?? []).length >= MEMORY_MAX_FACTS) return;
  const res = await chat({
    clientId: client.id, chain: ai.chain, task: "classify", conversationId, instructions: memoryInstructions(client.name),
    messages: [{ role: "user", content: (rows ?? []).reverse().map((m) => `${m.direction === "in" ? "Cliente" : "Atendimento"}: ${m.body}`).join("\n").slice(-5000) }],
  });
  const facts = res.ok ? parseFacts(res.text, (saved ?? []).map((m) => m.fact as string)) : [];
  if (facts.length) await db.from("contact_memory").insert(facts.map((fact) => ({ client_id: client.id, contact_id: contactId, fact })));
}

// Trechos de documento achados pela busca híbrida, no formato do contexto da IA.
export const docHits = (hits: { document_id: string | null; title: string | null; content: string }[]) =>
  hits.filter((h) => h.document_id).map((h) => ({ title: `Documento: ${h.title ?? ""}`, text: h.content }));

// Entrada real pelo webhook do canal: mensagem recebida (direction "in", author "contato") com o prefixo de id externo que o adaptador do canal declara (inboundIdPrefix; o
// núcleo não conhece o formato do provedor). Não é prova criptográfica: usuários com a permissão "conversas" conseguem inserir mensagens (política de RLS de messages). Por isso a
// exceção do F12 depende ANTES da lista de empresas do ambiente; esta conferência impede o envio por engano (contatos fictícios, conversas sem entrada real) e encarece a
// adulteração. Endurecer de verdade (recibo só do servidor) exige migration: ver docs/FALTA.md, F12. Canal sem prefixo declarado: sem exceção (falha fechada).
async function hasWebhookInbound(db: ReturnType<typeof createAdminClient>, clientId: string, conversationId: string, channelId: string, idPrefix: string | undefined): Promise<boolean> {
  if (!idPrefix) return false;
  const { count } = await db.from("messages").select("id", { count: "exact", head: true })
    .eq("client_id", clientId).eq("conversation_id", conversationId).eq("channel_id", channelId)
    .eq("direction", "in").eq("author", "contato").like("external_id", `${idPrefix}%`);
  return (count ?? 0) > 0;
}

// Resposta da equipe pelo painel, ou mensagem do agendador: sai de verdade no canal (quando o canal está
// conectado de verdade). "record", opcional: quem ainda não grava a própria linha em "messages" (hoje, só o
// agendador — a resposta manual da equipe e o áudio da equipe já gravam a sua, antes de chamar isto, e continuam
// exatamente como estavam) pode pedir pra deliverToChannel gravar pra ele, com o payload que o core precisa pra
// reconhecer uma resposta futura (ex.: aguardando confirmação de um agendamento). Grava ANTES de mandar (aparece
// no histórico mesmo se o envio falhar) e atualiza com o resultado depois — mesmo padrão que os outros
// chamadores já fazem na mão.
export async function deliverToChannel(
  clientId: string, conversationId: string, msg: Outbound,
  record?: { author: "ia" | "equipe" | "sistema"; payload?: Record<string, unknown> | null },
  // reactive: SÓ a resposta do atendente humano pelo painel (src/app/c/[slug]/actions.ts: texto/imagem e áudio) ao contato da conversa que ele abriu. O atendente pode responder a
  // qualquer momento, sem janela de tempo própria: se o canal ou o provedor recusar (ex.: janela de 24 h do WhatsApp oficial), o erro real do canal é o que aparece.
  // O destino NUNCA é argumento: sai da conversa (empresa + id), do contato dela e da identidade dele no canal da conversa, tudo lido aqui no servidor.
  // Máquinas, campanhas, lembretes, confirmações, NPS, questionários, mensagem da IA e demais envios proativos nunca passam `reactive` e seguem o modo teste.
  // transactional: SÓ a Confirmação 24h e o Lembrete 1h (automations.ts, processMessage). Vale apenas se TODAS as condições abaixo forem verdadeiras (conferidas aqui, no servidor): modo
  // teste ligado, empresa em TEST_MODE_DIRECT_CLIENT_IDS, canal whatsapp_gateway (o oficial segue as regras do provedor) e entrada real pelo webhook neste canal.
  // humanAgent: SÓ as ações do painel em que um atendente escreve a resposta (src/app/c/[slug]/actions.ts). Em canal com janela de resposta (adapter.replyWindow, hoje o Instagram), libera o envio
  // entre a janela padrão (24 h) e o limite humano (7 dias) com a tag oficial. Nunca vem do navegador (é um argumento de código, não de formulário), nunca da IA, de automação, campanha ou NPS.
  options?: { reactive?: boolean; transactional?: boolean; humanAgent?: boolean },
): Promise<SendResult | null> {
  const db = createAdminClient();
  const { data: conv } = await db.from("conversations")
    .select("contact_id, channels:channels!conversations_channel_id_fkey(id, kind, status, external_id, settings)").eq("id", conversationId).eq("client_id", clientId).maybeSingle();
  const channel = conv?.channels as unknown as { id: string; kind: string; status: string; external_id: string | null; settings: unknown } | null;
  const adapter = channel ? ADAPTERS[channel.kind] : undefined;
  if (!conv || !channel || !adapter || channel.status !== "conectado") return null; // canal de exemplo ou ainda sem conexão
  if (!conv.contact_id) return null; // contato excluído (LGPD): a conversa é só histórico e não recebe envio
  const testMode = testModeFromEnv();
  const [{ data: ident }, ownAuth] = await Promise.all([
    db.from("contact_identities").select("external_id").eq("client_id", clientId).eq("contact_id", conv.contact_id).eq("channel_kind", channel.kind)
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
    channelAuth(channel),
  ]);
  let auth = ownAuth;
  // Modo teste: o canal "de exemplo" (dos contatos fictícios) não tem credencial; o envio de teste sai por outro canal
  // conectado do mesmo tipo e da mesma empresa que tenha, sempre para o destino de teste (nunca para o contato).
  if (!auth && testMode) {
    const { data: others } = await db.from("channels").select("id, external_id").eq("client_id", clientId).eq("kind", channel.kind).eq("status", "conectado").neq("id", channel.id);
    for (const o of others ?? []) { auth = await channelAuth(o); if (auth) break; }
  }
  if (!ident || !auth) return null;

  // Janela de resposta do canal (Instagram): vale para TODO envio por aqui. Calculada no servidor, a partir da última mensagem recebida do cliente nesta conversa.
  // `humanAgent` de quem chamou dentro de `msg` é descartado: só o resultado desta regra liga a tag.
  const { humanAgent: _ignored, ...plain } = msg; void _ignored;
  msg = plain;
  let windowBlock: string | null = null;
  if (adapter.replyWindow) {
    const { data: last } = await db.from("messages").select("created_at").eq("client_id", clientId).eq("conversation_id", conversationId)
      .eq("direction", "in").eq("author", "contato").order("created_at", { ascending: false }).limit(1).maybeSingle();
    const d = decideWindowSend(replyWindowState(last?.created_at as string | undefined, adapter.replyWindow), options?.humanAgent === true);
    if (!d.ok) windowBlock = d.error; else if (d.humanAgent) msg = { ...msg, humanAgent: true };
  }

  let savedId: number | null = null;
  if (record) {
    const { data: saved } = await db.from("messages").insert({
      client_id: clientId, conversation_id: conversationId, channel_id: channel.id, direction: "out",
      author: record.author, body: msg.text, payload: record.payload ?? null, created_at: new Date().toISOString(),
    }).select("id").single();
    savedId = (saved?.id as number | undefined) ?? null;
  }
  if (windowBlock) { if (savedId !== null) await db.from("messages").update({ delivery_status: "falhou" }).eq("id", savedId); return { ok: false, error: windowBlock, reason: "window" }; }
  // Modo teste: o envio proativo vai para o destino de teste do canal (ou é bloqueado), nunca para o contato.
  const label = testMode ? ((await db.from("contacts").select("name").eq("id", conv.contact_id).maybeSingle()).data?.name as string | null | undefined) : null;
  // Exceção do ensaio F44 (src/lib/f44-ensaio.ts): só no canal de ensaio da empresa de teste, fora de produção, e só para quem já escreveu.
  const reactive = options?.reactive === true;
  const transactionalDirect = !reactive && options?.transactional === true && testMode !== null && channel.kind === "whatsapp_gateway"
    && isDirectTransactionalClient(clientId) && await hasWebhookInbound(db, clientId, conversationId, channel.id, adapter.inboundIdPrefix);
  const decision = await decideOutbound(db, testMode, { clientId, conversationId, channel: { ...channel }, to: ident.external_id, label, reactive, transactionalDirect });
  if (!decision.ok) { if (savedId !== null) await db.from("messages").update({ delivery_status: "falhou" }).eq("id", savedId); return { ok: false, error: decision.error }; }
  const to = decision.to, out = decision.tag ? { ...msg, text: tagged(decision.tag, msg.text) } : msg;
  // Um erro lançado pelo canal (rede, tempo esgotado) não diz se a mensagem saiu: vira "incerto" em vez de estourar.
  const sent: SendResult = await adapter.send(auth ?? { token: "", account: channel.external_id }, to, out)
    .catch((e): SendResult => ({ ok: false, error: `O canal não confirmou o envio: ${e instanceof Error ? e.message : String(e)}`, reason: "uncertain" }));
  if (savedId !== null) await db.from("messages").update(sent.ok ? { external_id: sent.externalId } : { delivery_status: "falhou" }).eq("id", savedId);
  return sent;
}

// Quando deliverToChannel devolve null: descobre o motivo exato (canal sem adaptador, desconectado, cliente sem conta
// nesse canal…) para o histórico da máquina dizer a verdade em vez de uma frase genérica.
export async function whyNotDelivered(clientId: string, conversationId: string): Promise<string> {
  const db = createAdminClient();
  const { data: conv } = await db.from("conversations")
    .select("contact_id, channels:channels!conversations_channel_id_fkey(id, kind, status, external_id)").eq("id", conversationId).eq("client_id", clientId).maybeSingle();
  const channel = conv?.channels as unknown as { id: string; kind: string; status: string; external_id: string | null } | null;
  if (!conv || !channel) return deliveryBlockReason({ channelLabel: null, hasConversation: false, hasAdapter: false, connected: false, hasIdentity: false, hasAuth: false });
  const [{ data: ident }, auth] = await Promise.all([
    db.from("contact_identities").select("external_id").eq("client_id", clientId).eq("contact_id", conv.contact_id).eq("channel_kind", channel.kind).limit(1).maybeSingle(),
    channelAuth(channel),
  ]);
  return deliveryBlockReason({
    channelLabel: CHANNEL_LABEL[channel.kind] ?? channel.kind, hasConversation: true, hasAdapter: !!ADAPTERS[channel.kind], connected: channel.status === "conectado",
    hasIdentity: !!ident, hasAuth: !!auth,
  });
}

// Aviso do canal sobre uma mensagem enviada (entregue, lida, falhou). Só anda para frente; o motivo da falha fica guardado.
export async function recordDelivery(channelId: string, update: { externalId: string; status: DeliveryStatus; error: string | null }) {
  const db = createAdminClient();
  const { data: m } = await db.from("messages").select("id, delivery_status, payload").eq("channel_id", channelId).eq("external_id", update.externalId).maybeSingle();
  const next = m ? nextDeliveryStatus(m.delivery_status, update.status) : null;
  if (update.error) console.error("entrega falhou", channelId, update.externalId, update.error);
  if (!m || !next) return;
  await db.from("messages").update({ delivery_status: next, ...(update.error ? { payload: { ...((m.payload as object | null) ?? {}), delivery_error: update.error } } : {}) }).eq("id", m.id);
}
