"use client";

import { replyNps } from "@/app/c/[slug]/actions";
import { ReplyChannels } from "@/components/reply-channels";
import type { ReplyOptions } from "@/lib/nps";

// Responder uma avaliação do NPS tradicional: ver ReplyChannels para o que cada canal faz.
export function NpsReply(props: { slug: string; surveyId: string; back: string; suggestion: string; options: ReplyOptions; email: string | null; company: string; open?: boolean }) {
  return (
    <ReplyChannels action={replyNps} hidden={{ slug: props.slug, survey_id: props.surveyId, back: props.back }} options={props.options} email={props.email}
      suggestion={props.suggestion} emailSubject={`Sua avaliação na ${props.company}`} open={props.open} />
  );
}
