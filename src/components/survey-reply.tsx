"use client";

import { replySurveyResponse } from "@/app/c/[slug]/nps/respostas/actions";
import { ReplyChannels } from "@/components/reply-channels";
import type { ReplyOptions } from "@/lib/nps";

// Responder uma resposta de pesquisa personalizada: ver ReplyChannels para o que cada canal faz.
export function SurveyReply(props: { slug: string; responseId: string; contactId: string | null; suggestion: string; options: ReplyOptions; email: string | null }) {
  return (
    <ReplyChannels action={replySurveyResponse} hidden={{ slug: props.slug, response_id: props.responseId, contact_id: props.contactId ?? "" }} options={props.options} email={props.email}
      suggestion={props.suggestion} emailSubject="Sua resposta na pesquisa" />
  );
}
