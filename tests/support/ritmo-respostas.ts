// Ritmo das respostas no WhatsApp por QR (src/lib/reply-pacing.ts): nos testes, as esperas são instantâneas e o sorteio é fixo.
// Os testes do próprio ritmo trocam o relógio de novo para medir as esperas.
import { pacingClock } from "@/lib/reply-pacing";

pacingClock.sleep = async () => {};
pacingClock.random = () => 0;
